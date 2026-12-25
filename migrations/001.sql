create table if not exists restaurants(id text primary key, info jsonb not null);
create table if not exists dishes(id text primary key, rid text not null references restaurants, info jsonb not null);
create index if not exists menu on dishes(rid);
create table if not exists users(
 id uuid primary key default gen_random_uuid(), email text unique, password text,
 profile jsonb not null, version int not null default 1, created timestamptz default now(),
 cart_id uuid unique default gen_random_uuid(), revision int default 1, lines jsonb default '{}', rules jsonb default '{}');
create table if not exists tokens(
 id uuid primary key default gen_random_uuid(), digest text unique not null, uid uuid references users on delete cascade,
 kind text not null, expires timestamptz not null, parent uuid references tokens on delete cascade, context uuid, permit text);
create table if not exists previews(
 id uuid primary key default gen_random_uuid(), uid uuid references users on delete cascade, source text not null,
 revision int not null, fingerprint text not null, expires timestamptz default clock_timestamp()+interval '5 min',
 challenge uuid, used boolean default false, void boolean default false);
create unique index if not exists pending on previews(uid) where not used and not void;
create table if not exists orders(
 id uuid primary key default gen_random_uuid(), uid uuid references users on delete cascade,
 preview uuid unique references previews on delete cascade, snapshot jsonb not null, placed timestamptz default clock_timestamp(),
 cancelled timestamptz, schedule int[] default '{0,10,25,55,90}');
create index if not exists owned on orders(uid,placed desc);
create table if not exists receipts(uid uuid references users on delete cascade,key text, digest text not null,result jsonb not null,primary key(uid,key));
create table if not exists chats(id uuid primary key, uid uuid references users on delete cascade, state jsonb default '{}', lease timestamptz, active uuid);
create table if not exists turns(uid uuid references users on delete cascade,id uuid, chat uuid references chats on delete cascade,digest text, events jsonb, created timestamptz default now(),primary key(uid,id));
create table if not exists limits(bucket text primary key,until_time timestamptz,n int);
alter table receipts add column if not exists created timestamptz default now();
create index if not exists token_expiry on tokens(expires);
create index if not exists token_owner on tokens(uid);
create index if not exists chat_owner on chats(uid);
create index if not exists turn_replay on turns(chat,created desc);
create index if not exists preview_owner on previews(uid);
create table if not exists spend_days(day date primary key, reserved numeric not null);
alter table orders add column if not exists cart_revision integer;
update orders o set cart_revision=p.revision from previews p where o.preview=p.id and o.cart_revision is null;
alter table orders alter column cart_revision set not null;
create unique index if not exists ordered_revision on orders(uid,cart_revision);
alter table previews add column if not exists suggestion jsonb;
