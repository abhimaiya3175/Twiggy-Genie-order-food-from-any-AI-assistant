import { X509Certificate } from "node:crypto";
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
// Railway may name imported workspaces "@twiggy/cart" or simply "cart".
export function serviceRole(): Role | undefined {
  const { SERVICE, RAILWAY_SERVICE_NAME, npm_package_name } = process.env;
  const match = (name?: string) =>
    roles.find((r) => name === r || name === "@twiggy/" + r);
  const fromRailway = match(RAILWAY_SERVICE_NAME);
  const fromWorkspace = npm_package_name?.startsWith("@twiggy/")
    ? match(npm_package_name)
    : undefined;
  const selected = SERVICE || fromRailway || fromWorkspace;
  if (RAILWAY_SERVICE_NAME && !hosted)
    throw Error("Set APP_ENV to preview or production on Railway");
  if (!selected && !hosted) return;
  const role = roles.find((r) => r === selected);
  if (!role) throw Error("Set SERVICE to one of " + roles.join(", "));
  if (
    (fromRailway && fromRailway !== role) ||
    (fromWorkspace && fromWorkspace !== role)
  )
    throw Error("SERVICE must match the Railway service and workspace");
  return role;
}
function requireSecret(key: string) {
  if ((process.env[key]?.length ?? 0) < 32)
    throw Error("Set " + key + " to a secret of at least 32 characters");
}
export const ports = (role: Role) => 4100 + roles.indexOf(role);
function urlSetting(key: string, value = process.env[key]) {
  try {
    return new URL(value ?? "");
  } catch {
    throw Error("Missing or invalid " + key);
  }
}
export function endpoint(role: Role) {
  const configured = process.env[role.toUpperCase() + "_URL"];
  if (hosted && !configured)
    throw Error("Missing " + role.toUpperCase() + "_URL");
  const url = urlSetting(
    role.toUpperCase() + "_URL",
    configured || "http://127.0.0.1:" + ports(role),
  );
  if (
    !["http:", "https:"].includes(url.protocol) ||
    (hosted &&
      url.protocol === "http:" &&
      !url.hostname.endsWith(".railway.internal")) ||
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
  requireSecret("SERVICE_SECRET");
  if (!hosted) {
    z.enum(["test", "development"]).parse(process.env.APP_ENV);
    return;
  }
  if (["gateway", "identity", "agent"].includes(role))
    requireSecret("RATE_HASH_SECRET");
  if (role === "identity") requireSecret("CRON_SECRET");
  if (role === "gateway")
    for (const downstream of roles.slice(1, 6)) endpoint(downstream);
  if (role === "agent") endpoint("gateway");
  if (role === "order" || role === "worker") endpoint("cart");
  const origin = urlSetting("APP_ORIGIN");
  if (origin.protocol !== "https:" || origin.origin !== process.env.APP_ORIGIN)
    throw Error(
      "APP_ORIGIN must be the HTTPS web origin without a trailing slash",
    );
  if (role !== "gateway") {
    const db = urlSetting("DATABASE_URL");
    if (
      !["postgres:", "postgresql:"].includes(db.protocol) ||
      !db.password ||
      db.searchParams.get("sslmode") !== "verify-full"
    )
      throw Error("Require authenticated PostgreSQL with sslmode=verify-full");
  }
  if (["gateway", "identity", "agent", "catalogue"].includes(role)) {
    const redis = urlSetting("REDIS_URL");
    if (redis.protocol !== "rediss:" || !redis.password)
      throw Error("Use the authenticated Upstash rediss:// TCP URL");
  }
  if (role === "worker") {
    const broker = urlSetting("RABBITMQ_URL");
    if (broker.protocol !== "amqps:" || !broker.username || !broker.password)
      throw Error("Use an authenticated amqps:// broker URL");
    if (broker.hostname.endsWith(".railway.internal")) {
      try {
        if (!new X509Certificate(process.env.RABBITMQ_CA_PEM ?? "").ca)
          throw Error();
      } catch {
        throw Error(
          "Set a valid RABBITMQ_CA_PEM for the private Railway broker",
        );
      }
    }
  }
  if (role === "agent") {
    const env = process.env;
    if (
      !env.GOOGLE_GENERATIVE_AI_API_KEY ||
      !env.GENIE_MODEL ||
      !z.coerce.number().positive().safeParse(env.DAILY_MODEL_BUDGET_USD)
        .success ||
      !z.coerce
        .number()
        .int()
        .positive()
        .safeParse(env.DAILY_MODEL_CALL_LIMIT ?? 200).success
    )
      throw Error("Check Gemini credentials, model and daily limits");
    let card: unknown;
    try {
      card = JSON.parse(env.MODEL_PRICING_JSON ?? "{}");
    } catch {
      throw Error("Invalid MODEL_PRICING_JSON");
    }
    const prices = z.object({
      model: z.literal(env.GENIE_MODEL),
      date: z.iso.date(),
      input: z.number().positive(),
      cached: z.number().nonnegative(),
      output: z.number().positive(),
    });
    if (!prices.safeParse(card).success)
      throw Error("Check MODEL_PRICING_JSON against GENIE_MODEL");
  }
  if (
    role === "identity" &&
    process.env.CRON_SECRET === process.env.RATE_HASH_SECRET
  )
    throw Error("Use separate cleanup and rate secrets");
}
