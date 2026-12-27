-- Promo fin de año: todo el que tenga cuenta o se registre hasta el
-- 31/12/2026 23:59 ART recibe 30 días con todo desbloqueado (Elite,
-- partidos ilimitados, staff), contados desde el inicio de la promo
-- (usuarios existentes) o desde su registro (usuarios nuevos).
--
-- Espejo en el cliente: src/lib/use-plan.ts (PROMO_START / PROMO_SIGNUP_END /
-- PROMO_DAYS). Si cambiás una fecha acá, cambiala allá.

create or replace function public.promo_until_for(p_user uuid)
returns timestamptz
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select case
    when u.created_at <= '2027-01-01T02:59:59Z'::timestamptz  -- 31/12 23:59 ART
      then greatest(u.created_at, '2026-12-27T03:00:00Z'::timestamptz) + interval '30 days'
    else null
  end
  from auth.users u
  where u.id = p_user;
$$;

create or replace function public.promo_active_for(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select coalesce(now() < public.promo_until_for(p_user), false);
$$;

-- Solo se usan desde otras funciones security definer: no se exponen por API
-- (evita consultar la fecha de alta de un uuid ajeno).
revoke all on function public.promo_until_for(uuid) from public, anon, authenticated;
revoke all on function public.promo_active_for(uuid) from public, anon, authenticated;

create or replace function public.get_my_plan()
 returns table(plan text, is_admin boolean, match_count integer, match_limit integer, can_create_match boolean)
 language plpgsql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_user uuid;
  v_plan text;
  v_is_admin boolean;
  v_match_limit int;
  v_count int;
begin
  v_user := auth.uid();

  if v_user is null then
    return query select 'free'::text, false, 0, 10, false;
    return;
  end if;

  select up.plan, up.is_admin, up.match_limit
    into v_plan, v_is_admin, v_match_limit
  from user_plans up
  where up.user_id = v_user;

  if not found then
    insert into user_plans (user_id) values (v_user)
    on conflict (user_id) do nothing;
    v_plan := 'free';
    v_is_admin := false;
    v_match_limit := 10;
  end if;

  -- 🎁 Promo 30 días: Elite con partidos ilimitados
  if public.promo_active_for(v_user) then
    v_plan := 'elite';
    v_match_limit := -1;
  end if;

  select count(*)::int into v_count
  from matches m
  where m.user_id = v_user and m.deleted_at is null;
  v_count := coalesce(v_count, 0);

  return query select
    v_plan,
    coalesce(v_is_admin,false),
    v_count,
    v_match_limit,
    (v_match_limit < 0 or v_count < v_match_limit) as can_create_match;
end;
$function$;

-- Staff: durante la promo se habilitan hasta 3 usuarios (como Club).
create or replace function public.invite_club_member(p_email text, p_role text default 'viewer'::text)
 returns json
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_owner uuid := auth.uid();
  v_plan text;
  v_is_admin boolean;
  v_limit int;
  v_count int;
  v_email text := lower(trim(p_email));
  v_target uuid;
  v_owner_email text;
  v_row public.club_members;
begin
  if v_owner is null then raise exception 'No autenticado'; end if;
  if p_role not in ('admin','editor','viewer') then raise exception 'Rol inválido'; end if;
  if v_email is null or v_email = '' or position('@' in v_email) = 0 then
    raise exception 'Email inválido';
  end if;

  select up.plan, coalesce(up.is_admin, false)
    into v_plan, v_is_admin
    from public.user_plans up where up.user_id = v_owner;
  v_plan := coalesce(v_plan, 'free');

  -- elite/admin = ilimitado · club = 3 · promo 30 días trata a todos como club
  if v_is_admin or v_plan = 'elite' then
    v_limit := null;
  elsif v_plan = 'club' or public.promo_active_for(v_owner) then
    v_limit := 3;
  else
    raise exception 'Tu plan no incluye usuarios habilitados';
  end if;

  select lower(u.email) into v_owner_email from auth.users u where u.id = v_owner;
  if v_owner_email = v_email then
    raise exception 'No podés invitarte a vos mismo';
  end if;

  if exists (
    select 1 from public.club_members
    where owner_id = v_owner and lower(member_email) = v_email and deleted_at is null
  ) then
    raise exception 'Ese email ya está invitado';
  end if;

  if v_limit is not null then
    select count(*) into v_count from public.club_members
      where owner_id = v_owner and deleted_at is null;
    if v_count >= v_limit then
      raise exception 'Alcanzaste el límite de % usuarios de tu plan', v_limit;
    end if;
  end if;

  select u.id into v_target from auth.users u where lower(u.email) = v_email limit 1;

  update public.club_members
     set deleted_at = null,
         role = p_role,
         member_user_id = v_target,
         status = case when v_target is null then 'pending' else 'active' end,
         updated_at = now()
   where owner_id = v_owner and lower(member_email) = v_email and deleted_at is not null
  returning * into v_row;

  if v_row.id is null then
    insert into public.club_members (owner_id, member_email, member_user_id, role, status)
    values (v_owner, v_email, v_target, p_role,
            case when v_target is null then 'pending' else 'active' end)
    returning * into v_row;
  end if;

  return json_build_object(
    'id', v_row.id, 'email', v_row.member_email,
    'role', v_row.role, 'status', v_row.status
  );
end $function$;
