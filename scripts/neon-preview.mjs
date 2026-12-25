import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
import { once } from "node:events";

const env = process.env;
assert(
  env.NEON_BRANCH === "twiggy-preview" && env.NEON_BRANCH_ID?.startsWith("br-"),
  "Run neon checkout twiggy-preview first",
);
const db = new URL(env.DATABASE_URL);
assert(
  db.hostname.endsWith(".neon.tech") && db.password,
  "Missing Neon preview connection",
);
db.searchParams.set("sslmode", "verify-full");
env.DATABASE_URL = db.href;
env.APP_ENV = "development";
env.APP_ORIGIN = "http://127.0.0.1:3000";
env.BIND_ADDRESS = "127.0.0.1";
env.EVAL_TOKEN_ENABLED = "true";
env.BASE_URL = env.APP_ORIGIN;
delete env.SERVICE;
delete env.PORT;
delete env.DATABASE_URL_UNPOOLED;
delete env.DIRECT_DATABASE_URL;
for (const role of [
  "GATEWAY",
  "CART",
  "CATALOGUE",
  "ORDER",
  "IDENTITY",
  "AGENT",
])
  delete env[role + "_URL"];
const { start } = await import("./local.mjs");
const servers = start();
function stop() {
  for (const s of servers) if (s.exitCode === null && !s.killed) s.kill();
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, stop);
try {
  for (let i = 0; i < 60; i++) {
    assert(
      servers.every((s) => s.exitCode === null),
      "Preview service stopped",
    );
    await pause(500);
    const backend = await fetch("http://127.0.0.1:4100/ready").catch(
      () => null,
    );
    if (!backend?.ok) {
      assert(i < 59, "Neon gateway startup failed");
      continue;
    }
    const res = await fetch(env.APP_ORIGIN + "/api/health", {
      signal: AbortSignal.timeout(6000),
    }).catch(() => null);
    if (res?.ok) break;
    assert(i < 59, "Neon preview startup failed");
  }
  console.log("Neon preview ready on", env.APP_ORIGIN);
  if (process.argv.includes("--smoke")) {
    const job = spawn(
      process.execPath,
      ["--import", "tsx", "scripts/smoke.ts"],
      { stdio: "inherit" },
    );
    const [code] = await once(job, "exit");
    assert.equal(code, 0);
  } else await Promise.race(servers.map((s) => once(s, "exit")));
} finally {
  stop();
}
