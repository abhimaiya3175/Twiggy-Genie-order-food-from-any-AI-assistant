import "./guard";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { expect } from "vitest";
import { loadEnvFile } from "node:process";
import { existsSync } from "node:fs";
if (existsSync(".env"))
  loadEnvFile(existsSync(".env.twiggy-test") ? ".env.twiggy-test" : ".env");
export const base = "http://127.0.0.1:3000";
export async function request(path: string, token?: string, body?: object) {
  const r = await fetch(base + "/api/" + path, {
    headers: {
      "Content-Type": "application/json",
      ...(token ? { authorization: "Bearer " + token } : {}),
    },
    method: body ? "POST" : "GET",
    body: JSON.stringify(body),
  });
  const x = await r.json();
  return { status: r.status, data: x.data ?? x };
}
export async function user(budget = 500) {
  const r = await request("eval/token", undefined, {
    city: "Bengaluru",
    diet: "veg",
    allergens: ["peanut"],
    budget,
  });
  expect(Object.keys(r.data)).toEqual(["token"]);
  return r.data.token as string;
}
export async function connect(token: string) {
  const c = new Client({ name: "test", version: "1" });
  await c.connect(
    new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
      requestInit: { headers: { authorization: "Bearer " + token } },
    }),
  );
  return c;
}
