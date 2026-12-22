// De nummers waaruit Blessing kiest: audio/nummers.json, plus elk nieuw bestand in audio/.
// Een liedje toevoegen kan in de app, via Hermes (bode.mjs --audio) of door een bestand in audio/ te zetten.
import { copyFileSync, existsSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { geluidInfo, hashVan } from "./media.mjs";
import { klok, veiligeTitel } from "./studio.mjs";

const GELUID = /\.(wav|mp3|flac|m4a|aac|ogg|aiff?)$/i;
// Wat ffprobe als soort geeft -> de extensie. Telegram noemt alles .mp3, dus de naam zegt niet genoeg.
const SOORT = { wav: "wav", w64: "wav", mp3: "mp3", flac: "flac", ogg: "ogg", aac: "aac", aiff: "aiff", "mov,mp4,m4a,3gp,3g2,mj2": "m4a" };
export const naarId = (naam) => naam.replace(GELUID, "").normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");

export function leesLijst(project) {
  const map = join(project, "audio");
  try {
    return { map, lijst: { nummers: [], negeren: [], ...JSON.parse(readFileSync(join(map, "nummers.json"), "utf8")) } };
  } catch (err) {
    if (err.code !== "ENOENT") throw new Error(`audio/nummers.json is geen geldige JSON: ${err.message}`);
    return { map, lijst: { nummers: [], negeren: [] } };
  }
}

export function bewaarLijst(map, lijst) {
  const pad = join(map, "nummers.json");
  writeFileSync(`${pad}.deel`, `${JSON.stringify(lijst, null, 2)}\n`);
  renameSync(`${pad}.deel`, pad);
}
// De rij van dit nummer in de lijst. Een los bestand in audio/ heeft er nog geen: die komt er dan bij.
export function rijVan(lijst, n) {
  let rij = lijst.nummers.find((x) => x.id === n.id);
  if (!rij) lijst.nummers.push(rij = { id: n.id, titel: n.titel, bestand: n.bestand, eindkaart: n.eindkaart });
  return rij;
}

export function leesNummers(project) {
  const { map, lijst } = leesLijst(project);
  if (!existsSync(map)) return [];
  const uit = lijst.nummers.filter((n) => n.id && n.titel && n.bestand && existsSync(join(map, n.bestand)));
  const bekend = new Set([...lijst.nummers.flatMap((n) => [n.bestand, ...(n.oudere || [])]), ...lijst.negeren]);
  for (const naam of readdirSync(map).filter((n) => GELUID.test(n) && !bekend.has(n)).sort()) {
    const id = naarId(naam), titel = naam.replace(GELUID, "");
    if (id && !uit.some((n) => n.id === id)) uit.push({ id, titel, bestand: naam, eindkaart: titel });
  }
  return uit;
}
// Het gekozen nummer, anders het eerste.
export const kiesNummer = (nummers, id) => nummers.find((n) => n.id === id) || nummers[0] || null;
// Bij welk nummer hoort dit bestand? Ook een oudere versie telt.
export const nummerVan = (nummers, bestand) => nummers.find((n) => n.bestand === bestand || n.oudere?.includes(bestand)) || null;

// Zet een liedje in de lijst: soort "nieuw" (met titel) of "versie" (van nummerId). Overschrijft nooit een bestand:
// video's die er al zijn, blijven hun eigen versie gebruiken. Fouten met .uitleg zijn bedoeld om aan Blessing te laten zien.
export async function voegNummerToe({ project, bron, soort, titel = "", nummerId, vandaag = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" }) }) {
  const nee = (tekst) => { throw Object.assign(new Error(tekst), { uitleg: true }); };
  if (!existsSync(bron)) nee("Ik kan het bestand niet vinden. Stuur het nog een keer.");
  const info = await geluidInfo(bron).catch(() => null);
  if (!info?.geluid || info.beeld || !SOORT[info.soort]) nee("Dit is geen geluidsbestand dat ik kan gebruiken. Kies een wav, flac, mp3 of m4a.");
  if (!(info.duur >= 5)) nee("Dit bestand is korter dan 5 seconden. Is dit het goede bestand?");
  if (info.duur > 20 * 60) nee("Dit bestand is langer dan 20 minuten. Is dit het goede bestand?");
  const { map, lijst } = leesLijst(project);
  const nummers = leesNummers(project), ext = SOORT[info.soort], grootte = statSync(bron).size, hash = await hashVan(bron);
  // Staat precies dit bestand er al?
  let zelfde = null;
  for (const n of readdirSync(map).filter((x) => GELUID.test(x) && statSync(join(map, x)).size === grootte)) if (await hashVan(join(map, n)) === hash) zelfde = n;
  const zetNeer = (basis) => {
    let naam = `${basis}.${ext}`;
    for (let i = 2; existsSync(join(map, naam)); i++) naam = `${basis} (${i}).${ext}`;
    const deel = join(map, `${naam}.deel`);
    try { copyFileSync(bron, deel); renameSync(deel, join(map, naam)); } finally { rmSync(deel, { force: true }); }
    return naam;
  };
  const tip = ["mp3", "m4a", "aac", "ogg"].includes(ext) ? ` Dit is een ${ext}; met een wav of flac klinken je video's beter.` : "";

  if (soort === "versie") {
    const n = nummers.find((x) => x.id === nummerId);
    if (!n) nee(`Ik ken geen nummer "${nummerId || ""}". Kies er een uit de lijst: ${nummers.map((x) => x.id).join(", ") || "die is nog leeg"}.`);
    if (zelfde === n.bestand) nee(`Dit is precies het bestand dat "${n.titel}" al gebruikt. Er is niets veranderd.`);
    // Een los bestand dat zelf in de map is gezet mag bij een nummer gaan horen; een bestand van een ander nummer niet.
    const anders = zelfde && lijst.nummers.find((x) => x.id !== n.id && (x.bestand === zelfde || x.oudere?.includes(zelfde)));
    if (anders) nee(`Dit bestand hoort al bij "${anders.titel}".`);
    const vorige = await geluidInfo(join(map, n.bestand)).catch(() => null);
    const naam = zelfde || zetNeer(`${veiligeTitel(n.titel)} - versie ${vandaag}`);
    const rij = rijVan(lijst, n);
    rij.oudere = [n.bestand, ...(rij.oudere || []).filter((x) => x !== naam)];
    rij.bestand = naam;
    bewaarLijst(map, lijst);
    const scheelt = vorige ? Math.round(info.duur - vorige.duur) : 0;
    return { id: n.id, titel: n.titel, bestand: naam, antwoord: `Nieuwe video's bij "${n.titel}" gebruiken nu deze versie (${klok(Math.floor(info.duur))}). Video's die al klaar zijn houden de oude.${scheelt ? ` Let op: hij is ${Math.abs(scheelt)} ${Math.abs(scheelt) === 1 ? "seconde" : "seconden"} ${scheelt > 0 ? "langer" : "korter"} dan de vorige.` : ""}${tip}` };
  }

  titel = titel.replace(/\s+/g, " ").trim();
  if (!titel || titel.length > 80) nee("Geef het liedje een titel van hooguit 80 tekens.");
  if (zelfde) nee(`Dit bestand staat er al, bij "${nummerVan(nummers, zelfde)?.titel || zelfde}".`);
  if (nummers.some((n) => n.titel.toLowerCase() === titel.toLowerCase())) nee(`Er is al een nummer dat "${titel}" heet. Is dit een andere versie daarvan, kies dan "nieuwe versie".`);
  const basis = naarId(titel) || "nummer";
  let id = basis;
  for (let i = 2; nummers.some((n) => n.id === id) || lijst.nummers.some((n) => n.id === id); i++) id = `${basis}-${i}`;
  const bestand = zetNeer(veiligeTitel(titel));
  lijst.nummers.push({ id, titel, bestand, eindkaart: titel });
  bewaarLijst(map, lijst);
  return { id, titel, bestand, antwoord: `"${titel}" staat in de lijst (${klok(Math.floor(info.duur))}). Je kunt er meteen een video bij aanvragen.${tip}` };
}
