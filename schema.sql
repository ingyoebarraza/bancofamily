-- Ejecuta TODO en Supabase > SQL Editor. Se puede ejecutar más de una vez.
create table if not exists public.entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('ingreso','gasto','deuda','ahorro','cuenta')),
  name text not null check (char_length(name) between 1 and 80),
  amount numeric(18,2) not null default 0 check (abs(amount) < 1e13),
  monthly numeric(18,2) check (monthly is null or abs(monthly) < 1e13),
  currency text not null default 'CLP' check (currency in ('CLP','COP','USD')),
  icon text not null default 'wallet' check (char_length(icon) <= 40),
  note text check (note is null or char_length(note) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists entries_user_kind on public.entries(user_id, kind);

alter table public.entries enable row level security;
alter table public.entries force row level security;
revoke all on public.entries from anon;
grant select, insert, update, delete on public.entries to authenticated;

drop policy if exists "dueno ve" on public.entries;
drop policy if exists "dueno crea" on public.entries;
drop policy if exists "dueno edita" on public.entries;
drop policy if exists "dueno borra" on public.entries;
create policy "dueno ve" on public.entries for select to authenticated using (auth.uid() = user_id);
create policy "dueno crea" on public.entries for insert to authenticated with check (auth.uid() = user_id);
create policy "dueno edita" on public.entries for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "dueno borra" on public.entries for delete to authenticated using (auth.uid() = user_id);

-- Limpieza de la versión con Google (si la habías ejecutado)
drop function if exists public.is_allowed();
drop table if exists public.allowed_emails;

create or replace function public.touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists entries_touch on public.entries;
create trigger entries_touch before update on public.entries for each row execute function public.touch();
