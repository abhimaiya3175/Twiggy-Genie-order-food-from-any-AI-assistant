import { connect, type ConfirmChannel, type ConsumeMessage } from "amqplib";
import { z } from "zod";
import { pool, tx, check, type DB } from "../../lib/db";
import { renderOrder } from "../cart/checkout";
import { rpcData, type Packet } from "../../packages/sdk";
const event = z.strictObject({
  id: z.uuid(),
  orderId: z.uuid(),
  type: z.literal("OrderPlaced"),
  trace: z.uuid(),
});
type Event = z.infer<typeof event>;
async function materialize(db: DB, id?: string) {
  const result = await db.query(
    `select *,clock_timestamp() stamp from checkout.orders o
 where ($1::uuid is null or id=$1) and not exists(select 1 from checkout.order_events e where e.order_id=o.id and seq>=5)
 and (select count(*) from checkout.order_events e where e.order_id=o.id)<(select count(*) from unnest(schedule) s where placed+s*interval '1 second'<=coalesce(cancelled,clock_timestamp()))+case when cancelled is null then 0 else 1 end
 order by placed limit 100 for update skip locked`,
    [id],
  );
  for (const row of result.rows) {
    for (const step of renderOrder(row).history)
      await db.query(
        "insert into checkout.order_events values($1,$2,$3,$4) on conflict do nothing",
        [row.id, step.seq, step.status, step.effective_at],
      );
  }
  return result.rowCount;
}
export async function simulate(p: Pick<Packet, "action" | "args">) {
  return tx(async (db) => {
    if (p.action === "sweep") return { updated: await materialize(db) };
    const e = event.parse(p.args);
    check(
      (
        await db.query(
          "select 1 from checkout.outbox where id=$1 and order_id=$2",
          [e.id, e.orderId],
        )
      ).rowCount,
      "INVALID_EVENT",
    );
    const first = await db.query(
      "insert into checkout.inbox(consumer,event_id) values('simulator',$1) on conflict do nothing",
      [e.id],
    );
    if (first.rowCount) await materialize(db, e.orderId);
    return { duplicate: !first.rowCount };
  });
}
export async function relay(
  publish: (e: Event) => Promise<void>,
  eventId?: string,
) {
  const { rows } = await pool.query(
    `update checkout.outbox set claim=gen_random_uuid(),available=now()+interval '45 seconds',attempts=attempts+1 where id in
 (select id from checkout.outbox where sent is null and not dead and available<=now() and ($1::uuid is null or id=$1) order by created limit 10 for update skip locked)
 returning id,claim,order_id,trace,attempts`,
    [eventId],
  );
  for (const r of rows) {
    try {
      await publish({
        id: r.id,
        orderId: r.order_id,
        type: "OrderPlaced",
        trace: r.trace,
      });
      await pool.query(
        "update checkout.outbox set sent=now() where id=$1 and claim=$2",
        [r.id, r.claim],
      );
    } catch {
      await pool.query(
        "update checkout.outbox set dead=attempts>=5,available=now()+power(2,attempts)*interval '1 second' where id=$1 and claim=$2",
        [r.id, r.claim],
      );
      if (r.attempts >= 5) console.error("outbox.dead");
    }
  }
}
const exchange = "twiggy.orders.v1",
  queue = "twiggy.simulator.v1";
export async function topology(ch: ConfirmChannel) {
  await ch.assertExchange(exchange, "topic", { durable: true });
  await ch.assertQueue(queue + ".dead", { durable: true });
  await ch.assertQueue(queue, {
    durable: true,
    deadLetterExchange: "",
    deadLetterRoutingKey: queue + ".dead",
  });
  await ch.bindQueue(queue, exchange, "order.placed");
  for (let n = 1; n < 5; n++)
    await ch.assertQueue(queue + ".retry." + n, {
      durable: true,
      messageTtl: 500 * 2 ** n,
      deadLetterExchange: exchange,
      deadLetterRoutingKey: "order.placed",
    });
  await ch.prefetch(8);
}
export function confirmed(ch: ConfirmChannel, e: Event, retry = 0) {
  return new Promise<void>((resolve, reject) => {
    const id = crypto.randomUUID();
    const returned = (msg: ConsumeMessage) => {
      if (msg.properties.messageId === id) finish(Error("UNROUTABLE"));
    };
    const timer = setTimeout(() => finish(Error("CONFIRM_TIMEOUT")), 8000);
    function finish(err?: Error | null) {
      clearTimeout(timer);
      ch.off("return", returned);
      if (err) reject(err);
      else resolve();
    }
    ch.on("return", returned);
    try {
      ch.publish(
        retry ? "" : exchange,
        retry ? queue + ".retry." + retry : "order.placed",
        Buffer.from(JSON.stringify(e)),
        {
          mandatory: true,
          persistent: true,
          messageId: id,
          headers: { attempt: retry },
          contentType: "application/json",
        },
        finish,
      );
    } catch {
      finish(Error("PUBLISH_FAILED"));
    }
  });
}
export async function consume(
  ch: ConfirmChannel,
  msg: ConsumeMessage,
  apply: (e: Event) => Promise<unknown>,
) {
  const attempt = Number(msg.properties.headers?.attempt || 0);
  let e: Event;
  try {
    e = event.parse(JSON.parse(msg.content.toString()));
  } catch {
    ch.nack(msg, false, false);
    return;
  }
  try {
    await apply(e);
  } catch {
    if (attempt >= 4) {
      console.error("simulator.dead");
      ch.nack(msg, false, false);
      return;
    }
    try {
      await confirmed(ch, e, attempt + 1);
    } catch {
      ch.nack(msg, false, true);
      return;
    }
  }
  ch.ack(msg);
}
export async function subscribe(
  ch: ConfirmChannel,
  apply: (e: Event) => Promise<unknown>,
  cancelled?: () => void,
) {
  return ch.consume(
    queue,
    (msg) => {
      if (!msg) return cancelled?.();
      void consume(ch, msg, apply).catch(() =>
        console.error("simulator.disconnected"),
      );
    },
    { noAck: false },
  );
}
export function startWorker() {
  const url = process.env.RABBITMQ_URL;
  if (!url) throw Error("Missing RABBITMQ_URL");
  let running: Promise<void> | undefined,
    healthy = false,
    stopped = false,
    connection: Awaited<ReturnType<typeof connect>> | undefined,
    channel: ConfirmChannel | undefined;
  async function tick() {
    try {
      let swept = true;
      await rpcData("cart", { action: "sweep" }).catch(() => {
        swept = false;
        console.error("sweep.unavailable");
      });
      if (stopped) return;
      if (!channel) {
        const conn = await connect(url!, {
          timeout: 4000,
          ...(process.env.RABBITMQ_CA_PEM
            ? { ca: process.env.RABBITMQ_CA_PEM, rejectUnauthorized: true }
            : {}),
        });
        connection = conn;
        conn.on("error", () => {});
        conn.on("close", () => {
          if (connection === conn) channel = undefined;
        });
        const ch = await conn.createConfirmChannel();
        ch.on("error", () => {});
        ch.on("close", () => {
          if (channel === ch) channel = undefined;
          void conn.close().catch(() => {});
        });
        await topology(ch);
        await subscribe(
          ch,
          (e) => rpcData("cart", { action: "simulate", args: e }),
          () => {
            void ch.close().catch(() => {});
          },
        );
        channel = ch;
      }
      if (stopped) return;
      const publisher = channel;
      await relay((e) => confirmed(publisher, e));
      healthy = swept;
    } catch {
      healthy = false;
      console.error("relay.unavailable");
      await connection?.close().catch(() => {});
      channel = undefined;
    }
  }
  function run() {
    if (!stopped && !running)
      running = tick().finally(() => {
        running = undefined;
      });
  }
  const timer = setInterval(run, 2500);
  run();
  return {
    ready: () => healthy && !!channel && !stopped,
    async stop() {
      stopped = true;
      clearInterval(timer);
      await running;
      await connection?.close().catch(() => {});
    },
  };
}
