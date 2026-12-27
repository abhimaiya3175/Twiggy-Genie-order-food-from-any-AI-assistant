import { drizzle } from "drizzle-orm/node-postgres";
import { items as orderItems, outbox } from "../../packages/database/schema";
import { trace } from "../../packages/observability";
import { randomUUID } from "node:crypto";
import { tx, check, digest, type DB, Failure } from "../../lib/db";
import type { Actor } from "../../lib/auth";
import { catalog, issue, merge, search } from "../../lib/policy";
import {
  inputs,
  outputs,
  type Tool,
  type Profile,
  type Rules,
  type Result,
} from "../../lib/schema";
import type { z } from "zod";
import { profileForCity } from "../../packages/domain/location";
import { groupSnapshot, lockGroup } from "./groups";
type User = {
  id: string;
  profile: Profile;
  version: number;
  cart_id: string;
  revision: number;
  lines: Record<
    string,
    { quantity: number; min_spice?: number; max_spice?: number }
  >;
  // Only populated by a version-checked delegated write. Never part of caller constraints.
  rules: Rules & { allowance?: { amount: number; profileVersion: number } };
};
function orderBudget(u: User) {
  const grant = u.rules.allowance;
  return grant?.profileVersion === u.version ? grant.amount : undefined;
}
export function fingerprint(obj: unknown): string {
  return digest(
    JSON.stringify(obj, (_, v) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(
            Object.entries(v).sort(([a], [b]) => a.localeCompare(b)),
          )
        : v,
    ),
  );
}
export const permission = (tool: Tool, args: unknown) =>
  fingerprint([tool, inputs[tool].parse(args)]);
function edit(u: User, x: z.infer<typeof inputs.add_to_cart>) {
  const action = x.action ?? "add",
    id = x.dish_id,
    to = x.replacement_dish_id,
    q = x.quantity;
  const lines = u.lines;
  if (x.items) {
    check(action === "add" && !id && !q && !to, "INVALID_EDIT", 422);
    for (const item of x.items)
      edit(u, { ...item, constraints: x.constraints });
    return;
  }
  if (action === "clear") {
    check(!id && !q && !to && !x.constraints, "INVALID_EDIT", 422);
    u.lines = {};
    u.rules = {};
    return;
  }
  check(
    id && (action === "replace" ? to && to !== id : !to),
    "INVALID_EDIT",
    422,
  );
  const old = lines[id];
  check(action === "add" || old, "LINE_NOT_FOUND", 404);
  if (action === "remove") {
    check(!q && !x.constraints, "INVALID_EDIT", 422);
    delete lines[id];
    if (!Object.keys(lines).length) delete u.rules.allowance;
    return;
  }
  if (action === "set") check(q, "MISSING_QUANTITY", 422);
  const target = to ?? id;
  const quantity =
    (action === "set" ? 0 : (lines[target]?.quantity ?? 0)) +
    (q ?? (to ? old.quantity : 1));
  check(quantity <= 20, "QUANTITY_LIMIT");
  const s = merge(lines[target] ?? {}, x.constraints);
  lines[target] = { quantity, min_spice: s.min_spice, max_spice: s.max_spice };
  if (to) delete lines[id];
  check(
    Object.keys(lines).length <= 20 &&
      Object.values(lines).reduce((n, l) => n + l.quantity, 0) <= 50,
    "CART_LIMIT",
  );
}
async function cart(db: DB, u: User) {
  const p = u.profile,
    ids = Object.keys(u.lines);
  const rules = merge(
    { exclude_allergens: p.allergens, max_total: orderBudget(u) ?? p.budget },
    u.rules,
  );
  const rows = await catalog(db, p, undefined, ids);
  const problems = new Set<string>();
  if (ids.length !== rows.length) problems.add("UNAVAILABLE");
  if (new Set(rows.map((x) => x.r.restaurant_id)).size > 1)
    problems.add("DIFFERENT_RESTAURANT");
  const items = rows.map(({ r, d }) => {
    if (!r.is_open) problems.add("CLOSED");
    const l = u.lines[d.dish_id],
      // Evaluate the saved diet separately so a newly incompatible cart
      // stays readable and removable after changing the profile.
      error = issue(d, { diet: p.diet }) ?? issue(d, merge(rules, l));
    if (error) problems.add(error);
    if (d.spice_level > (p.spice_limit ?? 5)) problems.add("SPICE");
    return {
      dish: d,
      quantity: l.quantity,
      line_total: l.quantity * d.price,
      min_spice: l.min_spice,
      max_spice: l.max_spice,
    };
  });
  const total = items.reduce((n, i) => n + i.line_total, 0);
  if (total > rules.max_total!) problems.add("BUDGET_EXCEEDED");
  const { allowance: _allowance, ...constraints } = u.rules;
  return {
    revisions: rows.map((r) => r.revision),
    name: rows[0]?.r.name,
    cart: outputs.view_cart.parse({
      city: p.city,
      cart_id: u.cart_id,
      restaurant_name: rows[0]?.r.name,
      constraints: {
        ...constraints,
        max_total: u.rules.max_total === 100000 ? undefined : u.rules.max_total,
        max_eta_minutes:
          (u.rules.max_eta_minutes ?? Infinity) > 240
            ? undefined
            : u.rules.max_eta_minutes,
      },
      version: u.revision,
      items,
      total,
      currency: "INR",
      budget: rules.max_total,
      order_budget: orderBudget(u),
      restaurant_id: rows[0]?.r.restaurant_id ?? null,
      eta_minutes: items.length
        ? Math.max(...items.map((i) => i.dish.eta_minutes))
        : null,
      issues: [...problems],
      can_preview: !!items.length && !problems.size,
    }),
  };
}
export function renderOrder(row: {
  id: string;
  snapshot: object;
  placed: Date;
  cancelled?: Date;
  schedule: number[];
  stamp: Date;
}) {
  const statuses = [
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ];
  const history = row.schedule.flatMap((s, i) => {
    const date = new Date(+row.placed + s * 1000);
    return date <= (row.cancelled || row.stamp)
      ? [{ seq: i + 1, status: statuses[i], effective_at: date.toISOString() }]
      : [];
  });
  if (row.cancelled)
    history.push({
      seq: 6,
      status: "CANCELLED",
      effective_at: row.cancelled.toISOString(),
    });
  return outputs.track_order.parse({
    ...row.snapshot,
    order_id: row.id,
    history,
    status: history.at(-1)?.status,
    cancellable: !row.cancelled && history.length < 3,
    placed_at: row.placed.toISOString(),
    replayed: false,
  });
}
// Quote an opted-in suggestion without mutating the live cart.
async function suggestUsual(db: DB, u: User, extra?: Rules) {
  check(u.profile.remember_usual, "MEMORY_DISABLED");
  check(!Object.keys(u.lines).length, "CART_NOT_EMPTY");
  const history = await db.query(
    `with recent as (
       select placed,snapshot from checkout.orders where uid=$1 and snapshot->>'city'=$2 and group_id is null and cancelled is null
       and placed+schedule[5]*interval '1 second' <= clock_timestamp()
       order by placed desc limit 10
     )
     select item->'dish'->>'dish_id' as id,
       (array_agg((item->>'quantity')::int order by placed desc))[1] as quantity
     from recent cross join lateral jsonb_array_elements(snapshot->'items') item
     group by 1 order by count(*) desc, max(placed) desc, 1`,
    [u.id, u.profile.city],
  );
  const rules = merge(u.rules, extra);
  const eligible = merge(rules, {
    diet: u.profile.diet,
    max_total: u.profile.budget,
    exclude_allergens: u.profile.allergens,
  });
  const menu = await catalog(
    db,
    u.profile,
    undefined,
    history.rows.map((row) => row.id),
  );
  for (const { id, quantity } of history.rows) {
    const match = menu.find(({ d }) => d.dish_id === id);
    if (
      match?.r.is_open &&
      !issue(match.d, eligible) &&
      match.d.spice_level <= (u.profile.spice_limit ?? 5) &&
      match.d.price * quantity <= eligible.max_total!
    )
      return { lines: { [id]: { quantity } }, rules };
  }
  throw new Failure("NO_ELIGIBLE_USUAL");
}
async function run(
  db: DB,
  u: User,
  a: Actor,
  t: Tool,
  raw: unknown,
  ranks: Map<string, number>,
  group?: Awaited<ReturnType<typeof lockGroup>>,
) {
  const uid = u.id;
  if (t === "search_restaurants") {
    const { price_check, ...filters } = inputs[t].parse(raw);
    if (price_check)
      check(a.kind === "delegate" && filters.query, "NOT_PERMITTED", 403);
    return search(
      db,
      {
        ...u.profile,
        budget: price_check ? 100000 : (orderBudget(u) ?? u.profile.budget),
      },
      u.rules,
      filters,
      undefined,
      ranks,
    );
  }
  if (t === "get_menu") {
    const x = inputs[t].parse(raw);
    return search(
      db,
      { ...u.profile, budget: orderBudget(u) ?? u.profile.budget },
      u.rules,
      x.filters ?? {},
      x.restaurant_id,
      ranks,
    );
  }
  if (t === "view_cart") {
    const current = (await cart(db, u)).cart;
    if (a.kind !== "delegate") return current;
    const { city, diet, budget, allergens, spice_limit, tone } = u.profile;
    return {
      ...current,
      preferences: {
        city,
        diet,
        budget,
        allergens,
        spice_limit,
        tone,
        version: u.version,
      },
      latest_order_id: (
        await db.query(
          "select id from checkout.orders where uid=$1 and snapshot->>'city'=$2 order by placed desc,id desc limit 1",
          [uid, u.profile.city],
        )
      ).rows[0]?.id,
    };
  }
  if (t === "track_order" || t === "cancel_order") {
    const { order_id } = inputs[t].parse(raw);
    const args = [uid, order_id, u.profile.city];
    if (t === "cancel_order")
      await db.query(
        `update checkout.orders set cancelled=clock_timestamp() where uid=$1 and id=$2 and snapshot->>'city'=$3 and cancelled is null and clock_timestamp()<placed+schedule[3]*interval '1 second'`,
        args,
      );
    const row = (
      await db.query(
        "select *,clock_timestamp() stamp from checkout.orders where uid=$1 and id=$2 and snapshot->>'city'=$3",
        args,
      )
    ).rows[0];
    check(row, "NOT_FOUND", 404);
    check(t !== "cancel_order" || row.cancelled, "TOO_LATE");
    return renderOrder(row);
  }
  const source = group ? "group:" + group.id : a.context || "external";
  const shared = group ? await groupSnapshot(db, group, a) : undefined;
  if (group && shared) {
    check(!group.order_id, "GROUP_CLOSED");
    u.profile = shared.host.profile;
    u.revision = group.revision;
    if (t === "preview_order") {
      const args = inputs.preview_order.parse(raw);
      check(
        !args.usual && !args.constraints && !args.order_budget,
        "INVALID_INPUT",
        422,
      );
      check(
        !args.expected_version || args.expected_version === u.revision,
        "STALE_CART",
      );
      check(shared.cart.can_preview, shared.cart.issues[0] ?? "EMPTY_CART");
      return preview(shared.cart, fingerprint(shared.stamp));
    }
  }
  if (!group && (t === "add_to_cart" || t === "preview_order")) {
    const usual =
      t === "preview_order" && inputs.preview_order.parse(raw).usual;
    const x: z.infer<typeof inputs.add_to_cart> = inputs[t].parse(raw);
    check(
      !x.expected_version || u.revision === x.expected_version,
      "STALE_CART",
    );
    const originalVenue =
      t === "add_to_cart" && x.action === "replace"
        ? (await cart(db, u)).cart.restaurant_id
        : null;
    if (t === "add_to_cart") edit(u, x);
    const suggestion = usual ? await suggestUsual(db, u, x.constraints) : null;
    if (x.constraints && !usual) {
      const r = merge(u.rules, x.constraints);
      if (t === "add_to_cart") {
        r.min_spice = u.rules.min_spice;
        r.max_spice = u.rules.max_spice;
      }
      u.rules = { ...r, allowance: u.rules.allowance };
    }
    if (x.order_budget) {
      check(
        a.kind === "delegate" &&
          x.expected_version &&
          !usual &&
          x.order_budget > u.profile.budget,
        "NOT_PERMITTED",
        403,
      );
      u.rules.allowance = { amount: x.order_budget, profileVersion: u.version };
    }
    if (t === "add_to_cart" || x.order_budget || (x.constraints && !usual))
      u.revision++;
    const quoted = suggestion ? { ...u, ...suggestion } : u;
    const snapshot = await cart(db, quoted);
    const c = snapshot.cart;
    if (originalVenue)
      check(originalVenue === c.restaurant_id, "DIFFERENT_RESTAURANT");
    if (x.order_budget) check(c.total === x.order_budget, "STALE_CART");
    if (x.action !== "remove" && c.issues.length) {
      if (
        a.kind === "delegate" &&
        !usual &&
        c.issues.length === 1 &&
        c.issues[0] === "BUDGET_EXCEEDED" &&
        c.total <= (u.rules.max_total ?? 100000)
      ) {
        // Return a quote only. No lines, rules or previews are written.
        return {
          code: "BUDGET_EXCEEDED",
          total: c.total,
          budget: u.profile.budget,
        };
      }
      throw new Failure(c.issues[0]);
    }
    await db.query(
      "update checkout.users set lines=jsonb_set(lines,array[$5::text],$2),rules=jsonb_set(rules,array[$5::text],$3),revision=$4 where id=$1",
      [uid, u.lines, u.rules, u.revision, u.profile.city],
    );
    if (t === "add_to_cart") {
      await invalidate();
      return c;
    }
    check(c.can_preview, "EMPTY_CART");
    return preview(
      c,
      fingerprint([snapshot, u.version, quoted.rules]),
      suggestion,
    );
  }
  function invalidate() {
    return db.query(
      "update checkout.previews set void=true where uid=$1 and group_id is not distinct from $2::uuid and not used and not void",
      [uid, group?.id],
    );
  }
  async function preview(
    c: Result<"view_cart">,
    stamp: string,
    suggestion?: unknown,
  ) {
    await invalidate();
    const row = (
      await db.query(
        "insert into checkout.previews(uid,source,revision,fingerprint,suggestion,group_id,expires) values($1,$2,$3,$4,$5,$6,least(clock_timestamp()+interval '5 minutes',$7::timestamptz)) returning id,expires",
        [
          uid,
          source,
          u.revision,
          stamp,
          suggestion,
          group?.id,
          group?.expires_at,
        ],
      )
    ).rows[0];
    return {
      confirmation_id: row.id,
      expires_at: row.expires.toISOString(),
      cart: c,
      restaurant_name: c.restaurant_name,
      city: u.profile.city,
      masked_destination: "•••, " + u.profile.city,
      total: c.total,
      eta_minutes: c.eta_minutes,
      requires_second_confirmation: c.total > 2000,
    };
  }
  const x = inputs.place_order.parse(raw);
  const args = [uid, x.confirmation_id, source];
  const row = (
    await db.query(
      "select *,expires>clock_timestamp() valid from checkout.previews where uid=$1 and id=$2 and source=$3 for update",
      args,
    )
  ).rows[0];
  check(row, "INVALID_CONFIRMATION");
  check(!row.used, "CONFIRMATION_USED");
  check(row.valid, "EXPIRED", 410);
  check(!row.void && row.revision === u.revision, "STALE_CART");
  if (row.suggestion) {
    check(
      u.profile.remember_usual && !Object.keys(u.lines).length,
      "STALE_CART",
    );
    u.lines = row.suggestion.lines;
    u.rules = row.suggestion.rules;
  }
  const snapshot = shared ?? (await cart(db, u)),
    c = snapshot.cart;
  check(
    c.can_preview &&
      row.fingerprint ===
        fingerprint(shared?.stamp ?? [snapshot, u.version, u.rules]),
    "STALE_CART",
  );
  if (c.total > 2000 && !x.challenge_id) {
    const challenge = row.challenge ?? randomUUID();
    await db.query("update checkout.previews set challenge=$2 where id=$1", [
      row.id,
      challenge,
    ]);
    return {
      code: "SECOND_CONFIRMATION_REQUIRED",
      confirmation_id: row.id,
      expires_at: row.expires.toISOString(),
      challenge_id: challenge,
      total: c.total,
    };
  }
  check(
    c.total > 2000
      ? row.challenge && row.challenge === x.challenge_id
      : !x.challenge_id,
    "INVALID_CHALLENGE",
  );
  check(
    (
      await db.query(
        "update checkout.previews set used=true where id=$1 and expires>clock_timestamp() and not used and not void",
        [row.id],
      )
    ).rowCount,
    "EXPIRED",
  );
  const order = (
    await db.query(
      "insert into checkout.orders(uid,preview,snapshot,cart_revision,group_id) values($1,$2,$3,$4,$5) returning *,clock_timestamp() stamp",
      [
        uid,
        row.id,
        {
          ...c,
          restaurant_name: c.restaurant_name,
          destination: u.profile.address,
        },
        u.revision,
        group?.id,
      ],
    )
  ).rows[0];
  const orm = drizzle(db);
  await orm.insert(orderItems).values(
    c.items.map((i) => ({
      orderId: order.id,
      dishId: i.dish.dish_id,
      price: i.dish.price * 100,
      quantity: i.quantity,
    })),
  );
  await orm.insert(outbox).values({ orderId: order.id, trace: trace() });
  if (group) {
    check(
      (
        await db.query(
          "update checkout.group_sessions set order_id=$2 where id=$1 and order_id is null and expires_at>clock_timestamp()",
          [group.id, order.id],
        )
      ).rowCount,
      "INVITE_EXPIRED",
      410,
    );
  } else
    await db.query(
      "update checkout.users set revision=revision+1,lines=lines-$2::text,rules=rules-$2::text where id=$1",
      [uid, u.profile.city],
    );
  return renderOrder(order);
}
export async function execute(
  a: Actor,
  t: Tool,
  raw: unknown,
  ranks = new Map<string, number>(),
) {
  const x = inputs[t].parse(raw),
    grant = permission(t, x),
    hash = fingerprint([a.effective_city, grant]);
  return tx(async (db) => {
    const group =
      "group_invite" in x && x.group_invite
        ? await lockGroup(db, a, x.group_invite, true)
        : undefined;
    const u: User = (
      await db.query(
        `select id,profile,version,cart_id,revision,coalesce(lines->$2::text,'{}') lines,coalesce(rules->$2::text,'{}') rules from checkout.users where id=$1 ${group || ["search_restaurants", "get_menu", "track_order"].includes(t) ? "" : "for update"}`,
        [a.uid, a.effective_city],
      )
    ).rows[0];
    u.profile = profileForCity(u.profile, a.effective_city);
    const token = (
      await db.query(
        "select id,uid,expires,kind,context,permit from identity.tokens where id=$1 and uid=$2 and expires>clock_timestamp() for update",
        [a.id, a.uid],
      )
    ).rows[0];
    check(
      token &&
        token.kind === a.kind &&
        (token.context ?? undefined) === a.context,
      "UNAUTHORIZED",
      401,
    );
    if (a.kind === "delegate") {
      check(token.permit === grant, "NOT_PERMITTED", 403);
      check(
        (
          await db.query(
            "select 1 from agent.chats where id=$1 and active=$2 and lease>clock_timestamp() for update",
            [a.context, a.id],
          )
        ).rowCount,
        "TURN_EXPIRED",
      );
      await db.query("update identity.tokens set permit=null where id=$1", [
        a.id,
      ]);
    }
    const key =
      "idempotency_key" in x && x.idempotency_key
        ? (group?.id || a.context || "external") + ":" + x.idempotency_key
        : null;
    if (key) {
      const prior = (
        await db.query(
          "select * from checkout.receipts where uid=$1 and key=$2",
          [a.uid, key],
        )
      ).rows[0];
      if (prior) {
        check(prior.digest === hash, "KEY_CONFLICT");
        return t === "place_order" && !prior.result.code
          ? { ...prior.result, replayed: true }
          : prior.result;
      }
    }
    const result = await run(db, u, a, t, x, ranks, group);
    const data = "code" in result ? result : outputs[t].parse(result);
    if (key)
      await db.query(
        "insert into checkout.receipts(uid,key,digest,result) values($1,$2,$3,$4)",
        [a.uid, key, hash, data],
      );
    return data;
  });
}
export type Order = Result<"track_order">;
