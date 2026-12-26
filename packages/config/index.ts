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
// Deployment modes are separate from the RPC audiences and legacy port order.
const services = [...roles, "core"] as const;
export type Service = (typeof services)[number];
export const corePorts = {
  identity: 8081,
  catalogue: 8082,
  cart: 8083,
  order: 8084,
} as const;
export const coreHttpRoles = Object.keys(
  corePorts,
) as (keyof typeof corePorts)[];
export const coreRoles = [...coreHttpRoles, "worker"] as const;
const localCart = "http://127.0.0.1:" + corePorts.cart;
export const hosted = ["production", "preview"].includes(
  process.env.APP_ENV || "",
);
// Railway may name imported workspaces "@twiggy/cart" or simply "cart".
export function serviceRole(): Service | undefined {
  const { SERVICE, RAILWAY_SERVICE_NAME, npm_package_name } = process.env;
  const match = (name?: string) =>
    services.find((r) => name === r || name === "@twiggy/" + r);
  const fromRailway = match(RAILWAY_SERVICE_NAME);
  const fromWorkspace = npm_package_name?.startsWith("@twiggy/")
    ? match(npm_package_name)
    : undefined;
  const selected = SERVICE || fromRailway || fromWorkspace;
  if (RAILWAY_SERVICE_NAME && !hosted)
    throw Error("Set APP_ENV to preview or production on Railway");
  if (!selected && !hosted) return;
  const role = services.find((r) => r === selected);
  if (!role) throw Error("Set SERVICE to one of " + services.join(", "));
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
export function endpoint(role: Role, mode?: Service) {
  const configured = process.env[role.toUpperCase() + "_URL"];
  // Only the bundled order and worker can reach cart over loopback in hosted mode.
  if (
    role === "cart" &&
    (mode ?? serviceRole()) === "core" &&
    (!configured || configured === localCart)
  )
    return localCart;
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
export function validate(service: Service) {
  z.enum(services).parse(service);
  if (service === "core") {
    for (const role of coreRoles) validateRole(role, service);
  } else validateRole(service, service);
}

function validateRole(role: Role, mode: Service) {
  requireSecret("SERVICE_SECRET");
  if (!hosted) {
    z.enum(["test", "development"]).parse(process.env.APP_ENV);
    return;
  }
  if (["gateway", "identity", "agent"].includes(role))
    requireSecret("RATE_HASH_SECRET");
  if (role === "identity") requireSecret("CRON_SECRET");
  if (role === "gateway")
    for (const downstream of roles.slice(1, 6)) endpoint(downstream, mode);
  if (role === "agent") endpoint("gateway");
  if (role === "order" || role === "worker") endpoint("cart", mode);
  // Only these handlers check browser origins via trusted() or issue cookies.
  if (["gateway", "identity", "agent", "order"].includes(role)) {
    const value = process.env.APP_ORIGIN;
    if (
      !value ||
      !URL.canParse(value) ||
      !value.startsWith("https://") ||
      new URL(value).origin !== value
    )
      throw Error(
        "Set APP_ORIGIN on " +
          role +
          " to the HTTPS frontend origin without a path or trailing slash.",
      );
  }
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
      audio: z.number().positive().optional(),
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
