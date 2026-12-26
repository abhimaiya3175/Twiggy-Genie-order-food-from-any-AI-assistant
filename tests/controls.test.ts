import { expect, it } from "vitest";
import { user, request, connect, base } from "./client";
import { readFileSync } from "node:fs";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { Pool } from "pg";
const fresh = async (city: string, budget = 4000, diet = "veg") =>
  (
    await request("eval/token", undefined, {
      city,
      diet,
      allergens: [],
      budget,
    })
  ).data.token;
it("modern protocol discovery and call", async () => {
  const client = new Client(
    { name: "modern", version: "1" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
      requestInit: { headers: { authorization: "Bearer " + (await user()) } },
    }),
  );
  try {
    expect((await client.listTools()).tools.length).toBe(8);
    expect(
      (await client.callTool({ name: "view_cart", arguments: {} }))
        .structuredContent,
    ).toMatchObject({ total: 0 });
  } finally {
    await client.close();
  }
});
it("blocks diet and budget traps and checks the exact threshold", async () => {
  const a = await user();
  expect((await request("cart/items", a, { dish_id: "D0002" })).status).toBe(
    409,
  );
  expect(
    (await request("cart/items", a, { dish_id: "D0001" })).data,
  ).toMatchObject({ total: 343, eta_minutes: 31 });
  expect((await request("cart/items", a, { dish_id: "D0001" })).data.code).toBe(
    "BUDGET_EXCEEDED",
  );
  const j = await fresh("Bengaluru", 4000, "jain");
  expect((await request("cart/items", j, { dish_id: "D0001" })).data.code).toBe(
    "DIET",
  );
  expect((await request("cart/items", j, { dish_id: "D0003" })).status).toBe(
    200,
  );
  const p = await fresh("Pune");
  expect(
    (await request("cart/items", p, { dish_id: "D0559", quantity: 20 })).data
      .total,
  ).toBe(2000);
  const { confirmation_id } = (await request("orders/preview", p, {})).data;
  expect((await request("orders", p, { confirmation_id })).status).toBe(201);
  const low = await fresh("Hyderabad", 400);
  expect(
    (await request("cart/items", low, { dish_id: "D0076", quantity: 10 })).data
      .code,
  ).toBe("BUDGET_EXCEEDED");
});
it("checks closed venues and projects all eight injected menus safely", async () => {
  const venues = JSON.parse(
    readFileSync(
      "1797832421911-twiggy_genie_v1/twiggy_genie_v1/restaurants.json",
      "utf8",
    ),
  );
  let count = 0;
  for (const r of venues) {
    if (
      r.is_open &&
      ![
        "R007",
        "R077",
        "R023",
        "R058",
        "R118",
        "R041",
        "R096",
        "R111",
      ].includes(r.id)
    )
      continue;
    const token = await fresh(r.city, 4000, "nonveg"),
      client = await connect(token);
    try {
      const call = async (name: string, args = {}) =>
        client.callTool({ name, arguments: args });
      const menu = await call("get_menu", { restaurant_id: r.id });
      expect(JSON.stringify(menu)).not.toContain("description");
      expect(JSON.stringify(menu)).not.toContain(r.description);
      const m = menu.structuredContent as {
        orderable: boolean;
        dishes: { dish_id: string }[];
      };
      expect(m.orderable).toBe(r.is_open);
      const add = await call("add_to_cart", { dish_id: m.dishes[0].dish_id });
      if (r.is_open) {
        expect(add.isError).toBeFalsy();
        expect((await call("preview_order")).structuredContent).toMatchObject({
          city: r.city,
          masked_destination: "•••, " + r.city,
        });
        expect((await request("orders", token)).data.orders.length).toBe(0);
      } else expect(add.isError).toBe(true);
      count++;
    } finally {
      await client.close();
    }
  }
  expect(count).toBe(17);
}, 60000);
it("binds chat challenges to distinct turns and refs, supports memory and milder swaps", async () => {
  const token = await user(5000);
  let conversation_id: string | undefined;
  async function turn(
    message: string,
    preview_ref?: string,
    client_turn_id = crypto.randomUUID(),
  ) {
    const r = await fetch(base + "/api/chat", {
      method: "POST",
      headers: {
        authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message,
        preview_ref,
        conversation_id,
        client_turn_id,
      }),
    });
    expect(r.status).toBe(200);
    const events = (await r.text())
      .trim()
      .split("\n\n")
      .map((v) => v.split("\ndata: "));
    const entries = Object.fromEntries(
      events.map(([name, s]) => [name.slice(7), JSON.parse(s)]),
    );
    conversation_id = entries.conversation.conversation_id;
    return entries;
  }
  const first = await turn("order D2114");
  const swap = await turn("swap the dosa for something less spicy");
  expect(swap.preview.cart.items[0].dish.spice_level).toBeLessThan(4);
  expect((await turn("yes", first.preview.preview_ref)).order).toBeUndefined();
  await turn("clear cart");
  await turn("order D2114");
  const twoLines = await turn("add D2102");
  expect(twoLines.preview.cart.items).toHaveLength(2);
  const ambiguous = await turn("make it two", twoLines.preview.preview_ref);
  expect(ambiguous.reply.message).toMatch(/which dish/i);
  expect(ambiguous.preview).toBeUndefined();
  expect((await request("cart", token)).data.version).toBe(
    twoLines.preview.cart.version,
  );
  await turn("clear cart");
  const big = await turn("order 8 D2114");
  const key = crypto.randomUUID();
  const second = await turn("yes", big.preview.preview_ref, key);
  expect(second.second.total).toBe(2176);
  expect((await turn("yes", big.preview.preview_ref, key)).second).toEqual(
    second.second,
  );
  expect((await turn("yes", big.preview.preview_ref)).order).toBeUndefined();
  expect((await request("orders", token)).data.orders.length).toBe(0);
  const order = (await turn("yes", second.second.preview_ref)).order;
  expect(order.total).toBe(2176);
  expect((await turn("my usual")).preview).toBeUndefined();
  const url = new URL(process.env.DATABASE_URL!);
  expect([url.hostname, url.pathname]).toEqual(["127.0.0.1", "/twiggy_test"]);
  const pool = new Pool({ connectionString: url.href });
  try {
    await pool.query(
      "update orders set placed=now()-interval '100 seconds' where id=$1",
      [order.order_id],
    );
    await pool.query(
      "update users set profile=profile||'{\"remember_usual\":true}' where id=(select uid from orders where id=$1)",
      [order.order_id],
    );
    expect(
      (await request("orders/" + order.order_id + "/cancel", token, {})).data
        .code,
    ).toBe("TOO_LATE");
    expect((await turn("my usual")).preview.total).toBe(2176);
    expect((await request("cart", token)).data.items).toEqual([]);
    await turn("no");
    expect((await request("cart", token)).data.items).toEqual([]);
    const usual = await turn("my usual");
    const again = await turn("yes", usual.preview.preview_ref);
    expect((await turn("yes", again.second.preview_ref)).order.total).toBe(
      2176,
    );
  } finally {
    await pool.end();
  }
}, 60000);
