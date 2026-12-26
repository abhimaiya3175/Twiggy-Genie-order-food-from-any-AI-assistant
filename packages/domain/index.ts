import {
  type Dish,
  type Profile,
  type Rules,
  type Filters,
  canonical,
  norm,
  restaurantSchema,
} from "../../lib/schema";
import { check, type DB } from "../../lib/db";
import type { z } from "zod";
export function distance(a: number, b: number, c: number, d: number) {
  const rad = Math.PI / 180;
  return (
    12742 *
    Math.asin(
      Math.sqrt(
        Math.min(
          1,
          Math.sin(((a - c) * rad) / 2) ** 2 +
            Math.cos(a * rad) *
              Math.cos(c * rad) *
              Math.sin(((b - d) * rad) / 2) ** 2,
        ),
      ),
    )
  );
}
export function exclusions(list: string[]) {
  const aliases: Record<string, string> = {
    milk: "dairy",
    soya: "soy",
    groundnut: "peanut",
    prawn: "shellfish",
    shrimp: "shellfish",
    cashew: "tree_nut",
    almond: "tree_nut",
    walnut: "tree_nut",
  };
  return [
    ...new Set(
      list.flatMap((s) => {
        const k = norm(s).replace(/[ -]/g, "_").replace(/s$/, "");
        if (k === "nut") return ["peanut", "tree_nut"];
        const v = Object.hasOwn(aliases, k) ? aliases[k] : k;
        check(
          [
            "dairy",
            "soy",
            "egg",
            "peanut",
            "tree_nut",
            "shellfish",
            "gluten",
          ].includes(v),
          "UNKNOWN_ALLERGEN",
          422,
        );
        return [v];
      }),
    ),
  ].sort();
}
export function merge(a: Rules, b: Rules = {}): Rules {
  check(
    !([a.diet, b.diet].includes("vegan") && [a.diet, b.diet].includes("jain")),
    "DIET",
  );
  const diets = ["vegan", "jain", "veg", "eggetarian", "nonveg"] as const;
  const r = {
    diet: diets.find((x) => x === a.diet || x === b.diet),
    exclude_allergens: exclusions([
      ...(a.exclude_allergens || []),
      ...(b.exclude_allergens || []),
    ]),
    max_total: Math.min(a.max_total ?? 100000, b.max_total ?? 100000),
    max_eta_minutes: Math.min(
      a.max_eta_minutes ?? 10000,
      b.max_eta_minutes ?? 10000,
    ),
    min_spice: Math.max(a.min_spice ?? 0, b.min_spice ?? 0),
    max_spice: Math.min(a.max_spice ?? 5, b.max_spice ?? 5),
  };
  check(r.min_spice <= r.max_spice, "SPICE_CONFLICT", 422);
  return r;
}
export function issue(d: Dish, r: Rules) {
  if (d.allergens.some((a) => r.exclude_allergens?.includes(a)))
    return "ALLERGEN";
  if (
    (r.diet === "vegan" &&
      (d.vegan_verified !== true ||
        d.veg_type !== "veg" ||
        d.allergens.some((a) => ["egg", "dairy", "shellfish"].includes(a)))) ||
    (r.diet === "jain" && (!d.jain_friendly || d.veg_type !== "veg")) ||
    (r.diet === "veg" && d.veg_type !== "veg") ||
    (r.diet === "eggetarian" && d.veg_type === "nonveg")
  )
    return "DIET";
  if (d.eta_minutes > (r.max_eta_minutes ?? Infinity)) return "ETA";
  if (d.spice_level < (r.min_spice ?? 0) || d.spice_level > (r.max_spice ?? 5))
    return "SPICE";
}
export type Venue = z.infer<typeof restaurantSchema>;
export async function catalog(
  db: DB,
  p: Profile,
  restaurant?: string,
  ids?: string[],
  eligibility?: { rules: Rules; quantity: number },
) {
  // Keep cart reads unfiltered so checkout can report stale and invalid lines.
  const filter = eligibility
    ? `and (r.info->>'is_open')::boolean
    and (d.info->>'price')::int * $4::int <= $5::int
    and not ((d.info->'allergens')::jsonb ?| $6::text[])
    and case $7::text
      when 'vegan' then d.info->>'veg_type'='veg' and d.info->>'vegan_verified'='true'
      when 'jain' then d.info->>'veg_type'='veg' and (d.info->>'jain_friendly')::boolean
      when 'veg' then d.info->>'veg_type'='veg'
      when 'eggetarian' then d.info->>'veg_type'<>'nonveg'
      else true end`
    : "";
  const { rows } = await db.query(
    `select r.info as r,d.info as d,r.xmin::text rv,d.xmin::text dv from catalogue.restaurants r join catalogue.dishes d on r.id=d.rid
where r.info->>'city'=$1 and ($2::text is null or r.id=$2) and ($3::text[] is null or d.id=any($3)) ${filter} order by r.id,d.id ${ids ? "for share of r,d" : ""}`,
    [
      p.city,
      restaurant,
      ids,
      ...(eligibility
        ? [
            eligibility.quantity,
            eligibility.rules.max_total,
            eligibility.rules.exclude_allergens,
            eligibility.rules.diet,
          ]
        : []),
    ],
  );
  return rows.map(
    ({ r, d, rv, dv }: { r: Venue; d: Dish; rv: string; dv: string }) => ({
      revision: [rv, dv],
      r,
      d: {
        ...d,
        eta_minutes:
          d.prep_minutes +
          Math.ceil((distance(p.lat, p.lng, r.lat, r.lng) * 60) / 25),
      },
    }),
  );
}
const words = (s: string) =>
  norm(s)
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((t) =>
      t.replace(
        /(biryani|dosa|roll|burger|pizza|cake|idli|vada|paratha|prawn|samosa|salad|egg)s$/,
        "$1",
      ),
    );
export async function search(
  db: DB,
  p: Profile,
  current: Rules,
  f: Filters,
  restaurant?: string,
  ranks = new Map<string, number>(),
) {
  check(!f.city || canonical(f.city) === p.city, "CITY_MISMATCH", 422);
  check((f.min_price ?? 0) <= (f.max_price ?? Infinity), "PRICE_RANGE", 422);
  const rules = merge(
    merge(
      { diet: p.diet, max_total: p.budget, exclude_allergens: p.allergens },
      current,
    ),
    merge(f, f.veg ? { diet: "veg" } : {}),
  );
  const rows = await catalog(
    db,
    p,
    restaurant,
    undefined,
    restaurant ? undefined : { rules, quantity: f.quantity ?? 1 },
  );
  const matches = rows
    .filter(({ d, r }) => {
      const tokens = words([d.dish_id, r.restaurant_id, d.name].join(" "));
      return (
        (restaurant || r.is_open) &&
        (!f.restaurant ||
          [norm(r.name), norm(r.restaurant_id)].includes(norm(f.restaurant))) &&
        !issue(d, rules) &&
        d.spice_level <= (p.spice_limit ?? 5) &&
        d.price * (f.quantity ?? 1) <= rules.max_total! &&
        d.price >= (f.min_price ?? 0) &&
        d.price <= (f.max_price ?? Infinity) &&
        d.rating >= (f.min_dish_rating ?? 0) &&
        r.rating >= (f.min_rating ?? 0) &&
        (!f.cuisine || norm(f.cuisine) === norm(r.cuisine)) &&
        (words(f.query || "").every((t) => tokens.includes(t)) ||
          (!f.restaurant && norm(f.query || "") === norm(r.name)))
      );
    })
    .sort(
      (a, b) =>
        (ranks.get(b.d.dish_id) ?? 0) - (ranks.get(a.d.dish_id) ?? 0) ||
        b.d.rating - a.d.rating ||
        b.r.rating - a.r.rating ||
        a.d.eta_minutes - b.d.eta_minutes ||
        a.d.price - b.d.price ||
        a.d.dish_id.localeCompare(b.d.dish_id),
    );
  const start = f.offset ?? 0,
    end = start + (f.limit ?? (restaurant ? 25 : 10));
  const page = (n: number) => ({
    next_offset: n > end ? end : null,
    reason: n <= start ? "No eligible matches" : null,
  });
  if (restaurant) {
    check(rows.length, "NOT_FOUND", 404);
    return {
      restaurant: rows[0].r,
      dishes: matches.slice(start, end).map((x) => x.d),
      orderable: rows[0].r.is_open,
      ...page(matches.length),
    };
  }
  const groups = new Map<string, Venue & { matches: Dish[] }>();
  for (const { r, d } of matches) {
    const group = groups.get(r.restaurant_id) ?? {
      ...r,
      matches: [] as Dish[],
    };
    if (group.matches.length < 3) group.matches.push(d);
    groups.set(r.restaurant_id, group);
  }
  return {
    restaurants: [...groups.values()].slice(start, end),
    ...page(groups.size),
  };
}
