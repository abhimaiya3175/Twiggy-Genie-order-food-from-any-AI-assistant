import { createServer } from "node:net";
import { once } from "node:events";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startServices } from "../apps/service";

const deps = vi.hoisted(() => ({
  catalogue: true,
  brokerClose: vi.fn(async () => {}),
  subscribed: vi.fn(),
  sweep: vi.fn(),
  disconnect: vi.fn(),
  end: vi.fn(),
  channelClosed: () => {},
}));

// Keep Nest listeners, signed worker-to-cart RPC, and worker startup real.
vi.mock("../lib/db", async (original) => ({
  ...(await original<typeof import("../lib/db")>()),
  pool: {
    query: async (sql: string) => ({
      rows: sql.includes("catalogue.dishes") ? [{ ok: deps.catalogue }] : [],
    }),
    end: deps.end,
  },
  tx: async (run: (db: unknown) => Promise<unknown>) =>
    run({
      query: async () => {
        deps.sweep();
        return { rows: [], rowCount: 0 };
      },
    }),
}));
vi.mock("../packages/database/cache", () => ({
  cache: () => ({ ping: async () => "PONG", disconnect: deps.disconnect }),
}));
vi.mock("amqplib", () => ({
  connect: async () => ({
    on: vi.fn(),
    close: deps.brokerClose,
    createConfirmChannel: async () => ({
      on: (name: string, callback: () => void) => {
        if (name === "close") deps.channelClosed = callback;
      },
      assertExchange: vi.fn(),
      assertQueue: vi.fn(),
      bindQueue: vi.fn(),
      prefetch: vi.fn(),
      consume: deps.subscribed,
    }),
  }),
}));
const url = (port: number) => "http://127.0.0.1:" + port;
const health = (port: number) => fetch(url(port) + "/ready");
beforeEach(() => {
  vi.stubEnv("APP_ENV", "test");
  vi.stubEnv("SERVICE", "core");
  vi.stubEnv("SERVICE_SECRET", "test".repeat(12));
  vi.stubEnv("RAILWAY_SERVICE_NAME", undefined);
  vi.stubEnv("npm_package_name", "twiggy-genie");
  vi.stubEnv("RABBITMQ_URL", "amqp://example.invalid");
  vi.stubEnv("CART_URL", undefined);
  vi.stubEnv("BIND_ADDRESS", "127.0.0.1");
  vi.stubEnv("PORT", undefined);
  deps.catalogue = true;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it("runs four signed services and one worker with aggregated readiness and clean shutdown", async () => {
  const app = await startServices();
  try {
    await vi.waitFor(
      async () => expect((await health(8080)).status).toBe(200),
      { timeout: 5000 },
    );
    expect(deps.sweep).toHaveBeenCalled();
    expect(deps.subscribed).toHaveBeenCalledTimes(1);
    for (const port of [8081, 8082, 8083, 8084]) {
      expect(await (await health(port)).json()).toEqual({ ready: true });
      const unsigned = await fetch(url(port) + "/rpc", {
        method: "POST",
        body: "{}",
      });
      expect(unsigned.status).toBe(401);
    }
    expect((await fetch(url(8080) + "/rpc", { method: "POST" })).status).toBe(
      404,
    );
    deps.catalogue = false;
    const failed = await health(8080);
    expect(failed.status).toBe(503);
    expect(await failed.json()).toEqual({
      ready: false,
      failed: ["catalogue"],
    });
    deps.catalogue = true;
    deps.channelClosed();
    expect(await (await health(8080)).json()).toEqual({
      ready: false,
      failed: ["worker"],
    });
  } finally {
    await Promise.all([app.close(), app.close()]);
  }
  expect(deps.disconnect).toHaveBeenCalledTimes(1);
  expect(deps.end).toHaveBeenCalledTimes(1);
  expect(deps.brokerClose).toHaveBeenCalled();
  for (const port of [8080, 8081, 8082, 8083, 8084])
    await expect(health(port)).rejects.toThrow();
}, 20000);

it("rolls back partial startup on port conflict and supports a different health port", async () => {
  const blocker = createServer().listen(8083, "127.0.0.1");
  await once(blocker, "listening");
  try {
    await expect(startServices()).rejects.toThrow(
      /cart on port 8083.*EADDRINUSE/,
    );
    expect(deps.subscribed).not.toHaveBeenCalled();
  } finally {
    blocker.close();
    await once(blocker, "close");
  }
  vi.stubEnv("PORT", "18080");
  const app = await startServices();
  try {
    await vi.waitFor(
      async () => expect((await health(18080)).status).toBe(200),
      { timeout: 5000 },
    );
  } finally {
    await app.close();
  }
}, 20000);
