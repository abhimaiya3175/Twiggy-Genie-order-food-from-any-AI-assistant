import pg from "pg";
import fs from "node:fs";
if (!process.env.DATABASE_URL)
  process.loadEnvFile(
    fs.existsSync(".env.twiggy-test") ? ".env.twiggy-test" : ".env",
  );
const url = new URL(process.env.DATABASE_URL);
if (url.hostname !== "127.0.0.1" || url.pathname !== "/twiggy_test")
  throw Error("Local only");
const c = new pg.Client({ connectionString: url.href });
await c.connect();
try {
  await c.query("begin");
  for (const name of [
    "identity",
    "cart",
    "order",
    "catalogue",
    "worker",
    "agent",
  ])
    await c.query("CREATE ROLE twiggy_" + name + " NOLOGIN");
  await c.query(fs.readFileSync("ops/grants.sql", "utf8"));
  for (const [name, tests] of Object.entries({
    agent: [
      "select id from checkout.users limit 0 for update",
      "select * from agent.turns limit 0",
    ],
    cart: [
      "select * from checkout.group_sessions limit 0 for update",
      "select participant_user_id,dish_id,quantity from checkout.group_items limit 0",
      "update checkout.group_sessions set revision=revision+1 where false",
      "select id,profile,version,cart_id,revision,lines,rules from checkout.users limit 0 for update",
      "select r.info,d.info,r.xmin,d.xmin from catalogue.restaurants r join catalogue.dishes d on r.id=d.rid limit 0 for share of r,d",
      "select id,uid,expires,kind,context,permit from identity.tokens limit 0 for update",
      "select 1 from agent.chats where active is not null and lease>now() and id is not null limit 0 for update",
      "update checkout.users set revision=revision+1 where false and id is not null",
    ],
    catalogue: [
      "select profile from checkout.users where false",
      "select count(*) from catalogue.dishes",
    ],
    order: ["select * from checkout.orders limit 0"],
    worker: ["select * from checkout.outbox limit 0 for update"],
    identity: [
      "delete from checkout.group_sessions where expires_at<now() and false",
      "select * from checkout.users limit 0",
      "select profile,version from checkout.users where id is not null limit 0 for update",
    ],
  })) {
    await c.query("set local role twiggy_" + name);
    for (const q of tests) await c.query(q);
    const { rows } = await c.query(
      "select has_table_privilege('checkout.orders','INSERT') can_place,has_column_privilege('checkout.users','password','SELECT') can_login",
    );
    if (
      rows[0].can_place !== (name === "cart") ||
      rows[0].can_login !== (name === "identity")
    )
      throw Error("Unexpected privileges for " + name);
    await c.query("reset role");
    console.log(name, "ok");
  }
} finally {
  await c.query("rollback");
  await c.end();
}
