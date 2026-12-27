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
  delegateCity: text("delegate_city"),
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
  groupId: uuid("group_id"),
  uid: uuid(),
  revision: integer(),
  expires: time("expires"),
  fingerprint: text(),
  used: boolean(),
  void: boolean(),
});
export const orders = checkout.table("orders", {
  id: uuid().primaryKey(),
  groupId: uuid("group_id"),
  uid: uuid(),
  preview: uuid(),
  snapshot: jsonb(),
  placed: time("placed"),
  total: integer("total_paise"),
});
export const groupSessions = checkout.table("group_sessions", {
  id: uuid().primaryKey().defaultRandom(),
  inviteHash: text("invite_hash").notNull().unique(),
  ownerUserId: uuid("owner_user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id")
    .notNull()
    .references(() => restaurants.id),
  expiresAt: time("expires_at").notNull(),
  revision: integer().notNull().default(1),
  orderId: uuid("order_id")
    .unique()
    .references(() => orders.id, { onDelete: "cascade" }),
});
export const groupItems = checkout.table(
  "group_items",
  {
    groupId: uuid("group_id")
      .notNull()
      .references(() => groupSessions.id, { onDelete: "cascade" }),
    participantUserId: uuid("participant_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id),
    quantity: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.participantUserId, t.dishId] })],
);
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
