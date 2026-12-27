-- Capacitaciones 1 a 1.
-- El admin carga turnos disponibles (training_slots); cada usuario reserva
-- un turno libre (training_bookings) con un tema opcional. El admin ve las
-- reservas, agrega el link de la videollamada y las marca como hechas.
--
-- Todo el acceso de usuarios pasa por RPCs security definer: así el usuario
-- ve qué turnos están libres sin ver quién reservó los ocupados.

create table if not exists public.training_slots (
  id           uuid primary key default gen_random_uuid(),
  starts_at    timestamptz not null,
  duration_min int not null default 45 check (duration_min between 15 and 180),
  note         text,
  created_by   uuid references auth.users(id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  deleted_at   timestamptz
);
create index if not exists training_slots_starts_at_idx on public.training_slots (starts_at);

create table if not exists public.training_bookings (
  id          uuid primary key default gen_random_uuid(),
  slot_id     uuid not null references public.training_slots(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  topic       text check (char_length(topic) <= 500),
  status      text not null default 'booked' check (status in ('booked', 'cancelled', 'done')),
  meeting_url text check (char_length(meeting_url) <= 500),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists training_bookings_user_idx on public.training_bookings (user_id);
-- Un turno tiene como máximo una reserva activa.
create unique index if not exists training_bookings_one_active_per_slot
  on public.training_bookings (slot_id) where status <> 'cancelled';

alter table public.training_slots enable row level security;
alter table public.training_bookings enable row level security;

-- Admin: acceso total a ambas tablas. Usuarios: solo vía RPC.
drop policy if exists training_slots_admin_all on public.training_slots;
create policy training_slots_admin_all on public.training_slots
  for all to authenticated
  using (public.is_current_user_admin())
  with check (public.is_current_user_admin());

drop policy if exists training_bookings_admin_all on public.training_bookings;
create policy training_bookings_admin_all on public.training_bookings
  for all to authenticated
  using (public.is_current_user_admin())
  with check (public.is_current_user_admin());

-- ─── Usuario ───────────────────────────────────────────────────────────

-- Turnos futuros libres.
create or replace function public.get_available_training_slots()
returns table (id uuid, starts_at timestamptz, duration_min int, note text)
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select s.id, s.starts_at, s.duration_min, s.note
  from training_slots s
  where s.deleted_at is null
    and s.starts_at > now() + interval '1 hour'
    and not exists (
      select 1 from training_bookings b
      where b.slot_id = s.id and b.status <> 'cancelled'
    )
  order by s.starts_at;
$$;

-- Mis reservas (futuras y pasadas).
create or replace function public.get_my_training_bookings()
returns table (
  id uuid, slot_id uuid, starts_at timestamptz, duration_min int,
  topic text, status text, meeting_url text, created_at timestamptz
)
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select b.id, b.slot_id, s.starts_at, s.duration_min,
         b.topic, b.status, b.meeting_url, b.created_at
  from training_bookings b
  join training_slots s on s.id = b.slot_id
  where b.user_id = auth.uid()
  order by s.starts_at desc;
$$;

-- Reservar un turno. Máximo 1 reserva futura activa por usuario.
create or replace function public.book_training_slot(p_slot_id uuid, p_topic text default null)
returns uuid
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_user uuid := auth.uid();
  v_slot training_slots;
  v_id uuid;
begin
  if v_user is null then raise exception 'No autenticado'; end if;
  if not exists (select 1 from auth.users where id = v_user and email is not null and email <> '') then
    raise exception 'Necesitás una cuenta con email para reservar una capacitación';
  end if;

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

  insert into training_bookings (slot_id, user_id, topic)
  values (p_slot_id, v_user, nullif(trim(left(p_topic, 500)), ''))
  returning id into v_id;
  return v_id;
end;
$$;

-- Cancelar una reserva propia (futura).
create or replace function public.cancel_my_training_booking(p_booking_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  update training_bookings b
     set status = 'cancelled', updated_at = now()
    from training_slots s
   where b.id = p_booking_id
     and s.id = b.slot_id
     and b.user_id = auth.uid()
     and b.status = 'booked'
     and s.starts_at > now();
  if not found then raise exception 'No se pudo cancelar la reserva'; end if;
end;
$$;

-- ─── Admin ─────────────────────────────────────────────────────────────

-- Todos los turnos (desde hace 7 días) con su reserva activa, si hay.
create or replace function public.admin_list_training_slots()
returns table (
  slot_id uuid, starts_at timestamptz, duration_min int, note text,
  booking_id uuid, user_id uuid, user_email text, topic text,
  status text, meeting_url text, booked_at timestamptz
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
         b.id, b.user_id, u.email::text, b.topic,
         b.status, b.meeting_url, b.created_at
  from training_slots s
  left join lateral (
    select * from training_bookings bb
    where bb.slot_id = s.id and bb.status <> 'cancelled'
    order by bb.created_at desc limit 1
  ) b on true
  left join auth.users u on u.id = b.user_id
  where s.deleted_at is null
    and s.starts_at > now() - interval '7 days'
  order by s.starts_at;
end;
$$;

revoke all on function public.get_available_training_slots() from public, anon;
revoke all on function public.get_my_training_bookings() from public, anon;
revoke all on function public.book_training_slot(uuid, text) from public, anon;
revoke all on function public.cancel_my_training_booking(uuid) from public, anon;
revoke all on function public.admin_list_training_slots() from public, anon;
grant execute on function public.get_available_training_slots() to authenticated;
grant execute on function public.get_my_training_bookings() to authenticated;
grant execute on function public.book_training_slot(uuid, text) to authenticated;
grant execute on function public.cancel_my_training_booking(uuid) to authenticated;
grant execute on function public.admin_list_training_slots() to authenticated;
