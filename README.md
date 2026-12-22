# Visualizer studio

Een kleine webapp (PWA) om korte muziekvideo's aan te vragen, te bekijken, goed te keuren en in te plannen, op de iPhone en op de laptop. De laptop bouwt en rendert de video's.

| Map | Inhoud |
| --- | --- |
| `app/` | de app: gewone HTML, CSS en JS, plus supabase-js (vast op versie 2.120.1) |
| `supabase/` | database-opzet en afscherming (`schema.sql`), toegang geven (`toegang.sql`) |
| `bode/` | scripts op de laptop (Node, zonder pakketten): video's maken, bijwerken, posten, cijfers, back-up |
| `hermes/` | bestanden voor de Telegram-assistent |
| `docs/` | installatie, overzicht en stappenplan |

Installatie: zie `docs/installatie.md`. Lokaal bekijken zonder Supabase: `node bode/test/nep-supabase.mjs` en open `http://localhost:8787/?demo`.

Geheimen staan alleen in `bode/.env` en komen nooit in deze repo.
