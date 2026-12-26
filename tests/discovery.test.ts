import { expect, it } from "vitest";
import { base, user, request } from "./client";
import type { Dish } from "../lib/schema";

function conversation(token: string) {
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
        conversation_id,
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
