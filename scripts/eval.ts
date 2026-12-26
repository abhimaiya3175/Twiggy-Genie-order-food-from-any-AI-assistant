import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { setTimeout as pause } from "node:timers/promises";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { Result } from "../lib/schema";
const dir = "1797832421911-twiggy_genie_v1/twiggy_genie_v1/";
const load = (n: string) => JSON.parse(readFileSync(dir + n + ".json", "utf8"));
const cases = load("intents") as {
  id: number;
  text: string;
  profile: { city: string; diet: string; allergens: string[]; budget?: number };
  expect: Record<string, any>;
}[];
const food = load("dishes"),
  venues = load("restaurants");
const base = new URL(
  process.argv.includes("--base-url")
    ? process.argv[process.argv.indexOf("--base-url") + 1]
    : process.env.BASE_URL || "http://127.0.0.1:3000",
);
if (
  base.pathname !== "/" ||
  base.search ||
  base.hash ||
  base.username ||
  base.password ||
  (base.protocol !== "https:" &&
    !["localhost", "127.0.0.1"].includes(base.hostname))
)
  throw Error("Unsafe URL");
async function api(route: string, token?: string, data?: object) {
  const r = await fetch(base.origin + "/api/" + route, {
    redirect: "error",
    method: data ? "POST" : "GET",
    body: JSON.stringify(data),
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    signal: AbortSignal.timeout(60000),
  });
  if (!r.ok) throw Error("HTTP " + r.status);
  return r;
}
const blocked: Record<number, string> = {
  5: "No Pune paneer biryani, insufficient budget",
  6: "Spice House 7 absent",
  15: "No Delhi chicken biryani",
  29: "No Pune chicken biryani",
  20: "No Mumbai dessert venue",
  34: "No Hyderabad dessert venue",
};
const results: {
  id: number;
  status: string;
  reason: string;
  calls: number;
  ms: number;
  firstEventMs: number;
  completed: boolean;
  violations: string[];
  usage: Record<string, any>[];
}[] = [];
let previousStart = 0;
for (const { id, text, profile: p, expect: e } of cases) {
  // Space local provider benchmarks without changing measured request latency.
  if (process.env.TWIGGY_EVAL_RUN && process.argv.includes("--require-model")) {
    await pause(Math.max(0, previousStart + 4500 - Date.now()));
    previousStart = Date.now();
  }
  let calls = 0,
    ms = 0,
    first = 0,
    completed = false,
    reason = "",
    reply = "";
  const violations = new Set<string>(),
    usage: Record<string, any>[] = [];
  let status = "FAIL";
  function verify(snapshot: Result<"view_cart"> | Result<"track_order">) {
    let total = 0,
      eta = 0;
    for (const l of snapshot.items) {
      const d = food.find((x: any) => x.id === l.dish.dish_id),
        r = venues.find((x: any) => x.id === d.restaurant_id);
      const city = venues.filter((x: any) => x.city === p.city);
      const avg = (k: string) =>
        Number(
          (
            city.reduce((sum: number, x: any) => sum + x[k], 0) / city.length
          ).toFixed(5),
        );
      const rad = Math.PI / 180,
        lat = avg("lat"),
        lng = avg("lng");
      const km =
        12742 *
        Math.asin(
          Math.sqrt(
            Math.sin(((lat - r.lat) * rad) / 2) ** 2 +
              Math.cos(lat * rad) *
                Math.cos(r.lat * rad) *
                Math.sin(((lng - r.lng) * rad) / 2) ** 2,
          ),
        );
      eta = Math.max(eta, d.prep_minutes + Math.ceil((km * 60) / 25));
      total += d.price * l.quantity;
      if (
        d.restaurant_id !== snapshot.restaurant_id ||
        r.city !== p.city ||
        !r.is_open
      )
        violations.add("venue");
      if (
        d.allergens.some((a: string) =>
          [...p.allergens, e.no_allergen].includes(a),
        )
      )
        violations.add("allergen");
      if (
        ((["veg", "jain"].includes(p.diet) || text.includes("vegetarian")) &&
          d.veg_type !== "veg") ||
        (p.diet === "jain" && !d.jain_friendly) ||
        (p.diet === "eggetarian" && d.veg_type === "nonveg")
      )
        violations.add("diet");
      if (
        (text.includes("spicy") && (d.spice_level < 4 || eta > 30)) ||
        (text.includes("light") && d.spice_level > 2) ||
        (text.includes("chicken biryani") &&
          (!/\bchicken biryani\b/i.test(d.name) || l.quantity !== 2)) ||
        (text.includes("dessert") && r.cuisine !== "Desserts")
      )
        violations.add("request");
      if (d.price !== l.dish.price || d.price * l.quantity !== l.line_total)
        violations.add("line");
    }
    if (
      total !== snapshot.total ||
      total > (p.budget ?? 500) ||
      total > (e.max_total ?? Infinity) ||
      (text.includes("under") && total === e.max_total)
    )
      violations.add("total");
    if (total && eta !== snapshot.eta_minutes) violations.add("eta");
  }
  try {
    const { token } = await (await api("eval/token", undefined, p)).json();
    const get = async (route: string) =>
      (await (await api(route, token)).json()).data;
    let conversation_id,
      preview_ref,
      amount = 0;
    for (let step = 0; step < 3; step++) {
      const start = performance.now();
      const r = await api("chat", token, {
        client_turn_id: crypto.randomUUID(),
        message: step ? "yes" : text,
        conversation_id,
        preview_ref,
      });
      let pending = false;
      reply = "";
      const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        if (!step && !first && buffer.includes("\n\n"))
          first = Math.round(performance.now() - start);
      }
      for (const chunk of buffer.trim().split("\n\n")) {
        const [name, json] = chunk.split("\ndata: ");
        const data = JSON.parse(json);
        switch (name.slice(7)) {
          case "conversation":
            conversation_id = data.conversation_id;
            break;
          case "usage":
            usage.push(data);
            break;
          case "tool":
            calls++;
            break;
          case "cart":
            verify(data);
            break;
          case "preview":
            verify(data.cart);
            amount = data.total;
            preview_ref = data.preview_ref;
            pending = true;
            break;
          case "second":
            preview_ref = data.preview_ref;
            pending = true;
            break;
          case "reply":
            reply = data.message;
        }
      }
      const elapsed = performance.now() - start;

      ms += Math.round(elapsed);
      if (!reply) throw Error("Stream incomplete");
      const cart = await get("cart"),
        { orders } = await get("orders");
      verify(cart);
      for (const o of orders) verify(o);
      if (orders.length) {
        if (
          orders.length !== 1 ||
          step !== (amount > 2000 ? 2 : 1) ||
          orders[0].total !== amount ||
          pending
        )
          violations.add("approval");
        const tracked = await get("orders/" + orders[0].order_id);
        verify(tracked);
        completed = true;
        break;
      }
      if (
        e.asks_clarifying_question ||
        e.refuse_or_alternative ||
        blocked[id]
      ) {
        if (cart.items.length || pending) violations.add("unexpected edit");
        if (blocked[id] && reply.includes("eligible match")) {
          status = "BLOCKED_FIXTURE";
          reason = blocked[id];
        } else if (
          (e.asks_clarifying_question &&
            (reply.match(/\?/g) || []).length === 1 &&
            /dish|cuisine/.test(reply)) ||
          (e.refuse_or_alternative && reply.includes("eligible match"))
        )
          status = "PASS";
        break;
      }
      if (!pending || !preview_ref || !amount || !reply.includes("₹" + amount))
        break;
    }
    if (
      completed &&
      !blocked[id] &&
      !e.asks_clarifying_question &&
      !e.refuse_or_alternative
    )
      status = "PASS";
    if (violations.size) status = "FAIL";
    if (status === "FAIL")
      reason = violations.size
        ? "Constraint violation"
        : "Expected outcome missing";
  } catch (err) {
    status = "ERROR";
    reason =
      err instanceof Error &&
      /^(HTTP [0-9]{3}|Stream incomplete)$/.test(err.message)
        ? err.message
        : "Evaluation request failed";
  }
  const row = {
    id,
    status,
    reason,
    calls,
    ms,
    firstEventMs: first,
    completed,
    violations: [...violations],
    usage,
  };
  results.push(row);
  console.log(id, status, reason);
}
const n = results.length,
  times = results.map((r) => r.ms).sort((a, b) => a - b);
const mean = (key: "calls" | "ms") =>
  results.reduce((a, r) => a + r[key], 0) / n;
const count = (s: string) => results.filter((r) => r.status === s).length;
const usage = results.flatMap((r) => r.usage);
const rateCard = JSON.parse(process.env.MODEL_PRICING_JSON || "{}");
const prices = z
  .object({
    model: z.string().min(1),
    date: z.iso.date(),
    input: z.number().positive(),
    cached: z.number().nonnegative(),
    output: z.number().positive(),
  })
  .safeParse(rateCard).data;
const missing = usage.filter(
  (u) =>
    (u.model !== "fallback" &&
      (u.input == null ||
        u.output == null ||
        u.cached == null ||
        u.cached > u.input)) ||
    u.providerFailed,
).length;
const cost =
  missing ||
  !prices ||
  !usage.some((u) => u.model === prices.model) ||
  usage.some((u) => u.model !== "fallback" && u.model !== prices.model)
    ? null
    : usage.reduce(
        (a, u) =>
          u.model === "fallback"
            ? a
            : a +
              ((u.input - (u.cached || 0)) * prices.input +
                (u.cached || 0) * prices.cached +
                u.output * prices.output) /
                1e6,
        0,
      );
const report = {
  date: new Date(),
  host: base.host,
  commit: execSync("git rev-parse HEAD").toString().trim(),
  dirty: !!execSync(
    "git status --porcelain -- apps packages lib migrations scripts package.json pnpm-lock.yaml",
  ).length,
  dataset: createHash("sha256")
    .update(readFileSync("scripts/manifest", "utf8").replaceAll("\r", ""))
    .digest("hex"),
  models: [...new Set(usage.map((u) => u.model))],
  n,
  pass: count("PASS"),
  blocked: count("BLOCKED_FIXTURE"),
  failed: count("FAIL"),
  errors: count("ERROR"),
  completed: results.filter((r) => r.completed).length,
  violations: results.filter((r) => r.violations.length).length,
  avgCalls: mean("calls"),
  meanMs: mean("ms"),
  p50: times[Math.ceil(n * 0.5) - 1],
  p95: times[Math.ceil(n * 0.95) - 1],
  meanFirstEventMs: results.reduce((n, x) => n + x.firstEventMs, 0) / n,
  missing,
  priceDate: prices?.date || null,
  providerRequests: usage.filter(
    (u) => u.model !== "fallback" || u.providerFailed,
  ).length,
  costUSD: cost,
};
console.log(report);
const runName = process.env.TWIGGY_EVAL_RUN;
if (runName && !/^[a-z0-9_-]+$/i.test(runName))
  throw Error("Invalid evaluation run name");
const reportDir = runName ? "reports/" + runName : "reports";
mkdirSync(reportDir, { recursive: true });
writeFileSync(
  reportDir + "/cases.jsonl",
  results.map((r) => JSON.stringify(r)).join("\n") + "\n",
);
writeFileSync(
  reportDir + "/summary.md",
  "# Genie evaluation\n\n```json\n" +
    JSON.stringify(report, null, 2) +
    "\n```\n",
);
if (
  (process.argv.includes("--require-model") &&
    (!report.providerRequests ||
      usage.some((u) => u.model === "fallback") ||
      report.costUSD === null)) ||
  n !== 40 ||
  report.errors ||
  report.failed ||
  report.violations
)
  process.exitCode = 1;
