import { expect, it } from "vitest";
import { Pool } from "pg";
import { base, user, request } from "./client";
import type { Dish } from "../lib/schema";

function conversation(token: string, sessionId?: string) {
  let conversation_id: string | undefined;
  return async (message: string) => {
    const response = await fetch(base + "/api/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        authorization: "Bearer " + token,
      },
      body: JSON.stringify({
        message,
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
  expect(blocked.notice.code).toBe("CLEAR_CART_BEFORE_CHANGING_CITY");
  expect(blocked.preferences).toBeUndefined();
  const changed = await ask("set my spice level to 1");
  expect(changed.cart.can_preview).toBe(false);
  expect(changed.cart.issues).toContain("SPICE");
  expect((await ask("yes")).order).toBeUndefined();
  await ask("clear cart");
  const moved = await ask("change my city to Mumbai");
  expect(moved.preferences.city).toBe("Mumbai");
  expect(
    (await conversation(token)("what are my settings?")).reply.message,
  ).toContain("Mumbai");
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
