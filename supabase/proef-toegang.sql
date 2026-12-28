-- Test van de toegangsregels. Plakken in de SQL Editor en op Run klikken; alles wordt teruggedraaid.
-- De uitkomst staat in de foutmelding: "PROEF KLAAR goed=... fout=0" is goed.
do $proef$
declare
  mij uuid := (select user_id from public.studio_gebruikers limit 1);
  t text[]; n bigint; uit text := ''; goed int := 0; fout int := 0; kreeg text; tabel text;
  proeven text[] := '{}'; baas text := current_user;
begin
  insert into public.videos (nr, titel, caption, versie, status, formaat) values
    ('997', 'PROEF', 'x', 1, 'wacht', 'staand'), ('998', 'PROEF', 'x', 1, 'online', 'staand'), ('999', 'PROEF', 'x', 1, 'wacht', 'staand');
  insert into public.concepten (titel, tekst) values ('PROEF', 'x');
  -- Voor "video verwijderen": 994 mag weg, 995 is ingepland, 996 heeft feedback waar Claude mee bezig is.
  insert into public.videos (nr, titel, caption, versie, status, formaat) values
    ('994', 'PROEF', 'x', 1, 'wacht', 'staand'), ('995', 'PROEF', 'x', 1, 'goedgekeurd', 'staand'), ('996', 'PROEF', 'x', 1, 'wacht', 'staand');
  insert into public.inplanningen (video_nr, versie, tijd, platforms, tiktok_modus, caption, status) values ('995', 1, now() + interval '1 day', array['tiktok'], 'direct', 'x', 'ingepland');
  insert into public.feedback (video_nr, versie, over, tijdstip_s, tekst, status) values ('996', 1, 'video', 1, 'PROEF', 'bezig');
  insert into public.aanvragen (onderwerp, soort, fout) values ('PROEF fout', 'sfeer', 'stuk');
  foreach tabel in array array['nummers','nummer_uploads','videos','aanvragen','concepten','feedback','inplanningen','bode_status','stat_accounts','stat_posts','stat_posts_dag','stat_status'] loop
    proeven := proeven || array['mij', 'lezen ' || tabel, 'select * from public.' || tabel, 'L']
                       || array['vreemd', 'lezen ' || tabel, 'select * from public.' || tabel, '0']
                       || array['anon', 'lezen ' || tabel, 'select * from public.' || tabel, 'X'];
  end loop;
  proeven := proeven
    || array['mij', 'eigen toegang zien', 'select * from public.studio_gebruikers', '1']
    || array['mij', 'zichzelf toegang geven', 'insert into public.studio_gebruikers (user_id) values (gen_random_uuid())', 'X']
    || array['mij', 'aanvraag', 'insert into public.aanvragen (onderwerp, soort, nummer, postdatum, toelichting) values (''PROEF'', ''sfeer'', null, null, null)', '1']
    || array['mij', 'aanvraag met eigen status', 'insert into public.aanvragen (onderwerp, soort, status) values (''PROEF'', ''sfeer'', ''gemaakt'')', 'X']
    || array['mij', 'concept goedkeuren', 'update public.concepten set status = ''goedgekeurd'', aangepaste_tekst = null, reden = null, beoordeeld = now() where titel = ''PROEF''', '1']
    || array['mij', 'concept nog eens beoordelen', 'update public.concepten set status = ''afgewezen'' where titel = ''PROEF''', '0']
    || array['mij', 'feedback', 'insert into public.feedback (video_nr, versie, over, tijdstip_s, tekst) values (''997'', 1, ''video'', 3, ''PROEF'')', '1']
    || array['mij', 'feedback op online video', 'insert into public.feedback (video_nr, versie, over, tijdstip_s, tekst) values (''998'', 1, ''video'', 3, ''PROEF'')', 'X']
    || array['mij', 'inplannen zonder goedkeuring', 'insert into public.inplanningen (video_nr, versie, tijd, platforms, tiktok_modus, caption, youtube_titel) values (''997'', 1, now() + interval ''1 day'', array[''tiktok''], ''direct'', ''x'', null)', 'X']
    || array['mij', 'video goedkeuren', 'update public.videos set status = ''goedgekeurd'', goedgekeurd_op = now() where nr = ''997'' and versie = 1', '1']
    || array['mij', 'titel van video wijzigen', 'update public.videos set titel = ''anders'' where nr = ''997''', 'X']
    || array['mij', 'online video terugzetten', 'update public.videos set status = ''wacht'' where nr = ''998''', '0']
    || array['mij', 'inplannen', 'insert into public.inplanningen (video_nr, versie, tijd, platforms, tiktok_modus, caption, youtube_titel) values (''997'', 1, now() + interval ''1 day'', array[''tiktok''], ''direct'', ''x'', null)', '1']
    || array['mij', 'dubbel inplannen', 'insert into public.inplanningen (video_nr, versie, tijd, platforms, tiktok_modus, caption, youtube_titel) values (''997'', 1, now() + interval ''1 day'', array[''tiktok''], ''direct'', ''x'', null)', 'X']
    || array['mij', 'ingeplande video op online', 'select public.markeer_online(''997'')', 'X']
    || array['mij', 'annuleren', 'update public.inplanningen set status = ''annuleren'' where video_nr = ''997''', '1']
    || array['mij', 'voorrang', 'select public.zet_voorrang(''999'', true)', '1']
    || array['mij', 'zelf al geplaatst', 'select public.markeer_online(''999'')', '1']
    || array['mij', 'staat nu online', 'select 1 from public.videos where nr = ''999'' and status = ''online''', '1']
    || array['mij', 'probeer opnieuw', 'select public.probeer_opnieuw((select id from public.aanvragen where onderwerp = ''PROEF fout''))', '1']
    || array['mij', 'fout is weg', 'select 1 from public.aanvragen where onderwerp = ''PROEF fout'' and fout is null', '1']
    || array['mij', 'liedje aanmelden', 'insert into public.nummer_uploads (soort, nummer, titel, bestandsnaam, pad) values (''nieuw'', null, ''PROEF'', ''x.mp3'', ''nieuw/'' || gen_random_uuid() || ''.mp3'')', '1']
    || array['mij', 'liedje uploaden', 'insert into storage.objects (bucket_id, name) values (''audio'', ''nieuw/'' || gen_random_uuid() || ''.mp3'')', '1']
    || array['mij', 'uploaden op verkeerde plek', 'insert into storage.objects (bucket_id, name) values (''audio'', ''anders/x.mp3'')', 'X']
    || array['mij', 'video overschrijven', 'insert into storage.objects (bucket_id, name) values (''videos'', ''997/v1.mp4'')', 'X']
    || array['mij', 'video''s bekijken', 'select 1 from storage.objects where bucket_id = ''videos''', 'L']
    || array['mij', 'meldingen aan', 'insert into public.push_abonnementen (endpoint, p256dh, auth, apparaat) values (''https://proef.invalid/1'', ''x'', ''x'', ''PROEF'')', '1']
    || array['mij', 'toestel zien', 'select id, endpoint, apparaat, gemaakt from public.push_abonnementen where apparaat = ''PROEF''', '1']
    || array['mij', 'sleutel van toestel lezen', 'select auth from public.push_abonnementen', 'X']
    || array['mij', 'meldingen uit', 'delete from public.push_abonnementen where endpoint = ''https://proef.invalid/1''', '1']
    || array['vreemd', 'aanvraag', 'insert into public.aanvragen (onderwerp, soort) values (''PROEF'', ''sfeer'')', 'X']
    || array['vreemd', 'video goedkeuren', 'update public.videos set status = ''goedgekeurd'' where nr = ''999''', '0']
    || array['vreemd', 'op online zetten', 'select public.markeer_online(''997'')', 'X']
    || array['vreemd', 'video''s bekijken', 'select 1 from storage.objects', '0']
    || array['vreemd', 'liedje uploaden', 'insert into storage.objects (bucket_id, name) values (''audio'', ''nieuw/x.mp3'')', 'X']
    || array['vreemd', 'meldingen aan', 'insert into public.push_abonnementen (endpoint, p256dh, auth) values (''https://proef.invalid/2'', ''x'', ''x'')', 'X']
    || array['anon', 'aanvraag', 'insert into public.aanvragen (onderwerp, soort) values (''PROEF'', ''sfeer'')', 'X']
    || array['anon', 'op online zetten', 'select public.markeer_online(''997'')', 'X']
    || array['anon', 'video''s bekijken', 'select 1 from storage.objects', '0']
    || array['vreemd', 'video verwijderen', 'select public.verwijder_video(''994'')', 'X']
    || array['anon', 'video verwijderen', 'select public.verwijder_video(''994'')', 'X']
    || array['mij', 'rechtstreeks wissen', 'delete from public.videos where nr = ''994''', 'X']
    || array['mij', 'ingeplande video verwijderen', 'select public.verwijder_video(''995'')', 'X']
    || array['mij', 'video verwijderen tijdens aanpassen', 'select public.verwijder_video(''996'')', 'X']
    || array['mij', 'video verwijderen', 'select public.verwijder_video(''994'')', '1']
    || array['mij', 'video is weg', 'select 1 from public.videos where nr = ''994''', '0'];
  for i in 0 .. (array_length(proeven, 1) / 4 - 1) loop
    t := proeven[i * 4 + 1 : i * 4 + 4];
    begin
      perform set_config('request.jwt.claims', case t[1] when 'mij' then json_build_object('sub', mij, 'role', 'authenticated')::text
        when 'vreemd' then json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text else '{"role":"anon"}' end, true);
      execute format('set local role %I', case t[1] when 'anon' then 'anon' else 'authenticated' end);
      execute t[3];
      get diagnostics n = row_count;
      kreeg := n::text;
      execute format('set local role %I', baas);
    exception when others then kreeg := 'X ' || sqlstate;
    end;
    if t[4] = kreeg or (t[4] = 'L' and kreeg !~ '^X') or (t[4] = 'X' and kreeg ~ '^X (42501|23505|P0001)') then goed := goed + 1;
    else fout := fout + 1; uit := uit || format('%s: %s verwacht %s kreeg %s; ', t[1], t[2], t[4], kreeg); end if;
  end loop;
  raise exception 'PROEF KLAAR goed=% fout=% %', goed, fout, uit;
end $proef$;
