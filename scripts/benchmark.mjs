import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout as pause } from "node:timers/promises";
import { existsSync } from "node:fs";

const mode = process.argv[2] ?? "fallback";
assert(
  [
    "fallback",
    "configured",
    "flash38",
    "challenge",
    "challenge-sample",
    "challenge-live",
  ].includes(mode),
  "Use fallback, configured, flash38, challenge, challenge-sample or challenge-live",
);
if (!process.env.DATABASE_URL)
  process.loadEnvFile(
    existsSync(".env.twiggy-test") ? ".env.twiggy-test" : ".env",
  );
const db = new URL(process.env.DATABASE_URL);
assert(
  process.env.APP_ENV === "test" &&
    db.hostname === "127.0.0.1" &&
    db.pathname === "/twiggy_test",
);
const env = { ...process.env };
for (const key of [
  "SERVICE",
  "RAILWAY_SERVICE_NAME",
  "RABBITMQ_URL",
  "REDIS_URL",
  "PORT",
  "VERCEL",
  "VERCEL_URL",
  "IDENTITY_URL",
  "AGENT_URL",
  "CART_URL",
  "ORDER_URL",
  "GATEWAY_URL",
  "CATALOGUE_URL",
])
  delete env[key];
env.BIND_ADDRESS = "127.0.0.1";
env.BASE_URL = "http://127.0.0.1:4100";
env.EVAL_TOKEN_ENABLED = "true";
env.TWIGGY_EVAL_RUN = mode;
const live = mode !== "fallback" && mode !== "challenge";
if (!live) env.GOOGLE_GENERATIVE_AI_API_KEY = "";
else {
  assert(
    env.GOOGLE_GENERATIVE_AI_API_KEY &&
      Number(env.DAILY_MODEL_BUDGET_USD) > 0 &&
      Number(env.DAILY_MODEL_CALL_LIMIT) > 0,
    "Configure provider credentials and positive limits",
  );
  if (mode === "flash38") {
    env.GENIE_MODEL = "gemini-3.8-flash";
    const jan = Date.now() >= Date.parse("2027-01-01T00:00:00Z");
    env.MODEL_PRICING_JSON = JSON.stringify({
      model: env.GENIE_MODEL,
      date: jan ? "2027-01-01" : "2026-12-26",
      input: jan ? 1.5 : 0.75,
      output: jan ? 7.5 : 3.75,
      cached: jan ? 0.15 : 0.075,
    });
  }
  assert.equal(JSON.parse(env.MODEL_PRICING_JSON).model, env.GENIE_MODEL);
}
const health = () =>
  fetch(env.BASE_URL + "/ready", {
    redirect: "error",
    signal: AbortSignal.timeout(2000),
  }).catch(() => null);
assert(
  !(await health()),
  "Stop the local gateway on port 4100 before benchmarking",
);
const server = spawn(process.execPath, ["--import", "tsx", "apps/service.ts"], {
  env,
  stdio: "inherit",
});
try {
  let ready = false;
  for (let i = 0; i < 480; i++) {
    assert.equal(server.exitCode, null, "Local backend exited");
    await pause(250);
    const r = await health();
    if (r?.ok && (await r.json()).ready) {
      ready = true;
      break;
    }
  }
  assert(ready && server.exitCode === null, "Test backend is unavailable");
  const job = spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      mode.startsWith("challenge") ? "scripts/challenge.ts" : "scripts/eval.ts",
      "--all",
      ...(live ? ["--require-model"] : []),
    ],
    { env: { ...env, GOOGLE_GENERATIVE_AI_API_KEY: "" }, stdio: "inherit" },
  );
  const [exit] = await once(job, "exit");
  process.exitCode = exit ?? 1;
} finally {
  if (server.exitCode === null) server.kill();
}
