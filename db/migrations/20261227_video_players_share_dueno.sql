-- Jugadores de video compartidos: hoy se publican por match_local_id solo.
-- Como todos los demos usan el mismo match_local_id, compartir UN demo
-- publicaría los jugadores del demo de todas las cuentas. Se exige mismo
-- dueño (igual que video_events_public_share en 20261227_videos_solo_dueno.sql).

drop policy if exists video_players_public_share on public.video_players;
create policy video_players_public_share on public.video_players
  for select to anon, authenticated
  using (exists (
    select 1 from public.video_assets va
    where va.share_token is not null
      and va.match_local_id = video_players.match_local_id
      and va.user_id = video_players.user_id
  ));
