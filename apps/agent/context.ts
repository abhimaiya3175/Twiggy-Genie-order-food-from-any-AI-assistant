import { z } from "zod";
import { cache } from "../../packages/database/cache";
import { centres, type Dish } from "../../lib/schema";

type City = keyof typeof centres;
export function mealNow(now = new Date()) {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      hourCycle: "h23",
      timeZone: "Asia/Kolkata",
    }).format(now),
  );
  if (hour >= 5 && hour < 11)
    return {
      slot: "breakfast",
      name: "Breakfast",
      match: /idli|dosa|upma|paratha|vada/i,
    };
  if (hour >= 11 && hour < 16)
    return {
      slot: "lunch",
      name: "Lunch",
      match: /bowl|salad|thali|rice|khichdi/i,
    };
  if (hour >= 16 && hour < 19)
    return {
      slot: "evening_snack",
      name: "Snack",
      match: /chaat|bhel|puri|roll|pav|samosa/i,
    };
  if (hour >= 19 && hour < 23)
    return {
      slot: "dinner",
      name: "Dinner",
      match: /curry|biryani|dal|paneer|thali/i,
    };
  return {
    slot: "late_night",
    name: "Late-night",
    match: /roll|sandwich|dosa|idli|samosa|vada/i,
  };
}
const temperature = z.number().min(-60).max(65);
const precipitation = z.number().nonnegative();
const reading = z.object({ temperature_2m: temperature, rain: precipitation });
const meteo = reading.extend({
  weather_code: z.int().min(0).max(99),
  is_day: z.union([z.literal(0), z.literal(1)]),
});
const openWeather = reading.extend({
  feels_like: temperature,
  rainy: z.boolean(),
});
// Keep existing Open-Meteo cache entries valid. Never send provider prose to the model.
const weather = z.union([meteo, openWeather]);
type Conditions = z.infer<typeof weather>;
const openWeatherResponse = z
  .object({
    main: z.object({ temp: temperature, feels_like: temperature }),
    weather: z
      .array(
        z.object({
          main: z.string().trim().min(1).max(40),
          description: z.string().trim().min(1).max(100),
        }),
      )
      .min(1),
    rain: z.object({ "1h": precipitation.optional() }).optional(),
  })
  .transform(({ main, weather: [sky], rain }) => ({
    temperature_2m: main.temp,
    feels_like: main.feels_like,
    rain: rain?.["1h"] ?? 0,
    rainy:
      (rain?.["1h"] ?? 0) > 0 ||
      /\b(rain|drizzle|thunderstorm|showers?)\b/i.test(
        sky.main + " " + sky.description,
      ),
  }));
const meteoResponse = z
  .object({ current: meteo })
  .transform(({ current }) => current);

async function requestWeather(url: URL, schema: z.ZodType<Conditions>) {
  try {
    const res = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(1500),
    });
    if (res.ok) return schema.parse(await res.json());
  } catch {
    // A failed or malformed response falls through. The URL may contain a key.
  }
}

async function liveWeather(city: City) {
  const [latitude, longitude] = centres[city];
  const apiKey = process.env.OPENWEATHER_API_KEY?.trim();
  if (apiKey) {
    const url = new URL("https://api.openweathermap.org/data/2.5/weather");
    url.searchParams.set("lat", String(latitude));
    url.searchParams.set("lon", String(longitude));
    url.searchParams.set("units", "metric");
    url.searchParams.set("appid", apiKey);
    const data = await requestWeather(url, openWeatherResponse);
    if (data) return data;
  }
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", String(latitude));
  url.searchParams.set("longitude", String(longitude));
  url.searchParams.set("current", "temperature_2m,rain,weather_code,is_day");
  return requestWeather(url, meteoResponse);
}

async function current(city: City): Promise<Conditions | undefined> {
  const key =
    "twiggy:weather:v1:" + (process.env.APP_ENV ?? "local") + ":" + city;
  const redis = cache();
  try {
    const hit = await redis?.get(key);
    if (hit) return weather.parse(JSON.parse(hit));
  } catch {
    /* Ignore missing or malformed cache entries. */
  }
  const data = await liveWeather(city);
  if (data)
    await redis?.set(key, JSON.stringify(data), "EX", 900).catch(() => {});
  return data;
}
export const wantsContext = (s: string) =>
  /\b(?:right now|weather|what should i (?:eat|try|have)|suggest (?:me )?a meal|abhi kya)\b|^suggest (?:me )?something[?!.]*$/.test(
    s,
  );
function isRainy(conditions: Conditions) {
  if (conditions.rain > 0) return true;
  if ("rainy" in conditions) return conditions.rainy;
  const code = conditions.weather_code;
  return (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95;
}
export async function localContext(city: City, now = new Date()) {
  const meal = mealNow(now);
  const conditions = await current(city);
  const fromOpenWeather = conditions && "feels_like" in conditions;
  const apparent = fromOpenWeather
    ? conditions.feels_like
    : conditions?.temperature_2m;
  const rainy = conditions && isRainy(conditions);
  const feeling = rainy
    ? "rainy"
    : apparent !== undefined && apparent <= 20
      ? "cool"
      : apparent !== undefined && apparent >= 30
        ? "hot"
        : undefined;
  const preference =
    feeling === "hot"
      ? "fresh"
      : feeling
        ? "comfort"
        : meal.slot === "late_night"
          ? "quick"
          : undefined;
  const heading =
    meal.name +
    " ideas for " +
    city +
    (conditions
      ? " · " +
        Math.round(conditions.temperature_2m) +
        "°C" +
        (rainy ? " and rainy" : "") +
        (fromOpenWeather ? " (OpenWeather)" : " (Open-Meteo)")
      : " · IST");
  return {
    meal,
    heading,
    details: { city, slot: meal.slot, conditions, preference },
  } as const;
}

// Rank only dishes that made it through the normal SQL, policy and total checks.
export function contextualPicks(
  eligible: Dish[],
  context: Awaited<ReturnType<typeof localContext>>,
) {
  const {
    meal,
    details: { preference },
  } = context;
  const comfort =
    /sambar|khichdi|samosa|curry|paratha|dal|upma|pav bhaji|noodles/i;
  const fresh = /salad|lassi|lemon|fruit|sprouts|kulfi|custard|idli/i;
  const fit = (d: Dish) => {
    const weatherFit =
      preference === "comfort"
        ? comfort.test(d.name)
        : preference === "fresh"
          ? fresh.test(d.name)
          : false;
    const quick =
      meal.slot === "late_night" ? Math.max(0, 1 - d.eta_minutes / 60) : 0;
    return Number(weatherFit) * 3 + Number(meal.match.test(d.name)) + quick * 2;
  };
  return eligible.toSorted((a, b) => fit(b) - fit(a));
}
