create schema if not exists checkout;
create schema if not exists catalogue;
create schema if not exists identity;
create schema if not exists agent;
create schema if not exists ops;
-- Preserve v1 names as updatable views while old clients are drained.
do $$
declare r record;
begin
 for r in select * from (values ('checkout','users'),('identity','tokens'),('checkout','previews'),('checkout','orders'),('checkout','receipts'),('catalogue','restaurants'),('catalogue','dishes'),('agent','chats'),('agent','turns'),('ops','limits'),('ops','spend_days')) as t(ns,tbl)
 loop
 execute format('alter table public.%I set schema %I',r.tbl,r.ns);
 execute format('create view public.%I with (security_invoker=true) as select * from %I.%I',r.tbl,r.ns,r.tbl);
 end loop;
end $$;
alter table catalogue.dishes add column price_paise int generated always as ((info->>'price')::int*100) stored;
alter table catalogue.dishes add constraint metadata check (info ?& array['allergens','veg_type','jain_friendly','spice_level','price'] and jsonb_typeof(info->'allergens')='array' and info->>'veg_type' in ('veg','egg','nonveg') and (info->>'spice_level')::int between 0 and 5 and price_paise>0);
alter table catalogue.restaurants add constraint safe_fields check (not(info ? 'description') and info ? 'is_open');
alter table checkout.users add column budget_paise int generated always as ((profile->>'budget')::int*100) stored;
alter table checkout.orders add column total_paise int generated always as ((snapshot->>'total')::int*100) stored;
create index by_city on catalogue.restaurants((info->>'city'),(info->>'is_open'),(info->>'cuisine'));
create index menu_price on catalogue.dishes(rid,price_paise);
create table checkout.order_items(order_id uuid references checkout.orders on delete cascade,dish_id text references catalogue.dishes,quantity int not null check(quantity between 1 and 20),price_paise integer not null check(price_paise>0),primary key(order_id,dish_id));
insert into checkout.order_items select id,i->'dish'->>'dish_id',(i->>'quantity')::int,(i->'dish'->>'price')::int*100 from checkout.orders cross join lateral jsonb_array_elements(snapshot->'items') i;
create table checkout.outbox(id uuid primary key default gen_random_uuid(),order_id uuid unique not null references checkout.orders on delete cascade,created timestamptz default now(),available timestamptz default now(),attempts int default 0,sent timestamptz,dead boolean default false,claim uuid,trace uuid);
create index unsent on checkout.outbox(available) where sent is null and not dead;
create table checkout.inbox(consumer text,event_id uuid,received timestamptz default now(),primary key(consumer,event_id));
create table checkout.order_events(order_id uuid references checkout.orders on delete cascade,seq int,status text not null,effective_at timestamptz not null,primary key(order_id,seq));
create table catalogue.retrieval_documents(dish_id text primary key references catalogue.dishes on delete cascade,document text not null,terms tsvector generated always as (to_tsvector('simple',document)) stored,model text,dimensions integer,index_version integer);
create index terms_index on catalogue.retrieval_documents using gin(terms);
do $$ begin
 if exists(select from pg_available_extensions where name='vector') then
 create extension if not exists vector;
 alter table catalogue.retrieval_documents add column embedding vector(256);
 create index vectors on catalogue.retrieval_documents using hnsw(embedding vector_cosine_ops);
 end if;
end $$;
