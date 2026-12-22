# Stappenplan: Visualizer studio

Opgesteld op 22 december 2026. Dit bestand is ook de overdracht: een andere chat kan hiermee verder. Vink af wat klaar is.

## Wat het wordt

Hetzelfde als de Jij regelt 't studio, maar dan voor de muziekvisualizers:
idee aanvragen, Claude schrijft een concept, Blessing keurt goed, de laptop bouwt en rendert de video, Blessing geeft feedback of keurt goed, en plant hem in. Met meldingen op de iPhone, statistieken en Hermes in Telegram.

| Onderdeel | Waar |
| --- | --- |
| Studio-app, bode, klusjesman, SQL, Hermes-bestanden | `C:\Users\b.boekwa\Apps\visualizer-studio` (deze map) |
| Visualizer-project (thema's, audio, renders) | `C:\Users\b.boekwa\visualizer` |
| Voorbeeld waar dit van is afgeleid | `C:\Users\b.boekwa\Apps\jijregelt-studio` (**niet aanpassen**, die draait live) |

## Vaste besluiten

1. **Los van de andere studio.** Eigen database, eigen `.env`, eigen poort (47832), eigen taak in Taakplanner en eigen Hermes-taken (`viz-...`). Zo kan het een het ander niet stukmaken.
2. **Eigen WoopSocial-login voor de muziekaccounts.** De Jij regelt 't-studio pakt het eerste TikTok-account dat hij in WoopSocial vindt. Komen de muziekaccounts in dezelfde login, dan kan een video op het verkeerde account komen en lopen de cijfers door elkaar. Deze studio controleert daarnaast de gebruikersnaam (`WOOP_ACCOUNTS` in `.env`) en post anders niet.
3. **Bekijkversie en master.** De masters zijn 60 tot 1400 MB; de gratis opslag van Supabase neemt hooguit 50 MB per bestand. De studio krijgt een verkleinde bekijkversie (staat erbij). Gepost wordt altijd de master van de laptop, en alleen als die precies de goedgekeurde versie is.
4. **Concept in plaats van script.** Het concept beschrijft de setting, het verschil met eerdere video's, het stuk muziek, de tekst in beeld en de caption. Goedkeuren is het akkoord om te bouwen en te renderen.
5. **Claude voert zelf niets uit.** Hij schrijft alleen in de map van die ene video en dat ene thema. De code rendert de stills, stuurt fouten en beelden terug naar Claude, en rendert daarna de hele video.
6. **Alleen korte video's automatisch** (8 tot 60 seconden, staand). Een heel nummer renderen blijft voorlopig iets voor een gewone Claude Code-sessie in `C:\Users\b.boekwa\visualizer`.
7. **Geen Composio.** Dat hangt aan de Jij regelt 't-accounts. Cijfers komen via WoopSocial, ongeveer één keer per dag.
8. **YouTube doet mee** naast TikTok en Instagram. Liggende video's kunnen alleen naar YouTube.
9. **Liedjes toevoegen kan op drie manieren:** in de app (tot 50 MB), via Hermes in Telegram (tot 20 MB) en via de map `visualizer\audio` (geen limiet). Er wordt altijd gevraagd of het een nieuw liedje is of een nieuwe versie van een bestaand nummer. Nieuwe video's gebruiken de nieuwste versie; bestaande video's houden de oude.

## Wat Claude doet (zonder accounts)

- [x] Kopie van de studio, zonder geheimen; eigen naam, poort en kleuren
- [x] Render-script voor de studio in het visualizer-project, met een recept per video (`video.json`)
- [x] Klusjesman: concept schrijven, video bouwen en renderen, feedback verwerken
- [x] Bode: bekijkversies, nummers uit `audio/`, opruimen van oude versies
- [x] Liedjes uploaden, als nieuw liedje of als nieuwe versie (app, Hermes, map)
- [x] Posten: master uploaden, account controleren, YouTube
- [x] Database in één bestand (`supabase/schema.sql`)
- [x] App: concept, nummerkeuze, liedjes, YouTube, voorbeeldweergave
- [x] Hermes-bestanden (nog niet actief)
- [x] Tests, en één echte proefklus met een nagebootste database: video 10 (Someone Misses You), van aanvraag tot versie 2 na feedback

## Wat Blessing doet

Zie `docs/installatie.md`. In het kort: Supabase-project, WoopSocial-login met de muziekaccounts, sleutels invoeren, app op het beginscherm.

## Pas na akkoord van Blessing

- [ ] Openbare GitHub-repo `visualizer-studio` met GitHub Pages
- [ ] Privé-repo `visualizer` als back-up van het project (zonder audio en video's)
- [ ] Taak in Windows Taakplanner en de Hermes-taken aanzetten
