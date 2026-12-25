import { z } from "zod";
import { authenticate, password, verify, mint } from "../../../lib/auth";
import {
  basic,
  profile,
  centres,
  type Profile,
  type Tool,
} from "../../../lib/schema";
import { execute, renderOrder } from "../../../lib/commerce";
import { pool, tx, check, origin, rate, Failure } from "../../../lib/db";
import { distance, exclusions } from "../../../lib/policy";
import { fail, bounded, stream, trusted } from "../../../lib/http";
import { chat } from "../../../lib/chat";
export const maxDuration = 60;
const credentials = z.strictObject({
  email: z.email().max(254).toLowerCase(),
  password: z.string().min(10).max(128),
});
function validate(p: Profile) {
  const [lat, lng] = centres[p.city];
  check(distance(lat, lng, p.lat, p.lng) <= 50, "OUTSIDE_SERVICE_AREA", 422);
  return { ...p, allergens: exclusions(p.allergens) };
}
const cookie = (token: string) =>
  "twiggy=" +
  token +
  "; HttpOnly; SameSite=Strict; Path=/; Max-Age=" +
  (token ? 604800 : 0) +
  (origin().startsWith("https:") ? "; Secure" : "");
async function handle(req: Request, request_id: string) {
  const url = new URL(req.url),
    path = url.pathname.slice(5),
    method = req.method,
    route = method + " " + path;
  const ok = (data: unknown, status = 200, headers = {}) =>
    Response.json({ data, request_id }, { status, headers });
  trusted(req);
  if (route === "GET health") {
    const r = await pool.query(
      "select (select count(*) from dishes)=3000 and (select count(*) from restaurants)=120 ready",
    );
    const ready =
      r.rows[0].ready &&
      !!process.env.DATABASE_URL &&
      (!process.env.VERCEL ||
        !!(
          process.env.APP_ORIGIN &&
          process.env.GOOGLE_GENERATIVE_AI_API_KEY &&
          process.env.GENIE_MODEL
        ));
    return Response.json({ ready }, { status: ready ? 200 : 503 });
  }
  if (route === "GET cron/cleanup") {
    check(
      process.env.CRON_SECRET &&
        req.headers.get("authorization") ===
          "Bearer " + process.env.CRON_SECRET,
      "UNAUTHORIZED",
      401,
    );
    return ok(
      await tx(async (db) => {
        check(
          (await db.query("select pg_try_advisory_xact_lock(9874) locked"))
            .rows[0].locked,
          "BUSY",
        );
        await db.query(
          "delete from receipts where created<now()-interval '24 hours'",
        );
        await db.query(
          "delete from turns where created<now()-interval '7 days'",
        );
        await db.query(
          "delete from previews where not used and expires<now()-interval '1 day'",
        );
        await db.query("delete from limits where until_time<now()");
        await db.query("delete from tokens where expires<now()");
        return {
          removed: (
            await db.query(
              "delete from users where id in (select id from users where email is null and created<now()-interval '2 days' limit 500)",
            )
          ).rowCount,
        };
      }),
    );
  }
  const body = ["POST", "PATCH"].includes(method)
    ? z.record(z.string(), z.unknown()).parse(JSON.parse(await bounded(req)))
    : {};
  if (
    ["POST auth/login", "POST auth/signup", "POST eval/token"].includes(route)
  ) {
    const evaluate = path === "eval/token";
    await rate(
      path +
        ((process.env.VERCEL
          ? req.headers.get("x-vercel-forwarded-for")
          : null) || "local"),
      evaluate ? 120 : 15,
    );
    if (evaluate)
      check(process.env.EVAL_TOKEN_ENABLED !== "false", "DISABLED", 403);
    let p: Profile | undefined,
      email: string | undefined,
      hash: string | undefined,
      id: string;
    if (evaluate) {
      const b = basic.parse(body),
        [lat, lng] = centres[b.city];
      p = validate({
        ...b,
        lat,
        lng,
        address: "Demo delivery, " + b.city,
        remember_usual: false,
      });
    } else if (path === "auth/signup") {
      const x = credentials.extend({ profile }).parse(body);
      email = x.email;
      p = validate(x.profile);
      hash = await password(x.password);
    } else {
      const x = credentials.parse(body);
      const row = (
        await pool.query("select * from users where email=$1", [x.email])
      ).rows[0];
      await verify(x.password, row?.password);
      id = row.id;
      p = row.profile;
    }
    return tx(async (db) => {
      if (!id) {
        const created = await db.query(
          "insert into users(email,password,profile) values($1,$2,$3) on conflict do nothing returning id",
          [email, hash, p],
        );
        check(created.rowCount, "EMAIL_TAKEN");
        id = created.rows[0].id;
      }
      const { token } = await mint(db, id, evaluate ? "eval" : "session");
      return evaluate
        ? Response.json({ token })
        : ok({ user_id: id, profile: p }, hash ? 201 : 200, {
            "Set-Cookie": cookie(token),
          });
    });
  }
  const a = await authenticate(req),
    uid = a.uid,
    session = a.kind === "session";
  if (session && method !== "GET")
    check(req.headers.get("origin") === origin(), "ORIGIN", 403);
  await rate("api" + uid, 180);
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
  if (path.startsWith("auth/") || path === "profile")
    check(session, "SESSION_REQUIRED", 403);
  if (route === "POST auth/logout") {
    await pool.query("delete from tokens where id=$1", [a.id]);
    return new Response(null, {
      status: 204,
      headers: { "Set-Cookie": cookie("") },
    });
  }
  if (route === "GET auth/tokens")
    return ok(
      (
        await pool.query(
          "select id,expires as expires_at from tokens where uid=$1 and kind='personal'",
          [uid],
        )
      ).rows,
    );
  if (route === "POST auth/tokens") {
    await rate("reauth" + uid, 8);
    await verify(
      credentials.pick({ password: true }).parse(body).password,
      (await pool.query("select password from users where id=$1", [uid]))
        .rows[0].password,
    );
    return ok(await tx((db) => mint(db, uid, "personal")), 201);
  }
  if (route.startsWith("DELETE auth/tokens/")) {
    await pool.query(
      "delete from tokens where uid=$1 and id=$2 and kind='personal'",
      [uid, z.uuid().parse(path.split("/")[2])],
    );
    return new Response(null, { status: 204 });
  }
  if (route === "GET profile" || route === "PATCH profile")
    return tx(async (db) => {
      const u = (
        await db.query(
          "select profile,version from users where id=$1 for update",
          [uid],
        )
      ).rows[0];
      if (method === "PATCH") {
        const { expected_version, ...rest } = body;
        check(expected_version === u.version, "STALE_PROFILE");
        check(Object.keys(rest).length, "EMPTY_PATCH", 422);
        const updated = validate(profile.parse({ ...u.profile, ...rest }));
        if (updated.city !== u.profile.city)
          check(
            !(
              await db.query(
                "select 1 from users where id=$1 and lines<>'{}'::jsonb",
                [uid],
              )
            ).rowCount,
            "CLEAR_CART_BEFORE_CHANGING_CITY",
          );
        u.profile = updated;
        await db.query(
          "update users set profile=$2,version=version+1,revision=revision+1 where id=$1",
          [uid, u.profile],
        );
        u.version++;
        await db.query(
          "update previews set void=true where uid=$1 and not used",
          [uid],
        );
      }
      return ok({ ...u.profile, version: u.version, location_source: "pin" });
    });
  if (path === "chat" || path.startsWith("chat/")) {
    check(a.kind !== "personal", "FORBIDDEN", 403);
    if (route === "POST chat") {
      await rate("chat" + uid, 20);
      return chat(a, body);
    }
    if (method === "GET") {
      const id = z.uuid().parse(path.split("/")[1]);
      const rows = await pool.query(
        "select id,events from turns where chat=$1 and uid=$2 order by created desc limit 20",
        [id, uid],
      );
      check(rows.rowCount, "NOT_FOUND", 404);
      return ok({
        conversation_id: id,
        turns: rows.rows.reverse(),
        next_cursor: null,
      });
    }
  }
  if (route === "GET orders") {
    const { limit, cursor } = z
      .strictObject({
        limit: z.int().min(1).max(25).default(10),
        cursor: z.uuid().optional(),
      })
      .parse(params);
    const rows = (
      await pool.query(
        `select *,clock_timestamp() stamp from orders where uid=$1 and ($2::uuid is null or (placed,id)<(select placed,id from orders where uid=$1 and id=$2)) order by placed desc,id desc limit $3`,
        [uid, cursor, limit + 1],
      )
    ).rows;
    return ok({
      orders: rows.slice(0, limit).map(renderOrder),
      next_cursor: rows.length > limit ? rows[limit - 1].id : null,
    });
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
      return stream(async (emit, closed) => {
        let last = Number(req.headers.get("last-event-id") || 0);
        for (let i = 0; i < 22 && !closed() && !req.signal.aborted; i++) {
          if (i) order = await read();
          const seq = order.history.at(-1).seq;
          if (i === 0 || last !== seq || i % 5 === 0) emit("order", order, seq);
          if (i > 0 && last !== seq)
            for (const event of order.history)
              if (event.seq > last) emit("status", event, event.seq);
          last = seq;
          if (seq >= 5) return;
          await new Promise((r) => setTimeout(r, 2000));
        }
      });
    }
  }
  throw new Failure("NOT_FOUND", 404);
}
async function api(req: Request) {
  const id = crypto.randomUUID();
  const response = await handle(req, id).catch(fail);
  response.headers.set("X-Request-ID", id);
  response.headers.set("Cache-Control", "no-store, no-transform");
  return response;
}
export { api as POST, api as PATCH, api as DELETE, api as GET };
