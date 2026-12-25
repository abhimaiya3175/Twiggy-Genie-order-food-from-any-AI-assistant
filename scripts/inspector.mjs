import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
const url = new URL(process.env.BASE_URL || "http://127.0.0.1:3000");
assert(
  (url.protocol === "https:" || url.hostname === "127.0.0.1") &&
    !url.username &&
    !url.password,
);
const r = await fetch(url.origin + "/api/eval/token", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    diet: "veg",
    allergens: ["peanut"],
    city: "Bengaluru",
  }),
  redirect: "error",
});
assert(r.ok);
const { token } = await r.json();
const child = spawnSync(
  process.execPath,
  [
    "node_modules/@modelcontextprotocol/inspector/clients/launcher/build/index.js",
    "--cli",
    url.origin + "/mcp",
    "--method",
    "tools/list",
    "--header",
    "Authorization: Bearer " + token,
  ],
  { encoding: "utf8", timeout: 30000 },
);
if (child.status !== 0)
  throw Error("Inspector discovery failed " + child.status);
for (const name of [
  "search_restaurants",
  "get_menu",
  "view_cart",
  "add_to_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
])
  assert(child.stdout.includes(name), name);
console.log("MCP Inspector discovered all eight tools");
