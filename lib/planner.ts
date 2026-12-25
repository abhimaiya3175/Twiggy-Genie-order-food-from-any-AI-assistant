import { generateText, tool } from "ai";
import { google } from "@ai-sdk/google";
import { z } from "zod";
import { filters, norm, type Filters, type Rules } from "./schema";
import { exclusions, merge } from "./policy";
import { rate, check, pool } from "./db";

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
export function quantity(s: string) {
  const n =
    s.match(
      /\b(?:make (?:that|it)|for|order|add|get me|set to) (\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/,
    )?.[1] ??
    s.match(/^(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/)?.[1];
  return n ? Number(n) || quantities.indexOf(n) : undefined;
}
export function constraints(s: string): Rules {
  const r: Rules = {};
  const cap = s
    .replace(/(\d),(?=\d{3})/g, "$1")
    .match(
      /(under|below|less than|up to|at most|within|budget(?: of)?|max(?:imum)?)\s*(?:₹|rs\.?|inr)?\s*(\d+)\b(?!\s*min)/,
    );
  if (cap)
    r.max_total =
      Number(cap[2]) - Number(["under", "below", "less than"].includes(cap[1]));
  const eta = s.match(/(\d+)\s*min/);
  if (eta) r.max_eta_minutes = Number(eta[1]);
  if (!cap && /₹|\brs\.?\s*\d|\bbudget|\bunder |\bbelow /.test(s))
    throw Error("UNPARSED_LIMIT");
  if (/\d+\.\d+|\bhours?\b/.test(s)) throw Error("UNPARSED_LIMIT");
  if (/\bjain\b/.test(s)) r.diet = "jain";
  else if (/\beggetarian\b/.test(s)) r.diet = "eggetarian";
  else if (/\b(veg|vegetarian)\b/.test(s.replace(/non[ -]?veg(etarian)?/g, "")))
    r.diet = "veg";
  if (/mild|light|not spicy|less spicy/.test(s)) r.max_spice = 2;
  else if (/spicy|teekha/.test(s)) r.min_spice = 4;
  const avoid: string[] = [];
  const allergen =
    /\b(tree[ _-]nuts?|nuts?|peanuts?|groundnuts?|almonds?|cashews?|walnuts?|gluten|dairy|milk|shellfish|shrimp|prawns?|soya?|eggs?)\b/g;
  const restricted = s.replace(
    /\b(no|without|avoid|exclude|allergic to|allergies?:?)\s+([^.,;]+)/g,
    (_, prefix: string, list: string) => {
      if (/^more than|^less than/.test(list)) return "";
      list = list.split(/\b(?:under|below|within|up to)\b/)[0];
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
    `insert into spend_days values((now() at time zone 'UTC')::date,$1)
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
  const s = norm(message);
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
        prompt: message,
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
  const venue = s.match(/\bfrom (.+?)(?:,|$)/)?.[1];
  const cuisine = [
    "Chinese",
    "South Indian",
    "North Indian",
    "Street Food",
    "Healthy",
    "Seafood",
    "Desserts",
  ].find((x) => s.includes(norm(x).replace(/s$/, "")));
  const terms = s
    .replace(/(?:no|without|allergic to|avoid) [^,]+/g, "")
    .match(
      /\b(?:[dr]\d{3,4}|paneer|aloo|biryani[s]?|butter|chicken|rice|mutton|prawns?|curry|egg|fried|dosa[s]?|masala|mysore|pizza|burger|chole|roll[s]?|paratha|dal|brownie|idli|fish|noodles|samosa|puri|salad|bhel|chocolate|chilli|cake|lassi|kathi|sandwich|kulfi|pasta|tikka)\b/g,
    );
  const query = venue || terms?.join(" ") || model?.filters.query;
  if (
    model?.action === "clarify" ||
    (!query &&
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
