import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { setTimeout as pause } from "node:timers/promises";
import assert from "node:assert/strict";

import { start } from "./local.mjs";
const url = "http://127.0.0.1:3000";
assert.equal(process.env.APP_ENV, "test");
assert.equal(process.env.APP_ORIGIN, url);
const db = new URL(process.env.DATABASE_URL);
assert.equal(db.hostname, "127.0.0.1");
assert.equal(db.pathname, "/twiggy_test");
assert(!process.env.VERCEL && !process.env.VERCEL_URL);
assert(!process.env.BASE_URL || process.env.BASE_URL === url);
assert(
  !process.env.GOOGLE_GENERATIVE_AI_API_KEY,
  "Use the separate eval:live command for real model requests",
);
assert(existsSync("apps/web/.next/BUILD_ID"), "Run pnpm build first");
const health = () =>
  fetch(url + "/api/health", {
    redirect: "error",
    signal: AbortSignal.timeout(2000),
  });
assert(
  !(await health().catch(() => null)),
  "Stop the server on port 3000 before running verification",
);
const servers = start();
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    for (const server of servers)
      assert.equal(server.exitCode, null, "Server exited during startup");
    await pause(250);
    const backend = await fetch("http://127.0.0.1:4100/ready").catch(
      () => null,
    );
    if (!backend?.ok) continue;
    const res = await health().catch(() => null);
    if (res?.ok && (await res.json()).ready) {
      ready = true;
      break;
    }
  }
  assert(ready, "Test database is not ready");
  for (const task of ["smoke", "inspector", "test", "test:e2e", "eval:live"]) {
    const job = spawn(
      process.execPath,
      [process.env.npm_execpath, "run", task],
      { stdio: "inherit" },
    );
    const [exit] = await once(job, "exit");
    assert.equal(exit, 0, task + " failed");
  }
} finally {
  for (const server of servers) if (server.exitCode === null) server.kill();
}
