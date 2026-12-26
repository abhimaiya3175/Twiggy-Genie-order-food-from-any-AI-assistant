-- Run as database owner after Drizzle and PostgresSaver setup.
-- Provision these six group roles (NOLOGIN) first. Give each service
-- a separate unprivileged login with membership in only its group.
grant usage on schema checkout to twiggy_identity, twiggy_cart, twiggy_agent, twiggy_order, twiggy_catalogue, twiggy_worker;
grant usage on schema identity,agent to twiggy_identity, twiggy_cart, twiggy_agent, twiggy_order, twiggy_catalogue;
grant usage on schema catalogue to twiggy_catalogue, twiggy_cart;
grant usage on schema ops to twiggy_agent, twiggy_identity;

grant select,insert,delete,update(profile,version,revision) on checkout.users to twiggy_identity;
grant select,insert,delete on identity.tokens to twiggy_identity;
grant select,delete,update(void) on checkout.previews to twiggy_identity;
grant select(created),delete on checkout.receipts,agent.turns to twiggy_identity;
grant select(until_time),delete on ops.limits to twiggy_identity;

grant select(id),update(budget_paise) on checkout.users to twiggy_agent;
grant select,insert,update,delete on all tables in schema agent to twiggy_agent;

grant select(id,expires),insert,update(permit),delete on identity.tokens to twiggy_agent;
grant select(uid,id,source,used),update(void) on checkout.previews to twiggy_agent;
grant select,insert,update on ops.spend_days to twiggy_agent;

grant select(id,profile,version,cart_id,revision,lines,rules) on checkout.users to twiggy_cart,twiggy_catalogue,twiggy_order;

grant select(id,uid,kind,expires,context,permit),update(permit) on identity.tokens to twiggy_cart,twiggy_catalogue,twiggy_order;
grant select(id,active,lease),update(lease) on agent.chats to twiggy_cart,twiggy_catalogue,twiggy_order;
grant select on checkout.orders to twiggy_order,twiggy_cart;
grant select on catalogue.restaurants,catalogue.dishes to twiggy_catalogue,twiggy_cart;
grant select on catalogue.retrieval_documents to twiggy_catalogue;

-- PostgreSQL requires an UPDATE privilege on a column to take a row lock.
grant update(price_paise) on catalogue.dishes to twiggy_cart;
grant update(id) on catalogue.restaurants to twiggy_cart;
grant update(lines,rules,revision) on checkout.users to twiggy_cart;
grant select,insert,update(revision,order_id) on checkout.group_sessions to twiggy_cart;
grant select,insert,update(quantity),delete on checkout.group_items to twiggy_cart;
grant select(expires_at),delete on checkout.group_sessions to twiggy_identity;

grant select,insert,update on checkout.previews to twiggy_cart;
grant insert,update(cancelled) on checkout.orders to twiggy_cart;
grant select,insert on checkout.receipts,checkout.order_items,checkout.outbox,checkout.inbox,checkout.order_events to twiggy_cart;
grant select,update(sent,available,attempts,dead,claim) on checkout.outbox to twiggy_worker;
