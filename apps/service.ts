import "reflect-metadata";
import {
  Module,
  Controller,
  All,
  Req,
  Res,
  PayloadTooLargeException,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import fastify, { type FastifyRequest, type FastifyReply } from "fastify";
import { Readable } from "node:stream";
import { context, log } from "../packages/observability";
import {
  roles,
  coreHttpRoles,
  corePorts,
  coreRoles,
  serviceRole,
  hosted,
  validate,
  ports,
  endpoint,
  type Role,
} from "../packages/config";
import {
  authenticate as verifyAccount,
  owner,
  verifyPacket,
  type Packet,
} from "../packages/sdk";
import { pool, check, Failure } from "../lib/db";
import { fail, voiceBodyLimit } from "../lib/http";
import { cache } from "../packages/database/cache";
import { api } from "./gateway/api";
import { route } from "./gateway/mcp";
import { trustProxyLocation } from "./gateway/location";
import {
  checkLocationRoute,
  requireService,
} from "../packages/domain/location";
import { handle as identity } from "./identity/api";
import { authenticate } from "./identity/auth";
import { handle as agent } from "./agent/api";
import { handle as order } from "./order/api";
import { catalogueTool } from "./catalogue/tools";
import { orderTool } from "./order/tools";
import { execute } from "./cart/checkout";
import { groups } from "./cart/groups";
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
  if (p.actor)
    requireService(p.actor.service_available && !!p.actor.effective_city);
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
  if (role === "cart") return groups(req, p.actor);
  if (role === "order") return order(req, p.trace, p.actor);
  throw new Failure("SCOPE", 403);
}
async function serve(role: Role, port: number, address: string) {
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
        if (req.method === "GET" && req.url === "/ready") {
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
          const geoStatus = trustProxyLocation(headers);
          if (req.method === "GET" && req.url === "/api/health")
            reply.header("x-twiggy-geo-status", geoStatus);
          const request = new Request("http://gateway" + req.url, {
            method: req.method,
            headers,
            signal: abort.signal,
            body,
          });
          response = await context.run(
            { trace: requestId, ip: req.ip },
            async () => {
              await checkLocationRoute(request, () =>
                verifyAccount(request, req.url === "/mcp"),
              );
              if (req.method === "GET" && req.url === "/api/health")
                return ready(role).catch(() =>
                  Response.json({ ready: false }, { status: 503 }),
                );
              return req.url === "/mcp" ? route(request) : api(request);
            },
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
          if (Buffer.byteLength(body) > 524288)
            check(
              role === "agent" &&
                packet.action === "api" &&
                packet.method === "POST" &&
                packet.path === "/api/voice/transcribe",
              "TOO_LARGE",
              413,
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
  const normalLimit = role === "gateway" ? 65536 : 524288;
  const adapter = new FastifyAdapter({
    bodyLimit: normalLimit,
    requestTimeout: 60000,
    trustProxy: process.env.TRUSTED_PROXIES?.split(",") || false,
  });
  const server = adapter.getInstance();
  server.removeAllContentTypeParsers();
  // Enforce the public limit while reading, including chunked uploads. The
  // signed agent envelope needs room for the JSON body and RPC metadata.
  server.addContentTypeParser(
    "*",
    async (req: FastifyRequest, payload: Readable) => {
      const limit =
        req.method !== "POST"
          ? normalLimit
          : role === "gateway" && req.url === "/api/voice/transcribe"
            ? voiceBodyLimit
            : role === "agent" && req.url === "/rpc"
              ? voiceBodyLimit + 16384
              : normalLimit;
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of payload) {
        bytes += chunk.length;
        if (bytes > limit) throw new PayloadTooLargeException();
        chunks.push(chunk);
      }
      return Buffer.concat(chunks).toString("utf8");
    },
  );
  const app = await NestFactory.create<NestFastifyApplication>(App, adapter, {
    bodyParser: false,
    abortOnError: false,
    logger: ["error"],
  });
  try {
    await app.listen(port, address);
    return app;
  } catch (error) {
    await app.close().catch(() => {});
    throw error;
  }
}

export async function startServices() {
  const mode = serviceRole();
  const bundled = mode === "core";
  const address =
    process.env.BIND_ADDRESS || (bundled || hosted ? "::" : "127.0.0.1");
  const active: Role[] = bundled
    ? [...coreHttpRoles]
    : mode
      ? [mode]
      : [
          ...domains,
          "gateway",
          ...(process.env.RABBITMQ_URL ? ["worker" as const] : []),
        ];

  // Validate the entire deployment before opening even the first listener.
  if (mode) validate(mode);
  else {
    process.env.SERVICE_SECRET ||= crypto.randomUUID();
    for (const role of active) validate(role);
  }

  const servers = new Map<Role, NestFastifyApplication>();
  let worker: ReturnType<typeof startWorker> | undefined;
  const health = bundled ? fastify() : undefined;
  let closing: Promise<void> | undefined;
  async function shutdown() {
    // Keep cart available until the worker finishes its current signed RPC.
    const background = await Promise.allSettled([
      health?.close(),
      worker?.stop(),
    ]);
    const listeners = await Promise.allSettled(
      [...servers.values()].map((s) => s.close()),
    );
    cache()?.disconnect();
    await pool.end();
    if ([...background, ...listeners].some((r) => r.status === "rejected"))
      throw Error("One or more services failed to close");
  }
  const close = () => (closing ??= shutdown());

  let stage = "initialization";
  try {
    for (const role of active) {
      const port = bundled
        ? corePorts[role as keyof typeof corePorts]
        : mode
          ? Number(process.env.PORT || ports(role))
          : ports(role);
      stage = role + " on port " + port;
      servers.set(role, await serve(role, port, address));
    }
    if (bundled || active.includes("worker")) {
      stage = "worker";
      worker = startWorker();
    }
    if (health) {
      const port = Number(process.env.PORT || 8080);
      stage = "core readiness on port " + port;
      health.get("/ready", async (_, reply) => {
        const checks = await Promise.all(
          coreRoles.map(async (role) => {
            if (role === "worker") return worker?.ready() ?? false;
            if (!servers.get(role)?.getHttpServer().listening) return false;
            return ready(role).then(
              () => true,
              () => false,
            );
          }),
        );
        const failed = coreRoles.filter((_, i) => !checks[i]);
        if (failed.length)
          return reply.code(503).send({ ready: false, failed });
        return { ready: true };
      });
      await health.listen({ port, host: address });
    }
    if (bundled)
      console.log(
        "Listening for core readiness and RPC:",
        coreRoles.join(", "),
      );
    else console.log("Ready", active.join(", "));
    return { close };
  } catch (error) {
    await close().catch(() => console.error("Startup cleanup failed"));
    const reason = error instanceof Error ? error.message : "unknown error";
    throw Error("Failed to start " + stage + ": " + reason);
  }
}

if (import.meta.main) {
  const startup = startServices();
  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    const deadline = setTimeout(() => {
      console.error("Shutdown timed out");
      process.exit(1);
    }, 25000);
    deadline.unref();
    try {
      await (await startup).close();
    } catch {
      console.error("Service shutdown failed");
      process.exitCode = 1;
    } finally {
      clearTimeout(deadline);
    }
  }
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  try {
    await startup;
  } catch (error) {
    console.error(
      "Backend startup failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    process.exitCode = 1;
  }
}
