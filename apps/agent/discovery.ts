import {
  canonical,
  norm,
  type Dish,
  type Result,
  type Rules,
  type Filters,
} from "../../lib/schema";
import { merge } from "../../lib/policy";
import { dishTerms, quantity } from "./planner";
import { hinglishPicks } from "./hinglish";

type Cart = Result<"view_cart">;
type Venue = Result<"search_restaurants">["restaurants"][number];
export type Focus = {
  restaurant?: string;
  name?: string;
  names?: Record<string, string>;
  dishes: Dish[];
  constraints?: Rules;
  servings?: number;
};

export function focusOn(
  dishes: Dish[],
  names: Record<string, string>,
  constraints?: Rules,
  servings = 1,
): Focus {
  const ids = new Set(dishes.map((d) => d.restaurant_id));
  const restaurant = ids.size === 1 ? dishes[0].restaurant_id : undefined;
  return {
    restaurant,
    name: restaurant ? names[restaurant] : undefined,
    names: Object.fromEntries([...ids].map((id) => [id, names[id]])),
    dishes,
    constraints,
    servings,
  };
}

export function present(
  items: Dish[],
  tone: NonNullable<Cart["preferences"]>["tone"],
  heading: string,
) {
  const first = items[0];
  if (tone === "concise") return heading + ".";
  if (tone === "foodie")
    return (
      heading +
      ". My pick is " +
      first.name +
      " at ₹" +
      first.price +
      " per serving, with spice " +
      first.spice_level +
      "/5 and a " +
      first.eta_minutes +
      " min ETA."
    );
  return heading + ". Which one would you like?";
}

// Preserve only explicitly supplied restrictions, without the domain's internal unlimited sentinels.
export function combine(a: Rules = {}, b: Rules) {
  const both = merge(a, b);
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return Object.fromEntries(
    Object.entries(both).filter(([k]) => keys.has(k)),
  ) as Rules;
}
type Browse = {
  search: (filters: Filters) => Promise<Result<"search_restaurants">>;
  menu: (
    restaurant_id: string,
    filters: Filters,
  ) => Promise<Result<"get_menu">>;
  show: (
    dishes: Dish[],
    names: Record<string, string>,
    constraints: Rules,
    servings: number,
    replace?: string,
  ) => void;
};

export async function discover(
  s: string,
  c: Cart,
  previous: Focus | undefined,
  hard: Rules,
  tools: Browse,
  hi = false,
) {
  const compare =
    /\b(compare|difference between|versus|vs|which (?:one |is )?(?:is )?(?:better|cheaper|faster|spicier|less spicy|milder))\b/.test(
      s,
    );
  const cheaper =
    !compare && /\b(?:cheaper|less expensive|lower priced)\b/.test(s);
  const same =
    /\b(?:their|its|there|that (?:restaurant|place|hotel)|same (?:restaurant|place|hotel)|they (?:have|serve|offer))\b/.test(
      s,
    );
  const wantsMenu =
    /\b(?:menu|dishes|serve|offers?|recommendations?|recommend|suggest|show|available|what|popular|best|specials?)\b/.test(
      s,
    );
  const named = s
    .match(/\b(?:r\d{3}|[a-z]+ [a-z]+ \d{1,3})\b/g)
    ?.find(
      (x) =>
        !/\b(?:under|within|below|to|for|budget|in|order|show|add|at|of|max|me)\b/.test(
          x,
        ),
    );
  const explicitMenu =
    /\bmenus?\b/.test(s) || (!!named && s.replace(/[.!?]+$/, "") === named);
  if (
    !compare &&
    !cheaper &&
    !explicitMenu &&
    !(wantsMenu && (named || same)) &&
    !/\bcuisines?\b/.test(s)
  )
    return;
  const cities = new Set(
    (
      s.match(
        /\b(?:bengaluru|bangalore|mumbai|delhi|hyderabad|chennai|pune)\b/g,
      ) ?? []
    ).map(canonical),
  );
  if ([...cities].some((city) => city !== c.preferences?.city))
    return hi
      ? "Delivery ke liye " + c.city + " automatically detect hua hai."
      : "Your delivery city is detected automatically. I can show restaurants in " +
          c.city +
          ".";
  const reference =
    previous ??
    (c.items.length
      ? focusOn(
          c.items.map((i) => i.dish),
          { [c.restaurant_id!]: c.restaurant_name! },
          c.constraints,
          c.items.length === 1 ? c.items[0].quantity : 1,
        )
      : undefined);
  const follow =
    !named && (same || cheaper || explicitMenu || (compare && !dishTerms(s)));
  const line =
    cheaper &&
    c.items.length === 1 &&
    c.items[0].dish.dish_id === reference?.dishes[0].dish_id
      ? c.items[0]
      : undefined;
  const common = follow ? combine(reference?.constraints, hard) : hard;
  const rules = line
    ? combine(common, {
        min_spice: line.min_spice ?? 0,
        max_spice: line.max_spice ?? 5,
      })
    : common;
  const servings =
    quantity(s) ??
    line?.quantity ??
    (follow ? reference?.servings : undefined) ??
    1;
  const remaining = Math.min(c.budget, rules.max_total ?? c.budget) - c.total;
  const filters: Filters = { ...rules, quantity: servings, limit: 25 };
  const names: Record<string, string> = {};
  const eligible = (d: Dish) => d.price * servings <= remaining;
  const remember = (v: Pick<Venue, "restaurant_id" | "name">) => {
    names[v.restaurant_id] = v.name;
  };
  const tone = c.preferences?.tone;
  if (compare) {
    const parts = s
      .split(/\b(?:and|or|versus|vs|with|to)\b/)
      .map((part) => dishTerms(part)?.join(" "))
      .filter((q): q is string => !!q);
    const pair: Dish[] = [];
    if (parts.length === 2) {
      for (const query of parts) {
        const found = await tools.search({
          ...filters,
          query,
          restaurant: c.restaurant_id ?? undefined,
        });
        found.restaurants.forEach(remember);
        const d = found.restaurants.flatMap((v) => v.matches).find(eligible);
        if (d) pair.push(d);
      }
    } else if (!parts.length && reference && reference.dishes.length >= 2) {
      for (const d of reference.dishes.slice(0, 2)) {
        const found = await tools.search({ ...filters, query: d.dish_id });
        found.restaurants.forEach(remember);
        const match = found.restaurants
          .flatMap((v) => v.matches)
          .find(eligible);
        if (match) pair.push(match);
      }
    }
    if (pair.length !== 2 || pair[0].dish_id === pair[1].dish_id)
      return hi
        ? "Kaunsi do available dishes compare karun?"
        : "I need two available matches within your preferences. Which two dishes should I compare?";
    // A bare "A vs B" asks for a comparison, without selecting either dish.
    const undecided =
      /\b(?:vs|versus)\b/.test(s) &&
      !/\b(?:compare|show|recommend|which)\b/.test(s);
    if (!undecided) tools.show(pair, names, rules, servings);
    const [a, b] = pair;
    if (hi)
      return (
        pair
          .map(
            (d) =>
              d.name +
              " ₹" +
              d.price +
              ", " +
              d.eta_minutes +
              " min, spice " +
              d.spice_level +
              "/5",
          )
          .join(". ") + ". Kaunsi pasand hai?"
      );
    const heat = /\b(?:less spicy|milder|spicier)\b/.test(s)
      ? a.spice_level === b.spice_level
        ? "Both have the same spice level. "
        : (a.spice_level < b.spice_level ? a : b).name + " is milder. "
      : "";
    const price =
      a.price === b.price
        ? "Both cost ₹" + a.price
        : (a.price < b.price ? a : b).name +
          " costs ₹" +
          Math.abs(a.price - b.price) +
          " less";
    return (
      heat +
      price +
      " per serving. " +
      pair
        .map(
          (d) =>
            d.name +
            " takes " +
            d.eta_minutes +
            " min with spice " +
            d.spice_level +
            "/5",
        )
        .join(", while ") +
      "." +
      (undecided ? " Which dish would you like to explore?" : "")
    );
  }
  let id = follow ? reference?.restaurant : undefined;
  if (named) {
    const venues = await tools.search({ ...filters, restaurant: named });
    id = venues.restaurants[0]?.restaurant_id;
    if (!id && (c.preferences?.diet === "vegan" || hard.diet === "vegan"))
      return hi
        ? "Yahan koi verified vegan dish nahi mili."
        : "No verified vegan dishes match this restaurant.";
    if (!id && hi)
      return "Yahan aapki preferences se koi match nahi mila. Dusra restaurant dekhein?";
    if (!id)
      return (
        "I can’t find an eligible match at " +
        named +
        " in your city. Would you like a different restaurant?"
      );
  }
  if (!id && (same || (follow && reference?.dishes.length)))
    return hi
      ? "Kis restaurant ka menu dikhaun?"
      : "Which restaurant do you mean? Tell me its name.";
  if (!id) {
    if (cheaper)
      return hi
        ? "Kis dish se sasta chahiye?"
        : "Which dish should I compare prices with?";
    const venues = await tools.search(filters);
    const cuisines = [...new Set(venues.restaurants.map((r) => r.cuisine))];
    if (!cuisines.length)
      return hi
        ? "Aapki preferences se koi khula restaurant match nahi hua. Settings dekhein?"
        : "No open restaurants match your preferences. Would you like to check Settings?";
    if (/\bcuisines?\b/.test(s)) {
      const cuisine = cuisines.find((x) => s.includes(norm(x)));
      if (!cuisine && hi)
        return (
          "Ye cuisines available hain — " +
          cuisines.join(", ") +
          ". Kya try karenge?"
        );
      if (!cuisine)
        return (
          "Available cuisines include " +
          cuisines.join(", ") +
          ". Which one sounds good?"
        );
      const picked = venues.restaurants.filter((r) => r.cuisine === cuisine);
      picked.forEach(remember);
      const dishes = picked
        .flatMap((v) => v.matches)
        .filter(eligible)
        .slice(0, 3);
      if (!dishes.length)
        return hi
          ? "Bache hue budget mein is cuisine ki koi dish nahi mili."
          : "No dishes from this cuisine fit the remaining budget.";
      tools.show(dishes, names, rules, servings);
      if (hi) return hinglishPicks(dishes);
      return present(dishes, tone, cuisine + " options near you");
    }
    return (
      (hi
        ? "Kis restaurant ka menu dekhein? "
        : "Whose menu would you like? Try ") +
      venues.restaurants
        .slice(0, 3)
        .map((r) => r.name)
        .join(", ") +
      "."
    );
  }
  const query = dishTerms(named ? s.replace(named, "") : s)?.join(" ");
  const menu = await tools.menu(id, { ...filters, query });
  if (!menu.orderable)
    return hi
      ? "Ye restaurant abhi band hai. Dusra dekhein?"
      : "This restaurant is closed. Would you like another option?";
  remember(menu.restaurant);
  let items = menu.dishes.filter(eligible);
  let replace: string | undefined;
  if (cheaper) {
    const baseline = reference?.dishes[0];
    if (!baseline)
      return hi
        ? "Kis dish se sasta chahiye?"
        : "Which dish should I compare prices with?";
    items = items.filter((d) => d.price < baseline.price);
    if (!items.length && line && line.dish.restaurant_id === id) {
      items = menu.dishes.filter(
        (d) =>
          d.price < baseline.price &&
          d.price * servings <= remaining + line.line_total,
      );
      replace = line.dish.dish_id;
    }
    items.sort((a, b) => a.price - b.price);
    if (!items.length && hi)
      return (
        menu.restaurant.name +
        " mein ₹" +
        baseline.price +
        " se sasta koi match nahi mila."
      );
    if (!items.length)
      return (
        "Nothing eligible costs less than ₹" +
        baseline.price +
        " at " +
        menu.restaurant.name +
        "."
      );
  }
  if (!items.length && hi)
    return (
      menu.restaurant.name +
      " mein aapki preferences se koi dish match nahi hui. Dusra restaurant dekhein?"
    );
  if (!items.length)
    return (
      "I can’t find an eligible match at " +
      menu.restaurant.name +
      " with these preferences. Would you like another restaurant?"
    );
  if (!explicitMenu && !/\b(?:dishes|serve|offer|available)\b/.test(s))
    items = items.slice(0, 3);
  tools.show(items, names, rules, servings, replace);
  if (hi && replace)
    return "Purani dish hatane par ye options budget mein aayenge. Kaunsi dish chahiye?";
  if (hi) return hinglishPicks(items, menu.restaurant.name);
  if (replace)
    return "These fit your budget if you replace the current dish. Which would you like instead?";
  return present(
    items,
    tone,
    menu.restaurant.name +
      " · " +
      (cheaper ? "Lower-priced options" : explicitMenu ? "Menu" : "Dish ideas"),
  );
}
