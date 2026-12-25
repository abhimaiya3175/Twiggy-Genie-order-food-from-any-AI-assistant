import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import assert from "node:assert/strict";
const url = new URL(
  process.argv.includes("--base-url")
    ? process.argv[process.argv.indexOf("--base-url") + 1]
    : process.env.BASE_URL || "http://127.0.0.1:3000",
);
assert(
  !url.username &&
    !url.password &&
    (url.protocol === "https:" ||
      ["localhost", "127.0.0.1"].includes(url.hostname)),
);
const fetchAt = (path: string, init?: RequestInit) =>
  fetch(url.origin + path, { ...init, redirect: "error" });
assert((await fetchAt("/api/health")).ok);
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
  assert.equal(tools.length, 8);
  const result = await c.callTool({
    name: "get_menu",
    arguments: { restaurant_id: "R085" },
  });
  assert(!result.isError);
  assert(JSON.stringify(result.structuredContent).includes("D2114"));
  assert(!JSON.stringify(result.structuredContent).includes("D2103"));
  console.log(
    "Health, bearer, discovery and allergy checks passed on",
    url.host,
    tools.map((t) => t.name),
  );
} finally {
  await c.close();
}
