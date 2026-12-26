import { it, expect, vi, afterEach } from "vitest";
import { mealNow, localContext, contextualPicks } from "../apps/agent/context";
import { centres, type Dish } from "../lib/schema";
const redis = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("../packages/database/cache", () => ({ cache: () => redis }));
afterEach(() => {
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
it("uses only the six city centres and caches verified current conditions for 15 minutes", async () => {
  const current = { temperature_2m: 25, rain: 0, weather_code: 61, is_day: 1 };
  redis.set.mockResolvedValue("OK");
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
