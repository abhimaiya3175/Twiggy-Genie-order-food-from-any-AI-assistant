import { expect, it } from "vitest";
import { Pool } from "pg";
import { base, user, request } from "./client";
import type { Dish } from "../lib/schema";

function conversation(token: string, sessionId?: string) {
  let conversation_id: string | undefined;
  return async (message: string, preview_ref?: string) => {
    const response = await fetch(base + "/api/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        authorization: "Bearer " + token,
      },
      body: JSON.stringify({
        message,
        preview_ref,
        ...(sessionId ? { sessionId } : { conversation_id }),
        client_turn_id: crypto.randomUUID(),
      }),
    });
    expect(response.ok).toBe(true);
    const events = (await response.text())
      .trim()
      .split("\n\n")
      .map((block) => {
        const [event, data] = block.split("\ndata: ");
        return [event.slice(7), JSON.parse(data)];
      });
    const result = Object.fromEntries(events);
    conversation_id = result.conversation.conversation_id;
    return {
      ...result,
      tools: events.filter(([key]) => key === "tool").map(([, d]) => d.name),
    };
  };
}
it("answers in Hinglish through discovery, edits, budget consent and live tracking", async () => {
  const token = await user(299);
  const ask = conversation(token);
  const light = await ask("Kuch halka dikhao");
  expect(light.reply.message).toContain("dekhiye");
  expect(light.choices.items.length).toBeGreaterThan(0);
  const menu = await ask("Sweet Corner 85 ka menu dikhao");
  expect(menu.tools).toContain("get_menu");
  expect(menu.reply.message).toContain("Sweet Corner 85 ka menu");
  const added = await ask("D2114 add karo");
  expect(added.reply.message).toMatch(/1 × Mysore.*₹272.*Haan \/ Nahi/);
  expect((await ask("Mera cart dikhao")).reply.message).toMatch(
    /Cart mein.*₹272/,
  );
  const edit = await ask("Haan, par do kar do", added.preview.preview_ref);
  expect(edit.reply.message).toMatch(/₹544.*₹299.*sirf is order/);
  expect(edit.tools).not.toContain("place_order");
  const once = await ask("Sirf is order ke liye allow karo");
  expect(once.reply.message).toMatch(/₹544.*₹299.*2 × Mysore.*Haan \/ Nahi/);
  expect(once.preview.cart.order_budget).toBe(544);
  expect((await request("orders", token)).data.orders).toEqual([]);
  const placed = await ask("haan", once.preview.preview_ref);
  expect(placed.order.total).toBe(544);
  const status = await ask("Mera order kahan hai?");
  expect(status.tools).toContain("track_order");
  expect(status.reply.message).toMatch(/Sweet Corner 85.*₹544.*hai/);
  expect((await ask("mera budget kitna hai?")).reply.message).toContain(
    "saved budget ₹299",
  );
  const saved = await ask("budget ₹800 kar do");
  expect(saved.preferences.budget).toBe(800);
  expect(saved.reply.message).toContain("₹800 save ho gaya");
  expect((await ask("show cart")).reply.message).toBe("Your cart is empty.");
}, 30000);
it("keeps weather suggestions read-only with the normal allergen, diet and rupee limits", async () => {
  const token = await user(300);
  const ask = conversation(token);
  for (const prompt of [
    "What should I eat right now?",
    "Suggest something for this weather under ₹250",
  ]) {
    const result = await ask(prompt);
    expect(result.tools).toContain("search_restaurants");
    expect(result.tools).not.toContain("add_to_cart");
    expect(result.reply.message).toContain("ideas for Bengaluru");
    if (process.env.TWIGGY_WEATHER_FIXTURE)
      expect(result.reply.message).toContain("19°C and rainy");
    expect(result.choices.items.length).toBeGreaterThan(0);
    for (const dish of result.choices.items as Dish[]) {
      expect(dish.price).toBeLessThanOrEqual(
        prompt.includes("250") ? 249 : 300,
      );
      expect(dish.allergens).not.toContain("peanut");
      expect(dish.veg_type).toBe("veg");
    }
  }
  expect((await request("cart", token)).data.total).toBe(0);
}, 20000);
it("keeps one menu active across different adds and sums repeated servings", async () => {
  const ask = conversation(await user(5000));
  const menu = await ask("show the menu for Sweet Corner 85");
  const [a, b] = menu.choices.items as Dish[];
  const first = await ask("Add 2 " + a.dish_id);
  expect(first.menu_active).toBeDefined();
  const next = await ask("Add 1 " + b.dish_id);
  expect(next.menu_active).toEqual(first.menu_active);
  const cart = (await ask("Add 1 " + a.dish_id)).preview.cart;
  expect(cart.items).toHaveLength(2);
  expect(cart.total).toBe(3 * a.price + b.price);
}, 20000);
it("resolves a single multi-dish prompt to one atomic cart edit and one preview", async () => {
  const token = await user(5000);
  const ask = conversation(token);
  const added = await ask("Add 2 Masala Dosa and 1 Medu Vada");
  expect(added.tools.filter((t: string) => t === "add_to_cart")).toHaveLength(
    1,
  );
  expect(added.preview.cart.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        quantity: 2,
        dish: expect.objectContaining({
          name: expect.stringMatching(/Masala Dosa/i),
        }),
      }),
      expect.objectContaining({
        quantity: 1,
        dish: expect.objectContaining({
          name: expect.stringMatching(/Medu Vada/i),
        }),
      }),
    ]),
  );
  const blocked = await ask("Add 2 Masala Dosa and 1 Imaginary Dish");
  expect(blocked.preview).toBeUndefined();
  expect((await request("cart", token)).data.total).toEqual(
    added.preview.total,
  );
}, 20000);
it("clears every serving in one chat edit and invalidates the previous preview", async () => {
  const token = await user(5000);
  const ask = conversation(token);
  const added = await ask("Add 2 D2114 and 1 D2102");
  expect(added.preview.cart.items).toHaveLength(2);
  const cleared = await ask("remove everything from my cart");
  expect(cleared.tools).toEqual(["view_cart", "add_to_cart"]);
  expect(cleared.cart).toMatchObject({ items: [], total: 0 });
  expect(cleared.preview).toBeUndefined();
  expect((await ask("yes", added.preview.preview_ref)).order).toBeUndefined();
  expect((await request("cart", token)).data.items).toEqual([]);
}, 20000);
it("resolves exact dish names and accepts 'all dishes' after an ambiguous removal", async () => {
  const token = await user(5000);
  const ask = conversation(token);
  const added = await ask("Add D2101 and D2114");
  expect(added.preview.cart.items).toHaveLength(2);
  const one = await ask("Please delete the Masala Dosa from my cart.");
  expect(one.preview.cart.items).toMatchObject([
    { dish: { dish_id: "D2114" } },
  ]);
  await ask("add D2101");
  const ambiguous = await ask("remove dosa");
  expect(ambiguous.tools).toEqual(["view_cart"]);
  expect(ambiguous.cart.items).toHaveLength(2);
  const all = await ask("all dishes");
  expect(all.tools).toEqual(["view_cart", "add_to_cart"]);
  expect(all.cart.items).toEqual([]);
}, 20000);
it("expires a removal clarification when the cart changes or the next turn passes", async () => {
  const token = await user(5000);
  const ask = conversation(token);
  await ask("Add D2101 and D2114");
  await ask("remove dosa");
  const updated = await request("cart/items", token, { dish_id: "D2102" });
  expect(updated.data.items).toHaveLength(3);
  const stale = await ask("all dishes");
  expect(stale.notice.code).toBe("STALE_CART");
  expect(stale.tools).toEqual(["view_cart"]);
  await ask("remove dosa");
  await ask("show cart");
  expect((await ask("all dishes")).tools).not.toContain("add_to_cart");
  expect((await request("cart", token)).data.version).toBe(
    updated.data.version,
  );
}, 20000);
it("quotes a failed add, retries at the exact one-order cap and expires it after placement", async () => {
  const token = await user(299);
  const ask = conversation(token);
  const blocked = await ask("Add 2 D2114");
  expect(blocked.budget_offer).toMatchObject({ budget: 299, total: 544 });
  expect(blocked.reply.message).toMatch(/₹544.*₹299/);
  expect((await request("cart", token)).data.total).toBe(0);
  const allowed = await ask("Allow for this order only");
  expect(allowed.preview.cart).toMatchObject({ order_budget: 544, total: 544 });
  expect(allowed.preferences).toBeUndefined();
  expect((await request("orders", token)).data.orders).toHaveLength(0);
  const placed = await ask("yes", allowed.preview.preview_ref);
  expect(placed.order.total).toBe(544);
  expect((await request("cart", token)).data).toMatchObject({
    budget: 299,
    total: 0,
  });
  expect((await ask("Allow for this order only")).preview).toBeUndefined();
}, 20000);
it("recovers checkout after lowering the budget, supports a saved raise and invalidates stale offers", async () => {
  const token = await user(900);
  const ask = conversation(token);
  await ask("order D2114");
  await ask("set my budget to ₹200");
  expect((await ask("checkout")).budget_offer.total).toBe(272);
  const allowed = await ask("Allow for this order only");
  expect(allowed.preview.cart.order_budget).toBe(272);
  await ask("clear cart");
  expect((await request("cart", token)).data.budget).toBe(200);
  const over = await ask("Add 2 D2114");
  expect(over.budget_offer.total).toBe(544);
  const saved = await ask("Raise budget to ₹544");
  expect(saved.preferences.budget).toBe(544);
  expect(saved.preview.total).toBe(544);
  expect(
    (await conversation(token)("show my preferences")).reply.message,
  ).toContain("₹544");
  await ask("make it three");
  await request("cart/items", token, { action: "clear" });
  expect((await ask("Allow for this order only")).notice.code).toBe(
    "STALE_CART",
  );
  expect((await request("cart", token)).data.total).toBe(0);
}, 30000);
it("never applies partial batches, unapproved allowances or budget exceptions to diet and allergy failures", async () => {
  const token = await user(299);
  for (const [bad, code] of [
    ["D2121", "DIET"],
    ["D2103", "ALLERGEN"],
  ]) {
    const failed = await request("cart/items", token, {
      items: [
        { dish_id: "D2114", quantity: 1 },
        { dish_id: bad, quantity: 1 },
      ],
    });
    expect(failed.status).toBe(409);
    expect(failed.data.code).toBe(code);
  }
  const attempt = await request("cart/items", token, {
    dish_id: "D2114",
    quantity: 2,
    order_budget: 544,
    expected_version: 1,
  });
  expect(attempt.status).toBe(403);
  expect((await request("cart", token)).data.total).toBe(0);
  const ask = conversation(token);
  const bad = await ask("Add 1 D2114 and 1 D2103");
  expect(bad.budget_offer).toBeUndefined();
  expect(bad.preview).toBeUndefined();
  expect((await ask("Allow for this order only")).preview).toBeUndefined();
}, 20000);
it("asks before choosing a higher saved budget and preserves a stricter menu limit on a batch", async () => {
  const token = await user(500);
  const ask = conversation(token);
  const question = await ask("make my budget higher");
  expect(question.preferences).toBeUndefined();
  expect((await ask("₹1,000")).preferences.budget).toBe(1000);
  await ask("Show the menu for Sweet Corner 85 under ₹500");
  const over = await ask("Add 2 Masala Dosa and 1 Medu Vada");
  expect(over.budget_offer).toBeUndefined();
  expect(over.preview).toBeUndefined();
  expect((await request("cart", token)).data.items).toEqual([]);
}, 15000);
it("keeps a menu scoped to its venue across follow-ups and edits the correct cart line", async () => {
  const token = await user(5000);
  const ask = conversation(token);
  const first = await ask("What do you recommend at Sweet Corner 85?");
  expect(first.tools).toContain("get_menu");
  const menu = await ask("show their menu");
  expect(menu.tools).toContain("get_menu");
  expect(menu.choices.items.length).toBeGreaterThan(3);
  expect(
    menu.choices.items.every(
      (d: Dish) =>
        d.restaurant_id === "R085" &&
        d.veg_type === "veg" &&
        !d.allergens.includes("peanut"),
    ),
  ).toBe(true);
  expect((await request("cart", token)).data.total).toBe(0);
  await ask("add D2111");
  const cheaper = await ask("something cheaper from the same place");
  expect(
    cheaper.choices.items.every(
      (d: Dish) => d.price < 409 && d.restaurant_id === "R085",
    ),
  ).toBe(true);
  expect((await ask("make it two")).preview.total).toBe(818);
  const pair = await ask("add D2102");
  expect(pair.preview.cart.items).toHaveLength(2);
  const last = await ask("remove the first one");
  expect(last.preview.cart.items).toEqual([pair.preview.cart.items[1]]);
  expect((await request("orders", token)).data.orders).toEqual([]);
}, 30000);
it("offers a swap when adding another dish would exceed the remaining budget", async () => {
  const token = await user(500);
  const ask = conversation(token);
  expect((await ask("order D2102")).preview.total).toBe(409);
  const alternatives = await ask("something cheaper from the same place");
  expect(alternatives.choices.replacement).toBe(true);
  expect((await request("cart", token)).data.total).toBe(409);
  const swapped = await ask(
    "Replace with " + alternatives.choices.items[0].dish_id,
  );
  expect(swapped.preview.cart.items).toHaveLength(1);
  expect(swapped.preview.total).toBeLessThan(409);
  expect((await request("orders", token)).data.orders).toHaveLength(0);
}, 15000);
it("compares real eligible dishes and browses cravings without writing to the cart", async () => {
  const token = await user(2000);
  const ask = conversation(token);
  const compared = await ask("compare dosa and idli");
  expect(compared.choices.items).toHaveLength(2);
  expect(compared.reply.message).toMatch(/per serving/);
  expect((await ask("what cuisines are available?")).reply.message).toContain(
    "South Indian",
  );
  expect(
    (await ask("I'm craving something comforting")).choices.items.length,
  ).toBeGreaterThan(0);
  expect((await request("cart", token)).data.total).toBe(0);
}, 20000);
it("enforces profile spice and verified vegan requirements for direct and delegated calls", async () => {
  for (const [diet, code] of [
    ["veg", "SPICE"],
    ["vegan", "DIET"],
  ]) {
    const token = (
      await request("eval/token", undefined, {
        diet,
        city: "Bengaluru",
        budget: 1000,
        allergens: [],
        spice_limit: 2,
        tone: "foodie",
      })
    ).data.token;
    expect(
      (await request("cart/items", token, { dish_id: "D2114" })).data.code,
    ).toBe(code);
    const menu = await conversation(token)("Show the menu for Sweet Corner 85");
    if (diet === "vegan")
      expect(menu.reply.message).toContain("verified vegan");
    else {
      expect(
        menu.choices.items.every((item: Dish) => item.spice_level <= 2),
      ).toBe(true);
      expect(menu.reply.message).toContain("My pick");
    }
    expect((await request("cart", token)).data.items).toEqual([]);
  }
}, 20000);
it("persists strict and inclusive budget preferences before parsing order restrictions", async () => {
  const token = await user(800);
  const ask = conversation(token);
  const db = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    for (const [message, budget] of [
      ["Keep my default budget under ₹300", 299],
      ["Cap my default budget at ₹300", 300],
    ] as const) {
      const turn = await ask(message);
      expect(turn.reply.message).not.toContain("safely interpret");
      expect(turn.reply.message).toContain("Budget = ₹" + budget);
      expect(turn.preferences).toMatchObject({ budget, allergens: ["peanut"] });
      expect(turn.cart.budget).toBe(budget);
      expect(turn.tools).not.toContain("add_to_cart");
      const { rows } = await db.query(
        "select profile->'budget' as budget, version from checkout.users where cart_id=$1",
        [turn.cart.cart_id],
      );
      expect(rows).toEqual([{ budget, version: turn.preferences.version }]);
    }
    const invalid = await ask("Keep my default budget under ₹300.50");
    expect(invalid.reply.message).toContain("couldn’t save");
    expect(invalid.preferences).toBeUndefined();
    expect((await ask("order dosa under ₹300.50")).reply.message).toContain(
      "safely interpret",
    );
    expect((await request("cart", token)).data.budget).toBe(300);
  } finally {
    await db.end();
  }
}, 15000);
it("persists chat preferences through identity, protects exclusions and voids pending checkout", async () => {
  const token = await user(800);
  const ask = conversation(token);
  const show = await ask("show my preferences");
  expect(show.reply.message).toContain("peanut");
  const saved = await ask("remember I'm allergic to dairy");
  expect(saved.preferences).toMatchObject({
    allergens: ["dairy", "peanut"],
    version: 2,
  });
  expect(JSON.stringify(saved.preferences)).not.toMatch(
    /address|lat|lng|token/i,
  );
  const oneOff = await ask("something under ₹200 right now");
  expect(oneOff.preferences).toBeUndefined();
  expect(oneOff.preview).toBeUndefined();
  const prefs = await ask("set my default budget to ₹300");
  expect(prefs.preferences.budget).toBe(300);
  expect(prefs.cart.budget).toBe(300);
  const pending = await ask("order D2114");
  expect(pending.preview.total).toBe(272);
  const blocked = await ask("set my default city to Mumbai");
  expect(blocked.notice.code).toBe("AUTOMATIC_LOCATION");
  expect(blocked.preferences).toBeUndefined();
  const changed = await ask("set my spice level to 1");
  expect(changed.cart.can_preview).toBe(false);
  expect(changed.cart.issues).toContain("SPICE");
  expect((await ask("yes")).order).toBeUndefined();
  await ask("clear cart");
  const moved = await ask("change my city to Mumbai");
  expect(moved.preferences).toBeUndefined();
  expect(moved.notice.code).toBe("AUTOMATIC_LOCATION");
  expect(
    (await conversation(token)("what are my settings?")).reply.message,
  ).toContain("Bengaluru");
  const reset = await ask("reset my preferences");
  expect(reset.preferences).toMatchObject({
    budget: 500,
    spice_limit: 5,
    tone: "friendly",
    allergens: ["dairy", "peanut"],
  });
  expect((await request("orders", token)).data.orders).toHaveLength(0);
}, 30000);
it("answers advisory prompts with eligible options without creating a cart or approval", async () => {
  const token = await user(900);
  const ask = conversation(token);
  const reply = await ask("something light for a rainy evening");
  expect(reply.reply.message).toMatch(/rainy evening/i);
  expect(reply.choices.items.length).toBeGreaterThan(0);
  expect(reply.tools).not.toContain("add_to_cart");
  expect(reply.preview).toBeUndefined();
  const q = await ask("What is a dosa?");
  expect(q.reply.message).toMatch(/crepe/);
  expect((await request("cart", token)).data.total).toBe(0);
}, 15000);
it("recalls earlier food topics beyond twelve turns and isolates chat sessions", async () => {
  const token = await user(900);
  const start = await conversation(token)("Show the menu for Sweet Corner 85");
  const sessionId = start.conversation.sessionId;
  expect(sessionId).toBe(start.conversation.conversation_id);
  const ask = conversation(token, sessionId);
  for (let n = 0; n < 12; n++) await ask("hello");
  const long =
    "What is a dosa? " +
    "I love cooking. ".repeat(32) +
    "Especially on Sundays.";
  await ask(long);
  const recap = await ask("What did we discuss earlier?");
  expect(recap.reply.message).toContain("Sweet Corner 85");
  expect(recap.reply.message).toContain("Especially on Sundays.");
  expect((await ask("show their menu")).tools).toContain("get_menu");
  const other = await conversation(token)("What did we discuss earlier?");
  expect(other.reply.message).not.toContain("Sweet Corner 85");
  const restored = await request("chat/" + sessionId, token);
  expect(restored.data.sessionId).toBe(sessionId);
  expect(restored.data.turns).toHaveLength(16);
  expect((await request("chat/" + sessionId, await user())).status).toBe(404);
}, 30000);
it("keeps spice comparisons read-only even when a cart line could be swapped", async () => {
  const token = await user(2000);
  const ask = conversation(token);
  const before = await ask("order D2114");
  expect(before.preview.total).toBe(272);
  const comparison = await ask("Which is less spicy, dosa or idli?");
  expect(comparison.reply.message).toMatch(/milder|same spice level/);
  expect(comparison.tools).not.toContain("add_to_cart");
  expect(comparison.preview).toBeUndefined();
  expect((await request("cart", token)).data.items).toEqual(
    before.preview.cart.items,
  );
}, 15000);

it("rejects profile edits using an ordinary eval bearer outside a delegated chat action", async () => {
  const token = await user(900);
  const response = await fetch(base + "/api/profile", {
    method: "PATCH",
    headers: {
      authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      expected_version: 1,
      changes: { budget: 100000, allergens: [] },
    }),
  });
  expect(response.status).toBe(403);
  expect((await request("cart", token)).data.budget).toBe(900);
});
