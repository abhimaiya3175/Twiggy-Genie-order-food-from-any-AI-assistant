-- Internal tool requests inherit the verified city for one chat turn.
alter table identity.tokens add column delegate_city text;

-- Keep the existing per-account revision lock, but separate the contents
-- and constraints by city. Legacy carts used the saved profile city.
update checkout.users
set lines = jsonb_build_object(profile->>'city', lines),
    rules = jsonb_build_object(profile->>'city', rules)
where lines <> '{}'::jsonb or rules <> '{}'::jsonb;

-- Historical delivery addresses are free text. Use the venue for old orders.
update checkout.orders o
set snapshot = o.snapshot || jsonb_build_object('city', r.info->>'city')
from catalogue.restaurants r
where r.id = o.snapshot->>'restaurant_id' and not (o.snapshot ? 'city');
