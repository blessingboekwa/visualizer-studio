# Installatie: Visualizer studio

Bij elke stap staat wie hem doet. Geheimen (wachtwoorden, geheime sleutels) deel je nooit in een chat en ze komen nooit in git. Reken voor jouw deel op ongeveer een half uur.

> **Stand op 22 december 2026.** Klaar: stap 1 tot en met 6 (eigen gratis organisatie "Muziekvisualizers", project `visualizer-studio`, database, account, sleutel, app online), de Windows-taak, de Hermes-instructies en de back-up. Nog te doen door Blessing: de app op de iPhone (7).

## 1. Supabase-project (jij)

1. Ga naar supabase.com en log in met hetzelfde account als van de Jij regelt 't studio. Gratis mag je twee projecten tegelijk hebben.
2. **New organization**: `Muziekvisualizers`, plan Free. Een eigen organisatie, want de gratis ruimte (1 GB) en het dataverkeer gelden per organisatie; zo kan de ene studio de andere niet vol laten lopen.
3. **New project** in die organisatie:
   - Name: `visualizer-studio`
   - Database password: laat Supabase er een maken. Je hebt het niet nodig; je kunt het later altijd opnieuw instellen.
   - Region: **Central EU (Frankfurt)**.
   - **Grant API access to new tables automatically**: uit. Het databasebestand regelt de toegang zelf.
4. Wacht een paar minuten tot het klaar is.

## 2. Database klaarzetten (jij plakt)

1. Links: **SQL Editor** > New query.
2. Plak de hele inhoud van `supabase/schema.sql` en klik **Run**. Vraagt Supabase of je het zeker weet omdat er "drop" in staat, bevestig dan: het bestand ruimt alleen zijn eigen regels op voor het ze opnieuw maakt.
3. Er moet "Success" staan. Staat er een fout, geef de tekst van die fout aan Claude.

## 3. Inloggen alleen voor jou (jij)

1. **Authentication** > **Sign In / Providers**: **Allow new users to sign up: uit** (opslaan). Zo kan niemand anders een account maken.
2. **Authentication** > **URL Configuration** > Site URL: `https://blessingboekwa.github.io/visualizer-studio/`
3. **Authentication** > **Users** > **Add user** > **Create new user**: jouw mailadres, een sterk nieuw wachtwoord uit je wachtwoordmanager, en **Auto Confirm User** aan.
4. **SQL Editor** > New query: plak `supabase/toegang.sql`, vervang `JOUW-MAILADRES` en klik Run. Onderaan staat precies één rij met jouw adres. Sla die ingevulde versie niet op.

## 4. Sleutels (jij geeft, Claude zet ze op hun plek)

**Project Settings** > **API Keys**:

- **Project URL** en **Publishable key** (begint met `sb_publishable_`) zijn openbaar bedoeld. Die mag je in de chat aan Claude geven.
- **Secret key** (begint met `sb_secret_`) is geheim. Vraag Claude om "het dingetje met de sterretjes"; dan komt hij in `bode/.env` zonder dat hij in de chat staat.

## 5. Je muziekaccounts (jij, op de laptop)

Hiermee plan je video's in vanaf je telefoon, waar je ook bent, en komen er cijfers binnen.

De muziek loopt via **Buffer** en niet via WoopSocial. WoopSocial staat één gratis account per persoon toe, en dat gebruikt de Jij regelt 't studio al. Buffer is gratis voor drie accounts (TikTok, Instagram en YouTube), met tot tien ingeplande posts per account (prijzen en voorwaarden gelezen op 22 december 2026).

1. Maak een gratis account op https://buffer.com/signup.
2. Log in dezelfde browser eerst in op de TikTok, Instagram en YouTube **van je muziek**. Buffer koppelt het account dat op dat moment is ingelogd, en dat kan ook dat van Jij regelt 't zijn.
3. Koppel ze op https://publish.buffer.com/settings/channels. Je Instagram moet een professioneel account zijn (bedrijf of creator). Omzetten is gratis en doe je in de Instagram-app.
4. Maak een API-sleutel op https://publish.buffer.com/settings/api, met alle rechten aan, en kopieer hem.
5. Dubbelklik op `C:\Users\b.boekwa\Apps\visualizer-studio\Muziekaccounts koppelen.cmd`. Plak de sleutel (je ziet alleen sterretjes) en controleer de namen. Typ `ja` als het je muziekaccounts zijn. De studio post daarna alleen op die accounts.

Goed om te weten: de laptop moet aanstaan als je een video inplant, want dan gaat het bestand naar Buffer. Op het moment van posten mag hij uit zijn. Een video zelf plaatsen kan altijd: tik daarna in de app op **Ik heb hem zelf al geplaatst**.

## 5b. Je volgers (jij, op de laptop)

Dubbelklik op `C:\Users\b.boekwa\Apps\visualizer-studio\Volgers koppelen.cmd`. Per app gaat de inlogpagina vanzelf open. Log in je browser eerst in met je **muziekaccount**; de studio controleert de naam en vraagt het opnieuw als het een ander account is. Daarna komt het aantal volgers vier keer per dag binnen via Composio (gratis). De sleutel daarvan staat al op de laptop.

## 6. Online zetten (Claude, na jouw akkoord)

1. Claude controleert of er geen geheimen in de repo staan.
2. Openbare repo `visualizer-studio` op GitHub; GitHub Pages zet de map `app/` online op `https://blessingboekwa.github.io/visualizer-studio/`.

## 7. Op je iPhone (jij)

1. Open `https://blessingboekwa.github.io/visualizer-studio/` in Safari.
2. Deel-knop > **Zet op beginscherm**.
3. Open de studio vanaf het beginscherm, log in en tik op **Meldingen aanzetten**.

## 8. Automatisch laten draaien (Claude, na jouw akkoord)

- **Windows-taak** die de bode start als je inlogt, en elke vijf minuten kijkt of hij nog draait.
- **Hermes**: weet daarna wat de Visualizer studio is, kan liedjes en aanvragen aannemen en stuurt een dag- en weekrapport.
- **Back-up**: één keer per dag gaat het visualizer-project naar een privé-repo op GitHub. Muziek en video's zitten daar niet in, die zijn te groot.

## Voor Claude: de opdrachten

Alles vanuit `C:\Users\b.boekwa\Apps\visualizer-studio`.

**Instellen (na stap 4).** Kopieer `bode/.env.voorbeeld` naar `bode/.env`. Zet de Project URL erin; de geheime sleutels gaan via de skill `sleutel-veilig-invoeren`. Zet de Project URL en Publishable key in `app/config.js`. Dan:

```
node bode/bode.mjs --push-sleutels     openbare sleutel in app/config.js zetten (pushSleutel)
node bode/bode.mjs --droog             laat zien wat er gaat gebeuren
node bode/bode.mjs                     zet de liedjes en de bestaande video's in de studio
node bode/bode.mjs --online 02,03      video's die al geplaatst zijn (vraag Blessing welke)
```

**Muziekaccounts (stap 5).** Blessing doet dit zelf met `Muziekaccounts koppelen.cmd` (`--koppel`): die zet `BUFFER_API_KEY` en `BUFFER_ACCOUNTS` in `bode/.env`. Controleren zonder de sleutel te zien:

```
node bode/bode.mjs --accounts          welke accounts gekoppeld zijn, en of de sleutel alles mag wat nodig is
node bode/bode.mjs --statistieken --vernieuw
```

De lopende bode merkt zelf dat `.env` veranderd is en begint binnen vijf minuten opnieuw. Er is één sleutel per gratis account; een nieuwe maken betekent de oude vervangen.

**Autostart (na akkoord).** Zelfde instellingen als de taak van de andere studio, in PowerShell:

```powershell
$a = New-ScheduledTaskAction -Execute "wscript.exe" -Argument '"C:\Users\b.boekwa\Apps\visualizer-studio\bode\start-bode.vbs"'
$t = @((New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"), (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)))
$s = New-ScheduledTaskSettingsSet -ExecutionTimeLimit 0 -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 5)
Register-ScheduledTask -TaskName "Visualizer studio - bode" -Action $a -Trigger $t -Settings $s
```

Na een wijziging in `bode/`: de lopende bode stoppen (alleen het proces van déze map) en de taak starten.

**Hermes (na akkoord).** `SOUL.md` nooit overschrijven: eerst een kopie, dan het stuk eronder zetten.

```bash
H="$LOCALAPPDATA/hermes"; cp "$H/SOUL.md" "$H/SOUL.md.voor-visualizer.bak"
printf '\n' >> "$H/SOUL.md"; cat hermes/SOUL-visualizer.md >> "$H/SOUL.md"
cp hermes/viz-rapport-avond.py hermes/viz-rapport-week.py "$H/scripts/"
hermes cron create "0 22 * * *" --no-agent --script viz-rapport-avond.py --deliver telegram --no-wrap-response --timezone Europe/Amsterdam --catch-up on --name viz-avondrapport
hermes cron create "10 11 * * 1" --no-agent --script viz-rapport-week.py --deliver telegram --no-wrap-response --timezone Europe/Amsterdam --catch-up on --name viz-weekrapport
```

De klussen start de bode zelf, elke minuut. Daar is geen Hermes-taak voor nodig. Een lopend gesprek met Hermes kent de nieuwe tekst pas na `/new`. De rapporten blijven stil zolang er geen muziekaccounts gekoppeld zijn (stap 5).

**Toegangsregels testen.** `supabase/proef-toegang.sql` speelt elke knop van de app na als Blessing, als vreemde en zonder inloggen, en draait daarna alles terug. Plakken in de SQL Editor en op Run klikken. De uitkomst staat in de foutmelding: `PROEF KLAAR goed=... fout=0` is goed. (Op 22 december 2026 geschreven maar nog niet uitgevoerd: Supabase vroeg om opnieuw in te loggen.)

**Back-up (na akkoord).** Privé-repo maken en als `origin` instellen in `C:\Users\b.boekwa\visualizer`; de bode doet de rest (`bode/backup.mjs`).

## Beveiliging in het kort

- De repo bevat alleen code: geen video's, muziek, mailadres of geheime sleutel.
- Alleen accounts in `studio_gebruikers` zien iets. Nieuwe accounts maken staat uit.
- De app kan aanvragen, goedkeuren, feedback geven, inplannen en een liedje uploaden. Een video die online staat, kan niemand via de app wijzigen.
- Video's en muziek staan in privé opslag; links verlopen na een uur. Een geüpload liedje wordt uit de opslag gehaald zodra het op je laptop staat.
- Gepost wordt alleen het bestand dat je hebt goedgekeurd, alleen op de accounts die je zelf hebt opgegeven.
- Claude kan tijdens een klus alleen het visualizer-project lezen en alleen schrijven in de map van die ene video.
