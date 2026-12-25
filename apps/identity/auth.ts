import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { pool, check, secret, digest, type DB } from "../../lib/db";
export type Actor = {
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
  kind: string,
  parent?: string,
  context?: string,
) {
  const token = secret();
  const { rows } = await db.query(
    `insert into identity.tokens(uid,digest,kind,expires,parent,context)
values($1,$2,$3,least(now()+$4::interval,(select expires from identity.tokens where id=$5)),$5,$6) returning id,expires as expires_at`,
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
      parent,
      context,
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
      "select uid,id,kind,context from identity.tokens where digest=$1 and expires>clock_timestamp()",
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
  return a;
}
