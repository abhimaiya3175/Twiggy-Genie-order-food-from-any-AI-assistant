import { Redis } from "ioredis";
import { Failure, check } from "./index";
let client: Redis | undefined;
export function cache() {
  if (!process.env.REDIS_URL) return;
  if (!client) {
    const url = new URL(process.env.REDIS_URL);
    client = new Redis(process.env.REDIS_URL, {
      ...(url.protocol === "rediss:"
        ? { tls: { servername: url.hostname, rejectUnauthorized: true } }
        : {}),
      maxRetriesPerRequest: 1,
      connectTimeout: 1200,
      commandTimeout: 2000,
    });
    client.on("error", () => {});
  }
  return client;
}
export async function count(key: string, seconds: number) {
  const c = cache();
  if (!c) return;
  try {
    return Number(
      await c.eval(
        "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n",
        1,
        "rate:" + key,
        seconds,
      ),
    );
  } catch {
    throw new Failure("RATE_STORE_UNAVAILABLE", 503);
  }
}
export async function lease(uid: string) {
  const c = cache();
  if (!c) return async () => {};
  const key = "stream:" + uid,
    id = crypto.randomUUID(),
    now = Date.now();
  const ok = await c
    .eval(
      "redis.call('ZREMRANGEBYSCORE',KEYS[1],0,ARGV[1]); if redis.call('ZCARD',KEYS[1])>=3 then return 0 end; redis.call('ZADD',KEYS[1],ARGV[2],ARGV[3]);redis.call('EXPIRE',KEYS[1],60);return 1",
      1,
      key,
      now,
      now + 50000,
      id,
    )
    .catch(() => {
      throw new Failure("LEASE_UNAVAILABLE", 503);
    });
  check(ok, "RATE_LIMITED", 429);
  return async () => {
    await c.zrem(key, id).catch(() => {});
  };
}
