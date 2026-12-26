import { z } from "zod";
import {
  basic,
  norm,
  preferencePatch,
  savedPreferences,
  type SavedPreferences,
} from "../../lib/schema";
import { exclusions } from "../../lib/policy";
import { fingerprint } from "../../lib/commerce";
import { check, Failure, pool } from "../../lib/db";
import { endpoint } from "../../packages/config";
import { wholeRupeeLimit } from "./planner";

// An internal agent action. Neither generated prose nor conversation history can request a write.
export const preferenceInput = z
  .strictObject({
    diet: basic.shape.diet,
    allergens: z
      .array(
        z.enum([
          "dairy",
          "egg",
          "peanut",
          "tree_nut",
          "gluten",
          "soy",
          "shellfish",
        ]),
      )
      .max(7),
    city: basic.shape.city,
    spicePreference: z.int().min(0).max(5),
    maxBudget: z.int().min(1).max(100000).nullable(),
    assistantTone: z.enum(["concise", "friendly", "foodie"]),
  })
  .partial()
  .refine((p) => Object.keys(p).length > 0);
type Change = z.infer<typeof preferenceInput>;
type Intent =
  | { kind: "show" | "reset" | "invalid" | "askBudget" }
  | { kind: "update"; fields: Change; allergyMode?: "add" | "remove" };
const dietNames: Record<string, Change["diet"]> = {
  veg: "veg",
  vegetarian: "veg",
  nonveg: "nonveg",
  nonvegetarian: "nonveg",
  vegan: "vegan",
  jain: "jain",
  eggetarian: "eggetarian",
};
const levels: Record<string, number> = {
  none: 0,
  mild: 2,
  medium: 3,
  hot: 4,
  spicy: 4,
  any: 5,
};

export function preferenceIntent(message: string): Intent | undefined {
  const s = norm(message)
    .replace(/’/g, "'")
    .replace(/^please /, "")
    .replace(/(?: please)?[.!?]*$/, "")
    .replace(/(\d),(?=\d{3}\b)/g, "$1");
  if (
    /\b(?:today|tonight|right now|just now|this time|for now|this (?:meal|order|dish)|only this once|temporarily)\b/.test(
      s,
    )
  )
    return;
  if (
    /^(?:(?:show|view|list|read|tell)(?: me)? |what (?:are|is) |what's )?(?:my )?(?:saved |default )?(?:preferences|settings|profile|allergies|allergens|diet|budget(?: limit)?|spice level|chatbot tone|assistant tone|city)$/.test(
      s,
    )
  )
    return { kind: "show" };
  if (
    /^reset (?:all )?(?:my )?(?:saved )?(?:preferences|settings)(?: to defaults?)?$/.test(
      s,
    )
  )
    return { kind: "reset" };
  const update = (fields: unknown, allergyMode?: "add" | "remove"): Intent => {
    const result = preferenceInput.safeParse(fields);
    return result.success
      ? { kind: "update", fields: result.data, allergyMode }
      : { kind: "invalid" };
  };
  if (
    /^(?:(?:raise|increase) (?:my )?(?:default )?budget(?: limit)?|make (?:my )?(?:default )?budget higher)$/.test(
      s,
    )
  )
    return { kind: "askBudget" };
  if (
    /^(?:clear|remove) (?:my )?(?:default |saved )?budget(?: limit| cap)?$/.test(
      s,
    )
  )
    return update({ maxBudget: null });
  if (/^reset (?:my )?(?:default )?budget(?: limit)?$/.test(s))
    return update({ maxBudget: 500 });
  if (
    /^clear (?:my )?(?:saved )?(?:allergens|allergies|allergen exclusions)$/.test(
      s,
    )
  )
    return update({ allergens: [] });
  const combined = s.match(
    /^(?:remember (?:that )?)?(?:i'm|i am) (vegetarian|veg|jain|vegan|eggetarian|non[ -]?veg(?:etarian)?),? (?:and )?(?:i'm |i am )?allergic to (.+)$/,
  );
  if (combined) {
    const allergy = preferenceIntent("i'm allergic to " + combined[2]);
    if (allergy?.kind !== "update") return { kind: "invalid" };
    return update(
      { ...allergy.fields, diet: dietNames[combined[1].replace(/[ -]/g, "")] },
      "add",
    );
  }
  const text = s
    .replace(/^remember (?:that )?/, "")
    .replace(
      /^(?:raise|increase) (?=(?:my )?(?:default |saved )?budget\b)/,
      "set ",
    )
    .replace(
      /^always keep it (?=under|below|within|less than|at most|up to|no more than)/,
      "my budget ",
    )
    .replace(/^(?:always )?(?:keep|cap|make) (?=my |default |saved )/, "set ")
    .replace(
      /^(?:set|change|update|save|switch) (?:my )?(?:default |saved )?/,
      "",
    )
    .replace(/^my (?:default |saved )?/, "")
    .replace(/^prefer /, "i prefer ");
  const diet = text.match(
    /^(?:i'm |i am |diet (?:is |to )?|i eat )(?:a )?(veg(?:etarian)?|non[ -]?veg(?:etarian)?|vegan|jain|eggetarian)$/,
  );
  if (diet && (text !== s || !s.startsWith("diet ")))
    return update({ diet: dietNames[diet[1].replace(/[ -]/g, "")] });
  const budget = text.match(
    /^(?:max(?:imum)? )?budget(?: limit| cap)? (?:to |is |of )?(?:(under|below|less than|at|within|up to|at most|no more than)\s*)?(?:₹|rs\.?|inr)?\s*(\d+)(?: rupees)?$/,
  );
  if (budget && text !== s)
    return update({ maxBudget: wholeRupeeLimit(budget[2], budget[1]) });
  const city = text.match(
    /^(?:city (?:to |is |as )?|i live in |i'm based in )([a-z]+)$/,
  );
  if (city && (text !== s || !s.startsWith("city ")))
    return update({ city: city[1] });
  const spice = text.match(
    /^(?:spice(?: level| preference| limit)? (?:to |is )?|i prefer )(\d+|none|mild|medium|spicy|hot|any)(?:\/5| spice| food)?$/,
  );
  if (
    spice &&
    (text.startsWith("i prefer ")
      ? /^i prefer (?:mild|medium|hot|spicy|\d+\/5 spice)\b/.test(text)
      : text !== s)
  )
    return update({ spicePreference: levels[spice[1]] ?? Number(spice[1]) });
  const tone = text.match(
    /^(?:(?:assistant |chatbot |chat )?tone (?:to |is )?|be |keep it |use (?:a )?)(friendly|concise|foodie)(?: tone)?$/,
  );
  if (tone) return update({ assistantTone: tone[1] });
  const allergy = text.match(
    /^(?:i'm allergic to|i am allergic to|allergic to|(?:excluded )?(?:allergens|allergies)(?: are| to)?) (.+)$/,
  );
  const add =
    s.match(/^add (.+) to (?:my )?(?:saved )?(?:allergies|allergens)$/) ??
    s.match(/^remember (?:to )?(?:avoid|exclude|no) (.+)$/);
  const remove = s.match(
    /^remove (.+) from (?:my )?(?:saved )?(?:allergies|allergens)$/,
  );
  const list = (remove ?? add ?? allergy)?.[1];
  if (list) {
    try {
      const normalized = exclusions(
        list.split(/\s*(?:,\s*(?:and )?| and | & )\s*/),
      );
      return update({ allergens: normalized }, remove ? "remove" : "add");
    } catch {
      return { kind: "invalid" };
    }
  }
  if (
    (text !== s && /^(?:max(?:imum)? )?budget\b/.test(text)) ||
    /^(?:remember |(?:always )?(?:set|change|update|save|reset|clear|keep|cap|make) (?:my )?(?:default |saved )?(?:settings|preferences|allergies|allergens|budget|spice|city|diet|tone|assistant tone|chatbot tone)\b)/.test(
      s,
    )
  )
    return { kind: "invalid" };
}

export function changesFor(intent: Intent, current: SavedPreferences) {
  if (
    intent.kind === "show" ||
    intent.kind === "invalid" ||
    intent.kind === "askBudget"
  )
    return;
  const fields: Change =
    intent.kind === "reset"
      ? {
          diet:
            current.diet === "vegan" || current.diet === "jain"
              ? current.diet
              : "veg",
          maxBudget: 500,
          spicePreference: 5,
          assistantTone: "friendly",
        }
      : intent.kind === "update"
        ? intent.fields
        : {};
  const changes: Partial<Omit<SavedPreferences, "version">> = {};
  if (fields.diet) changes.diet = fields.diet;
  if (fields.city) changes.city = fields.city;
  if (fields.spicePreference !== undefined)
    changes.spice_limit = fields.spicePreference;
  if (fields.assistantTone) changes.tone = fields.assistantTone;
  if (fields.maxBudget !== undefined)
    changes.budget = fields.maxBudget ?? 100000;
  if (intent.kind === "update" && intent.fields.allergens) {
    const requested: string[] = intent.fields.allergens;
    changes.allergens =
      intent.allergyMode === "remove"
        ? current.allergens.filter((a) => !requested.includes(a))
        : intent.allergyMode === "add"
          ? exclusions([...current.allergens, ...requested])
          : requested;
  }
  return preferencePatch.parse({ expected_version: current.version, changes });
}

export function describe(p: SavedPreferences, fields?: object) {
  const labels = {
    diet:
      "Diet = " +
      {
        veg: "Veg",
        nonveg: "Non-veg",
        vegan: "Vegan",
        jain: "Jain",
        eggetarian: "Eggetarian",
      }[p.diet],
    allergens:
      "Excluded allergens = " +
      (p.allergens.map((a) => a.replace("_", " ")).join(", ") || "none"),
    city: "City = " + p.city,
    spice_limit: "Maximum spice = " + (p.spice_limit ?? 5) + "/5",
    budget:
      "Budget = " +
      (p.budget === 100000
        ? "no personal cap (₹1,00,000 app maximum)"
        : "₹" + p.budget.toLocaleString("en-IN")),
    tone: "Assistant tone = " + (p.tone ?? "friendly"),
  };
  return (
    (fields ? "Updated your saved settings. " : "Your saved settings. ") +
    Object.entries(labels)
      .filter(([k]) => !fields || Object.hasOwn(fields, k))
      .map(([, v]) => v)
      .join(" · ") +
    "."
  );
}

export async function update_user_preferences(
  input: z.input<typeof preferencePatch>,
  delegate: { id: string; token: string },
  signal: AbortSignal,
) {
  const patch = preferencePatch.parse(input);
  const permit = fingerprint(["update_user_preferences", patch]);
  const result = await pool.query(
    "update identity.tokens set permit=$1 where id=$2 and expires>clock_timestamp()",
    [permit, delegate.id],
  );
  check(result.rowCount, "TURN_EXPIRED");
  const response = await fetch(new URL("/api/profile", endpoint("gateway")), {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + delegate.token,
    },
    body: JSON.stringify(patch),
    redirect: "error",
    signal,
  });
  const body = await response.json();
  if (!response.ok)
    throw new Failure(body.code ?? "SERVICE_UNAVAILABLE", response.status);
  return savedPreferences.parse(body.data);
}
