import { z } from "zod";
import { authenticate, password, verify, mint } from "../../lib/auth";
import { fingerprint } from "../../lib/commerce";
import {
  basic,
  profile,
  centres,
  preferencePatch,
  type Profile,
} from "../../lib/schema";

import { pool, tx, check, origin, rate, Failure } from "../../lib/db";
import { distance, exclusions } from "../../lib/policy";
import { bounded, trusted } from "../../lib/http";
import {
  checkLocationRoute,
  localGeo,
  requestLocation,
  requireService,
  serviceAvailable,
} from "../../packages/domain/location";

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
export async function handle(
  req: Request,
  request_id: string,
  signed?: import("../../lib/auth").Actor,
) {
  const url = new URL(req.url),
    path = url.pathname.slice(5),
    method = req.method,
    route = method + " " + path;
  const ok = (data: unknown, status = 200, headers = {}) =>
    Response.json({ data, request_id }, { status, headers });
  trusted(req);
  checkLocationRoute(req);
  const location = requestLocation(req.headers);
  const location_verified = location ? location.lat !== undefined : localGeo();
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
          "delete from checkout.receipts where created<now()-interval '24 hours'",
        );
        await db.query(
          "delete from agent.turns where created<now()-interval '7 days'",
        );
        await db.query(
          "delete from checkout.previews where not used and expires<now()-interval '1 day'",
        );
        await db.query("delete from ops.limits where until_time<now()");
        await db.query(
          "delete from checkout.group_sessions where expires_at<now()-interval '1 day'",
        );
        await db.query("delete from identity.tokens where expires<now()");
        return {
          removed: (
            await db.query(
              "delete from checkout.users where id in (select id from checkout.users where email is null and created<now()-interval '2 days' limit 500)",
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
    await rate(path + (context.getStore()?.ip || "local"), evaluate ? 120 : 15);
    if (evaluate)
      check(process.env.EVAL_TOKEN_ENABLED !== "false", "DISABLED", 403);
    let p: Profile,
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
      const x = credentials
        .extend({
          profile: profile.partial({
            city: true,
            lat: true,
            lng: true,
            address: true,
          }),
        })
        .parse(body);
      email = x.email;
      const city =
        location?.city ??
        (!location && localGeo() ? x.profile.city : undefined) ??
        "Bengaluru";
      const [lat, lng] = centres[city];
      p = validate(
        profile.parse({
          ...x.profile,
          address: x.profile.address ?? "Demo delivery, " + city,
          city,
          lat: !location && localGeo() ? (x.profile.lat ?? lat) : lat,
          lng: !location && localGeo() ? (x.profile.lng ?? lng) : lng,
        }),
      );
      hash = await password(x.password);
    } else {
      const x = credentials.parse(body);
      const row = (
        await pool.query("select * from checkout.users where email=$1", [
          x.email,
        ])
      ).rows[0];
      await verify(x.password, row?.password);
      id = row.id;
      p = row.profile;
    }
    return tx(async (db) => {
      if (!id) {
        const created = await db.query(
          "insert into checkout.users(email,password,profile) values($1,$2,$3) on conflict do nothing returning id",
          [email, hash, p],
        );
        check(created.rowCount, "EMAIL_TAKEN");
        id = created.rows[0].id;
      }
      const service_available = serviceAvailable(req.headers, p);
      const { token } = await mint(
        db,
        id,
        evaluate ? "eval" : "session",
        undefined,
        undefined,
        service_available,
      );
      return evaluate
        ? Response.json({ token })
        : ok(
            { user_id: id, profile: p, service_available, location_verified },
            hash ? 201 : 200,
            {
              "Set-Cookie": cookie(token),
            },
          );
    });
  }
  const a =
      signed ??
      (await authenticate(
        req,
        route === "PATCH profile" && req.headers.has("authorization"),
      )),
    uid = a.uid,
    session = a.kind === "session";
  if (route !== "GET profile" && route !== "POST auth/logout")
    requireService(a.service_available);
  if (session && method !== "GET")
    check(req.headers.get("origin") === origin(), "ORIGIN", 403);

  if (path.startsWith("auth/") || path === "profile")
    check(
      session || (a.kind === "delegate" && route === "PATCH profile"),
      "SESSION_REQUIRED",
      403,
    );
  if (route === "POST auth/logout") {
    await pool.query("delete from identity.tokens where id=$1", [a.id]);
    return new Response(null, {
      status: 204,
      headers: { "Set-Cookie": cookie("") },
    });
  }
  if (route === "GET auth/tokens")
    return ok(
      (
        await pool.query(
          "select id,expires as expires_at from identity.tokens where uid=$1 and kind='personal'",
          [uid],
        )
      ).rows,
    );
  if (route === "POST auth/tokens") {
    await rate("reauth" + uid, 8);
    await verify(
      credentials.pick({ password: true }).parse(body).password,
      (
        await pool.query("select password from checkout.users where id=$1", [
          uid,
        ])
      ).rows[0].password,
    );
    return ok(await tx((db) => mint(db, uid, "personal")), 201);
  }
  if (route.startsWith("DELETE auth/tokens/")) {
    await pool.query(
      "delete from identity.tokens where uid=$1 and id=$2 and kind='personal'",
      [uid, z.uuid().parse(path.split("/")[2])],
    );
    return new Response(null, { status: 204 });
  }
  if (route === "GET profile" || route === "PATCH profile")
    return tx(async (db) => {
      const u = (
        await db.query(
          "select profile,version from checkout.users where id=$1 for update",
          [uid],
        )
      ).rows[0];
      if (method === "PATCH") {
        let patch = body;
        if (a.kind === "delegate") {
          const scoped = preferencePatch.parse(body);
          // The short-lived token authorizes this exact change at this version only.
          const permitted = await db.query(
            "select 1 from identity.tokens where id=$1 and uid=$2 and kind='delegate' and context=$3 and permit=$4 and expires>clock_timestamp()",
            [
              a.id,
              uid,
              a.context,
              fingerprint(["update_user_preferences", scoped]),
            ],
          );
          check(permitted.rowCount, "NOT_PERMITTED", 403);
          const { city } = scoped.changes;
          const pin =
            city && city !== u.profile.city
              ? { lat: centres[city][0], lng: centres[city][1] }
              : {};
          patch = {
            expected_version: scoped.expected_version,
            ...scoped.changes,
            ...pin,
          };
        }
        const { expected_version, ...rest } = patch;
        if (location || !localGeo())
          check(
            !("lat" in rest || "lng" in rest || "city" in rest),
            "AUTOMATIC_LOCATION",
            403,
          );
        check(expected_version === u.version, "STALE_PROFILE");
        check(Object.keys(rest).length, "EMPTY_PATCH", 422);
        const updated = validate(profile.parse({ ...u.profile, ...rest }));
        if (updated.city !== u.profile.city)
          check(
            !(
              await db.query(
                "select 1 from checkout.users where id=$1 and lines<>'{}'::jsonb",
                [uid],
              )
            ).rowCount,
            "CLEAR_CART_BEFORE_CHANGING_CITY",
          );
        u.profile = updated;
        await db.query(
          "update checkout.users set profile=$2,version=version+1,revision=revision+1 where id=$1",
          [uid, u.profile],
        );
        u.version++;
        await db.query(
          "update checkout.previews set void=true where uid=$1 and not used",
          [uid],
        );
      }
      if (a.kind === "delegate") {
        const { city, diet, budget, allergens, spice_limit, tone } = u.profile;
        return ok({
          city,
          diet,
          budget,
          allergens,
          spice_limit,
          tone,
          version: u.version,
        });
      }
      return ok({
        ...u.profile,
        version: u.version,
        service_available: a.service_available,
        location_verified,
        location_source: location || !localGeo() ? "automatic" : "pin",
      });
    });
  throw new Failure("NOT_FOUND", 404);
}
import { context } from "../../packages/observability";
