import { afterEach, expect, it, vi } from "vitest";
import config from "../apps/web/next.config";

afterEach(() => vi.unstubAllEnvs());

it.each([
  "gateway-example.up.railway.app",
  "https://gateway-example.up.railway.app/",
])("routes both Vercel rewrites through %s", async (value) => {
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("GATEWAY_PUBLIC_URL", value);
  expect(await config.rewrites()).toEqual([
    {
      source: "/api/:path*",
      destination: "https://gateway-example.up.railway.app/api/:path*",
    },
    {
      source: "/mcp",
      destination: "https://gateway-example.up.railway.app/mcp",
    },
  ]);
});
it.each([
  undefined,
  "invalid",
  "http://127.0.0.1:4100",
  "https://gateway.railway.internal",
  "https://example.com/api",
  "https://user:secret@example.com",
])(
  "rejects invalid Vercel configuration without including the value",
  async (value) => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("GATEWAY_PUBLIC_URL", value);
    await expect(config.rewrites()).rejects.toThrow(
      /^Set GATEWAY_PUBLIC_URL .*parameters\.$/,
    );
  },
);
it("keeps local development on loopback", async () => {
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("GATEWAY_PUBLIC_URL", undefined);
  expect((await config.rewrites())[0].destination).toBe(
    "http://127.0.0.1:4100/api/:path*",
  );
});
