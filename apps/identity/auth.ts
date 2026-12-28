import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { pool, check, secret, digest, type DB } from "../../lib/db";
import {
  effectiveCity,
  type City,
  requestLocation,
} from "../../packages/domain/location";
export type Actor = {
  service_available: boolean;
  effective_city: City | null;
  uid: string;
  kind: "delegate" | "eval" | "session" | "personal";
  id: string;
  context: string | undefined;
  permit?: string;
};
export async function password(
  value: string,
  salt = randomBytes(16).toString("hex"),
) {
  const hash = await new Promise<Buffer>((resolve, reject) =>
    scrypt(value, salt, 64, { N: 32768, maxmem: 67108864 }, (e, k) =>
      e ? reject(e) : resolve(k),
    ),
  );
  return salt + ":" + hash.toString("hex");
}
export async function verify(value: string, stored?: string) {
  const actual = await password(value, stored?.split(":")[0]);
  check(
    stored && timingSafeEqual(Buffer.from(actual), Buffer.from(stored)),
    "INVALID_LOGIN",
    401,
  );
}
export async function mint(
  db: DB,
  uid: string,
  grant:
    | { kind: "personal" }
    | { kind: "session" | "eval"; service_available: boolean }
    | { kind: "delegate"; parent: string; context: string; city: City },
) {
  const { kind } = grant;
  const delegate = grant.kind === "delegate" ? grant : undefined;
  const token = secret();
  const { rows } = await db.query(
    `insert into identity.tokens(uid,digest,kind,expires,parent,context,permit,delegate_city)
values($1,$2,$3,least(now()+$4::interval,(select expires from identity.tokens where id=$5)),$5,$6,$7,$8) returning id,expires as expires_at`,
    [
      uid,
      digest(token),
      kind,
      kind === "delegate"
        ? "60 seconds"
        : kind === "eval"
          ? "24 hours"
          : kind === "session"
            ? "7 days"
            : "30 days",
      delegate?.parent,
      delegate?.context,
      "service_available" in grant && !grant.service_available
        ? "location-blocked"
        : null,
      delegate?.city,
    ],
  );
  return { ...rows[0], token };
}
export async function authenticate(req: Request, mcp = false): Promise<Actor> {
  const header = req.headers.get("authorization"),
    cookie = req.headers.get("cookie")?.match(/(?:^|; )twiggy=([\w-]+)/)?.[1];
  check(!(cookie && header), "MIXED_AUTH", 400);
  const token = header ? header.match(/^Bearer ([\w-]+)$/i)?.[1] : cookie;
  check(token, "UNAUTHORIZED", 401);
  const a = (
    await pool.query(
      `select t.uid,t.id,t.kind,t.context,t.permit,t.delegate_city,
        (u.profile->>'lat')::float8 lat,(u.profile->>'lng')::float8 lng
        from identity.tokens t join checkout.users u on u.id=t.uid
        where t.digest=$1 and t.expires>clock_timestamp()`,
      [digest(token)],
    )
  ).rows[0];
  check(
    a &&
      (header ? a.kind !== "session" : a.kind === "session") &&
      (mcp ? a.kind !== "session" : a.kind !== "delegate"),
    "UNAUTHORIZED",
    401,
  );

  const { lat, lng, permit, delegate_city, ...actor } = a;
  // A delegate can only use the city verified for this one chat turn. Its
  // internal MCP requests have no end-user geo headers.
  const observed =
    a.kind === "delegate" ? requestLocation(req.headers) : undefined;
  const effective_city =
    a.kind === "delegate"
      ? !observed || observed.city === delegate_city
        ? delegate_city
        : null
      : effectiveCity(
          req.headers,
          { lat, lng },
          permit !== "location-blocked",
          a.uid,
        );
  return { ...actor, effective_city, service_available: !!effective_city };
}
