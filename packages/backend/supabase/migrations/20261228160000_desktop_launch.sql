-- OrPaynter desktop launch: paid access, document search, admin numbers, storage rules.
--
-- Paid access is read from the "stripe" schema, which the Stripe sync integration
-- (edge function "stripe-webhook") already keeps current. Nothing here writes billing data,
-- and no second Stripe webhook is needed.
--
-- Every function below is callable by service_role only. The desktop app reaches them
-- through the edge function "desktop-api", which works out the caller from their sign-in.

-- 1. Which Stripe prices unlock which plan ---------------------------------------------------
create table public.desktop_price_tiers (
  price_id text primary key,
  tier text not null check (tier in ('core', 'growth', 'command'))
);
alter table public.desktop_price_tiers enable row level security;
revoke all on public.desktop_price_tiers from anon, authenticated;
grant select on public.desktop_price_tiers to service_role;

-- Live prices for OrPaynter, Inc. Same ids as orpaynter-web/api/lib/zeroqPrices.js.
insert into public.desktop_price_tiers (price_id, tier) values
  ('price_1TvNAaRNPW29yfUHVZ38SIko', 'core'),
  ('price_1TvNQlRNPW29yfUH9gSFTwN6', 'core'),
  ('price_1TvNAeRNPW29yfUHxFTs3Q59', 'growth'),
  ('price_1TvNQmRNPW29yfUHBLNse4iH', 'growth'),
  ('price_1TvNAsRNPW29yfUHxBSHPhmK', 'command'),
  ('price_1TvNQoRNPW29yfUH0Lzrnu3s', 'command');

-- 2. Documents ---------------------------------------------------------------------------------
create table public.desktop_documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  created_at timestamptz not null default now()
);
create index desktop_documents_user_id_idx on public.desktop_documents (user_id, created_at desc);

create table public.desktop_document_chunks (
  id bigint generated always as identity primary key,
  document_id uuid not null references public.desktop_documents (id) on delete cascade,
  chunk_index integer not null check (chunk_index >= 0),
  content text not null check (char_length(content) between 1 and 4000),
  embedding public.vector(384),
  unique (document_id, chunk_index)
);
-- No approximate vector index on purpose: every search is limited to one person's documents,
-- so an exact scan is small, and an approximate index would drop matches after that filter.

alter table public.desktop_documents enable row level security;
alter table public.desktop_document_chunks enable row level security;
revoke all on public.desktop_documents, public.desktop_document_chunks from anon, authenticated;

-- 3. Paid access -------------------------------------------------------------------------------
-- A person has a plan when a live subscription carries their user id (bought in the app), or
-- when its Stripe customer uses their confirmed email address (bought on orpaynter.ai).
-- past_due keeps access while Stripe retries the card; the app shows a warning.
create function public.desktop_access(p_user_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'tier', t.tier,
    'status', s.status,
    'priceId', t.price_id,
    'renewsAt', to_timestamp((i._raw_data ->> 'current_period_end')::bigint),
    'cancelAtPeriodEnd', coalesce(s.cancel_at_period_end, false),
    'customerId', s.customer
  )
  from stripe.subscriptions s
  join stripe.subscription_items i
    on i.subscription = s.id and coalesce(i.deleted, false) = false
  join public.desktop_price_tiers t on t.price_id = i.price #>> '{}'
  left join stripe.customers c on c.id = s.customer
  where s.status in ('active', 'trialing', 'past_due')
    and (
      s.metadata ->> 'supabase_user_id' = p_user_id::text
      or exists (
        select 1 from auth.users u
        where u.id = p_user_id
          and u.email_confirmed_at is not null
          and lower(u.email) = lower(c.email)
      )
    )
  order by array_position(array['command', 'growth', 'core'], t.tier),
           (s.status = 'past_due'), s.created desc
  limit 1
$$;

create function public.desktop_plans()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'priceId', t.price_id,
    'tier', t.tier,
    'amountCents', p.unit_amount,
    'interval', p.recurring ->> 'interval'
  ) order by p.unit_amount), '[]'::jsonb)
  from public.desktop_price_tiers t
  join stripe.prices p on p.id = t.price_id
  where p.active and p.currency = 'usd'
$$;

-- 4. Document functions ------------------------------------------------------------------------
create function public.desktop_add_document(
  p_user_id uuid, p_title text, p_chunks text[], p_max_documents integer)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  -- One add at a time per person, so two quick clicks cannot slip past the limit.
  perform pg_advisory_xact_lock(hashtextextended('desktop_documents:' || p_user_id::text, 0));
  if (select count(*) from public.desktop_documents where user_id = p_user_id) >= p_max_documents then
    return jsonb_build_object('error', 'document_limit');
  end if;
  insert into public.desktop_documents (user_id, title) values (p_user_id, p_title) returning id into v_id;
  insert into public.desktop_document_chunks (document_id, chunk_index, content)
  select v_id, ord - 1, chunk from unnest(p_chunks) with ordinality as c(chunk, ord);
  return jsonb_build_object('id', v_id, 'pending', cardinality(p_chunks));
end
$$;

create function public.desktop_list_documents(p_user_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(row_to_json(x) order by x."createdAt" desc), '[]'::jsonb)
  from (
    select d.id, d.title, d.created_at as "createdAt",
           (count(k.id) filter (where k.embedding is null))::integer as pending
    from public.desktop_documents d
    left join public.desktop_document_chunks k on k.document_id = d.id
    where d.user_id = p_user_id
    group by d.id
  ) x
$$;

create function public.desktop_delete_document(p_user_id uuid, p_document_id uuid)
returns jsonb
language sql volatile security definer set search_path = ''
as $$
  with gone as (
    delete from public.desktop_documents
    where id = p_document_id and user_id = p_user_id returning 1
  )
  select jsonb_build_object('deleted', count(*)) from gone
$$;

create function public.desktop_pending_chunks(p_user_id uuid, p_document_id uuid, p_limit integer)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'content', x.content)), '[]'::jsonb)
  from (
    select k.id, k.content
    from public.desktop_document_chunks k
    join public.desktop_documents d on d.id = k.document_id
    where d.id = p_document_id and d.user_id = p_user_id and k.embedding is null
    order by k.chunk_index limit p_limit
  ) x
$$;

create function public.desktop_set_embedding(p_user_id uuid, p_chunk_id bigint, p_embedding text)
returns void
language sql volatile security definer set search_path = ''
as $$
  update public.desktop_document_chunks k
  set embedding = p_embedding::public.vector(384)
  from public.desktop_documents d
  where k.id = p_chunk_id and d.id = k.document_id and d.user_id = p_user_id
$$;

-- Best-matching passage from each of the person's own documents.
create function public.desktop_search(p_user_id uuid, p_embedding text, p_limit integer)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  with scored as (
    select distinct on (d.id) d.id, d.title, k.content,
           1 - (k.embedding operator(public.<=>) p_embedding::public.vector(384)) as similarity
    from public.desktop_documents d
    join public.desktop_document_chunks k on k.document_id = d.id
    where d.user_id = p_user_id and k.embedding is not null
    order by d.id, k.embedding operator(public.<=>) p_embedding::public.vector(384)
  ), top as (
    select * from scored order by similarity desc limit p_limit
  )
  select coalesce(jsonb_agg(row_to_json(top) order by similarity desc), '[]'::jsonb) from top
$$;

-- 5. Admin numbers -----------------------------------------------------------------------------
create function public.desktop_stats()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  with paid as (
    select s.id, s.customer, s.status, t.tier,
           p.unit_amount * coalesce(i.quantity, 1)
             / case when p.recurring ->> 'interval' = 'year' then 12.0 else 1 end as monthly_cents
    from stripe.subscriptions s
    join stripe.subscription_items i on i.subscription = s.id and coalesce(i.deleted, false) = false
    join public.desktop_price_tiers t on t.price_id = i.price #>> '{}'
    join stripe.prices p on p.id = t.price_id
    where s.status in ('active', 'trialing', 'past_due')
  )
  select jsonb_build_object(
    'totalUsers', (select count(*) from auth.users),
    'newUsers30d', (select count(*) from auth.users where created_at > now() - interval '30 days'),
    'activeUsers30d', (select count(*) from auth.users where last_sign_in_at > now() - interval '30 days'),
    'totalClaims', (select count(*) from public.claims),
    'documents', (select count(*) from public.desktop_documents),
    'payingCustomers', (select count(distinct customer) from paid where status = 'active'),
    'pastDue', (select count(distinct customer) from paid where status = 'past_due'),
    'mrrCents', (select coalesce(round(sum(monthly_cents)), 0) from paid where status = 'active'),
    'byTier', jsonb_build_object(
      'core', (select count(distinct customer) from paid where tier = 'core' and status = 'active'),
      'growth', (select count(distinct customer) from paid where tier = 'growth' and status = 'active'),
      'command', (select count(distinct customer) from paid where tier = 'command' and status = 'active'))
  )
$$;

do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('desktop_access', 'desktop_plans', 'desktop_add_document', 'desktop_list_documents',
        'desktop_delete_document', 'desktop_pending_chunks', 'desktop_set_embedding', 'desktop_search', 'desktop_stats')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end
$$;

-- 6. Storage rules -----------------------------------------------------------------------------
-- The three buckets already exist with the right size and type limits, but had no rules, so
-- nobody could upload to them. Each signed-in person gets their own folder, named by user id.
do $$
declare b text; tag text; own text;
begin
  foreach b in array array['inspection-photos', 'claim-documents', 'user-avatars'] loop
    tag := 'desktop_owner_' || replace(b, '-', '_');
    own := format('bucket_id = %L and (storage.foldername(name))[1] = (select auth.uid())::text', b);
    execute format('create policy %I on storage.objects for select to authenticated using (%s)', tag || '_select', own);
    execute format('create policy %I on storage.objects for insert to authenticated with check (%s)', tag || '_insert', own);
    execute format('create policy %I on storage.objects for update to authenticated using (%s) with check (%s)', tag || '_update', own, own);
    execute format('create policy %I on storage.objects for delete to authenticated using (%s)', tag || '_delete', own);
  end loop;
end
$$;
