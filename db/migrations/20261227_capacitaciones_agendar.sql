-- Capacitaciones: el entrenador solo SOLICITA; el admin agenda.
--
-- El flujo de turnos (training_slots / training_bookings) deja de usarse en
-- la app: las tablas quedan, vacías. Ahora una solicitud pasa por:
--   pending → contacted → scheduled (fecha + link) → done
-- y en cualquier momento dismissed (admin) o cancelled (el usuario).

alter table public.training_requests
  add column if not exists scheduled_at timestamptz,
  add column if not exists duration_min int not null default 45 check (duration_min between 15 and 180),
  add column if not exists meeting_url text check (char_length(meeting_url) <= 500);

alter table public.training_requests drop constraint if exists training_requests_status_check;
alter table public.training_requests add constraint training_requests_status_check
  check (status in ('pending', 'contacted', 'scheduled', 'done', 'dismissed', 'cancelled'));

-- Agendada ⇒ tiene fecha.
alter table public.training_requests drop constraint if exists training_requests_scheduled_has_date;
alter table public.training_requests add constraint training_requests_scheduled_has_date
  check (status <> 'scheduled' or scheduled_at is not null);

-- Crear / actualizar solicitud. Si hay una abierta (pending/contacted) se
-- actualiza; si ya hay una agendada a futuro, no se puede pedir otra.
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

  if exists (
    select 1 from training_requests
    where user_id = v_user and status = 'scheduled' and scheduled_at > now()
  ) then
    raise exception 'Ya tenés una capacitación agendada. Cancelala si necesitás cambiarla.';
  end if;

  update training_requests
     set phone = v_phone,
         topic = nullif(trim(left(p_topic, 500)), ''),
         availability = nullif(trim(left(p_availability, 300)), ''),
         updated_at = now()
   where user_id = v_user and status in ('pending', 'contacted')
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

-- Mi solicitud activa: abierta, o agendada que todavía no terminó.
drop function if exists public.get_my_training_request();

create or replace function public.get_my_training_request()
returns table (
  id uuid, phone text, topic text, availability text, status text,
  scheduled_at timestamptz, duration_min int, meeting_url text, created_at timestamptz
)
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select r.id, r.phone, r.topic, r.availability, r.status,
         r.scheduled_at, r.duration_min, r.meeting_url, r.created_at
  from training_requests r
  where r.user_id = auth.uid()
    and (
      r.status in ('pending', 'contacted')
      or (r.status = 'scheduled' and r.scheduled_at + make_interval(mins => r.duration_min) > now())
    )
  order by r.created_at desc
  limit 1;
$$;

-- Cancelar mi solicitud (abierta o agendada).
create or replace function public.cancel_my_training_request(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  update training_requests
     set status = 'cancelled', updated_at = now()
   where id = p_request_id
     and user_id = auth.uid()
     and status in ('pending', 'contacted', 'scheduled');
  if not found then raise exception 'No se pudo cancelar la solicitud'; end if;
end;
$$;

-- Admin: abiertas primero, después agendadas por fecha, después el resto.
drop function if exists public.admin_list_training_requests();

create or replace function public.admin_list_training_requests()
returns table (
  id uuid, user_id uuid, user_email text, full_name text, club_name text,
  phone text, topic text, availability text, status text,
  scheduled_at timestamptz, duration_min int, meeting_url text, created_at timestamptz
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
         p.club_name, r.phone, r.topic, r.availability, r.status,
         r.scheduled_at, r.duration_min, r.meeting_url, r.created_at
  from training_requests r
  left join auth.users u on u.id = r.user_id
  left join profiles p on p.id = r.user_id
  where r.status in ('pending', 'contacted', 'scheduled')
     or r.updated_at > now() - interval '60 days'
  order by
    case r.status when 'pending' then 0 when 'contacted' then 1 when 'scheduled' then 2 else 3 end,
    case when r.status = 'scheduled' then r.scheduled_at end asc,
    r.created_at desc;
end;
$$;

revoke all on function public.get_my_training_request() from public, anon;
revoke all on function public.cancel_my_training_request(uuid) from public, anon;
revoke all on function public.admin_list_training_requests() from public, anon;
grant execute on function public.get_my_training_request() to authenticated;
grant execute on function public.cancel_my_training_request(uuid) to authenticated;
grant execute on function public.admin_list_training_requests() to authenticated;
