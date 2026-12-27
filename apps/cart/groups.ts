import { check, tx, digest, secret, type DB } from "../../lib/db";
import { bounded } from "../../lib/http";
import { profileForCity } from "../../packages/domain/location";
import { catalog, issue, merge } from "../../lib/policy";
import {
  groupCreate,
  groupEdit,
  groupView,
  dishSchema,
  outputs,
  type Profile,
  type Dish,
} from "../../lib/schema";
import type { Actor } from "../../lib/auth";

type Session = {
  id: string;
  owner_user_id: string;
  restaurant_id: string;
  revision: number;
  expires_at: Date;
  order_id: string | null;
};
type Line = { participant_user_id: string; dish_id: string; quantity: number };
type Member = { id: string; version: number; profile: Profile };
type Edit = Line & { expected_version: number };

export async function lockGroup(
  db: DB,
  a: Actor,
  invite: string,
  checkout = false,
) {
  check(a.kind !== "delegate", "FORBIDDEN", 403);
  const group: Session & { valid: boolean } = (
    await db.query(
      "select g.*,g.expires_at>clock_timestamp() valid from checkout.group_sessions g join catalogue.restaurants r on r.id=g.restaurant_id where g.invite_hash=$1 and r.info->>'city'=$2 for update of g",
      [digest(invite), a.effective_city],
    )
  ).rows[0];
  check(group, "INVALID_INVITE", 404);
  check(group.valid, "INVITE_EXPIRED", 410);
  if (checkout) check(group.owner_user_id === a.uid, "OWNER_ONLY", 403);
  return group;
}

// All writes lock the session before inspecting participants. Read profiles in
// stable order and hold them and menu rows through the final order commit.
export async function groupSnapshot(
  db: DB,
  g: Session,
  actor: Actor,
  edit?: Edit,
) {
  const uid = actor.uid;
  const owner = g.owner_user_id;
  if (edit) {
    check(edit.participant_user_id === uid, "OWN_ITEMS_ONLY", 403);
    check(!g.order_id, "GROUP_CLOSED");
    check(edit.expected_version === g.revision, "STALE_CART");
    const args = [g.id, uid, edit.dish_id];
    if (edit.quantity)
      check(
        (
          await db.query(
            `insert into checkout.group_items(group_id,participant_user_id,dish_id,quantity)
         select $1,$2,d.id,$4 from catalogue.dishes d where d.id=$3 and d.rid=$5
         on conflict(group_id,participant_user_id,dish_id) do update set quantity=excluded.quantity`,
            [...args, edit.quantity, g.restaurant_id],
          )
        ).rowCount,
        "DIFFERENT_RESTAURANT",
      );
    else
      check(
        (
          await db.query(
            "delete from checkout.group_items where group_id=$1 and participant_user_id=$2 and dish_id=$3",
            args,
          )
        ).rowCount,
        "LINE_NOT_FOUND",
        404,
      );
    check(
      (
        await db.query(
          "update checkout.group_sessions set revision=revision+1 where id=$1 and expires_at>clock_timestamp()",
          [g.id],
        )
      ).rowCount,
      "INVITE_EXPIRED",
      410,
    );
    g.revision++;
    await db.query(
      "update checkout.previews set void=true where group_id=$1 and not used and not void",
      [g.id],
    );
  }
  const lines: Line[] = (
    await db.query(
      "select participant_user_id,dish_id,quantity from checkout.group_items where group_id=$1 order by participant_user_id,dish_id",
      [g.id],
    )
  ).rows;
  const members: Member[] = (
    await db.query(
      "select id,profile,version from checkout.users where id=any($1::uuid[]) order by id for share",
      [[owner, uid, ...lines.map((l) => l.participant_user_id)]],
    )
  ).rows;
  const host = members.find((m) => m.id === owner)!;
  host.profile = profileForCity(host.profile, actor.effective_city);
  const menu = await catalog(db, host.profile, g.restaurant_id);
  check(menu.length, "GROUP_LOCATION");
  const selected = await catalog(db, host.profile, g.restaurant_id, [
    ...new Set(lines.map((l) => l.dish_id)),
  ]);
  const venue = selected[0]?.r ?? menu[0].r;
  const dishes = new Map(
    selected.map(({ d }) => [d.dish_id, dishSchema.parse(d)]),
  );
  const counts = new Map<string, number>();
  const problems = new Set<string>();
  if (!venue.is_open) problems.add("CLOSED");
  const participants = members
    .map(({ id, profile }) => {
      const items = lines
        .filter((l) => l.participant_user_id === id)
        .map((l) => {
          const dish = dishes.get(l.dish_id);
          check(dish, "DIFFERENT_RESTAURANT");
          const conflict = issue(dish, limits(profile));
          if (conflict) problems.add(conflict);
          counts.set(l.dish_id, (counts.get(l.dish_id) ?? 0) + l.quantity);
          return {
            dish,
            quantity: l.quantity,
            line_total: dish.price * l.quantity,
          };
        });
      const subtotal = items.reduce((n, l) => n + l.line_total, 0);
      if (subtotal > profile.budget) problems.add("BUDGET_EXCEEDED");
      return { participant_user_id: id, items, subtotal };
    })
    .filter(
      (m) =>
        m.items.length ||
        m.participant_user_id === owner ||
        m.participant_user_id === uid,
    );
  const items = Array.from(counts, ([id, quantity]) => {
    check(quantity <= 20, "QUANTITY_LIMIT");
    const dish = dishes.get(id)!;
    return { dish, quantity, line_total: dish.price * quantity };
  });
  check(
    items.length <= 20 && items.reduce((sum, i) => sum + i.quantity, 0) <= 50,
    "CART_LIMIT",
  );
  const total = items.reduce((sum, i) => sum + i.line_total, 0);
  if (total > host.profile.budget) problems.add("BUDGET_EXCEEDED");
  // Removing your own line must remain possible even after a profile changes.
  if (edit?.quantity) check(!problems.size, [...problems][0]);
  const cart = outputs.view_cart.parse({
    city: host.profile.city,
    cart_id: g.id,
    version: g.revision,
    restaurant_id: g.restaurant_id,
    restaurant_name: venue.name,
    items,
    total,
    currency: "INR",
    budget: host.profile.budget,
    issues: [...problems],
    can_preview: !!items.length && !problems.size && !g.order_id,
    eta_minutes: items.length
      ? Math.max(...items.map((i) => i.dish.eta_minutes))
      : null,
  });
  const me = members.find((m) => m.id === uid)!;
  const mine = limits(me.profile);
  const view = {
    city: host.profile.city,
    owner_user_id: owner,
    participant_user_id: uid,
    participants,
    expires_at: g.expires_at.toISOString(),
    version: g.revision,
    restaurant_id: g.restaurant_id,
    restaurant_name: venue.name,
    total,
    placed: !!g.order_id,
    can_preview: cart.can_preview && owner === uid,
    menu:
      venue.is_open && !g.order_id
        ? menu
            .map(({ d }) => dishSchema.parse(d))
            .filter(
              (d: Dish) => !issue(d, mine) && d.price <= me.profile.budget,
            )
        : [],
  };
  return {
    view,
    host,
    cart,
    stamp: [
      cart,
      lines,
      members.map((m) => [m.id, m.version]),
      selected.map((r) => r.revision),
    ],
  };
}
function limits(p: Profile) {
  return merge({
    diet: p.diet,
    exclude_allergens: p.allergens,
    max_spice: p.spice_limit,
  });
}
export type SharedCart = Awaited<ReturnType<typeof groupSnapshot>>["view"];

export async function groups(req: Request, a: Actor) {
  check(req.method === "POST" && a.kind !== "delegate", "FORBIDDEN", 403);
  const path = new URL(req.url).pathname;
  const body = JSON.parse(await bounded(req));
  const result = await tx(async (db) => {
    if (path === "/api/groups") {
      const { restaurant_id } = groupCreate.parse(body);
      const profile = (
        await db.query("select profile from checkout.users where id=$1", [
          a.uid,
        ])
      ).rows[0].profile;
      const menu = await catalog(
        db,
        profileForCity(profile, a.effective_city),
        restaurant_id,
      );
      check(menu.length, "NOT_FOUND", 404);
      check(menu[0].r.is_open, "CLOSED");
      const group_invite = secret();
      const g: Session = (
        await db.query(
          "insert into checkout.group_sessions(invite_hash,owner_user_id,restaurant_id) values($1,$2,$3) returning *",
          [digest(group_invite), a.uid, restaurant_id],
        )
      ).rows[0];
      return { group_invite, ...(await groupSnapshot(db, g, a)).view };
    }
    const edit =
      path === "/api/groups/items" ? groupEdit.parse(body) : undefined;
    const { group_invite } = edit ?? groupView.parse(body);
    const g = await lockGroup(db, a, group_invite);
    return (await groupSnapshot(db, g, a, edit)).view;
  });
  return Response.json(
    { data: result },
    { status: path === "/api/groups" ? 201 : 200 },
  );
}
