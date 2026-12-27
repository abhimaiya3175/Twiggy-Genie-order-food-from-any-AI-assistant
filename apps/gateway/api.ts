import { z } from "zod";
import { groupView, type Tool } from "../../lib/schema";
import { rate, Failure, origin, check } from "../../lib/db";
import { bounded, trusted, stream, fail, voiceBodyLimit } from "../../lib/http";
import {
  remote,
  authenticate,
  execute,
  requestHeaders,
} from "../../packages/sdk";
import { trace } from "../../packages/observability";
import { lease } from "../../packages/database/cache";
import {
  requireService,
  requestLocation,
} from "../../packages/domain/location";
export async function handle(req: Request, request_id: string) {
  const url = new URL(req.url),
    path = url.pathname.slice(5),
    method = req.method,
    route = method + " " + path;
  const ok = (data: unknown, status = 200, headers = {}) =>
    Response.json({ data, request_id }, { status, headers });
  trusted(req);

  const identity =
    path.startsWith("auth/") ||
    path === "profile" ||
    path === "eval/token" ||
    path === "cron/cleanup";
  const voice = route === "POST voice/transcribe";
  const group = /^POST groups(?:\/(?:view|items))?$/.test(route);
  const agent = voice || path === "chat" || path.startsWith("chat/");
  const a = identity ? undefined : await authenticate(req);
  if (a) requireService(a.service_available);
  // A stale tab may veto an operation, never select the city.
  const expected = req.headers.get("x-twiggy-expected-city");
  const current = a?.effective_city ?? requestLocation(req.headers)?.city;
  if (expected && current && route !== "POST auth/logout")
    check(expected === current, "CITY_CHANGED", 409);
  if (a?.kind === "session" && method !== "GET")
    check(req.headers.get("origin") === origin(), "ORIGIN", 403);
  if (a) await rate("api" + a.uid, 180);
  if (route === "POST groups" && a) await rate("groups:" + a.uid, 10);
  if (identity || agent || group || route === "GET orders") {
    const upstream = await remote(
      identity ? "identity" : agent ? "agent" : group ? "cart" : "order",
      {
        action: "api",
        actor: a,
        method,
        path: url.pathname + url.search,
        headers: requestHeaders(req, identity),
        body: ["POST", "PATCH"].includes(method)
          ? await bounded(req, voice ? voiceBodyLimit : undefined)
          : undefined,
      },
      req.signal,
    );
    return new Response(upstream.body, {
      status: upstream.status,
      headers: upstream.headers,
    });
  }
  check(a, "UNAUTHORIZED", 401);
  const session = a.kind === "session";
  const body = ["POST", "PATCH"].includes(method)
    ? z.record(z.string(), z.unknown()).parse(JSON.parse(await bounded(req)))
    : {};
  const params: Record<string, unknown> = {};
  for (const [k, v] of url.searchParams) {
    check(
      !Object.hasOwn(params, k) && /^[a-z_]+$/.test(k),
      "INVALID_QUERY",
      422,
    );
    params[k] = [
      "limit",
      "offset",
      "quantity",
      "max_total",
      "max_eta_minutes",
      "min_rating",
      "min_dish_rating",
      "min_price",
      "max_price",
      "max_spice",
      "min_spice",
    ].includes(k)
      ? Number(v)
      : k === "veg"
        ? z.stringbool().parse(v)
        : k === "exclude_allergens"
          ? v.split(",")
          : v;
  }
  const key = req.headers.get("idempotency-key");
  if (key) {
    check(
      !body.idempotency_key || body.idempotency_key === key,
      "KEY_CONFLICT",
    );
    body.idempotency_key = key;
  }
  const call = async (tool: Tool, args: unknown) => {
    const data = await execute(a, tool, args);
    return data.code
      ? Response.json(data, { status: 409 })
      : ok(data, tool === "place_order" && !data.replayed ? 201 : 200);
  };
  if (route === "GET restaurants") return call("search_restaurants", params);
  if (/^GET restaurants\/[^/]+\/menu$/.test(route))
    return call("get_menu", {
      restaurant_id: path.split("/")[1],
      filters: params,
    });
  if (route === "GET cart") return call("view_cart", {});
  if (route === "POST groups/preview" || route === "POST groups/orders") {
    groupView.shape.group_invite.parse(body.group_invite);
    return call(
      path === "groups/preview" ? "preview_order" : "place_order",
      body,
    );
  }
  if (route === "POST cart/items") {
    if (session)
      check(
        body.expected_version && body.idempotency_key,
        "VERSION_AND_KEY_REQUIRED",
        422,
      );
    return call("add_to_cart", body);
  }
  if (route === "POST orders/preview" || route === "POST orders") {
    check(!session, "USE_CHAT", 403);
    return call(path === "orders" ? "place_order" : "preview_order", body);
  }
  const [, order_id, action] = path.split("/");
  if (/^orders\/[^/]+(\/events|\/cancel)?$/.test(path)) {
    if (method === "POST" && action === "cancel")
      return call("cancel_order", { ...body, order_id });
    if (method === "GET" && !action) return call("track_order", { order_id });
    if (method === "GET" && action === "events") {
      const read = () => execute(a, "track_order", { order_id });
      let order = await read();
      const release = await lease(a.uid);
      return stream(async (emit, closed) => {
        try {
          let last = Number(req.headers.get("last-event-id") || 0);
          for (let i = 0; i < 22 && !closed() && !req.signal.aborted; i++) {
            if (i) order = await read();
            const seq = order.history.at(-1).seq;
            if (i === 0 || last !== seq || i % 5 === 0)
              emit("order", order, seq);
            if (i > 0 && last !== seq)
              for (const event of order.history)
                if (event.seq > last) emit("status", event, event.seq);
            last = seq;
            if (seq >= 5) return;
            await new Promise((r) => setTimeout(r, 2000));
          }
        } finally {
          await release();
        }
      });
    }
  }
  throw new Failure("NOT_FOUND", 404);
}
async function api(req: Request) {
  const id = trace();
  const response = await handle(req, id).catch(fail);
  response.headers.set("X-Request-ID", id);
  response.headers.set("Cache-Control", "no-store, no-transform");
  return response;
}
export { api };
