import { it, expect } from "vitest";
import { user, request } from "./client";
import { Pool } from "pg";
it("rejects unsafe items, version races, stale approvals and foreign users", async () => {
  const a = await user(5000),
    b = await user();
  const add = (dish_id: string, extra = {}) =>
    request("cart/items", a, { dish_id, ...extra });
  expect((await add("D2103")).data.code).toBe("ALLERGEN");
  const results = await Promise.all([
    add("D2114", { expected_version: 1 }),
    add("D2114", { expected_version: 1 }),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await request("cart", b)).data.total).toBe(0);
  const preview = async () => ({
    confirmation_id: (await request("orders/preview", a, {})).data
      .confirmation_id,
  });
  const stale = await preview();
  await add("D2114");
  expect((await request("orders", a, stale)).status).toBe(409);
  const valid = await preview();
  expect((await request("orders", b, valid)).status).toBe(409);
  const races = await Promise.all(
    Array.from({ length: 6 }, () => request("orders", a, valid)),
  );
  expect(races.filter((x) => x.status === 201)).toHaveLength(1);
  const orders = (await request("orders", a)).data.orders;
  expect(orders).toHaveLength(1);
  expect((await request("orders/" + orders[0].order_id, b)).status).toBe(404);
}, 30000);
it("expires and challenges high values, deduplicates retries", async () => {
  const a = await user(4000);
  const add = { dish_id: "D2114", quantity: 8, idempotency_key: "repeat-key" };
  for (let i = 0; i < 2; i++)
    expect((await request("cart/items", a, add)).data.total).toBe(2176);
  const preview = async () => ({
    confirmation_id: (await request("orders/preview", a, {})).data
      .confirmation_id,
  });
  const expired = await preview();
  const url = new URL(process.env.DATABASE_URL!);
  expect(url.hostname).toBe("127.0.0.1");
  expect(url.pathname).toBe("/twiggy_test");
  const pool = new Pool({ connectionString: url.href });
  try {
    await pool.query("update previews set expires=now() where id=$1", [
      expired.confirmation_id,
    ]);
  } finally {
    await pool.end();
  }
  expect((await request("orders", a, expired)).data.code).toBe("EXPIRED");
  const x = await preview();
  const first = await request("orders", a, x);
  expect(first.data.code).toBe("SECOND_CONFIRMATION_REQUIRED");
  expect((await request("orders", a)).data.orders).toHaveLength(0);
  const final = {
    ...x,
    challenge_id: first.data.challenge_id,
    idempotency_key: "approved-again",
  };
  expect((await request("orders", a, final)).status).toBe(201);
  expect((await request("orders", a, final)).data.replayed).toBe(true);
}, 30000);

it("supports session settings, personal bearer issuance and revocation, with CSRF protection", async () => {
  const origin = "http://127.0.0.1:3000";
  const password = crypto.randomUUID();
  const signup = await fetch(origin + "/api/auth/signup", {
    method: "POST",
    headers: { origin, "Content-Type": "application/json" },
    body: JSON.stringify({
      email: crypto.randomUUID() + "@example.org",
      password,
      profile: {
        city: "Bengaluru",
        address: "Test square",
        lat: 12.96801,
        lng: 77.5871,
        diet: "veg",
        allergens: [],
        budget: 500,
      },
    }),
  });
  expect(signup.status).toBe(201);
  const cookie = signup.headers.get("set-cookie")!.split(";")[0];
  const headers = { cookie, origin, "Content-Type": "application/json" };
  const issue = await fetch(origin + "/api/auth/tokens", {
    method: "POST",
    headers,
    body: JSON.stringify({ password }),
  });
  expect(issue.status).toBe(201);
  const {
    data: { token, id },
  } = await issue.json();
  expect(
    (await request("cart/items", token, { dish_id: "D2114" })).status,
  ).toBe(200);
  const { confirmation_id } = (await request("orders/preview", token, {})).data;
  const patch = {
    method: "PATCH",
    body: JSON.stringify({ expected_version: 1, budget: 200 }),
    headers,
  };
  expect(
    (
      await fetch(origin + "/api/profile", {
        ...patch,
        headers: { ...headers, origin: "https://example.org" },
      })
    ).status,
  ).toBe(403);
  expect((await fetch(origin + "/api/profile", patch)).status).toBe(200);
  expect((await request("orders", token, { confirmation_id })).status).toBe(
    409,
  );
  expect((await request("cart", token)).data.issues).toContain(
    "BUDGET_EXCEEDED",
  );
  expect(
    (
      await fetch(origin + "/api/auth/tokens/" + id, {
        method: "DELETE",
        headers,
      })
    ).status,
  ).toBe(204);
  expect((await request("cart", token)).status).toBe(401);
});
