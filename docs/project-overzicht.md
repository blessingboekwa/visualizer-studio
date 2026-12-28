# Visualizer studio: overzicht voor Claude chat

Bijgewerkt: 22 december 2026. Zet dit bestand in het project in Claude chat en vervang het als de app verandert.

## Wat het is

Een kleine web-app (PWA) waarmee Blessing korte muziekvideo's (visualizers) voor TikTok, Instagram en YouTube aanvraagt, bekijkt, goedkeurt, van feedback voorziet en inplant. Op de iPhone en op de laptop: https://blessingboekwa.github.io/visualizer-studio/

Werkwijze: Blessing vraagt een video aan bij een liedje, Claude schrijft een concept, Blessing keurt het goed, de laptop bouwt en rendert de video, Blessing geeft feedback of keurt goed en plant hem in.

Het is afgeleid van de Jij regelt 't studio, maar staat er helemaal los van: eigen database, sleutels, accounts, poort en taken.

## Onderdelen

| Onderdeel | Waar | Wat |
| --- | --- | --- |
| App | `app/` (gewone HTML, CSS, JS) | De studio. Elke push naar `main` die `app/` raakt, zet hem online via GitHub Pages. |
| Database | Supabase (project visualizer-studio) | Alles staat in `supabase/schema.sql`. |
| Bode | `bode/bode.mjs`, elke minuut op de laptop | Zet video's en liedjes in de studio, pakt aanvragen, feedback en uploads op, stuurt meldingen, post, haalt cijfers op, ruimt op en start de klusjesman. |
| Klusjesman | `bode/klus.mjs` + `bode/maken.mjs` | Maakt concepten en video's en verwerkt feedback. Eén klus tegelijk. |
| Posten | `bode/posten.mjs` + `bode/buffer.mjs` | Zet ingeplande video's in Buffer, dat ze op tijd plaatst. |
| Videoproject | `C:\Users\b.boekwa\visualizer` | Muziek (`audio/`), scènes (`themes/`), recepten (`videos/`) en de renderer (`tools/studio_render.py`). Eigen CLAUDE.md. |
| Hermes | `hermes/` | Geeft overzichten en rapporten, neemt aanvragen en liedjes aan in Telegram. |

## Schermen in de app

- **Start:** *Wacht op jou*, *Feedback gegeven*, *Aangevraagd* (met voortgang), *Ingepland*, *Goedgekeurd*, *Online*.
- **Nieuwe video:** idee, liedje, soort (verhaal, sfeer, aankondiging, anders), gewenste datum, toelichting.
- **Concept:** idee, stuk van het nummer, wat je ziet, tekst in beeld, caption. Goedkeuren, aanpassen of afwijzen met reden.
- **Video:** afspelen, goedkeuren, feedback op een tijdstip of op de caption, voorrang, inplannen, "Ik heb hem zelf al geplaatst".
- **Liedjes:** de lijst, en een liedje uploaden (tot 50 MB) als nieuw liedje of als nieuwe versie van een bestaand liedje.
- **Cijfers:** 7 dagen, 30 dagen of alles; per platform, per dag, top video's, per soort.

## Goed om te weten

- **Bekijkversie en echt bestand.** De echte video's zijn 60 MB of meer; de studio laat een verkleinde versie zien. Gepost wordt vanaf het echte bestand van de laptop, en alleen als dat precies de goedgekeurde versie is. Is dat zwaarder dan 14 Mbit/s, dan maakt de bode er voor TikTok en Instagram eerst zelf een versie van ongeveer 13 van, omdat Buffer het anders nog eens samenperst.
- **Liedjes.** Toevoegen kan in de app (tot 50 MB), via Hermes in Telegram (tot 20 MB) of door een bestand in `visualizer\audio` te zetten (geen limiet). De video krijgt het geluid van dat bestand, dus liever wav of flac dan mp3. Een nieuwe versie wordt gebruikt voor nieuwe video's; bestaande video's houden de oude.
- **Wat iedereen weet, staat op één plek.** In het visualizer-project: `WERKWIJZE.md` (vaste regels voor elke video, captions, het plan
  voor een nieuw nummer), `nummers/<id>.md` (alles over één nummer: waar het over gaat, fases, eigen regels, teksten) en de releasedatum in
  `audio/nummers.json`. De klusjesman geeft dit bij elk concept, elke video en elke feedback mee aan Claude. Hermes leest het met `--weet` en
  zet er iets bij met `--onthoud` en `--over`; Claude Code leest het via `CLAUDE.md`. Is de releasedatum voorbij, dan zegt de caption
  vanzelf dat het nummer uit is. In de app is dit niet te zien of aan te passen.
- **Feedback is het akkoord.** Feedback op alleen tekst in beeld is in ongeveer een minuut klaar; feedback op het beeld vraagt een nieuwe render.
- **Alleen korte video's gaan automatisch** (8 tot 60 seconden). Een visualizer van een heel nummer maak je met Claude Code in `C:\Users\b.boekwa\visualizer`.
- **Inplannen kan overal.** De laptop moet dan wel aanstaan, want hij stuurt het bestand naar Buffer. Op het moment van posten mag hij uit zijn. TikTok en Instagram staan hooguit vijf hashtags toe.
- **Alleen de muziekaccounts.** De studio post alleen op de accounts die Blessing heeft bevestigd; de app noemt ze bij het inplannen. De Jij regelt 't-accounts zitten in een andere dienst.
- **Eén zware render tegelijk.** Is de andere studio bezig, dan wacht deze.
- Lukt een aanvraag twee keer niet, dan stopt hij en verschijnt de knop "Probeer opnieuw". Bij een bereikte Claude-limiet wacht hij een uur.

## Regels die blijven gelden

- Posten, inplannen of verwijderen op sociale accounts alleen met Blessings uitdrukkelijke akkoord per post.
- Geen geheimen (`bode/.env`, sleutels) tonen, kopiëren of in chat zetten.
- Geen reacties of DM's beantwoorden. Video's die online staan, blijven zoals ze zijn.
- Nooit pushen of mergen zonder akkoord.

## Werkwijze voor wijzigingen

- Tests: zie `CLAUDE.md`. Lokaal bekijken met een nagemaakte database: `node bode/test/nep-supabase.mjs` en open `http://localhost:8787` (wachtwoord `test`).
- Na elke app-wijziging het nummer in `app/sw.js` ophogen (nu `viz-studio-v3`).
- Database-wijzigingen: aanpassen in `supabase/schema.sql` én als losse `alter table` draaien in de SQL Editor.
