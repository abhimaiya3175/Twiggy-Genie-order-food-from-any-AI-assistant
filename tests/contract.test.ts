import { it, expect } from "vitest";
import { connect, user, base } from "./client";
import { inputs } from "../lib/schema";
it("requires a bearer and validates origins", async () => {
  expect((await fetch(base + "/mcp")).status).toBe(401);
  expect(
    (await fetch(base + "/mcp", { headers: { origin: "null" } })).status,
  ).toBe(403);
});
it("orders over the official SDK and cancels", async () => {
  const c = await connect(await user());
  try {
    const tools = (await c.listTools()).tools;
    expect(tools.map((x) => x.name).sort()).toEqual(Object.keys(inputs).sort());
    expect(tools.every((t) => t.inputSchema && t.outputSchema)).toBe(true);
    async function call(name: string, args = {}) {
      const r = await c.callTool({ name, arguments: args });
      expect(r.isError).toBeFalsy();
      return r.structuredContent as Record<string, unknown>;
    }
    const results = await call("search_restaurants", {
      max_total: 299,
      max_eta_minutes: 30,
      min_spice: 4,
    });
    expect(JSON.stringify(results)).toContain("D2114");
    const menu = JSON.stringify(
      await call("get_menu", { restaurant_id: "R085" }),
    );
    expect(menu).not.toContain("D2103");
    expect(menu).toContain("D2114");
    expect((await call("view_cart")).total).toBe(0);
    expect((await call("add_to_cart", { dish_id: "D2114" })).eta_minutes).toBe(
      17,
    );
    const { confirmation_id } = await call("preview_order");
    const { order_id } = await call("place_order", { confirmation_id });
    expect((await call("track_order", { order_id })).status).toBe("PLACED");
    expect((await call("cancel_order", { order_id })).status).toBe("CANCELLED");
  } finally {
    await c.close();
  }
}, 30000);
