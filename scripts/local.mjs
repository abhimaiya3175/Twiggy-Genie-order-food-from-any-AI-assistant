import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
const test = existsSync(".env.twiggy-test") ? ".env.twiggy-test" : ".env";
if (!process.env.DATABASE_URL && existsSync(test)) process.loadEnvFile(test);
if (
  !["test", "development"].includes(process.env.APP_ENV) ||
  !(
    ["127.0.0.1", "localhost"].includes(
      new URL(process.env.DATABASE_URL).hostname,
    ) ||
    (process.env.APP_ENV === "development" &&
      process.env.NEON_BRANCH === "twiggy-preview" &&
      new URL(process.env.DATABASE_URL).hostname.endsWith(".neon.tech"))
  )
)
  throw Error("Use a local database or the isolated Neon preview");
export const start = (backendArgs = []) => [
  spawn(
    process.execPath,
    [...backendArgs, "--import", "tsx", "apps/service.ts"],
    {
      stdio: "inherit",
    },
  ),
  spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      ...(process.argv[2] === "dev"
        ? ["dev", "apps/web", "--webpack"]
        : ["start", "apps/web"]),
      "-H",
      "127.0.0.1",
    ],
    { stdio: "inherit" },
  ),
];
if (import.meta.main) {
  const servers = start();
  for (const s of servers)
    s.on("exit", (code) => {
      process.exitCode = code || 0;
      for (const other of servers) if (!other.killed) other.kill();
    });
  for (const signal of ["SIGTERM", "SIGINT"])
    process.once(signal, () => servers.forEach((s) => s.kill()));
}
