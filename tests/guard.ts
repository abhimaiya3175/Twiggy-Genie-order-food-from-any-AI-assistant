import { existsSync } from "node:fs";
const file = existsSync(".env.twiggy-test") ? ".env.twiggy-test" : ".env";
if (!process.env.DATABASE_URL && existsSync(file)) process.loadEnvFile(file);
const db = new URL(process.env.DATABASE_URL!);
if (
  process.env.APP_ENV !== "test" ||
  db.hostname !== "127.0.0.1" ||
  db.pathname !== "/twiggy_test" ||
  process.env.APP_ORIGIN !== "http://127.0.0.1:3000"
)
  throw Error(
    "Tests require the local test environment and twiggy_test database",
  );
