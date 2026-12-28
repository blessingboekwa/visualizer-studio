-- Visualizer studio: de hele database in één bestand.
-- Plak dit in Supabase > SQL Editor en klik Run. Veilig om opnieuw te draaien.
--
-- Beveiliging in het kort:
-- * Alleen accounts in studio_gebruikers zien iets. Dat lijstje vul je zelf (zie toegang.sql);
--   er staat geen mailadres in deze repo.
-- * De app mag aanvragen, feedback geven, goedkeuren, inplannen en een nummer uploaden. Al het andere
--   doet de bode op de laptop met de geheime sleutel.
-- * Video's, stills en audio staan in privé bakken; de app krijgt per keer een link die na een uur verloopt.

-- Wie toegang heeft ---------------------------------------------------------
create table if not exists public.studio_gebruikers (
  user_id uuid primary key references auth.users (id) on delete cascade,
  toegevoegd timestamptz not null default now()
);

create or replace function public.is_studio_gebruiker()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.studio_gebruikers where user_id = (select auth.uid())
  );
$$;
revoke all on function public.is_studio_gebruiker() from public, anon;
grant execute on function public.is_studio_gebruiker() to authenticated;

-- Nummers: de liedjes waaruit je kiest (de bode vult dit vanuit de map audio) --
create table if not exists public.nummers (
  id text primary key check (id ~ '^[a-z0-9-]{1,60}$'),
  titel text not null,
  bestand text not null,               -- het bestand op de laptop dat nieuwe video's gebruiken
  duur_s numeric,
  versies integer not null default 1,  -- hoeveel versies er staan, met de oudere erbij
  volgorde integer not null default 0,
  bijgewerkt timestamptz not null default now()
);

-- Een liedje dat je in de app uploadt. De bode haalt het op, zet het op de laptop en ruimt de bak op.
create table if not exists public.nummer_uploads (
  id bigint generated always as identity primary key,
  soort text not null check (soort in ('nieuw', 'versie')),
  nummer text check (nummer is null or nummer ~ '^[a-z0-9-]{1,60}$'), -- bij een nieuwe versie: van welk nummer
  titel text check (titel is null or char_length(titel) between 1 and 80),
  bestandsnaam text not null check (char_length(bestandsnaam) between 1 and 200),
  pad text not null unique check (pad ~ '^nieuw/[0-9a-f-]{36}\.[a-z0-9]{2,5}$'),
  status text not null default 'nieuw' check (status in ('nieuw', 'klaar', 'mislukt')),
  antwoord text,
  gemaakt timestamptz not null default now(),
  bijgewerkt timestamptz not null default now(),
  check ((soort = 'nieuw' and titel is not null) or (soort = 'versie' and nummer is not null))
);

-- Video's -------------------------------------------------------------------
create table if not exists public.videos (
  nr text primary key check (nr ~ '^[0-9]{2,3}$'),
  titel text not null,
  caption text not null default '',
  youtube_titel text not null default '',
  nummer text,                         -- id uit nummers, als dat bekend is
  soort text,
  formaat text not null default 'staand' check (formaat in ('staand', 'liggend')),
  duur_s numeric,
  versie integer not null default 1,
  status text not null default 'wacht' check (status in ('wacht', 'aangepast', 'goedgekeurd', 'online')),
  video_pad text,                      -- verkleinde bekijkversie; leeg als die is opgeruimd
  poster_pad text,
  bestand_hash text,                   -- van het echte bestand op de laptop: alleen dat mag gepost worden
  goedgekeurd_op timestamptz,
  voorrang timestamptz,
  bijgewerkt timestamptz not null default now()
);

-- Nieuwe video aanvragen ------------------------------------------------------
create table if not exists public.aanvragen (
  id bigint generated always as identity primary key,
  onderwerp text not null check (char_length(onderwerp) between 2 and 300),
  soort text not null check (soort in ('verhaal', 'sfeer', 'aankondiging', 'anders')),
  nummer text check (nummer is null or nummer ~ '^[a-z0-9-]{1,60}$'),
  postdatum date,
  toelichting text check (toelichting is null or char_length(toelichting) <= 3000),
  status text not null default 'nieuw'
    check (status in ('nieuw', 'ontvangen', 'concept_klaar', 'afgewezen', 'goedgekeurd', 'gemaakt')),
  voortgang text,                      -- waar de klusjesman nu is
  fout text,                           -- gevuld als hij ermee stopte; leeg = mag (weer) proberen
  gemaakt timestamptz not null default now(),
  bijgewerkt timestamptz not null default now()
);

-- Concepten ter goedkeuring (Claude bedenkt, jij keurt) ------------------------
create table if not exists public.concepten (
  id bigint generated always as identity primary key,
  aanvraag_id bigint references public.aanvragen (id) on delete set null,
  nr text check (nr is null or nr ~ '^[0-9]{2,3}$'),
  titel text not null,
  soort text,
  nummer text,
  formaat text not null default 'staand' check (formaat in ('staand', 'liggend')),
  tekst text not null,                 -- idee, muziek, wat je ziet, tekst in beeld
  caption text not null default '',
  youtube_titel text not null default '',
  duur_s numeric,
  versie integer not null default 1,
  status text not null default 'wacht' check (status in ('wacht', 'goedgekeurd', 'afgewezen', 'vervangen')),
  aangepaste_tekst text check (aangepaste_tekst is null or char_length(aangepaste_tekst) <= 8000), -- jouw versie, gaat vóór tekst
  reden text check (reden is null or char_length(reden) <= 2000),                                 -- waarom afgewezen
  beoordeeld timestamptz,
  gemaakt timestamptz not null default now()
);

-- Feedback op een video (op een tijdstip) of op de caption ----------------------
create table if not exists public.feedback (
  id bigint generated always as identity primary key,
  video_nr text not null references public.videos (nr) on delete cascade,
  versie integer not null,
  over text not null check (over in ('video', 'caption')),
  tijdstip_s numeric check (tijdstip_s is null or tijdstip_s >= 0),
  tekst text not null check (char_length(tekst) between 1 and 2000),
  status text not null default 'nieuw' check (status in ('nieuw', 'ontvangen', 'bezig', 'klaar', 'niet_gedaan')),
  antwoord text,
  voortgang text,
  gemaakt timestamptz not null default now(),
  bijgewerkt timestamptz not null default now()
);

-- Posten --------------------------------------------------------------------
-- Blessing plant een goedgekeurde video in; de bode zet hem in Buffer, en dat plaatst hem op tijd.
--   nieuw -> bezig (de bode uploadt) -> ingepland -> geplaatst of mislukt
--   annuleren (Blessing wil hem niet meer) -> geannuleerd
create table if not exists public.inplanningen (
  id bigint generated always as identity primary key,
  video_nr text not null references public.videos (nr) on delete cascade,
  versie integer not null,
  tijd timestamptz not null,
  platforms text[] not null
    check (cardinality(platforms) between 1 and 3 and platforms <@ array['tiktok', 'instagram', 'youtube']),
  tiktok_modus text not null default 'direct' check (tiktok_modus in ('direct', 'inbox')),
  caption text not null check (char_length(caption) between 1 and 2200),
  youtube_titel text check (youtube_titel is null or char_length(youtube_titel) between 1 and 100),
  status text not null default 'nieuw'
    check (status in ('nieuw', 'bezig', 'ingepland', 'annuleren', 'geannuleerd', 'geplaatst', 'mislukt')),
  woop_post_id text,                   -- de posts in Buffer: "tiktok:ID instagram:ID youtube:ID" (naam komt van de andere studio)
  links jsonb not null default '{}'::jsonb,
  fout text,
  gemaakt timestamptz not null default now(),
  bijgewerkt timestamptz not null default now(),
  check (not ('youtube' = any (platforms)) or youtube_titel is not null)
);
-- Nooit twee lopende inplanningen voor dezelfde video: zo kan er niet dubbel gepost worden.
create unique index if not exists inplanningen_een_lopend
  on public.inplanningen (video_nr)
  where status in ('nieuw', 'bezig', 'ingepland', 'annuleren');

-- Meldingen: welke toestellen willen er een? -------------------------------------
-- Een rij is een "adres" van de browser op je toestel; alleen de bode stuurt meldingen.
create table if not exists public.push_abonnementen (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint text not null unique check (endpoint like 'https://%'),
  p256dh text not null,
  auth text not null,
  apparaat text check (char_length(apparaat) <= 80),
  gemaakt timestamptz not null default now()
);

-- Laptop thuis online? --------------------------------------------------------
create table if not exists public.bode_status (
  id integer primary key default 1 check (id = 1),
  laatst_gezien timestamptz not null default now(),
  versie text,
  platforms text[] not null default '{}'  -- waar de laptop naartoe kan posten (leeg = nog niets gekoppeld)
);

-- Statistieken (de bode haalt ze vier keer per dag op bij Buffer) --------------------
create table if not exists public.stat_accounts (
  platform text not null check (platform ~ '^[a-z]{2,20}$'),
  dag date not null,
  volgers integer,
  weergaven integer,
  likes integer,
  reacties integer,
  shares integer,
  saves integer,
  opgehaald timestamptz not null default now(),
  primary key (platform, dag)
);
create table if not exists public.stat_posts (
  id text primary key,                 -- id van de post in Buffer
  post_id text not null,               -- dezelfde post op meerdere platforms deelt deze
  platform text not null check (platform ~ '^[a-z]{2,20}$'),
  video_nr text,
  soort text,
  tekst text not null default '',
  url text,
  geplaatst timestamptz not null,
  weergaven integer,
  likes integer,
  reacties integer,
  shares integer,
  saves integer,
  gemeten timestamptz,                 -- wanneer Buffer de cijfers verzamelde
  opgehaald timestamptz not null default now()
);
create index if not exists stat_posts_geplaatst on public.stat_posts (geplaatst desc);
create table if not exists public.stat_posts_dag (
  id text not null references public.stat_posts (id) on delete cascade,
  dag date not null,
  weergaven integer,
  likes integer,
  reacties integer,
  shares integer,
  saves integer,
  primary key (id, dag)
);
create table if not exists public.stat_status (
  id integer primary key default 1 check (id = 1),
  opgehaald timestamptz not null default now(),
  fout text
);

-- Video's die in de app zijn verwijderd. De laptop wist daarna de bestanden; het nummer wordt nooit opnieuw gebruikt.
create table if not exists public.verwijderd (
  nr text primary key,
  titel text not null default '',
  gevraagd timestamptz not null default now(),
  klaar timestamptz
);

-- Afscherming ----------------------------------------------------------------
-- Eerst alles dicht, dan per tabel precies wat de app mag. De bode (service_role) mag alles.
do $$
declare t text;
begin
  foreach t in array array['studio_gebruikers', 'nummers', 'nummer_uploads', 'videos', 'aanvragen', 'concepten', 'feedback', 'inplanningen',
                           'push_abonnementen', 'bode_status', 'stat_accounts', 'stat_posts', 'stat_posts_dag', 'stat_status', 'verwijderd'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
  -- Lezen mag iedereen die in studio_gebruikers staat.
  foreach t in array array['nummers', 'nummer_uploads', 'videos', 'aanvragen', 'concepten', 'feedback', 'inplanningen',
                           'bode_status', 'stat_accounts', 'stat_posts', 'stat_posts_dag', 'stat_status'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists "studio leest" on public.%I', t);
    execute format('create policy "studio leest" on public.%I for select to authenticated using ((select public.is_studio_gebruiker()))', t);
  end loop;
end $$;

drop policy if exists "eigen rij" on public.studio_gebruikers;
create policy "eigen rij" on public.studio_gebruikers
  for select to authenticated using (user_id = (select auth.uid()));

-- Goedkeuren of terugzetten; een video die online staat blijft zoals hij is.
grant update (status, goedgekeurd_op) on public.videos to authenticated;
drop policy if exists "studio keurt" on public.videos;
create policy "studio keurt" on public.videos
  for update to authenticated
  using ((select public.is_studio_gebruiker()) and status <> 'online')
  with check (status in ('wacht', 'goedgekeurd'));

grant insert (onderwerp, soort, nummer, postdatum, toelichting) on public.aanvragen to authenticated;
drop policy if exists "studio vraagt aan" on public.aanvragen;
create policy "studio vraagt aan" on public.aanvragen
  for insert to authenticated with check ((select public.is_studio_gebruiker()));

-- Alleen een concept dat wacht kun je goedkeuren of afwijzen.
grant update (status, aangepaste_tekst, reden, beoordeeld) on public.concepten to authenticated;
drop policy if exists "studio beoordeelt" on public.concepten;
create policy "studio beoordeelt" on public.concepten
  for update to authenticated
  using ((select public.is_studio_gebruiker()) and status = 'wacht')
  with check (status in ('goedgekeurd', 'afgewezen'));

-- Geen feedback op video's die online staan: die blijven zoals ze zijn.
grant insert (video_nr, versie, over, tijdstip_s, tekst) on public.feedback to authenticated;
drop policy if exists "studio schrijft" on public.feedback;
create policy "studio schrijft" on public.feedback
  for insert to authenticated
  with check (
    (select public.is_studio_gebruiker())
    and exists (select 1 from public.videos v where v.nr = video_nr and v.status <> 'online')
  );

-- Inplannen mag alleen voor een goedgekeurde video, met de versie die is goedgekeurd en minstens
-- 10 minuten in de toekomst. Een liggende video past alleen op YouTube.
grant insert (video_nr, versie, tijd, platforms, tiktok_modus, caption, youtube_titel) on public.inplanningen to authenticated;
grant update (status) on public.inplanningen to authenticated;
drop policy if exists "studio plant in" on public.inplanningen;
create policy "studio plant in" on public.inplanningen
  for insert to authenticated
  with check (
    (select public.is_studio_gebruiker())
    and status = 'nieuw'
    and tijd > now() + interval '10 minutes'
    and tijd < now() + interval '60 days'
    and exists (
      select 1 from public.videos v
      where v.nr = inplanningen.video_nr and v.status = 'goedgekeurd' and v.versie = inplanningen.versie
        and (v.formaat = 'staand' or inplanningen.platforms = array['youtube'])
    )
  );
-- Annuleren mag zolang hij nog niet geplaatst wordt.
drop policy if exists "studio annuleert" on public.inplanningen;
create policy "studio annuleert" on public.inplanningen
  for update to authenticated
  using ((select public.is_studio_gebruiker()) and status in ('nieuw', 'ingepland'))
  with check (status = 'annuleren');

grant insert (soort, nummer, titel, bestandsnaam, pad) on public.nummer_uploads to authenticated;
drop policy if exists "studio voegt nummer toe" on public.nummer_uploads;
create policy "studio voegt nummer toe" on public.nummer_uploads
  for insert to authenticated with check ((select public.is_studio_gebruiker()));

grant select (id, endpoint, apparaat, gemaakt), delete on public.push_abonnementen to authenticated;
grant insert (endpoint, p256dh, auth, apparaat) on public.push_abonnementen to authenticated;
drop policy if exists "eigen toestel lezen" on public.push_abonnementen;
create policy "eigen toestel lezen" on public.push_abonnementen
  for select to authenticated using (user_id = (select auth.uid()) and (select public.is_studio_gebruiker()));
drop policy if exists "eigen toestel aanmelden" on public.push_abonnementen;
create policy "eigen toestel aanmelden" on public.push_abonnementen
  for insert to authenticated with check (user_id = (select auth.uid()) and (select public.is_studio_gebruiker()));
drop policy if exists "eigen toestel afmelden" on public.push_abonnementen;
create policy "eigen toestel afmelden" on public.push_abonnementen
  for delete to authenticated using (user_id = (select auth.uid()));

-- Knoppen in de app die net iets meer mogen dan de regels hierboven ------------------
-- Voorrang: welke video's feedback de klusjesman als eerste oppakt.
create or replace function public.zet_voorrang(p_nr text, p_aan boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not (select public.is_studio_gebruiker()) then raise exception 'geen toegang'; end if;
  update public.videos set voorrang = case when p_aan then now() else null end
   where nr = p_nr and status <> 'online';
end;
$$;
-- "Staat al online": voor video's die je zelf al geplaatst hebt.
create or replace function public.markeer_online(p_nr text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not (select public.is_studio_gebruiker()) then raise exception 'geen toegang'; end if;
  if exists (select 1 from public.inplanningen where video_nr = p_nr and status in ('nieuw', 'bezig', 'ingepland', 'annuleren')) then
    raise exception 'deze video is ingepland';
  end if;
  update public.videos set status = 'online', voorrang = null, bijgewerkt = now() where nr = p_nr;
end;
$$;
-- "Probeer opnieuw": een klus waar de klusjesman mee stopte.
create or replace function public.probeer_opnieuw(p_id bigint)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not (select public.is_studio_gebruiker()) then raise exception 'geen toegang'; end if;
  update public.aanvragen set fout = null, voortgang = null, bijgewerkt = now() where id = p_id and fout is not null;
end;
$$;
revoke all on function public.zet_voorrang(text, boolean), public.markeer_online(text), public.probeer_opnieuw(bigint) from public, anon;
grant execute on function public.zet_voorrang(text, boolean), public.markeer_online(text), public.probeer_opnieuw(bigint) to authenticated;

-- "Video verwijderen": haalt de video uit de studio (feedback en inplanningen gaan mee) en zet hem klaar voor de laptop.
create or replace function public.verwijder_video(p_nr text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not (select public.is_studio_gebruiker()) then raise exception 'geen toegang'; end if;
  if exists (select 1 from public.inplanningen where video_nr = p_nr and status in ('nieuw', 'bezig', 'ingepland', 'annuleren')) then
    raise exception 'deze video is ingepland';
  end if;
  if exists (select 1 from public.feedback where video_nr = p_nr and status = 'bezig') then
    raise exception 'claude is met deze video bezig';
  end if;
  insert into public.verwijderd (nr, titel) select nr, titel from public.videos where nr = p_nr
    on conflict (nr) do update set titel = excluded.titel, gevraagd = now(), klaar = null;
  delete from public.videos where nr = p_nr;
end;
$$;
revoke all on function public.verwijder_video(text) from public, anon;
grant execute on function public.verwijder_video(text) to authenticated;

-- Live bijwerken in de app -------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['nummers', 'nummer_uploads', 'videos', 'aanvragen', 'concepten', 'feedback', 'inplanningen', 'stat_status'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- Opslag: privé bakken ------------------------------------------------------------
-- 52428800 = 50 MB, het hoogste dat het gratis abonnement toelaat.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('videos', 'videos', false, 52428800, array['video/mp4', 'image/jpeg', 'application/json']),
       ('audio', 'audio', false, 52428800, array['audio/*', 'application/octet-stream'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "studio bekijkt videos" on storage.objects;
create policy "studio bekijkt videos" on storage.objects
  for select to authenticated
  using (bucket_id = 'videos' and (select public.is_studio_gebruiker()));

-- Audio mag de app alleen neerzetten, in de map "nieuw". Ophalen en opruimen doet de bode.
drop policy if exists "studio uploadt audio" on storage.objects;
create policy "studio uploadt audio" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'audio' and (storage.foldername(name))[1] = 'nieuw' and (select public.is_studio_gebruiker()));
