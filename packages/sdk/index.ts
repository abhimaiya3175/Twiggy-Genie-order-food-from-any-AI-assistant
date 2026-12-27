import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { endpoint, type Role } from "../config";
import { context, trace } from "../observability";
import { Failure, check } from "../../lib/db";
import type { Actor } from "../../lib/auth";
import { restaurantSchema, inputs, outputs, type Tool } from "../contracts";
import { geoHeaders, testHeader } from "./geo-proof";
const actor = z.object({
  service_available: z.boolean(),
  effective_city: restaurantSchema.shape.city.nullable(),
  uid: z.uuid(),
  id: z.uuid(),
  kind: z.enum(["personal", "session", "delegate", "eval"]),
  context: z
    .uuid()
    .nullish()
    .transform((v) => v ?? undefined),
});
const packet = z.strictObject({
  action: z.enum(["api", "verify", "tool", "simulate", "sweep"]),
  audience: z.string(),
  expires: z.number(),
  trace: z.uuid(),
  ip: z.string(),
  actor: actor.optional(),
  tool: z.enum(Object.keys(inputs) as Tool[]).optional(),
  args: z.unknown().optional(),
  path: z.string().optional(),
  method: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.string().optional(),
});
export type Packet = z.infer<typeof packet>;
function signature(raw: string) {
  return createHmac("sha256", process.env.SERVICE_SECRET!).update(raw).digest();
}
export function verifyPacket(role: Role, raw: string, mac: string) {
  const received = Buffer.from(mac, "hex"),
    expected = signature(raw);
  check(
    received.length === expected.length && timingSafeEqual(received, expected),
    "UNAUTHORIZED",
    401,
  );
  const p = packet.parse(JSON.parse(raw));
  check(
    p.audience === role &&
      p.expires > Date.now() &&
      p.expires <= Date.now() + 30000,
    "UNAUTHORIZED",
    401,
  );
  return p;
}
export async function remote(
  role: Role,
  fields: Partial<Packet>,
  signal?: AbortSignal,
) {
  const body = JSON.stringify({
    ...fields,
    audience: role,
    expires: Date.now() + 20000,
    trace: trace(),
    ip: context.getStore()?.ip || "local",
  });
  try {
    return await fetch(endpoint(role) + "/rpc", {
      method: "POST",
      redirect: "error",
      headers: {
        "content-type": "application/json",
        "x-service-mac": signature(body).toString("hex"),
      },
      body,
      signal: AbortSignal.any([
        AbortSignal.timeout(fields.action === "api" ? 55000 : 8500),
        ...(signal ? [signal] : []),
      ]),
    });
  } catch {
    throw new Failure("SERVICE_UNAVAILABLE", 503);
  }
}
export const owner = (tool: Tool): Role =>
  tool === "search_restaurants" || tool === "get_menu"
    ? "catalogue"
    : tool === "add_to_cart" || tool === "view_cart"
      ? "cart"
      : "order";
export async function rpcData(role: Role, fields: Partial<Packet>) {
  const r = await remote(role, fields);
  const data = await r.json();
  if (!r.ok) throw new Failure(data.code || "SERVICE_UNAVAILABLE", r.status);
  return data;
}
export async function execute(a: Actor, tool: Tool, args: unknown) {
  const result = await rpcData(owner(tool), {
    action: "tool",
    actor: a,
    tool,
    args: inputs[tool].parse(args),
  });
  return result.code === "SECOND_CONFIRMATION_REQUIRED" ||
    result.code === "BUDGET_EXCEEDED"
    ? result
    : outputs[tool].parse(result);
}
export function requestHeaders(req: Request, credentials: boolean) {
  const headers: Record<string, string> = {};
  for (const name of [
    ...geoHeaders,
    testHeader,
    "content-type",
    "origin",
    "last-event-id",
    "idempotency-key",
    ...(credentials ? ["cookie", "authorization"] : []),
  ]) {
    const value = req.headers.get(name);
    if (value !== null) headers[name] = value;
  }
  return headers;
}
export async function authenticate(req: Request, mcp = false): Promise<Actor> {
  const a = await rpcData("identity", {
    action: "verify",
    args: mcp,
    headers: requestHeaders(req, true),
  });
  return actor.parse(a) as Actor;
}
