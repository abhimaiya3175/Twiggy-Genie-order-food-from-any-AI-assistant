import { existsSync } from "node:fs";
import assert from "node:assert/strict";
import { z } from "zod";
const file = existsSync(".env.twiggy-test") ? ".env.twiggy-test" : ".env";
if (!process.env.DATABASE_URL && existsSync(file)) process.loadEnvFile(file);
const env = process.env;
assert.equal(process.versions.node.split(".")[0], "24");
assert(
  ["development", "test", "preview", "production"].includes(env.APP_ENV || ""),
  "Set APP_ENV",
);
assert(
  env.APP_ORIGIN && new URL(env.APP_ORIGIN).origin === env.APP_ORIGIN,
  "Set APP_ORIGIN without a trailing slash",
);
assert(env.DATABASE_URL, "Set DATABASE_URL");
const db = new URL(env.DATABASE_URL);
assert(["postgres:", "postgresql:"].includes(db.protocol));
if (env.APP_ENV === "test")
  assert(
    db.hostname === "127.0.0.1" && db.pathname === "/twiggy_test",
    "Expected isolated local test database",
  );
if (["production", "preview"].includes(env.APP_ENV!)) {
  assert(env.APP_ORIGIN.startsWith("https://"), "Use HTTPS");
  assert(
    db.searchParams.get("sslmode") === "verify-full",
    "Use sslmode=verify-full",
  );
  for (const key of [
    "GOOGLE_GENERATIVE_AI_API_KEY",
    "GENIE_MODEL",
    "MODEL_PRICING_JSON",
    "RATE_HASH_SECRET",
    "CRON_SECRET",
  ])
    assert(env[key], key + " missing");
  assert(
    env.CRON_SECRET!.length >= 32 &&
      env.RATE_HASH_SECRET!.length >= 32 &&
      env.CRON_SECRET !== env.RATE_HASH_SECRET,
    "Separate long secrets required",
  );
  assert(Number(env.DAILY_MODEL_BUDGET_USD) > 0, "Set DAILY_MODEL_BUDGET_USD");
  assert(
    z.coerce.number().int().positive().safeParse(env.DAILY_MODEL_CALL_LIMIT)
      .success,
    "Set DAILY_MODEL_CALL_LIMIT",
  );
  const prices = z
    .object({
      model: z.string(),
      date: z.iso.date(),
      input: z.number().positive(),
      cached: z.number().nonnegative(),
      output: z.number().positive(),
    })
    .parse(JSON.parse(env.MODEL_PRICING_JSON!));
  assert(prices.model === env.GENIE_MODEL, "Check rate card model");
  assert(
    env.EVAL_TOKEN_ENABLED === "true",
    "Enable eval on the competition deployment",
  );
}
console.log("Environment checks passed");
