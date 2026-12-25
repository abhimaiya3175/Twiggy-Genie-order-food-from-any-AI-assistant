import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { mint, type Actor } from "./auth";
import { permission, fingerprint } from "./commerce";
import { stream } from "./http";
import { check, tx, pool, origin, Failure } from "./db";
import {
  inputs,
  outputs,
  norm,
  rules,
  type Result,
  type Tool,
  type Dish,
  type Rules,
} from "./schema";
import { constraints, plan, quantity } from "./planner";
const input = z.strictObject({
  message: z.string().trim().min(1).max(2000),
  client_turn_id: z.uuid(),
  conversation_id: z.uuid().optional(),
  preview_ref: z.uuid().optional(),
});
type State = {
  pending?: { id: string; ref: string; challenge?: string; total: number };
  order?: string;
  choices?: Dish[];
  constraints?: Rules;
};
type Event = { name: string; data: object };
const approved = /^(yes|confirm|haan|yes please|place order)[.!]*$/;
export async function chat(actor: Actor, raw: unknown) {
  const x = input.parse(raw),
    uid = actor.uid,
    id = x.conversation_id || randomUUID(),
    turn = x.client_turn_id;
  const work = await tx(async (db) => {
    await db.query("select id from users where id=$1 for update", [uid]);
    const prev = (
      await db.query("select * from turns where uid=$1 and id=$2", [uid, turn])
    ).rows[0];
    if (prev) {
      check(prev.digest === fingerprint(x), "KEY_CONFLICT");
      check(prev.events, "TURN_BUSY");
      return { replay: prev.events as Event[] };
    }
    if (!x.conversation_id)
      await db.query("insert into chats(id,uid) values($1,$2)", [id, uid]);
    const row = (
      await db.query(
        "select *,lease>now() busy from chats where uid=$1 and id=$2 for update",
        [uid, id],
      )
    ).rows[0];
    check(row, "NOT_FOUND", 404);
    check(!row.busy, "TURN_BUSY");
    const delegated = await mint(db, uid, "delegate", actor.id, id);
    await db.query(
      "update chats set lease=now()+interval '60 seconds', active=$2 where id=$1",
      [id, delegated.id],
    );
    await db.query(
      "insert into turns(uid,id,chat,digest) values($1,$2,$3,$4)",
      [uid, turn, id, fingerprint(x)],
    );
    return { delegated, state: row.state as State };
  });
  return stream(async (emit) => {
    if (work.replay) {
      for (const e of work.replay) emit(e.name, e.data);
      return;
    }
    const { state, delegated } = work;
    const events: Event[] = [];
    const send = (name: string, data: object) => {
      events.push({ name, data });
      emit(name, data);
    };
    send("conversation", { conversation_id: id });
    const client = new Client({ name: "genie", version: "1.0.0" });
    const deadline = AbortSignal.timeout(45000);
    let calls = 0;
    const call = async <T extends Tool>(
      name: T,
      args: z.input<(typeof inputs)[T]>,
    ): Promise<Result<T>> => {
      check(++calls <= 6 && !deadline.aborted, "LIMIT");
      const params = inputs[name].parse(args);
      await pool.query("update tokens set permit=$1 where id=$2", [
        permission(name, params),
        delegated.id,
      ]);
      send("tool", { name, step: calls });
      const result = await client.callTool(
        { name, arguments: params },
        { timeout: 8000, signal: deadline },
      );
      if (result.isError) {
        const first = (result.content as { text: string }[])[0];
        let data;
        try {
          data = JSON.parse(first.text);
        } catch {
          throw new Failure("TOOL_FAILED");
        }
        if (data.code === "SECOND_CONFIRMATION_REQUIRED" && state.pending) {
          state.pending.challenge = data.challenge_id;
          state.pending.ref = randomUUID();
          send("second", { preview_ref: state.pending.ref, total: data.total });
          throw new Failure("SECOND_CONFIRMATION_REQUIRED");
        }
        throw new Failure(data.code || "TOOL_FAILED");
      }
      const parsed = outputs[name].parse(result.structuredContent) as Result<T>;
      if (name === "view_cart" || name === "add_to_cart") send("cart", parsed);
      return parsed;
    };
    const preview = async (version: number, extra?: Rules) => {
      const { confirmation_id, ...p } = await call("preview_order", {
        expected_version: version,
        idempotency_key: turn + ":preview",
        constraints: extra,
      });
      state.pending = {
        ref: randomUUID(),
        id: confirmation_id,
        total: p.total,
      };
      send("preview", { ...p, preview_ref: state.pending.ref });
      return `Review ${p.restaurant_name} · ₹${p.total} · ${p.eta_minutes} min.${p.requires_second_confirmation ? " Two approvals required." : ""} Place this simulated order?`;
    };
    const processTurn = async () => {
      const s = norm(x.message),
        pending = state.pending;
      if (approved.test(s)) {
        if (!pending || x.preview_ref !== pending.ref)
          return "Please request a fresh preview before confirming.";
        const order = await call("place_order", {
          confirmation_id: pending.id,
          challenge_id: pending.challenge,
          idempotency_key: turn,
        });
        state.order = order.order_id;
        delete state.pending;
        delete state.choices;
        delete state.constraints;
        send("order", order);
        return "Order placed! Follow its progress below.";
      }
      if (pending) {
        await pool.query(
          "update previews set void=true where uid=$1 and id=$2 and source=$3 and not used",
          [uid, pending.id, id],
        );
        delete state.pending;
      }
      if (/^(no|stop|never mind|cancel)[.!]*$/.test(s))
        return "I stopped checkout. Your cart is still editable.";
      if (/^(track|status|cancel)( my)?( order)?[.!]*$/.test(s)) {
        if (!state.order)
          return "Which order? Choose it in your order history.";
        const o = await call(
          s.startsWith("cancel") ? "cancel_order" : "track_order",
          { order_id: state.order },
        );
        send("order", o);
        return "Order status: " + o.status.replaceAll("_", " ");
      }
      const c = await call("view_cart", {});
      const write = {
        expected_version: c.version,
        idempotency_key: turn + ":edit",
      };
      if (/^(show |view |my )?(my )?cart$/.test(s))
        return c.total
          ? "Your cart totals ₹" + c.total + "."
          : "Your cart is empty.";
      if (s === "clear cart") {
        await call("add_to_cart", { ...write, action: "clear" });
        delete state.choices;
        delete state.constraints;
        return "Cart cleared.";
      }
      if (/^(preview( order| cart)?|checkout)$/.test(s))
        return preview(c.version);
      let hard: Rules;
      try {
        hard = rules.parse(constraints(s));
      } catch {
        return "I couldn’t safely interpret the restrictions. Can you specify listed allergens, diet, whole rupees and minutes?";
      }
      const edit = async (params: z.input<typeof inputs.add_to_cart>) => {
        const updated = await call("add_to_cart", {
          ...write,
          constraints: hard,
          ...params,
        });
        delete state.choices;
        delete state.constraints;
        return updated.items.length
          ? preview(updated.version)
          : "Cart is empty.";
      };
      if (/\b(make (it|that)|swap|replace|remove|less spicy)\b/.test(s)) {
        const target = c.items.filter(
          (i) =>
            norm(i.dish.name)
              .split(" ")
              .some((t) => t.length > 2 && s.includes(t)) ||
            s.includes(norm(i.dish.dish_id)),
        );
        const line =
          target.length === 1
            ? target[0]
            : !target.length && c.items.length === 1
              ? c.items[0]
              : null;
        if (
          !line ||
          (/^(swap|replace|remove) /.test(s) &&
            !target.length &&
            !/^(swap|replace|remove) (it|that|this|the dish)\b/.test(s))
        )
          return "Which dish should I change?";
        const dish_id = line.dish.dish_id;
        if (s.startsWith("remove"))
          return edit({ action: "remove", dish_id, constraints: undefined });
        if (/less spicy/.test(s)) {
          if (!line.dish.spice_level)
            return "This is already at the lowest spice level. Would you like another dish?";
          hard.max_spice = line.dish.spice_level - 1;
          const menu = await call("get_menu", {
            restaurant_id: line.dish.restaurant_id,
            filters: { ...hard, quantity: line.quantity },
          });
          const next = menu.dishes.find(
            (d) =>
              c.total - line.line_total + d.price * line.quantity <= c.budget,
          );
          if (!next)
            return "No milder option fits this cart. Keep your current dish?";
          return edit({
            action: "replace",
            dish_id,
            replacement_dish_id: next.dish_id,
          });
        }
        const n = quantity(s);
        if (!n) return "How many servings would you like?";
        return edit({ action: "set", dish_id, quantity: n });
      }
      if (/\busual\b/.test(s)) {
        const prior = (
          await pool.query(
            `select snapshot from orders join users on users.id=orders.uid where uid=$1 and profile->>'remember_usual'='true' and cancelled is null and placed+schedule[5]*interval '1 second'<=now() order by placed desc limit 1`,
            [uid],
          )
        ).rows[0];
        if (!prior || prior.snapshot.items.length !== 1)
          return "I need a past single-dish delivery and memory enabled. What should we try?";
        const line = prior.snapshot.items[0];
        return edit({ dish_id: line.dish.dish_id, quantity: line.quantity });
      }
      const selected = state.choices?.find(
        (d) => s === "add " + norm(d.dish_id),
      );
      if (selected)
        return edit({
          dish_id: selected.dish_id,
          constraints: state.constraints,
        });
      const proposal = await plan(x.message, hard, (data) =>
        send("usage", data),
      );
      if (!proposal) return "What dish or cuisine are you in the mood for?";
      const f = proposal.filters;
      const queryRules = rules.parse(
        Object.fromEntries(Object.entries(f).filter(([k]) => k in rules.shape)),
      );
      const result = await call("search_restaurants", f);
      const choices = result.restaurants.flatMap((r) => r.matches);
      if (!choices.length)
        return `I can’t find an eligible match in your city within ₹${Math.min(c.budget, f.max_total ?? c.budget)} and your restrictions.${(f.quantity ?? 1) > 5 ? " Totals over ₹2,000 need two approvals." : ""} Would you like another dish?`;
      const d =
        choices.find(
          (d) =>
            !s.includes("light") ||
            !result.restaurants.some(
              (r) =>
                r.restaurant_id === d.restaurant_id && r.cuisine === "Desserts",
            ),
        ) ?? choices[0];
      if (proposal.browse) {
        state.choices = choices.slice(0, 3);
        state.constraints = queryRules;
        send("choices", { items: state.choices });
        return "Which one would you like?";
      }
      return edit({
        dish_id: d.dish_id,
        quantity: f.quantity,
        constraints: queryRules,
      });
    };
    let message;
    try {
      const host = process.env.VERCEL_URL
        ? "https://" + process.env.VERCEL_URL
        : origin();
      const headers: Record<string, string> = {
        Authorization: "Bearer " + delegated.token,
      };
      if (process.env.VERCEL_URL && process.env.VERCEL_AUTOMATION_BYPASS_SECRET)
        headers["x-vercel-protection-bypass"] =
          process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
      await client.connect(
        new StreamableHTTPClientTransport(new URL("/mcp", host), {
          requestInit: { headers, redirect: "error" },
          fetch: (url, init) =>
            fetch(url, { ...init, redirect: "error", signal: deadline }),
        }),
      );
      const available = await client.listTools();
      check(
        Object.keys(inputs).every((t) =>
          available.tools.some((v) => v.name === t && v.outputSchema),
        ),
        "DISCOVERY",
      );
      message = await processTurn();
    } catch (e) {
      const code = e instanceof Failure ? e.code : "TOOL_FAILED";
      send("notice", { code });
      message =
        code === "SECOND_CONFIRMATION_REQUIRED"
          ? `₹${state.pending?.total} is over ₹2,000. Confirm this total a second time?`
          : `I stopped (${code.replaceAll("_", " ").toLowerCase()}). Check the cart and orders before retrying.`;
    } finally {
      await client.close().catch(() => {});
    }
    events.push({ name: "reply", data: { message } });
    await tx(async (db) => {
      check(
        (
          await db.query(
            "update chats set state=$1,lease=null,active=null where id=$2 and active=$3",
            [state, id, delegated.id],
          )
        ).rowCount,
        "TURN_EXPIRED",
      );
      await db.query("update turns set events=$1 where uid=$2 and id=$3", [
        JSON.stringify(events),
        uid,
        turn,
      ]);
      await db.query("delete from tokens where id=$1", [delegated.id]);
    });
    emit("reply", { message });
  });
}
