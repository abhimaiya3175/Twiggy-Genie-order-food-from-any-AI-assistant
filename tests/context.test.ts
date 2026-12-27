import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { mealNow, localContext, contextualPicks } from "../apps/agent/context";
import { centres, type Dish } from "../lib/schema";
const redis = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("../packages/database/cache", () => ({ cache: () => redis }));
beforeEach(() => {
  vi.stubEnv("OPENWEATHER_API_KEY", undefined);
  redis.set.mockResolvedValue("OK");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
const at = (hour: number) =>
  new Date("2026-12-23T" + String(hour).padStart(2, "0") + ":00:00+05:30");
it("uses all IST slots, including after midnight", () => {
  expect([0, 4, 5, 11, 16, 19, 23].map((h) => mealNow(at(h)).slot)).toEqual([
    "late_night",
    "late_night",
    "breakfast",
    "lunch",
    "evening_snack",
    "dinner",
    "late_night",
  ]);
});
const samples = [
  { name: "Fruit salad", eta_minutes: 30 },
  { name: "Dal khichdi", eta_minutes: 35 },
  { name: "Veg roll", eta_minutes: 10 },
] as Dish[];
const forecast = {
  main: { temp: 27.2, feels_like: 32.5 },
  weather: [{ main: "Clouds", description: "broken clouds" }],
};
it("tries OpenWeather in metric units, caches only normalized data and reuses it across IST slots", async () => {
  vi.stubEnv("OPENWEATHER_API_KEY", " test-key ");
  const fetcher = vi.fn(async (_url: URL, _options: RequestInit) =>
    Response.json(forecast),
  );
  vi.stubGlobal("fetch", fetcher);
  redis.get.mockResolvedValueOnce("malformed cache entry");
  const ctx = await localContext("Delhi", at(12));
  const [url, options] = fetcher.mock.calls[0];
  expect(url.origin + url.pathname).toBe(
    "https://api.openweathermap.org/data/2.5/weather",
  );
  expect(Object.fromEntries(url.searchParams)).toEqual({
    lat: String(centres.Delhi[0]),
    lon: String(centres.Delhi[1]),
    units: "metric",
    appid: "test-key",
  });
  expect(options.redirect).toBe("error");
  expect(options.signal).toBeInstanceOf(AbortSignal);
  expect(ctx.heading).toContain("27°C (OpenWeather)");
  expect(contextualPicks(samples, ctx)[0].name).toBe("Fruit salad");
  const conditions = {
    temperature_2m: 27.2,
    feels_like: 32.5,
    rain: 0,
    rainy: false,
  };
  expect(ctx.details.conditions).toEqual(conditions);
  expect(redis.set).toHaveBeenCalledWith(
    redis.get.mock.calls[0][0],
    JSON.stringify(conditions),
    "EX",
    900,
  );
  redis.get.mockResolvedValueOnce(JSON.stringify(conditions));
  const cached = await localContext("Delhi", at(20));
  expect(cached.heading).toBe("Dinner ideas for Delhi · 27°C (OpenWeather)");
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(redis.set).toHaveBeenCalledTimes(1);
});
it.each([
  { weather: [{ main: "Drizzle", description: "light intensity drizzle" }] },
  { weather: [{ main: "Clouds", description: "rain showers" }] },
  { rain: { "1h": 1.7 } },
])(
  "prioritizes rain over heat using the reported conditions or hourly rainfall",
  async (fields) => {
    vi.stubEnv("OPENWEATHER_API_KEY", "test-key");
    vi.stubGlobal("fetch", async () =>
      Response.json({ ...forecast, ...fields }),
    );
    const ctx = await localContext("Pune", at(17));
    expect(ctx.heading).toContain("27°C and rainy (OpenWeather)");
    expect(ctx.details.conditions?.rain).toBe(fields.rain?.["1h"] ?? 0);
    expect(contextualPicks(samples, ctx)[0].name).toBe("Dal khichdi");
  },
);
it.each(["401", "timeout", "invalid data"])(
  "falls back to Open-Meteo after OpenWeather %s, without forwarding the key",
  async (failure) => {
    vi.stubEnv("OPENWEATHER_API_KEY", "test-key");
    const current = { temperature_2m: 18, rain: 0, weather_code: 2, is_day: 0 };
    const fetcher = vi.fn<typeof fetch>();
    if (failure === "timeout")
      fetcher.mockRejectedValueOnce(
        new DOMException("timeout", "TimeoutError"),
      );
    else
      fetcher.mockResolvedValueOnce(
        failure === "401"
          ? new Response(null, { status: 401 })
          : Response.json({ ...forecast, weather: [] }),
      );
    fetcher.mockResolvedValueOnce(Response.json({ current }));
    vi.stubGlobal("fetch", fetcher);
    const ctx = await localContext("Chennai", at(19));
    expect(
      fetcher.mock.calls.map(([url]) => new URL(String(url)).hostname),
    ).toEqual(["api.openweathermap.org", "api.open-meteo.com"]);
    expect(String(fetcher.mock.calls[1][0])).not.toContain("test-key");
    expect(fetcher.mock.calls[1][1]?.signal).not.toBe(
      fetcher.mock.calls[0][1]?.signal,
    );
    expect(ctx.heading).toContain("18°C (Open-Meteo)");
    expect(ctx.details.preference).toBe("comfort");
    expect(redis.set).toHaveBeenCalledTimes(1);
    expect(redis.set).toHaveBeenCalledWith(
      expect.stringContaining("Chennai"),
      JSON.stringify(current),
      "EX",
      900,
    );
    redis.get.mockResolvedValueOnce(JSON.stringify(current));
    expect((await localContext("Chennai", at(19))).details.conditions).toEqual(
      current,
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
  },
);
it("uses time alone when both services are unavailable and retries on the next suggestion", async () => {
  vi.stubEnv("OPENWEATHER_API_KEY", "test-key");
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"))
    .mockResolvedValueOnce(Response.json(forecast));
  vi.stubGlobal("fetch", fetcher);
  const ctx = await localContext("Mumbai", at(23));
  expect(ctx.heading).toBe("Late-night ideas for Mumbai · IST");
  expect(contextualPicks(samples, ctx)[0].name).toBe("Veg roll");
  expect(redis.set).not.toHaveBeenCalled();
  expect((await localContext("Mumbai", at(23))).heading).toContain(
    "(OpenWeather)",
  );
  expect(fetcher).toHaveBeenCalledTimes(3);
});
it("uses only the six city centres and caches verified current conditions for 15 minutes", async () => {
  const current = { temperature_2m: 25, rain: 0, weather_code: 61, is_day: 1 };
  const fetcher = vi.fn(async (_url: URL) => Response.json({ current }));
  vi.stubGlobal("fetch", fetcher);
  for (const city of Object.keys(centres) as (keyof typeof centres)[]) {
    const ctx = await localContext(city, at(12));
    expect(contextualPicks(samples, ctx)[0].name).toBe("Dal khichdi");
    const url = fetcher.mock.calls.at(-1)![0];
    expect(url.origin + url.pathname).toBe(
      "https://api.open-meteo.com/v1/forecast",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      latitude: String(centres[city][0]),
      longitude: String(centres[city][1]),
      current: "temperature_2m,rain,weather_code,is_day",
    });
    expect(redis.set).toHaveBeenLastCalledWith(
      expect.stringContaining(city),
      JSON.stringify(current),
      "EX",
      900,
    );
  }
  redis.get.mockResolvedValue(JSON.stringify(current));
  expect((await localContext("Mumbai")).details.conditions).toEqual(current);
  expect(fetcher).toHaveBeenCalledTimes(6);
});
it.each([
  [36, "Fruit salad"],
  [17, "Dal khichdi"],
] as const)(
  "ranks eligible dishes for %i°C even when Redis is offline",
  async (temp, expected) => {
    redis.get.mockRejectedValue(new Error("offline"));
    redis.set.mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", async () =>
      Response.json({
        current: { temperature_2m: temp, rain: 0, weather_code: 1, is_day: 1 },
      }),
    );
    const context = await localContext("Delhi", at(17));
    expect(contextualPicks(samples, context)[0].name).toBe(expected);
  },
);
it("keeps time-only ranking on timeout or invalid responses without caching failures", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"))
      .mockResolvedValueOnce(Response.json({ current: { rain: 5 } })),
  );
  for (const hour of [23, 1]) {
    const ctx = await localContext("Pune", at(hour));
    expect(ctx.details.conditions).toBeUndefined();
    expect(ctx.heading).toContain("IST");
    expect(contextualPicks(samples, ctx)[0].name).toBe("Veg roll");
  }
  expect(redis.set).not.toHaveBeenCalled();
});
