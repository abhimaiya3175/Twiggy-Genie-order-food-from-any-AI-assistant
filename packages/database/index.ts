import { count } from "./cache";
import { Pool, type PoolClient } from "pg";
import { createHash, randomBytes } from "node:crypto";
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 6,
  connectionTimeoutMillis: 4000,
  statement_timeout: 8000,
  idleTimeoutMillis: 10000,
});
export type DB = PoolClient;
export const digest = (v: string) =>
  createHash("sha256").update(v).digest("hex");
export const secret = () => randomBytes(32).toString("base64url");
export class Failure extends Error {
  constructor(
    public code: string,
    public status = 409,
  ) {
    super(code);
  }
}
export function check(
  valid: unknown,
  code: string,
  status = 409,
): asserts valid {
  if (!valid) throw new Failure(code, status);
}
export async function tx<T>(fn: (db: DB) => Promise<T>) {
  const db = await pool.connect();
  try {
    await db.query("begin");
    const result = await fn(db);
    await db.query("commit");
    return result;
  } catch (e) {
    await db.query("rollback");
    throw e;
  } finally {
    db.release();
  }
}
export const origin = () => process.env.APP_ORIGIN || "http://127.0.0.1:3000";
export async function rate(key: string, max: number, seconds = 60) {
  const n = await count(
    digest((process.env.RATE_HASH_SECRET || "") + key),
    seconds,
  );
  if (n !== undefined) {
    check(n <= max, "RATE_LIMITED", 429);
    return;
  }
  const { rows } = await pool.query(
    `insert into ops.limits values($1,now()+$2*interval '1 second',1)
on conflict(bucket) do update set n=case when limits.until_time<=now() then 1 else limits.n+1 end,
until_time=case when limits.until_time<=now() then excluded.until_time else limits.until_time end returning n`,
    [digest((process.env.RATE_HASH_SECRET || "") + key), seconds],
  );
  check(rows[0].n <= max, "RATE_LIMITED", 429);
}
