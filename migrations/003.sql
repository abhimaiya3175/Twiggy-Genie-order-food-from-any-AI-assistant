create table checkout.group_sessions (
  id uuid primary key default gen_random_uuid(),
  invite_hash text not null unique,
  owner_user_id uuid not null references checkout.users on delete cascade,
  restaurant_id text not null references catalogue.restaurants,
  revision int not null default 1,
  expires_at timestamptz not null default clock_timestamp()+interval '2 hours',
  order_id uuid unique references checkout.orders on delete cascade
);
create index group_expiry on checkout.group_sessions(expires_at);
create table checkout.group_items (
  group_id uuid references checkout.group_sessions on delete cascade,
  participant_user_id uuid references checkout.users on delete cascade,
  dish_id text references catalogue.dishes,
  quantity int not null check(quantity between 1 and 20),
  primary key(group_id,participant_user_id,dish_id)
);
-- Keep historical order scopes after expiring the share link and its participants.
alter table checkout.previews add column group_id uuid;
alter table checkout.orders add column group_id uuid;
drop index checkout.pending;
create unique index pending on checkout.previews(uid) where group_id is null and not used and not void;
create unique index group_pending on checkout.previews(group_id) where group_id is not null and not used and not void;
drop index checkout.ordered_revision;
create unique index ordered_revision on checkout.orders(uid,cart_revision) where group_id is null;
create unique index ordered_group on checkout.orders(group_id) where group_id is not null;
