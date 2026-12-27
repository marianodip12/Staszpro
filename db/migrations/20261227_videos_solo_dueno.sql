-- StatzPro · arreglo de aislamiento de datos (aplicada en prod el 27/12/2026)
-- Proyecto: "Reproductor de video" (xakmuljnclgywxdmgaws)
-- Antes de aplicar: confirmar que el proyecto activo es producción.

begin;

-- 1) Storage match-videos: hoy cualquier usuario logueado puede listar,
--    reemplazar o borrar videos de cualquier cuenta. Cada usuario pasa a
--    manejar solo su carpeta (primer segmento del path = su uid).
--    El bucket sigue siendo público: reproducción y links compartidos
--    (getPublicUrl) siguen funcionando igual.
drop policy if exists videos_storage_select on storage.objects;
drop policy if exists videos_storage_insert on storage.objects;
drop policy if exists videos_storage_update on storage.objects;
drop policy if exists videos_storage_delete on storage.objects;

create policy videos_storage_select on storage.objects
  for select to authenticated
  using (bucket_id = 'match-videos'
         and ((storage.foldername(name))[1] = auth.uid()::text
              or public.is_current_user_admin()));

create policy videos_storage_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'match-videos'
              and (storage.foldername(name))[1] = auth.uid()::text);

create policy videos_storage_update on storage.objects
  for update to authenticated
  using (bucket_id = 'match-videos'
         and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'match-videos'
              and (storage.foldername(name))[1] = auth.uid()::text);

create policy videos_storage_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'match-videos'
         and (storage.foldername(name))[1] = auth.uid()::text);

-- 2) Jugadas de video compartidas: hoy se publican por match_local_id solo.
--    Como todos los demos usan 'match-demo-1', compartir UN demo publicaría
--    las jugadas del demo de todas las cuentas. Se exige mismo dueño.
drop policy if exists video_events_public_share on public.video_events;
create policy video_events_public_share on public.video_events
  for select to anon, authenticated
  using (exists (
    select 1 from public.video_assets va
    where va.share_token is not null
      and va.match_local_id = video_events.match_local_id
      and va.user_id = video_events.user_id
  ));

commit;
