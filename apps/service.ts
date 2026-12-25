import "reflect-metadata";
import { Module, Controller, All, Req, Res } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import type { FastifyRequest, FastifyReply } from "fastify";
import { Readable } from "node:stream";
import { context, log } from "../packages/observability";
import {
  roles,
  validate,
  ports,
  endpoint,
  type Role,
} from "../packages/config";
import { owner, verifyPacket, type Packet } from "../packages/sdk";
import { pool, check, Failure } from "../lib/db";
import { fail } from "../lib/http";
import { cache } from "../packages/database/cache";
import { api } from "./gateway/api";
import { route } from "./gateway/mcp";
import { handle as identity } from "./identity/api";
import { authenticate } from "./identity/auth";
import { handle as agent } from "./agent/api";
import { handle as order } from "./order/api";
import { catalogueTool } from "./catalogue/tools";
import { orderTool } from "./order/tools";
import { execute } from "./cart/checkout";
import { simulate, startWorker } from "./worker";
const domains = roles.slice(1, 6);
async function ready(role: Role) {
  if (role === "gateway") {
    await Promise.all(
      domains.map(async (d) => {
        const r = await fetch(endpoint(d) + "/ready", {
          redirect: "error",
          signal: AbortSignal.timeout(3500),
        });
        check(r.ok, "DEPENDENCY", 503);
      }),
    );
  } else if (role === "catalogue") {
    const r = await pool.query(
      "select (select count(*) from catalogue.dishes)=3000 and (select count(*) from catalogue.restaurants)=120 ok",
    );
    check(r.rows[0].ok, "CATALOGUE", 503);
  } else await pool.query("select 1");
  if (["gateway", "identity", "catalogue", "agent"].includes(role))
    await cache()?.ping();
  return Response.json({ ready: true });
}
async function dispatch(role: Role, p: Packet, signal: AbortSignal) {
  if (p.action === "tool" && p.tool && p.actor) {
    check(
      owner(p.tool) === role ||
        (role === "cart" &&
          ["place_order", "cancel_order", "preview_order"].includes(p.tool)),
      "SCOPE",
      403,
    );
    const result =
      role === "order"
        ? await orderTool(p)
        : role === "catalogue"
          ? await catalogueTool(p)
          : await execute(p.actor, p.tool, p.args);
    return Response.json(result);
  }
  if (role === "cart" && (p.action === "simulate" || p.action === "sweep"))
    return Response.json(await simulate(p));
  const req = new Request("http://private" + (p.path || "/"), {
    headers: p.headers,
    method: p.method,
    body: p.body,
    signal,
  });
  if (role === "identity" && p.action === "verify")
    return Response.json(await authenticate(req, p.args === true));
  check(p.action === "api", "SCOPE", 403);
  if (role === "identity") return identity(req, p.trace);
  check(p.actor, "UNAUTHORIZED", 401);
  if (role === "agent") return agent(req, p.trace, p.actor);
  if (role === "order") return order(req, p.trace, p.actor);
  throw new Failure("SCOPE", 403);
}
async function serve(role: Role, port: number) {
  validate(role);
  @Controller()
  class Transport {
    @All("*")
    async receive(@Req() req: FastifyRequest, @Res() reply: FastifyReply) {
      const abort = new AbortController();
      reply.raw.on("close", () => abort.abort());
      const started = performance.now();
      const body = req.body as string | undefined;
      const requestId = crypto.randomUUID();
      let response: Response;
      try {
        if (
          req.method === "GET" &&
          (req.url === "/ready" ||
            (role === "gateway" && req.url === "/api/health"))
        ) {
          response = await ready(role).catch(() =>
            Response.json({ ready: false }, { status: 503 }),
          );
        } else if (role === "gateway") {
          check(
            req.url.startsWith("/api/") || req.url === "/mcp",
            "NOT_FOUND",
            404,
          );
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers))
            if (typeof v === "string") headers.set(k, v);
          const request = new Request("http://gateway" + req.url, {
            method: req.method,
            headers,
            signal: abort.signal,
            body,
          });
          response = await context.run({ trace: requestId, ip: req.ip }, () =>
            req.url === "/mcp" ? route(request) : api(request),
          );
        } else {
          check(
            req.url === "/rpc" && req.method === "POST" && body,
            "NOT_FOUND",
            404,
          );
          const packet = verifyPacket(
            role,
            body,
            String(req.headers["x-service-mac"] || ""),
          );
          response = await context.run(packet, () =>
            dispatch(role, packet, abort.signal),
          );
        }
      } catch (e) {
        response = fail(e);
      }
      for (const [name, value] of response.headers)
        if (
          ![
            "connection",
            "keep-alive",
            "transfer-encoding",
            "content-length",
            "content-encoding",
          ].includes(name)
        )
          reply.header(name, value);
      reply.header("cache-control", "no-store, no-transform");
      reply.code(response.status);
      log(role, response.status, started);
      return reply.send(
        response.body
          ? Readable.fromWeb(
              response.body as import("node:stream/web").ReadableStream,
            )
          : undefined,
      );
    }
  }
  @Module({ controllers: [Transport] })
  class App {}
  const adapter = new FastifyAdapter({
    bodyLimit: role === "gateway" ? 65536 : 524288,
    requestTimeout: 60000,
    trustProxy: process.env.TRUSTED_PROXIES?.split(",") || false,
  });
  const server = adapter.getInstance();
  server.removeAllContentTypeParsers();
  server.addContentTypeParser("*", { parseAs: "string" }, (_req, body, done) =>
    done(null, body),
  );
  const app = await NestFactory.create<NestFastifyApplication>(App, adapter, {
    bodyParser: false,
    logger: ["error"],
  });
  await app.listen(port, process.env.BIND_ADDRESS || "127.0.0.1");
  return app;
}
const role = process.env.SERVICE as Role | undefined;
if (
  !role &&
  process.env.APP_ENV !== "test" &&
  process.env.APP_ENV !== "development"
)
  throw Error("Set SERVICE");
if (!role) process.env.SERVICE_SECRET ||= crypto.randomUUID();
const active = role
  ? [role]
  : [
      ...domains,
      "gateway" as const,
      ...(process.env.RABBITMQ_URL ? ["worker" as const] : []),
    ];
const servers = await Promise.all(
  active.map((r) =>
    serve(r, role ? Number(process.env.PORT || ports(r)) : ports(r)),
  ),
);
const stopWorker = active.includes("worker") ? startWorker() : undefined;
console.log("Ready", active.join(", "));
async function close() {
  await stopWorker?.();
  await Promise.all(servers.map((s) => s.close()));
  cache()?.disconnect();
  await pool.end();
}
process.once("SIGTERM", close);
process.once("SIGINT", close);
