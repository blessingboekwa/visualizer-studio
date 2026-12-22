// De opdrachten aan Claude, op één plek. klus.mjs en maken.mjs vullen ze in.
import { SOORTEN, klok } from "./studio.mjs";

const SOORT_UITLEG = {
  verhaal: "een klein verhaal of gevoel met tekst in beeld die mensen aan iemand willen doorsturen",
  sfeer: "vooral beeld en muziek, met weinig tekst",
  aankondiging: "iets nieuws laten weten (nieuw nummer, visualizer staat online)",
  anders: "vrij",
};

// Regels die voor elk idee en elk beeld gelden. Komen van Blessings eerdere reacties.
const HUISREGELS = `- Elke video krijgt een duidelijk andere plek, camera en look dan alle eerdere video's. Twijfel je of het te veel op een eerdere lijkt, kies dan iets anders.
- Eén simpel gevoel per video. Alles in beeld dient dat gevoel.
- Sneeuw, regen, bladeren en stof bewegen met gewone tijd, rustig en natuurlijk. Nooit op de beat en nooit omhoog dwarrelen. De muziek hoor je terug in licht, gloed, lampjes en in gebeurtenissen op een aanslag.
- Eigen GLSL-stijl (raymarching): zachte vormen, echte materialen, licht en schaduw, scherptediepte. Mensen en dieren alleen als eenvoudige houten poppetjes of silhouetten.
- Geen bestaande merken, logo's, personages of bekende personen. Geen artiestennaam in beeld.
- Veilige zones (1080 x 1920): niets belangrijks in de bovenste 9%, de onderste 20%, of rechts (x > 85%) onder y = 1000 px. De tekst staat boven (ongeveer 12 tot 30% van de hoogte): houd het beeld daar rustig. De eindkaart staat op ongeveer 72%.`;

export function conceptPrompt({ aanvraag, nr, nummer, muziek, overzicht, lopend, afwijzing, plaatjes, vandaag }) {
  return `Je bedenkt één nieuwe muziekvideo (visualizer) voor TikTok, Instagram Reels en YouTube Shorts bij het nummer "${nummer.titel}". Je werkt zonder dat iemand meekijkt: vraag niets, maar lever het resultaat. Vandaag is ${vandaag}. Je maakt nu alleen het concept; pas na akkoord wordt de video gebouwd.

De aanvraag van Blessing:
- Onderwerp of idee: ${aanvraag.onderwerp}
- Soort: ${aanvraag.soort} (${SOORT_UITLEG[aanvraag.soort] || "vrij"})
- Gewenste postdatum: ${aanvraag.postdatum || "geen"}
- Toelichting: ${aanvraag.toelichting || "geen"}
${afwijzing ? `
Dit is een NIEUWE VERSIE. Blessing heeft het vorige concept afgewezen.
Het vorige concept:
${afwijzing.tekst}

De reden: ${afwijzing.reden || "geen reden gegeven; kom met een duidelijk ander idee"}
Verwerk die reden volledig.
` : ""}
${plaatjes.length ? `Bekijk eerst hoe de eerdere video's eruitzien (Read): ${plaatjes.join(", ")}\n` : ""}Lees de alinea's "Studio", "Snelheidsregels voor shaders" en "Voorkeuren" in CLAUDE.md. De thema's in themes/ laten zien wat technisch kan.

Alle eerdere video's:
${overzicht}
${lopend ? `\nConcepten die al lopen (niet nog een keer bedenken): ${lopend}\n` : ""}
Het nummer. ${nummer.let_op || ""}
${muziek}

Regels voor de video:
${HUISREGELS}
- Lengte: meestal 12 tot 25 seconden, nooit langer dan 60. Alles is één doorlopende scène in één omgeving (hooguit één overgang).
- Kies het stuk van het nummer met zorg: begin op een duidelijke aanslag of op 0:00, en eindig in een rustpunt of aan het eind van een maat. Liefst een stuk dat nog niet gebruikt is. Zet een gebeurtenis op een echte aanslag uit de lijst.
- Frame 0 is het omslagbeeld: de eerste tekst staat er meteen volledig in en het beeld is direct mooi en duidelijk.
- Tekst in beeld is Engels, in gewone spreektaal. Hele zinnen blijven bij elkaar. Hooguit 4 korte regels van ongeveer 22 tekens, 2 tot 4 seconden per tekst (nooit langer dan 6). Geen lange stukken zonder tekst, behalve bij de soort sfeer.
- De sterkste zin is er een die je aan iemand wilt doorsturen. Geen "link in bio", geen "out now" (behalve bij een aankondiging).
- Beloof of beweer niets wat je niet zeker weet (geen cijfers, geen datums, geen "nummer 1").
- Het moet te bouwen zijn als één shader die op een laptopkaart (NVIDIA T550) snel genoeg rendert: één duidelijk onderwerp, een beperkte omgeving, geen menigte.
- Caption in het Engels: eerste regel is de haak, dan hooguit 2 korte zinnen, dan 3 tot 5 hashtags. Hooguit één emoji.

Antwoord met ALLEEN dit JSON-object, zonder uitleg ervoor of erna. Wat Blessing leest (setting, anders, waarom, tijdlijn, opmerking) schrijf je in gewoon Nederlands, zonder vaktaal en in de je-vorm. Tijden in tijdlijn en teksten tellen vanaf het begin van de video.
{
  "titel": "korte Engelse titel",
  "map": "${nr}-korte-naam (kleine letters en koppeltekens)",
  "soort": "${SOORTEN.join(" | ")}",
  "formaat": "staand",
  "setting": "twee of drie zinnen: waar zijn we, wat zie je, welk gevoel",
  "anders": "één zin: waarin verschilt dit van alle eerdere video's",
  "van": 51.1,
  "tot": 71.4,
  "waarom": "één zin: waarom dit stuk van het nummer",
  "fade_uit": 0.5,
  "tijdlijn": [ { "van": 0, "tot": 4.2, "beeld": "wat je ziet en wat de camera doet" } ],
  "teksten": [ { "tekst": "eerste regel\\ntweede regel", "van": 0, "tot": 3.8, "plek": "boven" }, { "tekst": "...", "van": 3.8, "tot": null, "plek": "boven" } ],
  "eindkaart": "${nummer.eindkaart || nummer.titel}",
  "eindkaart_s": 3,
  "caption": "volledige caption met regeleinden",
  "youtube_titel": "Engelse titel voor YouTube, hooguit 70 tekens, met de naam van het nummer",
  "basis": "naam van een bestaand thema om op voort te bouwen, of leeg",
  "opmerking": "korte toelichting voor Blessing, of leeg"
}
"tot": null betekent: tot het einde. "formaat" is staand, behalve als Blessing om liggend (YouTube) vraagt.`;
}

const TECHNIEK = (map) => `Zo werkt het:
- Je schrijft themes/${map}/theme.py en themes/${map}/scene.frag (losse extra .frag-bestanden mogen niet; een eigen nabewerking mag als post.frag met nabewerking = "post.frag").
- Je kunt zelf niets uitvoeren. Na jou controleert een script de bestanden, compileert het de shader, meet het de snelheid en maakt het losse beelden. Je krijgt de fout of de beelden terug en verbetert dan.
- theme.py mag alleen numpy, math en vizcore.basis gebruiken (StudioThema, ease, piek, golf, klap_bij). De klasse heet Theme en map = "${map}".
- scene.frag begint met "#version 330" en schrijft vec4(kleur, afstand). Alle vaste uniforms staan bovenin vizcore/basis.py. Declareer alleen wat je gebruikt; eigen waarden geef je terug uit tijdlijn().
- De tekst in beeld en de eindkaart zet het script er later zelf op: teken GEEN letters in de shader.
- Snelheid op deze laptopkaart: streef naar minder dan 0,4 s per beeld (hooguit 1,5 s). Dus: hooguit ongeveer 110 stappen in de hoofdstraal en 24 in een schaduw, elk zwaar onderdeel in map() achter een ruime begrenzing, ruis uit uNoise, fijne ruis alleen dicht bij het oppervlak.
- Bekende fouten: een lamp die zijn eigen licht blokkeert geeft ringen (laat hem weg uit de schaduwberekening); een te krappe begrenzing laat stukken verdwijnen; uNoise sterk uitvergroten geeft trapjes; sterk vervormde vormen hebben een kleinere stap nodig (d*0.6 tot 0.85); vermijd deling door nul en pow() van een negatief getal.`;

export function bouwPrompt({ concept, map, aangepast, nummer, halfWerk, plaatjes, fps }) {
  return `Je bouwt de scène voor een muziekvideo bij "${nummer.titel}". Je werkt zonder dat iemand meekijkt: vraag niets. Blessing heeft dit concept goedgekeurd; dat is het akkoord waar CLAUDE.md om vraagt. Wacht dus nergens op.

Lees eerst:
- CLAUDE.md, vooral "Studio", "Snelheidsregels voor shaders" en "Voorkeuren".
- vizcore/basis.py (de basis waarop je bouwt) en themes/studio-voorbeeld/theme.py en scene.frag (de opzet; neem niet het beeld over).
- Voor techniek die je nodig hebt (materialen, licht, glas, deeltjes): themes/sneeuwbol/globe.frag, themes/cozy-kerst/scene.frag, themes/musicbox/box.frag. Zoek gericht met Grep, lees niet alles.
${concept.basis ? `- Het concept bouwt voort op themes/${concept.basis}/. Neem over wat je nodig hebt; verander dat thema zelf nooit.\n` : ""}${plaatjes.length ? `- Beelden uit de eerdere video's (Read): ${plaatjes.join(", ")}. Dat is het niveau dat we willen, en je video moet er duidelijk anders uitzien.\n` : ""}
Het goedgekeurde concept:
${JSON.stringify({ titel: concept.titel, soort: concept.soort, formaat: concept.formaat, setting: concept.setting, anders: concept.anders, stuk: `${klok(concept.van)} tot ${klok(concept.tot)}`, tijdlijn: concept.tijdlijn, opmerking: concept.opmerking }, null, 2)}
${aangepast ? `
LET OP: Blessing heeft de tekst van het concept zelf aangepast. Deze versie gaat voor op alles hierboven:
${aangepast}
` : ""}
Nummer, stuk en teksten staan al in videos/${map}/video.json (${fps} beelden per seconde). Je mag daar alleen tijden tot een halve seconde verschuiven, zodat tekst of beeld precies op een aanslag valt, en "poster_s" kiezen (het mooiste moment als omslag).
${halfWerk ? `\nEr staat al werk van een eerdere poging in themes/${map}/. Bekijk dat eerst en ga daar verder.\n` : ""}
${TECHNIEK(map)}

Waar we op letten:
${HUISREGELS}
- Diepte: iets dichtbij, het onderwerp, en een achtergrond. Warm en koud licht tegenover elkaar. Niet te donker: het onderwerp is meteen te zien op een telefoon.
- De camera beweegt altijd rustig en vloeiend (ease, golf). Er gebeurt iets op de momenten uit de tijdlijn; gebruik klap_bij() voor de exacte aanslag.
- Begin mooi (frame 0 is de omslag) en eindig met een beeld dat blijft hangen, met ruimte voor de eindkaart.

Schrijf alleen in themes/${map}/ en videos/${map}/video.json. Antwoord aan het eind met één korte zin over wat je gebouwd hebt.`;
}

export function foutPrompt(fout, map) {
  return `Het script geeft een fout. Herstel de oorzaak in themes/${map}/ (of videos/${map}/video.json als het daarover gaat) en antwoord daarna met één korte zin. Haal geen onderdelen uit het concept weg als het ook netjes kan.

${fout}`;
}

export function kijkPrompt({ map, overzicht, beelden, meting, laatste, feedback }) {
  return `De scène werkt: ${String(meting.s_per_beeld).replace(".", ",")} s per beeld, ongeveer ${Math.max(1, Math.round(meting.minuten))} minuten renderen. Bekijk nu het resultaat (Read):
- overzicht met de tijd per beeld: ${overzicht} (de dunne rode lijnen zijn de veilige zones, die komen niet in de video)
- losse beelden op ware grootte, open er minstens drie:
${beelden.map((b) => `  - ${b}`).join("\n")}
${feedback ? `\nDit vroeg Blessing. Controleer dat het echt gebeurd is en maak het nooit ongedaan:\n${feedback}\n` : ""}
Kijk streng, alsof je Blessing bent die het op een telefoon ziet:
- Herken je meteen wat het is, en is het mooi genoeg om te delen? Klopt het met het concept?
- Fouten in het beeld: zwevende of ontbrekende stukken, strepen of ringen in schaduw, vlakke of plasticachtige vormen, harde randen, ruis, blokken, een leeg of te donker beeld.
- Staat het onderwerp goed: niet achter de tekst, niet onder de eindkaart, niet in de rode zones?
- Is er genoeg verschil tussen de beelden (camera, licht, gebeurtenis), en ziet frame 0 er goed uit als omslag?

Zie je iets wat beter moet, verander het dan nu in themes/${map}/ en antwoord met {"goed": false, "wat": "wat je veranderd hebt"}. Je krijgt daarna nieuwe beelden. Is het goed, verander dan niets en antwoord met {"goed": true}.${laatste ? " Dit is de laatste ronde: verander alleen iets wat echt fout is." : ""}`;
}

export function feedbackPrompt({ video, map, lijst, eerder, beelden, recept, nummer }) {
  const items = lijst.map((f) => `- id ${f.id}, over ${f.over === "caption" ? "de caption" : "de video"}${f.tijdstip_s != null ? ` bij ${String(f.tijdstip_s).replace(".", ",")} s` : ""}: ${f.tekst}`).join("\n");
  return `Je verwerkt feedback van Blessing op video ${video.nr} "${video.titel}" (muziekvideo bij "${nummer?.titel || "een eigen nummer"}"). Je werkt zonder dat iemand meekijkt: vraag niets, voer uit. De feedback IS het akkoord.
${map ? `
De video bestaat uit:
- videos/${map}/video.json: het stuk van het nummer, de teksten in beeld, de eindkaart en het omslagmoment (poster_s).
- themes/${map}/theme.py en scene.frag: camera, licht en scène (basis: vizcore/basis.py).
Gaat de feedback alleen over tekst in beeld (woorden, tijd, plek, eindkaart), verander dan alleen video.json: dat is in een minuut klaar, zonder nieuwe 3D-render.

Bekijk eerst (Read) wat er te zien was op de momenten van de feedback:
${beelden.map((b) => `- ${b}`).join("\n") || "- geen beelden"}

video.json is nu:
${JSON.stringify(recept, null, 2)}
Uitleg: van/tot = het stuk van het nummer in seconden; in teksten tellen van/tot vanaf het begin van de video, "\\n" is een nieuwe regel, plek is boven, midden of onder, tot: null is tot het einde. Een tekst staat 1,2 tot 6 seconden in beeld en twee teksten staan nooit tegelijk op dezelfde plek. Begint de video op 0:00, dan geen fade_in.${nummer && nummer.bestand !== recept.nummer ? `
"nummer" is een oudere versie van het liedje. De nieuwste is "${nummer.bestand}". Gebruik die alleen als Blessing daarom vraagt; laat van en tot dan gelijk.` : ""}

${TECHNIEK(map)}
` : `
Deze video is van vóór de studio. Je kunt alleen de caption en de YouTube-titel aanpassen. Gaat de feedback over het beeld, het geluid of de tekst in beeld, zet dan gedaan op false met als antwoord: "Deze video is van vóór de studio, dus ik kan het beeld niet aanpassen. Vraag een nieuwe video aan met dit als wens."
`}
Huisregels:
${HUISREGELS}
Vraagt Blessing iets dat tegen een huisregel ingaat, dan gaat die wens voor bij deze video.

De huidige caption:
${video.caption || "(leeg)"}
De huidige YouTube-titel: ${video.youtube_titel || "(leeg)"}
${eerder.length ? `
Eerdere feedback op deze video en wat jij toen antwoordde. Zegt Blessing nu "akkoord", "ja" of "doe het", dan gaat dat over jouw voorstel hieronder: voer dat uit.
${eerder.map((f) => `- "${f.tekst}" (${f.status === "klaar" ? "gedaan" : "niet gedaan"}), jouw antwoord: ${(f.antwoord || "").slice(0, 600)}`).join("\n")}
` : ""}
De nieuwe feedback:
${items}

- Is iets niet helemaal duidelijk, kies dan de meest logische uitleg en voer die uit. Verander niets waar Blessing niet om vroeg.
- Kan iets echt niet, zet dan gedaan op false en zeg in één zin waarom, en wat wel kan.${map ? `
- Schrijf alleen in themes/${map}/ en videos/${map}/video.json. Renderen doet het script na jou; noem dat niet.` : ""}

Antwoord met ALLEEN dit JSON-object. "antwoord" is hooguit twee korte zinnen in de je-vorm, gewoon Nederlands zonder vaktaal: wat je gedaan hebt.
{
  "feedback": [ { "id": 0, "gedaan": true, "antwoord": "..." } ],
  "caption": "nieuwe caption als de feedback daarom vroeg, anders leeg",
  "youtube_titel": "nieuwe YouTube-titel als de feedback daarom vroeg, anders leeg"
}`;
}
