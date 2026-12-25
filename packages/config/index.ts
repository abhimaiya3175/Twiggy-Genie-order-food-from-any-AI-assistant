import { z } from "zod";
export const roles = [
  "gateway",
  "identity",
  "catalogue",
  "cart",
  "order",
  "agent",
  "worker",
] as const;
export type Role = (typeof roles)[number];
export const hosted = ["production", "preview"].includes(
  process.env.APP_ENV || "",
);
export const ports = (role: Role) => 4100 + roles.indexOf(role);
export function endpoint(role: Role) {
  const configured = process.env[role.toUpperCase() + "_URL"];
  if (hosted && !configured) throw Error("Missing " + role + " URL");
  const url = new URL(configured || "http://127.0.0.1:" + ports(role));
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw Error("Invalid service origin");
  return url.origin;
}
export function validate(role: Role) {
  z.enum(roles).parse(role);
  z.string().min(32).parse(process.env.SERVICE_SECRET);
  if (!hosted) {
    z.enum(["test", "development"]).parse(process.env.APP_ENV);
    return;
  }
  if (["gateway", "identity", "agent"].includes(role))
    z.string().min(32).parse(process.env.RATE_HASH_SECRET);
  if (role === "identity") z.string().min(32).parse(process.env.CRON_SECRET);
  if (role === "gateway")
    for (const downstream of roles.slice(1, 6)) endpoint(downstream);
  if (role === "agent") endpoint("gateway");
  if (role === "order" || role === "worker") endpoint("cart");
  const tls = (key: string, protocol: string) => {
    const url = new URL(process.env[key] || "");
    if (url.protocol !== protocol || !url.password)
      throw Error("Require TLS and authentication for " + key);
  };
  if (
    role !== "gateway" &&
    new URL(process.env.DATABASE_URL || "").searchParams.get("sslmode") !==
      "verify-full"
  )
    throw Error("Require verified database TLS");
  if (["gateway", "identity", "agent", "catalogue"].includes(role))
    tls("REDIS_URL", "rediss:");
  if (role === "worker") tls("RABBITMQ_URL", "amqps:");
  if (
    role === "agent" &&
    !(
      process.env.GENIE_MODEL &&
      process.env.GOOGLE_GENERATIVE_AI_API_KEY &&
      process.env.MODEL_PRICING_JSON &&
      Number(process.env.DAILY_MODEL_BUDGET_USD) > 0
    )
  )
    throw Error("Missing model settings");
  if (!process.env.APP_ORIGIN?.startsWith("https://"))
    throw Error("Missing web origin");
}
