import "./guard";
import { expect, it } from "vitest";
import { pool, digest } from "../lib/db";
import { outputs } from "../lib/schema";
import { request, user, connect } from "./client";

async function start() {
  const host = (
    await request("eval/token", undefined, {
      city: "Bengaluru",
      diet: "nonveg",
      budget: 5000,
      allergens: [],
    })
  ).data.token;
  const guest = await user(3500);
  const res = await request("groups", host, { restaurant_id: "R085" });
  expect(res.status).toBe(201);
  const { group_invite, owner_user_id } = res.data;
  const invite = { group_invite };
  const view = async (token: string) =>
    (await request("groups/view", token, invite)).data;
  const other = await view(guest);
  expect(other.owner_user_id).toBe(owner_user_id);
  expect(other.participant_user_id).not.toBe(owner_user_id);
  expect(JSON.stringify(other)).not.toMatch(
    /email|address|password|token|profile|invite_hash/,
  );
  function edit(
    token: string,
    participant_user_id: string,
    dish_id: string,
    quantity: number,
    expected_version: number,
  ) {
    return request("groups/items", token, {
      ...invite,
      participant_user_id,
      dish_id,
      quantity,
      expected_version,
    });
  }
  return {
    host,
    guest,
    invite,
    view,
    edit,
    owner: owner_user_id,
    friend: other.participant_user_id,
  };
}

it("authenticates invites, rejects forged participants and enforces each person's own saved restrictions", async () => {
  const { host, guest, invite, view, edit, owner, friend } = await start();
  expect((await request("groups/view", undefined, invite)).status).toBe(401);
  expect(
    (await request("groups/view", guest, { group_invite: "x".repeat(43) }))
      .status,
  ).toBe(404);
  expect((await edit(guest, friend, "D2103", 1, 1)).data.code).toBe("ALLERGEN");
  expect((await edit(guest, friend, "D2121", 1, 1)).data.code).toBe("DIET");
  expect((await edit(guest, friend, "D0001", 1, 1)).data.code).toBe(
    "DIFFERENT_RESTAURANT",
  );
  expect((await edit(guest, friend, "D2114", 13, 1)).data.code).toBe(
    "BUDGET_EXCEEDED",
  );
  expect((await edit(host, owner, "D2103", 1, 1)).status).toBe(200);
  expect((await edit(host, owner, "D2121", 1, 2)).status).toBe(200);
  for (const q of [2, 0])
    expect((await edit(guest, owner, "D2103", q, 3)).status).toBe(403);
  expect((await edit(guest, friend, "D2114", 1, 2)).data.code).toBe(
    "STALE_CART",
  );
  expect((await edit(guest, friend, "D2114", 1, 3)).status).toBe(200);
  expect((await edit(host, friend, "D2114", 0, 4)).status).toBe(403);
  expect((await edit(guest, friend, "D2114", 2, 4)).status).toBe(200);
  const p = await request("groups/preview", host, invite);
  expect(p.data.cart.items).toHaveLength(3);
  expect((await edit(guest, friend, "D2114", 0, 5)).status).toBe(200);
  expect((await view(host)).version).toBe(6);
  expect(
    (
      await request("groups/orders", host, {
        ...invite,
        confirmation_id: p.data.confirmation_id,
      })
    ).data.code,
  ).toBe("STALE_CART");
}, 20000);

it("rejects expired invites, including for an owner with a valid preview", async () => {
  const { host, guest, invite, edit, friend } = await start();
  await edit(guest, friend, "D2114", 1, 1);
  const { confirmation_id } = (await request("groups/preview", host, invite))
    .data;
  expect(confirmation_id).toBeTruthy();
  await pool.query(
    "update checkout.group_sessions set expires_at=now()-interval '1 minute' where invite_hash=$1",
    [digest(invite.group_invite)],
  );
  for (const [path, token] of [
    ["view", guest],
    ["preview", host],
  ])
    expect((await request("groups/" + path, token, invite)).status).toBe(410);
  expect((await edit(guest, friend, "D2114", 2, 2)).status).toBe(410);
  expect(
    (await request("groups/orders", host, { ...invite, confirmation_id }))
      .status,
  ).toBe(410);
  expect((await request("orders", host)).data.orders).toHaveLength(0);
});

it("locks previews to the owner, rechecks participant profiles and preserves personal approvals through double confirmation", async () => {
  const { host, guest, invite, view, edit, owner, friend } = await start();
  await request("cart/items", host, { dish_id: "D0001" });
  const personal = (await request("orders/preview", host, {})).data;
  await edit(host, owner, "D2114", 4, 1);
  await edit(guest, friend, "D2114", 4, 2);
  expect((await request("groups/preview", guest, invite)).status).toBe(403);
  const preview = async () =>
    (await request("groups/preview", host, invite)).data;
  const place = (
    token: string,
    confirmation_id: string,
    challenge_id?: string,
  ) =>
    request("groups/orders", token, {
      ...invite,
      confirmation_id,
      challenge_id,
    });
  const pending = await preview();
  expect(pending.total).toBe(2176);
  expect((await place(guest, pending.confirmation_id)).status).toBe(403);
  expect((await place(host, personal.confirmation_id)).data.code).toBe(
    "INVALID_CONFIRMATION",
  );
  expect((await request("groups/orders", host, invite)).status).toBe(422);
  expect(
    (
      await request("orders", host, {
        confirmation_id: pending.confirmation_id,
      })
    ).data.code,
  ).toBe("INVALID_CONFIRMATION");
  await pool.query(
    "update checkout.users set profile=jsonb_set(profile,'{spice_limit}','1'),version=version+1 where id=$1",
    [friend],
  );
  expect((await place(host, pending.confirmation_id)).data.code).toBe(
    "STALE_CART",
  );
  expect((await preview()).code).toBe("SPICE");
  await pool.query(
    "update checkout.users set profile=profile-'spice_limit',version=version+1 where id=$1",
    [friend],
  );
  const older = await preview();
  await pool.query(
    "update checkout.previews set expires=now()-interval '1 minute' where id=$1",
    [older.confirmation_id],
  );
  expect((await place(host, older.confirmation_id)).status).toBe(410);
  const { confirmation_id } = await preview();
  const first = await place(host, confirmation_id);
  expect(first.data.code).toBe("SECOND_CONFIRMATION_REQUIRED");
  expect((await request("orders", host)).data.orders).toHaveLength(0);
  expect(
    (await place(host, confirmation_id, crypto.randomUUID())).data.code,
  ).toBe("INVALID_CHALLENGE");
  const results = await Promise.all(
    [1, 2].map(() => place(host, confirmation_id, first.data.challenge_id)),
  );
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  const order = results.find((r) => r.status === 201)!.data;
  expect(order.items).toMatchObject([{ quantity: 8 }]);
  expect((await view(guest)).placed).toBe(true);
  expect((await edit(guest, friend, "D2114", 0, 3)).data.code).toBe(
    "GROUP_CLOSED",
  );
  expect((await request("orders/" + order.order_id, guest)).status).toBe(404);
  expect((await request("cart", host)).data.total).toBe(personal.total);
  expect(
    (
      await request("orders", host, {
        confirmation_id: personal.confirmation_id,
      })
    ).status,
  ).toBe(201);
}, 25000);

it("also protects group checkout through the existing MCP tools", async () => {
  const { host, guest, invite, edit, friend } = await start();
  await edit(guest, friend, "D2114", 1, 1);
  const a = await connect(host),
    b = await connect(guest);
  try {
    expect(
      (await b.callTool({ name: "preview_order", arguments: invite })).isError,
    ).toBe(true);
    const result = await a.callTool({
      name: "preview_order",
      arguments: invite,
    });
    const args = {
      ...invite,
      confirmation_id: outputs.preview_order.parse(result.structuredContent)
        .confirmation_id,
    };
    expect(
      (await b.callTool({ name: "place_order", arguments: args })).isError,
    ).toBe(true);
    expect(
      (await a.callTool({ name: "place_order", arguments: args }))
        .structuredContent,
    ).toMatchObject({ total: 272, status: "PLACED" });
  } finally {
    await a.close();
    await b.close();
  }
}, 20000);
