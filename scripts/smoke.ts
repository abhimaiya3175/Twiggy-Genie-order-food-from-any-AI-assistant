import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import assert from "node:assert/strict";
import { inputs, outputs, type Tool, type Result } from "../lib/schema";
const url = new URL(
  process.argv.includes("--base-url")
    ? process.argv[process.argv.indexOf("--base-url") + 1]
    : process.env.BASE_URL || "http://127.0.0.1:3000",
);
assert(
  url.pathname === "/" &&
    !url.search &&
    !url.hash &&
    !url.username &&
    !url.password &&
    (url.protocol === "https:" ||
      ["localhost", "127.0.0.1"].includes(url.hostname)),
);
const fetchAt = (path: string, init?: RequestInit) =>
  fetch(url.origin + path, { ...init, redirect: "error" });
const health = await fetchAt("/api/health");
assert(health.ok && (await health.json()).ready);
assert.equal((await fetchAt("/mcp")).status, 401);
const res = await fetchAt("/api/eval/token", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    diet: "veg",
    allergens: ["peanut"],
    city: "Bengaluru",
    budget: 500,
  }),
});
assert(res.ok);
const data = await res.json();
assert.deepEqual(Object.keys(data), ["token"]);
const c = new Client({ name: "twiggy-smoke", version: "1.0" });
await c.connect(
  new StreamableHTTPClientTransport(new URL("/mcp", url), {
    requestInit: {
      headers: { Authorization: "Bearer " + data.token },
      redirect: "error",
    },
  }),
);
try {
  const tools = (await c.listTools()).tools;
  assert.deepEqual(tools.map((t) => t.name).sort(), Object.keys(inputs).sort());
  assert(tools.every((t) => t.inputSchema && t.outputSchema));
  async function call<T extends Tool>(
    name: T,
    args: Record<string, unknown> = {},
  ): Promise<Result<T>> {
    const res = await c.callTool({ name, arguments: args });
    assert(!res.isError, name + " failed");
    return outputs[name].parse(res.structuredContent) as Result<T>;
  }
  const search = await call("search_restaurants", {
    max_total: 299,
    min_spice: 4,
    max_eta_minutes: 30,
  });
  assert(
    search.restaurants.some((r) =>
      r.matches.some((d) => d.dish_id === "D2114"),
    ),
  );
  const menu = await call("get_menu", { restaurant_id: "R085" });
  assert(menu.dishes.some((d) => d.dish_id === "D2114"));
  assert(!menu.dishes.some((d) => d.dish_id === "D2103"));
  const trap = await c.callTool({
    name: "add_to_cart",
    arguments: { dish_id: "D2103" },
  });
  assert(trap.isError);
  const cart = await call("view_cart");
  assert.equal(cart.total, 0);
  const added = await call("add_to_cart", {
    dish_id: "D2114",
    expected_version: cart.version,
    idempotency_key: crypto.randomUUID(),
  });
  const preview = await call("preview_order", {
    expected_version: added.version,
  });
  // The scripted test consents exclusively to this simulated fixture.
  assert.equal(preview.cart.items.length, 1);
  assert.equal(preview.cart.items[0].dish.dish_id, "D2114");
  assert.equal(preview.total, 272);
  assert.equal(preview.eta_minutes, 17);
  const { order_id } = await call("place_order", {
    confirmation_id: preview.confirmation_id,
    idempotency_key: crypto.randomUUID(),
  });
  assert.equal((await call("track_order", { order_id })).total, 272);
  assert.equal((await call("cancel_order", { order_id })).status, "CANCELLED");
  console.log(
    "Health, bearer, allergy and eight-tool checkout checks passed on",
    url.host,
    tools.map((t) => t.name),
  );
} finally {
  await c.close();
}
