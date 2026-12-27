import { norm, type Dish, type Result } from "../../lib/schema";
import { quantity } from "./planner";

const allItems =
  /^(?:everything|all|all of them|all (?:the |my )?(?:items|dishes|cart items))$/;

export function cartRemoval(message: string, removalVersion?: number) {
  const text = message
    .replace(/[.!?]+$/, "")
    .replace(/^(?:(?:can|could|would) you|i want to) /, "")
    .trim();
  if (removalVersion !== undefined && allItems.test(text))
    return { action: "clear" as const, expectedVersion: removalVersion };
  const command = text.match(/^(remove|delete|clear|empty)(?: (.*))?$/);
  if (!command) return;
  const [, verb, object = ""] = command;
  if (/^(?:my |the )?(?:entire |whole )?cart$/.test(object))
    return { action: "clear" as const };
  const target = object
    .replace(/ (?:from|in) (?:my |the )?cart$/, "")
    .replace(/^the /, "");
  if (allItems.test(target)) return { action: "clear" as const };
  if (verb === "remove" || verb === "delete")
    return { action: "remove" as const, target };
}

export function removalDish(dishes: Dish[], target: string) {
  if (/^(?:it|that|this|dish|item)$/.test(target))
    return dishes.length === 1 ? dishes[0] : undefined;
  const ordinal = target.match(
    /^(first|second|third|1st|2nd|3rd|last)(?: one| item| dish)?$/,
  )?.[1];
  if (ordinal === "last") return dishes.at(-1);
  if (ordinal) {
    const positions = ["first", "second", "third", "1st", "2nd", "3rd"];
    return dishes[positions.indexOf(ordinal) % 3];
  }

  const exact = dishes.filter(
    (d) => norm(d.dish_id) === target || norm(d.name) === target,
  );
  if (exact.length) return exact.length === 1 ? exact[0] : undefined;
  // Never drop a size qualifier or guess between similar cart lines.
  if (!target || target.includes("(")) return;
  const phrase = " " + key(target) + " ";
  const matches = dishes.filter((d) =>
    (" " + key(d.name) + " ").includes(phrase),
  );
  return matches.length === 1 ? matches[0] : undefined;
}

// Only explicit lists of named dishes qualify. A partial match never creates a partial order.
export function itemList(message: string) {
  const body = message.match(
    /^(?:please )?(?:add|order|get me) (.+?)(?: to (?:my |the )?cart)?[.!]*$/,
  )?.[1];
  if (!body || !/(?:,| & | and | plus )/.test(body)) return;
  const parts = body.split(/\s*(?:, *(?:and )?| & | and | plus )\s*/);
  if (
    parts.length > 20 ||
    parts.some((part) =>
      /^(?:no|without|exclude|avoid|under|within|below|in|for|bina|allergic)\b/.test(
        part,
      ),
    )
  )
    return;
  return parts.map((part) => {
    const count = quantity(part) ?? 1;
    const name = part.replace(
      /^(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|a|an) (?:plates? of |servings? of )?/,
      "",
    );
    return { name, count };
  });
}

type Requested = NonNullable<ReturnType<typeof itemList>>;
const key = (s: string) =>
  norm(s)
    .replace(/\s*\([^)]*\)$/, "")
    .replace(/\b(dosa|vada|idli|roll|burger|pizza|paratha|samosa)s$/, "$1");
function pick(dishes: Dish[], name: string) {
  if (name.includes("(")) return dishes.find((d) => norm(d.name) === name);
  const candidates = dishes.filter(
    (d) => key(d.name) === key(name) || norm(d.dish_id) === name,
  );
  return (
    candidates.find((d) => norm(d.name) === name || norm(d.dish_id) === name) ??
    candidates.find((d) => /\(regular\)$/i.test(d.name)) ??
    (candidates.length === 1 ? candidates[0] : undefined)
  );
}

export async function resolveItems(
  requested: Requested,
  restaurant: string | undefined,
  menu: Dish[] | undefined,
  lookup: (query: string) => Promise<Result<"search_restaurants">>,
) {
  const match = (dishes: Dish[]) => {
    const items = [];
    for (const { name, count } of requested) {
      const d = pick(dishes, name);
      if (!d) return;
      items.push({ dish_id: d.dish_id, quantity: count });
    }
    return items;
  };
  if (menu && restaurant) {
    const selected = match(menu.filter((d) => d.restaurant_id === restaurant));
    if (selected) return selected;
  }
  // Keep within the six-call turn limit (view, up to three searches, add, preview).
  const queries = [...new Set(requested.map((r) => r.name))];
  if (queries.length > 3 || queries.some((q) => !q || q.length > 100)) return;
  const venues = new Map<string, Map<string, Dish>>();
  for (const query of queries) {
    const result = await lookup(query);
    for (const v of result.restaurants) {
      if (!v.is_open || (restaurant && v.restaurant_id !== restaurant))
        continue;
      const dishes = venues.get(v.restaurant_id) ?? new Map<string, Dish>();
      for (const d of v.matches) dishes.set(d.dish_id, d);
      venues.set(v.restaurant_id, dishes);
    }
  }
  for (const venue of venues.values()) {
    const selected = match([...venue.values()]);
    if (selected) return selected;
  }
}
