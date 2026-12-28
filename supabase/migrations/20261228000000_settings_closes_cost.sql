-- What the owner's phone needs from the tills beyond sales (ROADMAP item 13):
-- which shop it is looking at, the drawer counts, and what each line cost.
--
-- Additive only: two tables, one nullable column, their policies, triggers
-- and indexes. No existing row is changed.
--
-- Apply after 20261016000000_received_at.sql and
-- 20261020000000_products_last_write_wins.sql: it reuses both functions.
-- The till does not push any of this until the tables exist, because one
-- unknown table or column makes PostgREST refuse the whole batch.

-- ------------------------------------------------------- shop_settings ----
--
-- One row per shop, so the shop is the key (the till's own row id is the
-- constant 'shop'). printer_width is left out: it describes the printer
-- beside one till, and replicating it would change the paper width on the
-- other tills.

create table public.shop_settings (
  shop_id            uuid        primary key references public.shops (id) on delete cascade,
  shop_name          text        not null default '',
  shop_name_am       text        not null default '',
  phone              text        not null default '',
  address            text        not null default '',
  receipt_footer     text        not null default '',
  receipt_footer_am  text        not null default '',
  updated_at         timestamptz not null,
  received_at        timestamptz not null default now()
);

-- Edited, not appended to: the newest edit wins, exactly as for products.
create trigger shop_settings_last_write_wins
  before update on public.shop_settings
  for each row
  when (new.updated_at <= old.updated_at)
  execute function private.products_keep_newer();

create trigger shop_settings_received_at
  before insert or update on public.shop_settings
  for each row execute function private.stamp_received_at();

alter table public.shop_settings enable row level security;

revoke all on public.shop_settings from anon, authenticated;
grant select, insert, update on public.shop_settings to authenticated;

create policy "members read shop settings"
  on public.shop_settings for select
  to authenticated
  using (private.is_shop_member(shop_id));

create policy "members insert shop settings"
  on public.shop_settings for insert
  to authenticated
  with check (private.is_shop_member(shop_id));

create policy "members update shop settings"
  on public.shop_settings for update
  to authenticated
  using (private.is_shop_member(shop_id))
  with check (private.is_shop_member(shop_id));

-- --------------------------------------------------------- cash_closes ----
--
-- Append-only like sales: a recount is a new row, and a shortfall stays on
-- the record. No UPDATE or DELETE policy, and no grant for either.
-- No check constraints on the arithmetic: a row the server refuses would be
-- retried for ever and hold back every sale queued behind it.

create table public.cash_closes (
  id             uuid        primary key,
  shop_id        uuid        not null references public.shops (id) on delete cascade,
  device_id      uuid        not null,
  period_from    timestamptz not null,
  period_to      timestamptz not null,
  opening_float  bigint      not null,
  cash_sales     bigint      not null,
  expected       bigint      not null,
  counted        bigint      not null,
  variance       bigint      not null,
  cashier_name   text        not null default '',
  created_at     timestamptz not null,
  received_at    timestamptz not null default now()
);

create index cash_closes_shop_created_idx  on public.cash_closes (shop_id, created_at);
create index cash_closes_shop_received_idx on public.cash_closes (shop_id, received_at, id);

create trigger cash_closes_received_at
  before insert or update on public.cash_closes
  for each row execute function private.stamp_received_at();

alter table public.cash_closes enable row level security;

revoke all on public.cash_closes from anon, authenticated;
grant select, insert on public.cash_closes to authenticated;

create policy "members read cash closes"
  on public.cash_closes for select
  to authenticated
  using (private.is_shop_member(shop_id));

create policy "members insert cash closes"
  on public.cash_closes for insert
  to authenticated
  with check (private.is_shop_member(shop_id));

-- ------------------------------------------- sale_items.cost_snapshot ----
--
-- The product's cost when the line was sold. Null on lines sold before tills
-- recorded it, and on every row already here.

alter table public.sale_items add column cost_snapshot bigint;
