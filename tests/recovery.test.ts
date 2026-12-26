import "./guard";
import { expect, it, vi } from "vitest";
import { user, request, base } from "./client";
import { simulate, relay, consume } from "../apps/worker";
import { pool } from "../lib/db";
import { verifyPacket } from "../packages/sdk";
import type { ConfirmChannel, ConsumeMessage } from "amqplib";
it("pushes the delivered order and its complete status history on the real SSE stream", async () => {
  const token = await user();
  await request("cart/items", token, { dish_id: "D2114" });
  const { confirmation_id } = (await request("orders/preview", token, {})).data;
  const { order_id } = (await request("orders", token, { confirmation_id }))
    .data;
  const stream = await fetch(base + "/api/orders/" + order_id + "/events", {
    headers: { authorization: "Bearer " + token },
    signal: AbortSignal.timeout(15000),
  });
  expect(stream.headers.get("content-type")).toContain("text/event-stream");
  await pool.query(
    "update checkout.orders set placed=now()-interval '100 seconds' where id=$1",
    [order_id],
  );
  const events = (await stream.text())
    .split("\n\n")
    .filter((x) => x.includes("event: order"))
    .map((x) => JSON.parse(x.split("data: ")[1]));
  expect(events[0].status).toBe("PLACED");
  expect(events.at(-1).status).toBe("DELIVERED");
  expect(
    events.at(-1).history.map((x: { status: string }) => x.status),
  ).toEqual([
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ]);
}, 25000);
it("rejects unsigned private calls and forged actors", async () => {
  const r = await fetch("http://127.0.0.1:4103/rpc", {
    method: "POST",
    body: "{}",
  });
  expect(r.status).toBe(401);
  vi.stubEnv("SERVICE_SECRET", crypto.randomUUID());
  try {
    expect(() => verifyPacket("cart", "{}", "aa")).toThrow("UNAUTHORIZED");
  } finally {
    vi.unstubAllEnvs();
  }
});
it("derives delivery during worker downtime and deduplicates replay of the persisted event", async () => {
  const token = await user();
  await request("cart/items", token, { dish_id: "D2114" });
  const { confirmation_id } = (await request("orders/preview", token, {})).data;
  const { order_id } = (await request("orders", token, { confirmation_id }))
    .data;
  const row = (
    await pool.query("select * from checkout.outbox where order_id=$1", [
      order_id,
    ])
  ).rows[0];
  expect(row).toBeTruthy();
  const event = {
    id: row.id,
    type: "OrderPlaced",
    orderId: order_id,
    trace: row.trace,
  };
  await pool.query(
    "update checkout.orders set placed=now()-interval '100 seconds' where id=$1",
    [order_id],
  );
  expect((await request("orders/" + order_id, token)).data.status).toBe(
    "DELIVERED",
  );
  if (process.env.RABBITMQ_URL) {
    await vi.waitFor(
      async () =>
        expect(
          (
            await pool.query("select 1 from checkout.inbox where event_id=$1", [
              row.id,
            ])
          ).rowCount,
        ).toBe(1),
      { timeout: 20000 },
    );
  } else
    expect(await simulate({ action: "simulate", args: event })).toEqual({
      duplicate: false,
    });
  expect(await simulate({ action: "simulate", args: event })).toEqual({
    duplicate: true,
  });
  await simulate({ action: "sweep" });
  const rows = await pool.query(
    "select seq from checkout.order_events where order_id=$1 order by seq",
    [order_id],
  );
  expect(rows.rows.map((r) => r.seq)).toEqual([1, 2, 3, 4, 5]);
  if (process.env.RABBITMQ_URL) {
    await vi.waitFor(
      async () =>
        expect(
          (
            await pool.query("select sent from checkout.outbox where id=$1", [
              row.id,
            ])
          ).rows[0].sent,
        ).toBeTruthy(),
      { timeout: 20000 },
    );
  } else {
    await pool.query(
      "update checkout.outbox set available='-infinity', attempts=4 where id=$1",
      [row.id],
    );
    await relay(async () => {
      throw Error("offline");
    }, row.id);
    expect(
      (
        await pool.query("select sent,dead from checkout.outbox where id=$1", [
          row.id,
        ])
      ).rows[0],
    ).toMatchObject({ sent: null, dead: true });
  }
}, 30000);
it("never acknowledges a failed handoff and dead-letters the fifth failure", async () => {
  const ack = vi.fn(),
    nack = vi.fn();
  const ch = { ack, nack } as unknown as ConfirmChannel;
  const body = Buffer.from(
    JSON.stringify({
      id: crypto.randomUUID(),
      trace: crypto.randomUUID(),
      type: "OrderPlaced",
      orderId: crypto.randomUUID(),
    }),
  );
  const msg = {
    content: body,
    properties: { headers: { attempt: 4 } },
  } as unknown as ConsumeMessage;
  await consume(ch, msg, async () => {
    throw Error("Cart service down");
  });
  expect(ack).not.toHaveBeenCalled();
  expect(nack).toHaveBeenCalledWith(msg, false, false);
});
