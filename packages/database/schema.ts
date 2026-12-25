import {
  pgSchema,
  uuid,
  timestamp,
  integer,
  text,
  boolean,
  jsonb,
  primaryKey,
} from "drizzle-orm/pg-core";
const checkout = pgSchema("checkout"),
  catalogue = pgSchema("catalogue"),
  identity = pgSchema("identity"),
  agent = pgSchema("agent");
const time = (key: string) => timestamp(key, { withTimezone: true });
export const users = checkout.table("users", {
  id: uuid().primaryKey(),
  profile: jsonb(),
  version: integer(),
  revision: integer(),
  cartId: uuid("cart_id"),
  lines: jsonb(),
  rules: jsonb(),
  budget: integer("budget_paise"),
});
export const credentials = identity.table("tokens", {
  id: uuid().primaryKey(),
  uid: uuid(),
  kind: text(),
  digest: text(),
  expires: time("expires"),
});
export const restaurants = catalogue.table("restaurants", {
  id: text().primaryKey(),
  info: jsonb(),
});
export const dishes = catalogue.table("dishes", {
  id: text().primaryKey(),
  rid: text(),
  info: jsonb(),
  price: integer("price_paise"),
});
export const confirmations = checkout.table("previews", {
  id: uuid().primaryKey(),
  uid: uuid(),
  revision: integer(),
  expires: time("expires"),
  fingerprint: text(),
  used: boolean(),
  void: boolean(),
});
export const orders = checkout.table("orders", {
  id: uuid().primaryKey(),
  uid: uuid(),
  preview: uuid(),
  snapshot: jsonb(),
  placed: time("placed"),
  total: integer("total_paise"),
});
export const items = checkout.table(
  "order_items",
  {
    orderId: uuid("order_id").notNull(),
    dishId: text("dish_id").notNull(),
    quantity: integer().notNull(),
    price: integer("price_paise").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.dishId] })],
);
export const outbox = checkout.table("outbox", {
  id: uuid().primaryKey().defaultRandom(),
  orderId: uuid("order_id").notNull(),
  trace: uuid(),
  sent: time("sent"),
  attempts: integer(),
  available: time("available"),
  dead: boolean(),
});
export const conversations = agent.table("chats", {
  id: uuid().primaryKey(),
  uid: uuid(),
  state: jsonb(),
  active: uuid(),
  lease: time("lease"),
});
