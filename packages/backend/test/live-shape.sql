-- The parts of the live "The Platform" database that the migration touches, same names and types.
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create extension vector with schema public;
create schema auth; create schema storage; create schema stripe;
grant usage on schema auth, storage, public to anon, authenticated, service_role;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz,
  created_at timestamptz default now(), last_sign_in_at timestamptz);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create table public.claims (id uuid primary key default gen_random_uuid());
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
grant select, insert, update, delete on storage.objects to authenticated, anon;
create function storage.foldername(name text) returns text[] language sql immutable as
  $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
create table stripe.subscriptions (_raw_data jsonb,
  id text generated always as (_raw_data ->> 'id') stored,
  status text generated always as (_raw_data ->> 'status') stored,
  customer text generated always as (_raw_data ->> 'customer') stored,
  metadata jsonb generated always as (_raw_data -> 'metadata') stored,
  created bigint generated always as ((_raw_data ->> 'created')::bigint) stored,
  cancel_at_period_end boolean generated always as ((_raw_data ->> 'cancel_at_period_end')::boolean) stored);
create table stripe.subscription_items (_raw_data jsonb,
  id text generated always as (_raw_data ->> 'id') stored,
  subscription text generated always as (_raw_data ->> 'subscription') stored,
  price jsonb generated always as (_raw_data -> 'price') stored,
  quantity bigint generated always as ((_raw_data ->> 'quantity')::bigint) stored,
  deleted boolean generated always as ((_raw_data ->> 'deleted')::boolean) stored);
create table stripe.customers (_raw_data jsonb,
  id text generated always as (_raw_data ->> 'id') stored,
  email text generated always as (_raw_data ->> 'email') stored);
create table stripe.prices (_raw_data jsonb, _last_synced_at timestamptz default now(),
  id text generated always as (_raw_data ->> 'id') stored,
  active boolean generated always as ((_raw_data ->> 'active')::boolean) stored,
  currency text generated always as (_raw_data ->> 'currency') stored,
  recurring jsonb generated always as (_raw_data -> 'recurring') stored,
  unit_amount bigint generated always as ((_raw_data ->> 'unit_amount')::bigint) stored);
insert into stripe.prices (_raw_data) values
  ('{"id":"price_1TvNAaRNPW29yfUHVZ38SIko","active":true,"currency":"usd","unit_amount":9900,"recurring":{"interval":"month"}}'),
  ('{"id":"price_1TvNQlRNPW29yfUH9gSFTwN6","active":true,"currency":"usd","unit_amount":99000,"recurring":{"interval":"year"}}'),
  ('{"id":"price_1TvNAeRNPW29yfUHxFTs3Q59","active":true,"currency":"usd","unit_amount":29700,"recurring":{"interval":"month"}}'),
  ('{"id":"price_1TvNQmRNPW29yfUHBLNse4iH","active":true,"currency":"usd","unit_amount":297000,"recurring":{"interval":"year"}}'),
  ('{"id":"price_1TvNAsRNPW29yfUHxBSHPhmK","active":true,"currency":"usd","unit_amount":99700,"recurring":{"interval":"month"}}'),
  ('{"id":"price_1TvNQoRNPW29yfUH0Lzrnu3s","active":true,"currency":"usd","unit_amount":997000,"recurring":{"interval":"year"}}'),
  ('{"id":"price_1SqmGlRNPW29yfUHni7C0JNl","active":true,"currency":"usd","unit_amount":1,"recurring":{"interval":"year"}}');
