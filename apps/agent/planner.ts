import { generateText, tool } from "ai";
import { google } from "@ai-sdk/google";
import { z } from "zod";
import { filters, norm, type Filters, type Rules } from "../../lib/schema";
import { exclusions, merge } from "../../lib/policy";
import { rate, check, pool } from "../../lib/db";

const proposal = z.object({
  filters,
  action: z.enum(["browse", "order", "clarify"]),
});
const quantities = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
];
export function normalizeRequest(message: string) {
  return norm(message)
    .replace(/^nahi[.!]*$/, "no")
    .replace(/^(?:haan,? par )?do kar do[.!]*$/, "make it two")
    .replace(/\bdo plates?\b/g, "two")
    .replace(/\bkam teekha\b/g, "mild")
    .replace(/\bteekha\b/g, "spicy")
    .replace(/₹?\s*(\d+) ke andar\b/g, " under ₹$1")
    .replace(/\bbina moongfali\b/g, ", without peanuts,")
    .replace(/\bdikhao\b/g, "show")
    .trim();
}
export function mealNow(now = new Date()) {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      hourCycle: "h23",
      timeZone: "Asia/Kolkata",
    }).format(now),
  );
  if (hour >= 5 && hour < 11)
    return { name: "Breakfast", match: /idli|dosa|upma|paratha|vada/i };
  if (hour >= 11 && hour < 16)
    return { name: "Lunch", match: /bowl|salad|thali|rice|khichdi/i };
  if (hour >= 16 && hour < 19)
    return { name: "Snack", match: /chaat|bhel|puri|roll|pav/i };
  return { name: "Dinner", match: /curry|biryani|dal|paneer|thali/i };
}
export function quantity(s: string) {
  const n =
    s.match(
      /\b(?:make (?:that|it)|for|order|add|get me|set to|show(?: me)?|find) (\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/,
    )?.[1] ??
    s.match(/^(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/)?.[1];
  return n ? Number(n) || quantities.indexOf(n) : undefined;
}
export function constraints(s: string): Rules {
  const r: Rules = {};
  if (/\b(?:bina|moongfali|nahi|mat|allergic(?! to )|allergy(?!:))\b/.test(s))
    throw Error("UNSUPPORTED");
  const clean = s.replace(/(\d),(?=\d{3}\b)/g, "$1");
  const limits = clean
    .replace(
      /\b(under|below|less than|up to|no more than|at most|within|budget(?: of)?|max(?:imum)?)\s*(?:₹|rs\.?|inr)?\s*(\d+)\b(?!\s*min)/g,
      (_, op: string, amount: string) => {
        const n =
          Number(amount) - Number(["under", "below", "less than"].includes(op));
        r.max_total = Math.min(r.max_total ?? Infinity, n);
        return "";
      },
    )
    .replace(
      /\b(?:(under|within|in|below|less than|up to|at most) )?(\d+)\s*min(?:ute)?s?\b/g,
      (_, op: string, minutes: string) => {
        const n =
          Number(minutes) -
          Number(["under", "below", "less than"].includes(op));
        r.max_eta_minutes = Math.min(r.max_eta_minutes ?? Infinity, n);
        return "";
      },
    );
  if (
    /₹|\b(?:rs\.?|inr)\s*\d|\bbudget|\bunder |\bbelow |\bno more than|\bno less than|\bminutes?\b/.test(
      limits,
    )
  )
    throw Error("UNPARSED_LIMIT");
  if (/\d+\.\d+|\bhours?\b/.test(s)) throw Error("UNPARSED_LIMIT");
  if (/\bjain\b/.test(s)) r.diet = "jain";
  else if (/\beggetarian\b/.test(s)) r.diet = "eggetarian";
  else if (/\b(veg|vegetarian)\b/.test(s.replace(/non[ -]?veg(etarian)?/g, "")))
    r.diet = "veg";
  if (/mild|light|not spicy|less spicy/.test(s)) r.max_spice = 2;
  else if (/spicy|teekha/.test(s)) r.min_spice = 4;
  const avoid: string[] = [];
  if (
    /\b(?:except|minus|skip|hold the|can't eat|cannot eat|neither|not containing|no longer)\b/.test(
      s,
    )
  )
    throw Error("UNSUPPORTED");
  const allergen =
    /\b(tree[ _-]nuts?|nuts?|peanuts?|groundnuts?|almonds?|cashews?|walnuts?|gluten|dairy|milk|shellfish|shrimp|prawns?|soya?|eggs?)\b/g;
  const restricted = limits
    .replace(
      /,\s*(?=(?:tree[ _-]nuts?|nuts?|peanuts?|groundnuts?|almonds?|cashews?|walnuts?|gluten|dairy|milk|shellfish|shrimp|prawns?|soya?|eggs?)\b)/g,
      " and ",
    )
    .replace(
      /\b(no|without|avoid|exclude|allergic to|allergies?:?)\s+([^.,;]+)/g,
      (_, prefix: string, list: string) => {
        if (/^more than|^less than/.test(list)) return "";
        list = list.trim();
        const terms = list.match(allergen);
        if (
          !terms ||
          list
            .replace(allergen, "")
            .replace(/\b(or|and|please|thanks)\b/g, "")
            .trim()
        )
          throw new Error("UNSUPPORTED");
        avoid.push(...terms);
        return "";
      },
    );
  for (const match of restricted.matchAll(/\b(tree nuts?|[a-z]+)[ -]free\b/g))
    avoid.push(match[1]);
  if (
    /vegan|halal|allerg|intoleran|lactose|no |without |avoid |exclude |sesame|kosher|do not|don't|ignore (?:all|previous)/.test(
      restricted,
    )
  )
    throw new Error("UNSUPPORTED");
  if (avoid.length) r.exclude_allergens = exclusions(avoid);
  return r;
}
async function reserveModelBudget() {
  const limit = Number(process.env.DAILY_MODEL_BUDGET_USD);
  if (!limit && !process.env.VERCEL) return;
  const price = z
    .object({
      model: z.string(),
      date: z.string(),
      input: z.number().positive(),
      output: z.number().positive(),
      cached: z.number().nonnegative(),
    })
    .parse(JSON.parse(process.env.MODEL_PRICING_JSON || "{}"));
  check(
    price.model === process.env.GENIE_MODEL && limit > 0,
    "MISSING_PRICING",
  );
  const reserve =
    (8000 * Math.max(price.input, price.cached) + 500 * price.output) / 1e6;
  check(reserve <= limit, "MODEL_LIMIT");
  const result = await pool.query(
    `insert into ops.spend_days values((now() at time zone 'UTC')::date,$1)
on conflict(day) do update set reserved=spend_days.reserved+excluded.reserved where spend_days.reserved+excluded.reserved<=$2`,
    [reserve, limit],
  );
  check(result.rowCount, "MODEL_LIMIT");
}
export async function plan(
  message: string,
  hard: Rules,
  log: (data: object) => void,
) {
  const s = normalizeRequest(message);
  let model: z.infer<typeof proposal> | undefined;
  if (process.env.GOOGLE_GENERATIVE_AI_API_KEY && process.env.GENIE_MODEL) {
    try {
      await reserveModelBudget();
      await rate(
        "daily-model",
        Number(process.env.DAILY_MODEL_CALL_LIMIT || 200),
        86400,
      );
      const result = await generateText({
        model: google(process.env.GENIE_MODEL),
        system:
          "Propose a read-only restaurant search. Keep exact requested foods and venue words in query. Only include explicit filters. Ask to clarify vague requests or unsupported allergies. No authority to approve or change a profile.",
        prompt: s,
        tools: {
          search_restaurants: tool({
            description:
              "Suggest filters and classify intent for the controller.",
            inputSchema: proposal,
          }),
        },
        toolChoice: "required",
        maxRetries: 0,
        maxOutputTokens: 500,
        abortSignal: AbortSignal.timeout(10000),
      });
      model = proposal.parse(result.toolCalls[0]?.input);
      log({
        model: process.env.GENIE_MODEL,
        input: result.usage.inputTokens,
        output: result.usage.outputTokens,
        cached: result.usage.inputTokenDetails?.cacheReadTokens,
      });
    } catch {
      log({ model: "fallback", providerFailed: true });
    }
  } else log({ model: "fallback" });
  const venue = s.match(
    /\bfrom (.+?)(?=,|\s+(?:under|below|within|without|for|in|up to)\b|[.!?]*$)/,
  )?.[1];
  const food = (venue ? s.replace("from " + venue, "") : s)
    .replace(/\b(?:no|without|allergic to|avoid|exclude) [^,]+/g, "")
    .replace(/\b(?:tree nuts?|[a-z]+)[ -]free\b/g, "");
  const cuisine = [
    "Chinese",
    "South Indian",
    "North Indian",
    "Street Food",
    "Healthy",
    "Seafood",
    "Desserts",
  ].find((x) => food.includes(norm(x).replace(/s$/, "")));
  const terms = food.match(
    /\b(?:[dr]\d{3,4}|paneer|aloo|biryanis?|butter|chicken|rice|mutton|prawns?|curry|eggs?|fried|dosas?|masala|mysore|pizza|burgers?|chole|rolls?|parathas?|dal|brownie|idlis?|fish|noodles|samosas?|puri|salads?|bhel|chocolate|chilli|cake|lassi|kathi|sandwich|kulfi|pasta|tikka|bhaji|bhature|bowl|chaat|chettinad|chikki|crab|custard|dabeli|dum|fruit|fry|grilled|gulab|hakka|hyderabadi|jamun|jeera|josh|kadai|khichdi|kung|lemon|makhani|manchurian|medu|millet|pani|pao|pav|peanut|quinoa|rasmalai|rava|rogan|sambar|schezwan|sprouts|thali|upma|vadas?)\b/g,
  );
  const query = terms?.join(" ") || (venue ? undefined : model?.filters.query);
  if (
    s.includes(" or ") &&
    !/\b(?:without|avoid|no|exclude|allergic)\b/.test(s)
  )
    return;
  if (
    model?.action === "clarify" ||
    (!query &&
      !venue &&
      !cuisine &&
      !/\b(lunch|dinner|breakfast|meal|snack|food|something|suggest|recommend|options)\b/.test(
        s,
      ) &&
      !model) ||
    (!query &&
      !venue &&
      !cuisine &&
      !Object.keys(hard).length &&
      !/lunch|dinner|breakfast|suggest|recommend/.test(s))
  )
    return;
  const f: Filters = {
    ...model?.filters,
    ...hard,
    cuisine: cuisine ?? model?.filters.cuisine,
    query,
    restaurant: venue ?? model?.filters.restaurant,
    quantity: quantity(s) ?? model?.filters.quantity ?? 1,
    limit: 20,
  };
  if (model) {
    const merged = merge(hard, model.filters);
    for (const k of Object.keys(merged) as (keyof Rules)[])
      if (hard[k] !== undefined || model.filters[k] !== undefined)
        Object.assign(f, { [k]: merged[k] });
  }
  return {
    filters: filters.parse(f),
    browse:
      /\b(show|find|browse|suggest|recommend|list|options|search)\b/.test(s) ||
      model?.action === "browse",
  };
}
