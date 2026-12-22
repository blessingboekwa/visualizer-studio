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
2. **De muziek loopt via Buffer, niet via WoopSocial.** WoopSocial staat één gratis account per persoon toe, met twee sociale accounts; die zijn van Jij regelt 't. Een tweede gratis login kan ze allebei kosten. Buffer is gratis voor drie accounts, met inplannen, API en cijfers. Zo blijven de accounts van de twee studio's ook echt gescheiden. De bode post alleen op de accounts die in `BUFFER_ACCOUNTS` in `.env` staan. Koppel de muziekaccounts nooit in de WoopSocial van Jij regelt 't: die studio pakt het eerste TikTok-account dat ze vindt.
3. **Bekijkversie en master.** De masters zijn 60 tot 1400 MB; de gratis opslag van Supabase neemt hooguit 50 MB per bestand. De studio krijgt een verkleinde bekijkversie (staat erbij). Gepost wordt altijd de master van de laptop, en alleen als die precies de goedgekeurde versie is.
4. **Concept in plaats van script.** Het concept beschrijft de setting, het verschil met eerdere video's, het stuk muziek, de tekst in beeld en de caption. Goedkeuren is het akkoord om te bouwen en te renderen.
5. **Claude voert zelf niets uit.** Hij schrijft alleen in de map van die ene video en dat ene thema. De code rendert de stills, stuurt fouten en beelden terug naar Claude, en rendert daarna de hele video.
6. **Alleen korte video's automatisch** (8 tot 60 seconden, staand). Een heel nummer renderen blijft voorlopig iets voor een gewone Claude Code-sessie in `C:\Users\b.boekwa\visualizer`.
7. **Composio alleen voor het aantal volgers.** Buffer geeft dat niet. Weergaven en posten blijven via Buffer lopen. In hetzelfde Composio-account staan de accounts van Jij regelt 't: deze studio leest alleen de alias "muziek" en controleert de naam, de andere studio leest alleen accounts die "jijregelt..." heten.
8. **YouTube doet mee** naast TikTok en Instagram. Liggende video's kunnen alleen naar YouTube.
9. **Liedjes toevoegen kan op drie manieren:** in de app (tot 50 MB), via Hermes in Telegram (tot 20 MB) en via de map `visualizer\audio` (geen limiet). Er wordt altijd gevraagd of het een nieuw liedje is of een nieuwe versie van een bestaand nummer. Nieuwe video's gebruiken de nieuwste versie; bestaande video's houden de oude.

## Wat Claude doet (zonder accounts)

- [x] Kopie van de studio, zonder geheimen; eigen naam, poort en kleuren
- [x] Render-script voor de studio in het visualizer-project, met een recept per video (`video.json`)
- [x] Klusjesman: concept schrijven, video bouwen en renderen, feedback verwerken
- [x] Bode: bekijkversies, nummers uit `audio/`, opruimen van oude versies
- [x] Liedjes uploaden, als nieuw liedje of als nieuwe versie (app, Hermes, map)
- [x] Posten via Buffer: master uploaden, account controleren, YouTube (getest met een nagebootste Buffer)
- [x] Database in één bestand (`supabase/schema.sql`)
- [x] App: concept, nummerkeuze, liedjes, YouTube, voorbeeldweergave
- [x] Hermes-bestanden (nog niet actief)
- [x] Tests, en één echte proefklus met een nagebootste database: video 10 (Someone Misses You), van aanvraag tot versie 2 na feedback

## Wat Blessing doet

Zie `docs/installatie.md`. In het kort: gratis Buffer-account met de drie muziekaccounts, sleutel invoeren, app op het beginscherm.

## Pas na akkoord van Blessing

- [x] Openbare GitHub-repo `visualizer-studio` met GitHub Pages
- [x] Privé-repo `visualizer` als back-up van het project (zonder audio en video's)
- [x] Taak in Windows Taakplanner ("Visualizer studio - bode") en de instructies in Hermes
- [x] Twee Hermes-rapporten; ze blijven stil tot de muziekaccounts gekoppeld zijn
- [x] Muziekaccounts gekoppeld in Buffer en door Blessing bevestigd; cijfers van de oude video's komen binnen
- [x] Werkwijze en feiten per nummer op één plek, gebruikt door Hermes, de studio en Claude Code; Covenant toegevoegd
- [ ] Inloggen voor de volgers met `Volgers koppelen.cmd` (Blessing)
- [ ] De eerste echte post via Buffer (Blessing plant hem in de app in)
- [ ] Video 07 (Sneeuwbol) staat in de studio op Online, maar Buffer kent er geen post van: navragen
- [ ] Toegangsregels testen met `supabase/proef-toegang.sql` (Supabase vroeg om opnieuw in te loggen). Inloggen, lezen en meldingen aanzetten zijn met het echte account gelukt
