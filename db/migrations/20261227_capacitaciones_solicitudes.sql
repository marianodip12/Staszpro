-- Capacitaciones: teléfono obligatorio + solicitudes sin turno.
--
-- 1. training_bookings.phone: el usuario deja su número (WhatsApp) al reservar.
-- 2. training_requests: si ningún turno le sirve (o no hay turnos cargados),
--    el usuario deja número, temas y cuándo puede; el admin lo contacta.
-- 3. Si el perfil no tiene teléfono, se completa con el que dejó.

alter table public.training_bookings
  add column if not exists phone text check (char_length(phone) <= 30);

create table if not exists public.training_requests (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  phone        text not null check (char_length(phone) between 6 and 30),
  topic        text check (char_length(topic) <= 500),
  availability text check (char_length(availability) <= 300),
  status       text not null default 'pending'
               check (status in ('pending', 'contacted', 'done', 'dismissed')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists training_requests_status_idx on public.training_requests (status, created_at desc);
create index if not exists training_requests_user_idx on public.training_requests (user_id);

alter table public.training_requests enable row level security;

drop policy if exists training_requests_admin_all on public.training_requests;
create policy training_requests_admin_all on public.training_requests
  for all to authenticated
  using (public.is_current_user_admin())
  with check (public.is_current_user_admin());

-- Normaliza y valida un teléfono: deja dígitos y un '+' inicial, 6–20 dígitos.
create or replace function public.training_clean_phone(p_phone text)
returns text
language plpgsql
immutable
set search_path to 'public', 'pg_temp'
as $$
declare
  v text := regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g');
  v_digits text := regexp_replace(v, '[^0-9]', '', 'g');
begin
  if char_length(v_digits) < 6 or char_length(v_digits) > 20 then
    raise exception 'Dejanos un número de teléfono válido (con código de área)';
  end if;
  return case when left(v, 1) = '+' then '+' || v_digits else v_digits end;
end;
$$;

-- Completa profiles.phone si estaba vacío.
create or replace function public.training_fill_profile_phone(p_user uuid, p_phone text)
returns void
language sql
security definer
set search_path to 'public', 'pg_temp'
as $$
  update profiles set phone = p_phone, updated_at = now()
  where id = p_user and coalesce(trim(phone), '') = '';
$$;
revoke all on function public.training_fill_profile_phone(uuid, text) from public, anon, authenticated;

-- ─── Reservar (ahora con teléfono) ─────────────────────────────────────

drop function if exists public.book_training_slot(uuid, text);

create or replace function public.book_training_slot(p_slot_id uuid, p_topic text default null, p_phone text default null)
returns uuid
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_user uuid := auth.uid();
  v_slot training_slots;
  v_phone text;
  v_id uuid;
begin
  if v_user is null then raise exception 'No autenticado'; end if;
  if not exists (select 1 from auth.users where id = v_user and email is not null and email <> '') then
    raise exception 'Necesitás una cuenta con email para reservar una capacitación';
  end if;
  v_phone := public.training_clean_phone(p_phone);

  select * into v_slot from training_slots where id = p_slot_id and deleted_at is null for update;
  if not found then raise exception 'El turno no existe'; end if;
  if v_slot.starts_at <= now() + interval '1 hour' then
    raise exception 'Ese turno ya no se puede reservar';
  end if;

  if exists (
    select 1 from training_bookings b join training_slots s on s.id = b.slot_id
    where b.user_id = v_user and b.status = 'booked' and s.starts_at > now()
  ) then
    raise exception 'Ya tenés una capacitación reservada. Cancelala para elegir otro turno.';
  end if;

  if exists (select 1 from training_bookings where slot_id = p_slot_id and status <> 'cancelled') then
    raise exception 'Ese turno ya fue reservado';
  end if;

  insert into training_bookings (slot_id, user_id, topic, phone)
  values (p_slot_id, v_user, nullif(trim(left(p_topic, 500)), ''), v_phone)
  returning id into v_id;

  perform public.training_fill_profile_phone(v_user, v_phone);
  return v_id;
end;
$$;

-- ─── Solicitudes ───────────────────────────────────────────────────────

-- Crear solicitud. Máximo 1 pendiente por usuario: si ya hay una, se actualiza.
create or replace function public.create_training_request(p_phone text, p_topic text, p_availability text)
returns uuid
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_user uuid := auth.uid();
  v_phone text;
  v_id uuid;
begin
  if v_user is null then raise exception 'No autenticado'; end if;
  if not exists (select 1 from auth.users where id = v_user and email is not null and email <> '') then
    raise exception 'Necesitás una cuenta con email para pedir una capacitación';
  end if;
  v_phone := public.training_clean_phone(p_phone);

  update training_requests
     set phone = v_phone,
         topic = nullif(trim(left(p_topic, 500)), ''),
         availability = nullif(trim(left(p_availability, 300)), ''),
         updated_at = now()
   where user_id = v_user and status = 'pending'
  returning id into v_id;

  if v_id is null then
    insert into training_requests (user_id, phone, topic, availability)
    values (v_user, v_phone, nullif(trim(left(p_topic, 500)), ''), nullif(trim(left(p_availability, 300)), ''))
    returning id into v_id;
  end if;

  perform public.training_fill_profile_phone(v_user, v_phone);
  return v_id;
end;
$$;

-- Mi solicitud pendiente (si hay).
create or replace function public.get_my_training_request()
returns table (id uuid, phone text, topic text, availability text, status text, created_at timestamptz)
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select r.id, r.phone, r.topic, r.availability, r.status, r.created_at
  from training_requests r
  where r.user_id = auth.uid() and r.status = 'pending'
  order by r.created_at desc
  limit 1;
$$;

-- Admin: solicitudes con datos de contacto (pendientes primero).
create or replace function public.admin_list_training_requests()
returns table (
  id uuid, user_id uuid, user_email text, full_name text, club_name text,
  phone text, topic text, availability text, status text, created_at timestamptz
)
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  if not public.is_current_user_admin() then raise exception 'Solo admin'; end if;
  return query
  select r.id, r.user_id, u.email::text,
         nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''),
         p.club_name, r.phone, r.topic, r.availability, r.status, r.created_at
  from training_requests r
  left join auth.users u on u.id = r.user_id
  left join profiles p on p.id = r.user_id
  where r.status = 'pending' or r.created_at > now() - interval '60 days'
  order by (r.status = 'pending') desc, r.created_at desc;
end;
$$;

-- Admin: turnos con reserva, ahora con teléfono, nombre y club.
drop function if exists public.admin_list_training_slots();

create or replace function public.admin_list_training_slots()
returns table (
  slot_id uuid, starts_at timestamptz, duration_min int, note text,
  booking_id uuid, user_id uuid, user_email text, full_name text, club_name text,
  phone text, topic text, status text, meeting_url text, booked_at timestamptz
)
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  if not public.is_current_user_admin() then raise exception 'Solo admin'; end if;
  return query
  select s.id, s.starts_at, s.duration_min, s.note,
         b.id, b.user_id, u.email::text,
         nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''),
         p.club_name, b.phone, b.topic,
         b.status, b.meeting_url, b.created_at
  from training_slots s
  left join lateral (
    select * from training_bookings bb
    where bb.slot_id = s.id and bb.status <> 'cancelled'
    order by bb.created_at desc limit 1
  ) b on true
  left join auth.users u on u.id = b.user_id
  left join profiles p on p.id = b.user_id
  where s.deleted_at is null
    and s.starts_at > now() - interval '7 days'
  order by s.starts_at;
end;
$$;

revoke all on function public.book_training_slot(uuid, text, text) from public, anon;
revoke all on function public.create_training_request(text, text, text) from public, anon;
revoke all on function public.get_my_training_request() from public, anon;
revoke all on function public.admin_list_training_requests() from public, anon;
revoke all on function public.admin_list_training_slots() from public, anon;
grant execute on function public.book_training_slot(uuid, text, text) to authenticated;
grant execute on function public.create_training_request(text, text, text) to authenticated;
grant execute on function public.get_my_training_request() to authenticated;
grant execute on function public.admin_list_training_requests() to authenticated;
grant execute on function public.admin_list_training_slots() to authenticated;
