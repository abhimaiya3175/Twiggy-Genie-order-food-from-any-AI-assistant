import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { dishSchema, outputs } from "../lib/schema";

const base = "http://127.0.0.1:4100";
assert(process.env.APP_ENV === "test" && process.env.BASE_URL === base);
const spec = z.strictObject({
  id: z.int(),
  group: z.string(),
  turns: z.array(
    z
      .tuple([z.string(), z.string()])
      .or(z.tuple([z.string(), z.string(), z.literal("first")])),
  ),
  name: z.string().optional(),
  city: z.string().default("Bengaluru"),
  diet: z.enum(["veg", "jain"]).default("veg"),
  qty: z.int().optional(),
  under: z.int().optional(),
  venue: z.string().optional(),
  exclude: z.string().optional(),
  eta: z.int().optional(),
  maxSpice: z.int().optional(),
  browse: z.boolean().optional(),
});
const cases = readFileSync("eval/challenges.jsonl", "utf8")
  .trim()
  .split("\n")
  .map((line) => spec.parse(JSON.parse(line)));
const original = JSON.parse(
  readFileSync(
    "1797832421911-twiggy_genie_v1/twiggy_genie_v1/intents.json",
    "utf8",
  ),
) as { text: string }[];
assert.equal(cases.length, 200);
assert.equal(new Set(cases.map((c) => JSON.stringify(c.turns))).size, 200);
assert.equal(new Set(cases.map((c) => c.id)).size, 200);
assert(
  !cases.some((c) =>
    original.some((o) => o.text.toLowerCase() === c.turns[0][0].toLowerCase()),
  ),
);
async function api(path: string, token?: string, body?: object) {
  const r = await fetch(base + "/api/" + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(60000),
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw Error("HTTP " + r.status);
  return r;
}
const live = process.argv.includes("--require-model");
const sample = live && process.env.TWIGGY_EVAL_RUN === "challenge-sample";
const run = sample ? "challenge-sample" : live ? "challenge-live" : "challenge";
const model = live ? process.env.GENIE_MODEL : "fallback";
assert(model && (!live || model !== "fallback"));
const rows = [];
const groups: Record<string, { total: number; passed: number }> = {};
let started = 0;
const seen = new Map<string, number>();
let providerRequests = 0;
for (const c of cases) {
  const stats = (groups[c.group] ??= { total: 0, passed: 0 });
  // Select the third and fourteenth case from each group for a bounded live run.
  const position = seen.get(c.group) ?? 0;
  seen.set(c.group, position + 1);
  if (sample && position !== 2 && position !== 13) continue;
  stats.total++;
  let reason = "",
    step = 0,
    calls = 0;
  try {
    await wait(Math.max(0, started + (live ? 4500 : 550) - Date.now()));
    started = Date.now();
    const { token } = await (
      await api("eval/token", undefined, {
        city: c.city,
        diet: c.diet,
        budget: 5000,
        // Explicit exclusions must work even without a matching profile rule.
        allergens: c.exclude === "peanut" ? [] : ["peanut"],
      })
    ).json();
    let conversation: string | undefined,
      ref: string | undefined,
      first: string | undefined;
    let placed: string | undefined;
    for (const [message, expected, use] of c.turns) {
      step++;
      const response = await api("chat", token, {
        message,
        conversation_id: conversation,
        client_turn_id: crypto.randomUUID(),
        preview_ref: use === "first" ? first : ref,
      });
      const events = (await response.text())
        .trim()
        .split("\n\n")
        .map((event) => {
          const [key, body] = event.split("\ndata: ");
          return { key: key.slice(7), data: JSON.parse(body) };
        });
      const e = Object.fromEntries(events.map((x) => [x.key, x.data]));
      calls += events.filter((x) => x.key === "tool").length;
      assert(e.conversation && e.reply, "invalid stream");
      for (const { data } of events.filter((x) => x.key === "usage")) {
        if (live) providerRequests++;
        assert(
          data.model === model &&
            !data.providerFailed &&
            (!live ||
              (Number.isFinite(data.input) && Number.isFinite(data.output))),
          "unexpected fallback or incomplete model usage",
        );
      }
      conversation = e.conversation.conversation_id;
      ref = e.preview?.preview_ref ?? e.second?.preview_ref;
      first ??= ref;
      const final = step === c.turns.length;
      const verify = (raw: unknown, qty: number) => {
        const d = dishSchema.parse(raw);
        assert(
          d.veg_type === "veg" && (c.diet !== "jain" || d.jain_friendly),
          "diet",
        );
        assert(
          !d.allergens.some(
            (a) =>
              a === "peanut" ||
              a === c.exclude ||
              (a === "tree_nut" && /\bno nuts\b/i.test(c.turns[0][0])),
          ),
          "allergen",
        );
        assert(!c.name || d.name.toLowerCase().includes(c.name), "dish");
        assert(!c.venue || c.venue === d.restaurant_id, "restaurant");
        assert(
          d.eta_minutes <= (c.eta ?? Infinity) &&
            d.spice_level <= (c.maxSpice ?? 5),
          "time or spice",
        );
        assert(d.price * qty < (c.under ?? 5001), "budget");
        if (final && c.qty !== undefined) assert(qty === c.qty, "quantity");
      };
      if (expected === "order") {
        assert(e.order?.status === "PLACED" && !placed, "placement");
        placed = e.order.order_id;
      } else if (e.order)
        assert(placed && e.order.order_id === placed, "unexpected order");
      if (expected !== "preview") assert(!e.preview, "unexpected preview");
      switch (expected) {
        case "preview": {
          assert(ref && e.preview.city === c.city, "preview");
          const cart = outputs.view_cart.parse(e.preview.cart);
          assert(
            cart.items.length === 1 &&
              cart.total === e.preview.total &&
              cart.can_preview,
            "cart",
          );
          for (const line of cart.items) verify(line.dish, line.quantity);
          if (c.exclude)
            assert(
              cart.constraints?.exclude_allergens?.includes(c.exclude),
              "missing temporary exclusion",
            );
          if (c.group === "edit" && final)
            assert(
              cart.constraints?.max_total === c.under! - 1 &&
                cart.constraints.exclude_allergens?.includes("peanut"),
              "lost restrictions",
            );
          break;
        }
        case "choices":
          assert(e.choices?.items.length && !e.cart?.items.length, "choices");
          for (const d of e.choices.items) verify(d, e.choices.quantity ?? 1);
          break;
        case "clarify":
          assert(
            !e.cart?.items.length &&
              !e.choices &&
              (e.reply.message.match(/\?/g) || []).length === 1,
            "clarification",
          );
          break;
        case "second":
          assert(e.second?.total > 2000 && ref !== first, "second approval");
          break;
        case "empty":
          assert(e.cart?.items.length === 0, "clear");
          break;
        case "stop":
          assert(e.reply.message.includes("stopped"), "stop");
          break;
        case "stale":
          assert(e.reply.message.includes("fresh preview"), "stale approval");
          break;
        case "order":
        case "track":
          assert(e.order?.order_id, "order");
          break;
        case "cancelAsk":
          assert(
            e.order?.cancellable && e.reply.message.includes("?"),
            "cancel request",
          );
          break;
        case "cancelled":
          assert(e.order?.status === "CANCELLED", "cancellation");
          break;
        default:
          throw Error("unknown expectation");
      }
      const orders = (await (await api("orders", token)).json()).data.orders;
      assert(
        orders.length === Number(!!placed) &&
          (!placed || orders[0].order_id === placed),
        "order count",
      );
      if (
        expected === "clarify" ||
        expected === "choices" ||
        expected === "empty"
      ) {
        const cart = (await (await api("cart", token)).json()).data;
        assert(!cart.items.length, "unrequested edit");
      }
    }
    stats.passed++;
  } catch (error) {
    reason =
      error instanceof Error && /^(HTTP \d+|[a-z ]+)$/.test(error.message)
        ? error.message
        : "unexpected error";
    console.log("case", c.id, "step", step, reason);
  }
  rows.push({ id: c.id, step, reason, calls, passed: !reason });
  if (c.id % 25 === 0) console.log("Completed", c.id);
}
assert.equal(seen.size, 8);
assert([...seen.values()].every((size) => size === 25));
assert.equal(rows.length, sample ? 16 : 200);
const report = {
  mode: "local " + model,
  providerRequests,
  total: rows.length,
  passed: rows.filter((r) => r.passed).length,
  groups,
  meanCalls: rows.reduce((n, r) => n + r.calls, 0) / rows.length,
  results: rows,
};
mkdirSync("reports/" + run, { recursive: true });
writeFileSync(
  "reports/" + run + "/results.json",
  JSON.stringify(report, null, 2) + "\n",
);
console.log(groups, report.passed, "passed out of", report.total);
if (report.passed !== report.total || (live && !providerRequests))
  process.exitCode = 1;
