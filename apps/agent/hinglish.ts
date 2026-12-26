import { norm, type Result, type Dish } from "../../lib/schema";

export function isHinglish(message: string) {
  return /\b(?:haan|nahi|nahin|bina|mujhe|mera|meri|mere|apna|kuch|kya|kitna|kitne|kaise|kahan|kahaan|kab|hai|hain|chahiye|dikhao|dikhaiye|batao|karo|kardo|karein|kare|kar do|hatao|hata do|badhao|rakho|lagao|mangao|mangwa|sirf|iske|unka|uska|inka|iska|teesra|dikha do|namaste|shukriya|badha do|is order ke liye|iss order ke liye|wahi|wala|wali|pehla|doosra|aur|jaldi|sasta|sasti|halka|halki|meetha|mitha|tikha|teekha|teekhi|mirch|shakahari|moongfali|moongphali|mungfali|doodh|anda|chawal|ke andar|se kam|rupaye|rupe|(?:ek|do|teen|chaar) plate)\b/.test(
    norm(message),
  );
}

// Keep approval matching on the original message. These phrases only route
// read operations, preference edits, and cart operations before review.
export function normalizeHinglish(s: string) {
  if (!isHinglish(s)) return s;
  const text = s
    .replace(/[?!.]+$/, "")
    .replace(/\bkardo\b/g, "kar do")
    .replace(/\bdikha do\b/g, "dikhao")
    .replace(/\bkahaan\b/g, "kahan");
  if (
    /^(?:(?:mera|mere) )?order (?:ka )?(?:status(?: kya hai| batao| dikhao)?|kaha+n? (?:tak )?(?:hai|pahuncha)|kab aayega|track (?:karo|kar do))$/.test(
      text,
    ) ||
    /^track (?:karo|kar do) (?:mera )?order$/.test(text)
  )
    return "track my order";
  if (/^(?:mera )?order cancel (?:karo|kar do)$/.test(text))
    return "cancel my order";
  if (/^(?:mera )?cart (?:dikhao|dikhaiye|batao|me(?:in)? kya hai)$/.test(text))
    return "show cart";
  if (/^(?:mera )?cart (?:clear|khali) (?:karo|kar do)$/.test(text))
    return "clear cart";
  if (
    /^(?:(?:mera|mere) )?(?:saved |default )?budget (?:kya hai|kitna hai|batao|dikhao)$/.test(
      text,
    )
  )
    return "show my budget";
  if (/^(?:mera )?budget (?:badhao|badha do)$/.test(text))
    return "raise my budget";
  if (/^(?:mera )?budget(?: limit)? (?:hatao|hata do|clear karo)$/.test(text))
    return "remove my budget limit";
  const budget = text.match(
    /^(?:mera )?(?:saved |default )?budget (?:₹|rs\.? ?)?(\d+)(?: rupaye| rupees)?(?: tak)? (?:kar do|karo|rakho|badhao|badha do|set karo)$/,
  );
  if (budget) return "raise budget to ₹" + budget[1];
  if (
    /^(?:bas |sirf )?(?:is|iss|is ek) order ke liye(?: (?:allow|approve) (?:karo|kar do))?$/.test(
      text,
    )
  )
    return "allow for this order only";
  if (
    /^(?:inka|unka|uska|iska|usi restaurant ka) menu (?:dikhao|dikhaiye)$/.test(
      text,
    )
  )
    return "show their menu";
  if (/^(?:pehla|first) (?:wala |item )?(?:hata do|hatao)$/.test(text))
    return "remove the first one";
  if (/^(?:isko|ise) (?:hata do|hatao)$/.test(text)) return "remove it";
  if (/^(?:pehla|doosra|teesra)(?: wala)?(?: add (?:karo|kar do))?$/.test(text))
    return text.startsWith("pehla")
      ? "first"
      : text.startsWith("doosra")
        ? "second"
        : "third";
  const edit = text.match(
    /^(?:haan,? (?:par|lekin) )?(?:(?:isko|ise|quantity) )?(ek|do|teen|chaar|\d+)(?: plate)? kar do$/,
  );
  if (edit)
    return (
      "make it " +
      ({ ek: "one", do: "two", teen: "three", chaar: "four" }[edit[1]] ??
        edit[1])
    );
  return text
    .replace(/^nahin$/, "nahi")
    .replace(/\b(?:moongphali|mungphali)\b/g, "moongfali")
    .replace(/\b(?:rupaye|rupe)\b/g, "rupees")
    .replace(/^(.+?) ka menu (?:dikhao|dikhaiye)$/, "show menu for $1")
    .replace(
      /^(?:cart (?:mein|me) )?(.+?) (?:cart (?:mein|me) )?add (?:karo|kar do)$/,
      "add $1",
    )
    .replace(/^(.+) (?:hatao|hata do)$/, "remove $1")
    .replace(/\baur\b/g, "and")
    .replace(/\bkuch\b/g, "suggest something")
    .replace(/\bsuggest (?:karo|kar do)\b/g, "suggest")
    .replace(
      /\b(?:ek|do|teen|chaar)(?= (?:masala|medu|dosa|idli|vada|biryani|samosa|pizza|d\d{4})\b)/g,
      (n) => ({ ek: "one", do: "two", teen: "three", chaar: "four" })[n] ?? n,
    );
}

export function hinglishPicks(items: Dish[], venue?: string) {
  const first = items[0];
  return (
    (venue ? venue + " ka menu dekhiye. " : "Ye options dekhiye. ") +
    first.name +
    " ₹" +
    first.price +
    " mein hai, delivery lagbhag " +
    first.eta_minutes +
    " min mein. Kya lenge?"
  );
}

const statusText = {
  PLACED: "Order place ho gaya hai",
  ACCEPTED: "Restaurant ne order accept kar liya hai",
  PREPARING: "Khana ban raha hai",
  OUT_FOR_DELIVERY: "Order delivery ke liye nikal gaya hai",
  DELIVERED: "Order deliver ho gaya hai",
  CANCELLED: "Order cancel ho gaya hai",
};
export function hinglishStatus(order: Result<"track_order">) {
  return (
    order.restaurant_name +
    " · ₹" +
    order.total +
    ". " +
    statusText[order.status] +
    "."
  );
}

export const warnings: Record<string, string> = {
  ALLERGEN: "Is dish mein aapka excluded allergen hai. Koi aur dish chunein.",
  DIET: "Ye dish aapki diet se match nahi karti. Koi aur dish chunein.",
  SPICE: "Ye dish aapki spice limit se bahar hai.",
  BUDGET_EXCEEDED:
    "Isse cart ki budget limit cross ho jayegi. Quantity kam karein.",
  STALE_CART: "Cart badal gaya hai. Pehle naya preview dekh lijiye.",
  EMPTY_CART: "Cart khaali hai. Pehle koi dish add karein.",
};
