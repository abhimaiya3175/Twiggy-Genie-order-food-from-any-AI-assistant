import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import type { Actor } from "../../lib/auth";
import { inputs, outputs, type Tool } from "../../lib/schema";
import { execute, authenticate } from "../../packages/sdk";
import { Failure, rate } from "../../lib/db";
import { bounded, fail, trusted } from "../../lib/http";
import { requireService } from "../../packages/domain/location";
export const maxDuration = 20;
const descriptions: Record<Tool, string> = {
  search_restaurants:
    "Open restaurants with eligible dishes. Prices and maximum total in INR, ETA in minutes.",
  get_menu:
    "Read eligible dishes for one restaurant. Check orderable before adding.",
  view_cart: "Read your cart, version, eligibility and INR total.",
  add_to_cart:
    "Edit cart, invalidating approvals. Add dish_id and quantity or an atomic items array of dish_id and quantity pairs. Set absolute quantity, remove, clear or replace with replacement_dish_id. Persist constraints.",
  preview_order:
    "Validate cart and issue five-minute confirmation. Display all items, total INR and ETA and ask for consent.",
  place_order:
    "Only after separate approval. Over INR 2000 ask again and resubmit confirmation with challenge_id and fresh key.",
  track_order: "Get current simulated order status and history.",
  cancel_order: "Cancel owned order only before preparation.",
};
function server(a: Actor) {
  const s = new McpServer({ name: "twiggy", version: "1.0.0" });
  for (const t of Object.keys(inputs) as Tool[]) {
    s.registerTool(
      t,
      {
        description: descriptions[t],
        inputSchema: inputs[t],
        outputSchema: outputs[t],
        annotations: {
          readOnlyHint: [
            "get_menu",
            "view_cart",
            "track_order",
            "search_restaurants",
          ].includes(t),
        },
      },
      async (args: unknown) => {
        try {
          const data = await execute(a, t, args);
          const content = [
            { type: "text" as const, text: JSON.stringify(data) },
          ];
          return data.code
            ? { isError: true, content }
            : { structuredContent: data, content };
        } catch (e) {
          return {
            isError: true,
            content: [
              {
                type: "text" as const,
                text: JSON.stringify({
                  code: e instanceof Failure ? e.code : "INVALID_REQUEST",
                }),
              },
            ],
          };
        }
      },
    );
  }
  return s;
}
async function route(req: Request) {
  try {
    const from = trusted(req, true);
    const headers = new Headers({
      "Cache-Control": "no-store",
      "X-Request-ID": crypto.randomUUID(),
    });
    if (from) {
      headers.set("Access-Control-Allow-Origin", from);
      headers.set("Vary", "Origin");
    }
    if (req.method === "OPTIONS") {
      headers.set(
        "Access-Control-Allow-Headers",
        "authorization, content-type, mcp-protocol-version, mcp-session-id, mcp-method, mcp-name, accept",
      );
      headers.set("Access-Control-Allow-Methods", "POST,OPTIONS");
      return new Response(null, { status: 204, headers });
    }
    const a = await authenticate(req, true);
    requireService(a.service_available);
    if (req.method !== "POST")
      return new Response(null, {
        status: 405,
        headers: { Allow: "POST, OPTIONS" },
      });
    await rate("mcp" + a.uid, 240);
    const body = await bounded(req);
    const response = await createMcpHandler(() => server(a), {
      legacy: "stateless",
    }).fetch(
      new Request(req.url, { method: "POST", headers: req.headers, body }),
    );
    headers.forEach((v, k) => response.headers.set(k, v));
    return response;
  } catch (e) {
    return fail(e);
  }
}
export { route };
