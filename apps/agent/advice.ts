import type { Dish, Result } from "../../lib/schema";
import { discoveryRequest, dishTerms } from "./planner";
import type { Focus } from "./discovery";

export type Summary = {
  turns: number;
  recentTopics: string[];
  venues: string[];
  lastAction?: string;
};

export function summarize(
  old: Summary | undefined,
  message: string,
  focus: Focus | undefined,
  action?: string,
): Summary {
  const recentTopics = old?.recentTopics ?? [];
  const venues = old?.venues ?? [];
  const topics =
    message.match(
      /\b(?:comforting|crunchy|light|mild|spicy|quick|rainy|breakfast|lunch|dinner|snack|dessert|cheap|south indian|north indian|chinese)\b/g,
    ) ?? [];
  return {
    turns: (old?.turns ?? 0) + 1,
    recentTopics: [
      ...new Set([...topics, ...(dishTerms(message) ?? []), ...recentTopics]),
    ].slice(0, 12),
    venues: [
      ...new Set([
        ...(focus?.name ? [focus.name] : Object.values(focus?.names ?? {})),
        ...venues,
      ]),
    ].slice(0, 4),
    lastAction: action ?? old?.lastAction,
  };
}

export function isAdvice(s: string) {
  if (
    /^(?:show |view |my )?(?:my )?cart$|^(?:track|status|cancel|preview|checkout|remove|replace|swap|make |set |clear |add |order |get me |bring me |place order|yes|confirm|haan|no$|less spicy\b)/.test(
      s,
    )
  )
    return false;
  return (
    discoveryRequest(s) ||
    /^(?:why|how|what|which|can you|can i |tell me|describe |does |is |are |any |compare|recommend|suggest|browse|help me|do you)|\b(?:rainy|rain|vs|versus|cheaper|difference between|craving|pair with|goes with|advice|ideas|right now|recap|summarize|remind me|goes well with)\b|\?$/.test(
      s,
    )
  );
}

// General descriptions never establish eligibility or assert an ingredient is absent.
const guide: Record<string, string> = {
  dosa: "A dosa is a thin, pan-cooked crepe, often served with sambar and chutney. Masala dosa usually has a potato filling.",
  idli: "Idli is a soft steamed rice and lentil cake, often paired with sambar.",
  biryani:
    "Biryani pairs fragrant spiced rice with vegetables, eggs or meat. The exact recipe varies by restaurant.",
  khichdi: "Khichdi combines rice and lentils in a warm, soft dish.",
  paneer: "Paneer is a fresh milk cheese with a mild taste. It contains dairy.",
  sambar:
    "Sambar is a tangy lentil and vegetable stew, often served with idli or dosa.",
  upma: "Upma is a savoury porridge, often made from semolina with spices and vegetables.",
  chaat:
    "Chaat combines crunchy and soft textures with tangy, sweet and spicy flavours.",
  thali:
    "A thali is a platter with several small dishes, usually served with rice or flatbread.",
};
export function foodQuestion(
  s: string,
  focus: Focus | undefined,
  memory: { recent: { user: string; genie: string }[]; summary?: Summary },
) {
  const { recent, summary } = memory;
  if (
    /^(?:what did we (?:discuss|talk about|look at)|what did i ask|recap our chat|summarize our chat|remind me what we discussed)\b/.test(
      s,
    )
  ) {
    const topics = summary?.recentTopics.slice(0, 5) ?? [];
    const places = summary?.venues.slice(0, 3) ?? [];
    if (!recent.length && !summary)
      return "This is our first message in this chat. What sounds good?";
    const last = recent.at(-1)?.user;
    return [
      topics.length ? "We talked about " + topics.join(", ") + "." : "",
      places.length ? "We looked at " + places.join(", ") + "." : "",
      last
        ? "Your previous message was “" + last + "”"
        : "Tracking this chat from here.",
    ]
      .filter(Boolean)
      .join(" ");
  }
  if (/\b(?:what|which) restaurant (?:was that|did we|were we)\b/.test(s)) {
    return focus?.name
      ? "We were looking at " + focus.name + "."
      : summary?.venues.length
        ? "We recently looked at " + summary.venues.join(", ") + "."
        : "We haven’t looked at a restaurant yet. Try Browse menus.";
  }
  if (
    /\b(?:allergens?|allergic|safe|cross.contact|contains?|ingredients?)\b/.test(
      s,
    ) &&
    /^(?:does|is|are|can i|what|which|how)\b/.test(s) &&
    !/\b(?:menu|recommend|suggest|options|available)\b/.test(s)
  ) {
    const d = focus?.dishes[/second/.test(s) ? 1 : /third/.test(s) ? 2 : 0];
    const label =
      d && /\b(?:it|that|first|second|third)\b/.test(s)
        ? d.name +
          " has " +
          (d.allergens.length ? d.allergens.join(", ") : "no allergens") +
          " listed. "
        : "";
    return (
      label +
      "I can check listed allergens, but I can’t verify every ingredient or cross-contact. Please check with the restaurant if you have an allergy."
    );
  }
  if (/\b(?:pair with|goes (?:well )?with|serve with)\b/.test(s)) {
    if (/\b(?:dosa|idli|vada)\b/.test(s))
      return "Sambar adds warmth and tang, while coconut chutney gives a cooler contrast. Check the listed allergens for each side.";
    if (/\bbiryani\b/.test(s))
      return "Cucumber and onion add crunch alongside biryani. Raita is a cooling option if you eat dairy.";
  }

  if (
    /^(?:what (?:is|are)|what's|tell me about|describe|how (?:is|are))\b/.test(
      s,
    ) &&
    !/\b(?:menu|compare|difference|available|price|cost|best|recommend|serve|their|special|options|dishes|vs|versus|cheaper|faster|spicier|less spicy|milder)\b/.test(
      s,
    )
  ) {
    const term = dishTerms(s)
      ?.map((word) => word.replace(/s$/, ""))
      .find((word) => Object.hasOwn(guide, word));
    if (term && Object.hasOwn(guide, term))
      return (
        guide[term] + " Check each dish’s listed allergens before ordering."
      );
    if (/\bvegan\b/.test(s))
      return "Vegan food excludes animal products, including dairy and eggs. I only show dishes explicitly verified as vegan in vegan mode.";
    if (/\bjain\b/.test(s))
      return "Jain cooking typically avoids meat and root vegetables. I use the restaurant’s Jain-friendly label and your own exclusions.";
  }
  if (
    focus &&
    /\b(?:how much|how spicy|which one|how long|what about)\b.*\b(?:it|that|first|second|third)\b/.test(
      s,
    )
  ) {
    const i = /second/.test(s) ? 1 : /third/.test(s) ? 2 : 0;
    const d = focus.dishes[i];
    if (d)
      return (
        "When last shown, " +
        d.name +
        " was ₹" +
        d.price +
        " per serving, spice " +
        d.spice_level +
        "/5, with a " +
        d.eta_minutes +
        " min ETA."
      );
  }
}

export function recommendation(
  s: string,
  picks: Dish[],
  tone: NonNullable<Result<"view_cart">["preferences"]>["tone"],
) {
  const first = picks[0];
  const mood = /\brain(?:y)?\b/.test(s)
    ? "For a rainy evening, "
    : /\blight\b/.test(s)
      ? "For something light, "
      : "";
  const lead =
    mood +
    (mood ? "I’d try " : "I’d start with ") +
    first.name +
    " at ₹" +
    first.price +
    " per serving.";
  if (tone === "concise") return lead;
  const detail =
    first.spice_level <= 2
      ? "It’s on the milder side"
      : first.spice_level >= 4
        ? "It has a spicy kick"
        : "It has medium heat";
  return (
    lead +
    " " +
    detail +
    " with a " +
    first.eta_minutes +
    " min ETA." +
    (tone === "foodie" && picks[1]
      ? " For a second option, try " + picks[1].name + "."
      : "")
  );
}
