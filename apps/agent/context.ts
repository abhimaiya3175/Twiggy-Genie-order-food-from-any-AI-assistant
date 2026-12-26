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
const weather = z.object({
  temperature_2m: z.number().min(-60).max(65),
  rain: z.number().nonnegative(),
  weather_code: z.int().min(0).max(99),
  is_day: z.union([z.literal(0), z.literal(1)]),
});
type Conditions = z.infer<typeof weather>;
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
  try {
    const [latitude, longitude] = centres[city];
    const url = new URL("https://api.open-meteo.com/v1/forecast");
    url.searchParams.set("latitude", String(latitude));
    url.searchParams.set("longitude", String(longitude));
    url.searchParams.set("current", "temperature_2m,rain,weather_code,is_day");
    const res = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return;
    const data = weather.parse((await res.json()).current);
    await redis?.set(key, JSON.stringify(data), "EX", 900).catch(() => {});
    return data;
  } catch {
    return;
  }
}
export const wantsContext = (s: string) =>
  /\b(?:right now|weather|what should i (?:eat|try|have)|suggest (?:me )?a meal|abhi kya)\b|^suggest (?:me )?something[?!.]*$/.test(
    s,
  );
export async function localContext(city: City, now = new Date()) {
  const meal = mealNow(now);
  const conditions = await current(city);
  const code = conditions?.weather_code ?? 0;
  const rainy =
    conditions &&
    (conditions.rain > 0 ||
      (code >= 51 && code <= 67) ||
      (code >= 80 && code <= 82) ||
      code >= 95);
  const feeling = rainy
    ? "rainy"
    : conditions && conditions.temperature_2m <= 20
      ? "cool"
      : conditions && conditions.temperature_2m >= 30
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
        " (Open-Meteo)"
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
