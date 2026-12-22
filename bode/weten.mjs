// Wat de studio moet weten, op één plek in het visualizer-project. Hermes, de klusjesman en Claude Code lezen dezelfde bestanden:
//   WERKWIJZE.md         voor elke video: vaste regels, captions, het plan voor een nieuw nummer
//   nummers/<id>.md      per nummer: waar het over gaat, gegevens, fases, eigen regels, teksten
//   audio/nummers.json   de lijst met nummers, met de releasedatum (uit)
// Onderaan elk md-bestand staat de lijst "Onthouden". Daar zet Hermes iets bij met --onthoud; de rest past Blessing of Claude Code aan.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { bewaarLijst, leesLijst, leesNummers, rijVan } from "./nummers.mjs";

const HOOGUIT = 40; // regels per lijst: het gaat bij elke video mee naar Claude
const KOP = "## Onthouden", OVER = "## Waar het over gaat";
const nee = (tekst) => { throw Object.assign(new Error(tekst), { uitleg: true }); }; // .uitleg: mag Blessing zo lezen
export const vandaagNL = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
const datum = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("nl-NL", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });
const padVan = (project, id = "") => (id ? join(project, "nummers", `${id}.md`) : join(project, "WERKWIJZE.md"));
const lees = (pad) => (existsSync(pad) ? readFileSync(pad, "utf8").replace(/\r\n/g, "\n").trim() : "");

// Splitst op de kop "Onthouden". Wat er met de hand omheen of over meer regels is geschreven, blijft bewaard.
function splits(tekst) {
  const kop = tekst.match(/^## Onthouden[ \t]*$/m);
  if (!kop) return { voor: tekst, inleiding: "", lijst: [], na: "" };
  const rest = tekst.slice(kop.index + kop[0].length), eind = rest.search(/^## /m), lijst = [], inleiding = [];
  for (const r of (eind < 0 ? rest : rest.slice(0, eind)).split("\n").map((x) => x.trim()).filter(Boolean)) {
    if (r.startsWith("- ")) lijst.push(r.slice(2).trim()); else if (lijst.length) lijst[lijst.length - 1] += ` ${r}`; else inleiding.push(r);
  }
  return { voor: tekst.slice(0, kop.index).trimEnd(), inleiding: inleiding.join("\n"), lijst, na: eind < 0 ? "" : rest.slice(eind).trim() };
}
const plak = ({ voor, inleiding, lijst, na }, teken = () => "-") => [voor, lijst.length || inleiding ? KOP : "", inleiding, lijst.map((r, i) => `${teken(i)} ${r}`).join("\n"), na].filter(Boolean).join("\n\n");
function bewaar(pad, delen) {
  mkdirSync(dirname(pad), { recursive: true });
  writeFileSync(`${pad}.deel`, `${plak(delen)}\n`);
  renameSync(`${pad}.deel`, pad);
}
const genummerd = (tekst) => plak(splits(tekst), (i) => `${i + 1}.`);

// ---------- lezen ----------
// Is het nummer uit op deze dag? "uit", "komt" of "onbekend".
export const fase = (n, dag = vandaagNL()) => (!n.uit ? "onbekend" : n.uit <= dag ? "uit" : "komt");
export function faseTekst(n, dag) {
  const f = fase(n, dag);
  return f === "uit" ? `uit sinds ${datum(n.uit)}` : f === "komt" ? `komt uit op ${datum(n.uit)}` : "releasedatum niet bekend";
}
export const leesWerkwijze = (project) => lees(padVan(project));
// Wat de avondanalyse uit de cijfers leerde (leren.mjs schrijft dit elke avond opnieuw).
export const leesLessen = (project) => lees(join(project, "LESSEN.md"));
export const overNummer = (project, n, dag) => `${n.titel} (${n.id}): ${faseTekst(n, dag)}\n\n${lees(padVan(project, n.id)).replace(/^# .*\n+/, "") || "Er is nog niets over dit nummer vastgelegd."}`;

// Voor Hermes. Met een nummer: alles over dat nummer. Zonder: alle nummers kort, en de werkwijze.
export function watWeten(project, id = "") {
  const nummers = leesNummers(project);
  if (id) return genummerd(overNummer(project, zoek(nummers, id)));
  return `${nummers.map((n) => `${n.titel} (${n.id}): ${faseTekst(n)}. Alles over dit nummer: --weet ${n.id}`).join("\n")}\n\n${genummerd(leesWerkwijze(project)) || "Er is nog geen werkwijze vastgelegd."}`;
}

// ---------- vastleggen ----------
const zoek = (nummers, id) => nummers.find((n) => n.id === id) || nee(`Ik ken geen nummer "${id}". Kies uit: ${nummers.map((n) => `${n.id} (${n.titel})`).join(", ") || "de lijst is nog leeg"}.`);
function eenZin(tekst, max, wat) {
  const t = String(tekst || "").replace(/\s+/g, " ").trim();
  if (t.length < 3 || t.length > max) nee(`Geef ${wat} van 3 tot ${max} tekens.`);
  return t;
}
// De bestanden bij "elke video" (zonder id) of bij één nummer, met de naam voor in het antwoord.
function open(project, id) {
  const n = id ? zoek(leesNummers(project), id) : null, pad = padVan(project, id), delen = splits(lees(pad));
  delen.voor ||= `# ${n ? n.titel : "Werkwijze"}`;
  return { pad, delen, wie: n ? `bij "${n.titel}"` : "voor elke video", n };
}

// Controleert releasedatum en omschrijving, zodat er niets half wordt opgeslagen.
export function leesOver({ uit = "", verhaal = "" }) {
  const r = {};
  if (uit) {
    const echt = /^\d{4}-\d{2}-\d{2}$/.test(uit) && !Number.isNaN(Date.parse(uit)) && new Date(uit).toISOString().slice(0, 10) === uit;
    if (!echt && uit !== "onbekend") nee('Geef de releasedatum als JJJJ-MM-DD, of "onbekend".');
    r.uit = echt ? uit : null;
  }
  if (verhaal) r.verhaal = eenZin(verhaal, 1500, "een omschrijving");
  return r;
}
export function zetOver(project, id, velden) {
  const r = leesOver(velden), { pad, delen, n } = open(project, id || "?");
  if (!Object.keys(r).length) nee("Geef minstens één van deze: --uit of --verhaal.");
  if ("uit" in r) {
    const { map, lijst } = leesLijst(project), rij = rijVan(lijst, n);
    if (r.uit) rij.uit = r.uit; else delete rij.uit;
    bewaarLijst(map, lijst);
    n.uit = r.uit;
  }
  if (r.verhaal) {
    const stuk = `${OVER}\n\n${r.verhaal}\n`, re = /^## Waar het over gaat[ \t]*$[\s\S]*?(?=^## |(?![\s\S]))/m;
    delen.voor = (re.test(delen.voor) ? delen.voor.replace(re, () => `${stuk}\n`) : delen.voor.replace(/^(# .*)\n*/, (_, kop) => `${kop}\n\n${stuk}\n`)).trimEnd();
    bewaar(pad, delen);
  }
  return `Vastgelegd: ${n.titel}, ${faseTekst(n)}.${r.verhaal ? ` Waar het over gaat: ${r.verhaal}` : ""}`;
}

export function onthoud(project, tekst, id = "", dag = vandaagNL()) {
  const t = eenZin(tekst, 600, "een tekst"), { pad, delen, wie } = open(project, id);
  if (delen.lijst.some((x) => x.replace(/^\d{4}-\d{2}-\d{2}: /, "").toLowerCase() === t.toLowerCase())) return `Dat stond er al, ${wie}.`;
  if (delen.lijst.length >= HOOGUIT) nee(`Er staan al ${HOOGUIT} dingen in deze lijst. Haal er eerst een weg die niet meer klopt.`);
  delen.lijst.push(`${dag}: ${t}`);
  bewaar(pad, delen);
  return `Onthouden ${wie}: ${t}`;
}
// Haalt regel N weg, zoals genummerd in watWeten().
export function vergeet(project, nr, id = "") {
  const { pad, delen, wie } = open(project, id), i = /^\d+$/.test(String(nr)) ? Number(nr) - 1 : -1;
  if (!delen.lijst.length) nee(`Er staat niets in de lijst ${wie}.`);
  if (i < 0 || i >= delen.lijst.length) nee(`Kies een regel van 1 tot ${delen.lijst.length}. Bekijk ze met --weet${id ? ` ${id}` : ""}.`);
  const [weg] = delen.lijst.splice(i, 1);
  bewaar(pad, delen);
  return `Weggehaald ${wie}: ${weg}`;
}
