import { existsSync } from "node:fs";
import assert from "node:assert/strict";
const env = process.env;
const file = existsSync(".env.twiggy-test") ? ".env.twiggy-test" : ".env";
if (
  !env.SERVICE &&
  !env.RAILWAY_SERVICE_NAME &&
  !["preview", "production"].includes(env.APP_ENV ?? "") &&
  !env.DATABASE_URL &&
  existsSync(file)
)
  process.loadEnvFile(file);
assert.equal(process.versions.node.split(".")[0], "24");
const { validate, serviceRole } = await import("../packages/config");
const role = serviceRole();
if (role) {
  validate(role);
  console.log("Configuration valid for", role);
} else {
  assert(["test", "development"].includes(env.APP_ENV ?? ""), "Set APP_ENV");
  assert(
    env.APP_ORIGIN &&
      URL.canParse(env.APP_ORIGIN) &&
      new URL(env.APP_ORIGIN).origin === env.APP_ORIGIN,
    "Set APP_ORIGIN without a trailing slash",
  );
  assert(
    env.DATABASE_URL && URL.canParse(env.DATABASE_URL),
    "Set DATABASE_URL",
  );
  const db = new URL(env.DATABASE_URL);
  assert(["postgres:", "postgresql:"].includes(db.protocol));
  if (env.APP_ENV === "test")
    assert(
      db.hostname === "127.0.0.1" && db.pathname === "/twiggy_test",
      "Expected isolated local test database",
    );
  console.log("Environment checks passed");
}
