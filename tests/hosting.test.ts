import { readFileSync } from "node:fs";
import { rootCertificates } from "node:tls";
import { parseEnv } from "node:util";
import { afterEach, expect, it, vi } from "vitest";
import type { Role } from "../packages/config";

const sample = parseEnv(readFileSync("ops/railway.env.example", "utf8"));
const services: Record<Role, string[]> = {
  gateway: [
    "IDENTITY_URL",
    "CATALOGUE_URL",
    "CART_URL",
    "ORDER_URL",
    "AGENT_URL",
    "REDIS_URL",
    "RATE_HASH_SECRET",
  ],
  identity: ["DATABASE_URL", "REDIS_URL", "RATE_HASH_SECRET", "CRON_SECRET"],
  catalogue: ["DATABASE_URL", "REDIS_URL"],
  order: ["DATABASE_URL", "CART_URL"],
  agent: [
    "DATABASE_URL",
    "REDIS_URL",
    "RATE_HASH_SECRET",
    "GATEWAY_URL",
    "GOOGLE_GENERATIVE_AI_API_KEY",
    "GENIE_MODEL",
    "MODEL_PRICING_JSON",
    "DAILY_MODEL_CALL_LIMIT",
    "DAILY_MODEL_BUDGET_USD",
  ],
  cart: ["DATABASE_URL"],
  worker: ["DATABASE_URL", "CART_URL", "RABBITMQ_URL", "RABBITMQ_CA_PEM"],
};
async function setup(role: Role) {
  const example: Record<string, string> = {
    ...sample,
    DATABASE_URL:
      "postgresql://test:example@pg.invalid/test?sslmode=verify-full",
    REDIS_URL: "rediss://default:example@cache.invalid:6379",
    RABBITMQ_URL: "amqps://worker:example@rabbitmq.railway.internal:5671",
    RABBITMQ_CA_PEM: rootCertificates[0],
    RATE_HASH_SECRET: "rate".repeat(10),
    CRON_SECRET: "cron".repeat(10),
    DAILY_MODEL_BUDGET_USD: "1",
    GOOGLE_GENERATIVE_AI_API_KEY: "example",
  };
  vi.resetModules();
  vi.stubEnv("APP_ENV", "preview");
  vi.stubEnv("SERVICE_SECRET", "sample".repeat(6));
  vi.stubEnv("APP_ORIGIN", sample.APP_ORIGIN);
  for (const k of new Set(Object.values(services).flat()))
    vi.stubEnv(k, services[role].includes(k) ? example[k] : undefined);
  return (await import("../packages/config")).validate;
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});
it.each(Object.keys(services) as Role[])(
  "accepts only the required %s settings",
  async (role) => {
    const validate = await setup(role);
    expect(() => validate(role)).not.toThrow();
  },
);
it.each(Object.keys(services) as Role[])(
  "starts the %s role from Railway or a workspace command",
  async (role) => {
    await setup(role);
    vi.stubEnv("SERVICE", undefined);
    vi.stubEnv("npm_package_name", "twiggy-genie");
    vi.stubEnv("RAILWAY_SERVICE_NAME", "@twiggy/" + role);
    const { serviceRole } = await import("../packages/config");
    expect(serviceRole()).toBe(role);
    vi.stubEnv("RAILWAY_SERVICE_NAME", role);
    expect(serviceRole()).toBe(role);
    vi.stubEnv("RAILWAY_SERVICE_NAME", undefined);
    vi.stubEnv("npm_package_name", "@twiggy/" + role);
    expect(serviceRole()).toBe(role);
  },
);
it("rejects a copied gateway role and reports the missing secret by name", async () => {
  const validate = await setup("cart");
  vi.stubEnv("RAILWAY_SERVICE_NAME", "@twiggy/cart");
  vi.stubEnv("SERVICE", "gateway");
  const { serviceRole } = await import("../packages/config");
  expect(() => serviceRole()).toThrow(/must match/);
  vi.stubEnv("SERVICE_SECRET", "short");
  expect(() => validate("cart")).toThrow(/SERVICE_SECRET/);
});
it("rejects an Upstash REST endpoint, wrong rate card, public HTTP and insecure DB transport", async () => {
  const validate = await setup("agent");
  for (const [key, value] of [
    ["REDIS_URL", "https://cache.invalid"],
    ["GENIE_MODEL", "other"],
    ["GATEWAY_URL", "http://public.invalid"],
    [
      "DATABASE_URL",
      "postgresql://test:example@pg.invalid/test?sslmode=disable",
    ],
  ]) {
    const before = process.env[key];
    vi.stubEnv(key, value);
    expect(() => validate("agent")).toThrow();
    vi.stubEnv(key, before);
  }
});
it("requires AMQPS and a CA for the private broker", async () => {
  const validate = await setup("worker");
  vi.stubEnv("RABBITMQ_CA_PEM", "");
  expect(() => validate("worker")).toThrow(/CA_PEM/);
  vi.stubEnv("RABBITMQ_CA_PEM", "invalid");
  expect(() => validate("worker")).toThrow(/CA_PEM/);
  vi.stubEnv(
    "RABBITMQ_URL",
    "amqp://worker:example@rabbitmq.railway.internal:5672",
  );
  expect(() => validate("worker")).toThrow(/amqps/);
});
