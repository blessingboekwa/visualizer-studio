# Visualizer studio

App, bode en klusjesman voor Blessings muziekvisualizers. Lees eerst `docs/project-overzicht.md`. Het videoproject zelf staat in `C:\Users\b.boekwa\visualizer` (eigen CLAUDE.md).

## Regels

- **Nooit** iets posten, inplannen, verwijderen of wijzigen op sociale accounts zonder Blessings uitdrukkelijke akkoord voor die post.
- **Nooit** `bode/.env` openen of tonen. Lees hooguit de namen (`grep -oE '^[A-Z_]+=' bode/.env`). Geheime sleutels gaan via de skill `sleutel-veilig-invoeren`.
- Niet pushen, mergen of online zetten zonder akkoord.
- `C:\Users\b.boekwa\Apps\jijregelt-studio` is een andere, live studio: niet aanpassen, niet stoppen. Deze studio gebruikt poort 47832, die andere 47831.
- Antwoord Blessing in het Nederlands, kort en zonder vaktaal. Eén akkoord is genoeg; feedback in de studio is dat akkoord.

## Hoe het in elkaar zit

- Geen pakketten: gewone Node (22 of nieuwer) en gewone JS in de browser. supabase-js staat vast in `app/vendor/`.
- `bode/bode.mjs` is de lus; het werk zit in `bijwerken` (video's, liedjes, meldingen), `posten`, `statistieken`, `opslag` (opruimen), `backup`, `nummers` en `media`.
- `bode/klus.mjs` kiest één klus, `bode/maken.mjs` voert hem uit, `bode/prompts.mjs` heeft alle opdrachten aan Claude. Claude voert zelf niets uit en schrijft alleen in de map van die ene video.
- Kolommen en statussen staan op drie plekken gelijk: `supabase/schema.sql`, `bode/` en `app/app.js`. De nagemaakte database in de tests leest `schema.sql`, dus een tikfout valt daar op.
- Tekst uit de database of van Claude komt in de app alleen via `el(...)` in beeld (nooit `innerHTML`).

## Tests

```
node --test bode/bode.test.mjs bode/posten.test.mjs bode/backup.test.mjs bode/klus.test.mjs bode/verwijderen.test.mjs
```

Duurt ongeveer een minuut, zonder internet, zonder echte Claude en zonder echte render. De app met een nagemaakte database: `node bode/test/nep-supabase.mjs` en open `http://localhost:8787` (elk mailadres, wachtwoord `test`). Alleen de vormgeving: voeg `?demo` toe aan het adres.
