// Het denkwerk en het maakwerk: van aanvraag naar concept, van goedgekeurd concept naar video, en feedback.
// Wordt gebruikt door klus.mjs (één klus tegelijk, onder klus.lock).
//
// Werkverdeling:
// - Claude bedenkt het concept, schrijft de scène (theme.py + scene.frag) en bekijkt de beelden. Hij mag alleen
//   schrijven in de map van díe ene video en kan geen programma's uitvoeren.
// - Al het andere doet deze code: controleren, beelden maken, renderen, tekst erop, captions, overzicht, git.
//   Het rekenwerk zit in het videoproject: tools/studio_render.py en tools/studio_muziek.py.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";
import { FFMPEG_MAP, ffmpeg } from "./media.mjs";
import { kiesNummer, leesNummers, nummerVan } from "./nummers.mjs";
import { draaiProces } from "./processen.mjs";
import { bouwPrompt, conceptPrompt, feedbackPrompt, foutPrompt, kijkPrompt } from "./prompts.mjs";
import { HIER, SOORTEN, klok, veiligeTitel } from "./studio.mjs";
import { fase, leesLessen, leesWerkwijze, overNummer, vandaagNL } from "./weten.mjs";

export const MAP_PATROON = /^\d{2,3}-[a-z0-9-]{2,60}$/;
const MAX_RONDES = 6; // bouwen, en daarna hooguit vijf keer verbeteren
const GIT = [join("C:\\Program Files\\Git\\cmd", "git.exe")].find(existsSync) || "git";
const ANDER_SLOT = process.env.STUDIO_ANDER_SLOT ?? resolve(HIER, "../../jijregelt-studio/bode/klus.lock"); // de klusjesman van Jij regelt 't

// ---------- concept: tekst voor in de studio, en terug ----------
const sec = (s) => (Math.round(Number(s) * 10) / 10).toFixed(1).replace(".", ",");
const eenRegel = (t) => String(t || "").replace(/\s*\n\s*/g, " / ").trim();
const normaal = (t) => String(t || "").replace(/[\s/]+/g, " ").trim().toLowerCase();

export function leesbaar(c, nummer) {
  return [
    "Idee", c.setting, "",
    ...(c.anders ? ["Anders dan eerdere video's", c.anders, ""] : []),
    "Muziek", `${nummer.titel}, van ${klok(c.van)} tot ${klok(c.tot)} (${sec(c.tot - c.van)} seconden). ${c.waarom || ""}`.trim(), "",
    "Wat je ziet", ...c.tijdlijn.map((t) => `${sec(t.van)} - ${t.tot == null ? "einde" : `${sec(t.tot)} s`}: ${eenRegel(t.beeld)}`), "",
    "Tekst in beeld",
    ...(c.teksten.length ? c.teksten.map((t) => `${sec(t.van)} - ${t.tot == null ? "einde" : `${sec(t.tot)} s`}: ${eenRegel(t.tekst)}${t.plek && t.plek !== "boven" ? ` [${t.plek}]` : ""}`) : ["(geen)"]),
    `Eindkaart (laatste ${String(c.eindkaart_s ?? 3).replace(".", ",")} s): ${c.eindkaart ? eenRegel(c.eindkaart) : "(geen)"}`,
    ...(c.opmerking ? ["", "Opmerking van Claude", c.opmerking] : []),
  ].join("\n");
}

const getal = (t) => Number(String(t).replace(",", "."));
// Haalt de teksten, de eindkaart en het stuk van het nummer uit een door Blessing aangepaste tekst.
// Wat niet te lezen is blijft null; dan leest Claude het zelf.
export function leesAanpassing(tekst) {
  const regels = tekst.split(/\r?\n/);
  const uit = { teksten: null, eindkaart: null, eindkaart_s: null, van: null, tot: null };
  const begin = regels.findIndex((r) => /^\s*tekst in beeld\s*:?\s*$/i.test(r));
  if (begin >= 0) {
    const teksten = [];
    let leesbaarAlles = true;
    for (const r of regels.slice(begin + 1)) {
      if (!r.trim()) break;
      const e = r.match(/^\s*eindkaart\s*(?:\(\s*laatste\s*([\d.,]+)\s*s?[a-z]*\s*\))?\s*:\s*(.*)$/i);
      if (e) { uit.eindkaart = /^\(?geen\)?\.?$/i.test(e[2].trim()) ? "" : e[2].trim().replace(/\s*\/\s*/g, "\n"); if (e[1]) uit.eindkaart_s = getal(e[1]); continue; }
      if (/^\s*\(?geen\)?\s*$/i.test(r)) continue;
      const m = r.match(/^\s*([\d.,]+)\s*s?\s*(?:-|–|tot)\s*(einde|[\d.,]+)\s*s?\s*:\s*(.+?)\s*(?:\[(boven|midden|onder|vers)\])?\s*$/i);
      if (!m) { leesbaarAlles = false; continue; }
      teksten.push({ tekst: m[3].replace(/\s*\/\s*/g, "\n"), van: getal(m[1]), tot: /einde/i.test(m[2]) ? null : getal(m[2]), plek: (m[4] || "boven").toLowerCase() });
    }
    if (leesbaarAlles && teksten.every((t) => Number.isFinite(t.van) && (t.tot === null || Number.isFinite(t.tot)))) uit.teksten = teksten;
  }
  const muziek = regels.slice(Math.max(0, regels.findIndex((r) => /^\s*muziek\s*:?\s*$/i.test(r)))).slice(0, 4).join(" ");
  const m = muziek.match(/(\d+):(\d\d(?:[.,]\d+)?)\s*(?:tot|-|–)\s*(\d+):(\d\d(?:[.,]\d+)?)/);
  if (m) { uit.van = Number(m[1]) * 60 + getal(m[2]); uit.tot = Number(m[3]) * 60 + getal(m[4]); }
  return uit;
}

export function maakRecept(c, nummer) {
  return {
    titel: c.titel, nummer: nummer.bestand, van: c.van, tot: c.tot, fps: c.fps === 60 ? 60 : 30, formaat: c.formaat === "liggend" ? "liggend" : "staand", thema: c.map,
    fade_uit: Number.isFinite(c.fade_uit) ? c.fade_uit : 0.5,
    teksten: c.teksten.map((t) => ({ tekst: t.tekst, van: t.van, tot: t.tot ?? null, plek: t.plek || "boven" })),
    eindkaart: c.eindkaart || "", eindkaart_s: Number.isFinite(c.eindkaart_s) ? c.eindkaart_s : 3,
    poster_s: c.teksten[0] ? Math.min(1, (c.tot - c.van) / 4) : Math.round((c.tot - c.van) * 4) / 10,
  };
}

export function controleerConcept(c, nr) {
  const f = [];
  const tekst = (k, min, max) => { if (typeof c[k] !== "string" || c[k].trim().length < min || c[k].length > max) f.push(`${k} ontbreekt of is te lang (hooguit ${max} tekens)`); };
  tekst("titel", 2, 80); tekst("setting", 20, 900); tekst("caption", 3, 2200); tekst("youtube_titel", 3, 100);
  if (!MAP_PATROON.test(c.map || "") || !c.map.startsWith(`${nr}-`)) f.push(`map moet ${nr}-korte-naam zijn, met kleine letters en koppeltekens`);
  if (!SOORTEN.includes(c.soort)) f.push(`soort moet ${SOORTEN.join(", ")} zijn`);
  if (![c.van, c.tot].every(Number.isFinite) || c.tot - c.van < 8 || c.tot - c.van > 60) f.push("van en tot moeten getallen in seconden zijn, met 8 tot 60 seconden ertussen");
  if (!Array.isArray(c.tijdlijn) || !c.tijdlijn.length || c.tijdlijn.some((t) => !t?.beeld || !Number.isFinite(t.van))) f.push("tijdlijn moet een lijst zijn met van, tot en beeld");
  if (!Array.isArray(c.teksten) || c.teksten.some((t) => !t?.tekst || !Number.isFinite(t.van))) f.push("teksten moet een lijst zijn met tekst, van, tot en plek");
  else if (!c.teksten.length && c.soort !== "sfeer") f.push("er is geen tekst in beeld");
  else if (c.teksten.length && c.teksten[0].van > 0.01) f.push("de eerste tekst moet op 0 beginnen (frame 0 is de omslag)");
  if (c.basis && !/^[a-z0-9-]+$/.test(c.basis)) f.push("basis is geen geldige themanaam");
  return f;
}

// Momenten om te bekijken: begin, elke tekst, elk stuk van de tijdlijn, twee beelden vlak na elkaar (beweging) en het einde.
export function kiesTijden(recept, tijdlijn = [], max = 12) {
  const duur = recept.tot - recept.van, einde = duur - 0.1;
  const t = [0, einde, duur / 3, duur / 3 + 0.3];
  for (const x of recept.teksten || []) t.push((x.van + (x.tot ?? duur)) / 2);
  for (const x of tijdlijn) if (Number.isFinite(x.van)) t.push(x.van + 0.3, (x.van + (Number.isFinite(x.tot) ? x.tot : duur)) / 2);
  const uit = [];
  for (const s of t.filter((x) => x >= 0 && x <= einde).map((x) => Math.round(x * 100) / 100).sort((a, b) => a - b)) if (!uit.length || s - uit.at(-1) >= 0.25) uit.push(s);
  while (uit.length > max) { // haal weg wat het dichtst op zijn buren zit, maar niet het begin en einde
    let i = 1;
    for (let k = 1; k < uit.length - 1; k++) if (uit[k + 1] - uit[k - 1] < uit[i + 1] - uit[i - 1]) i = k;
    uit.splice(i, 1);
  }
  return uit;
}

export function haalJson(tekst) {
  const begin = tekst.indexOf("{"), eind = tekst.lastIndexOf("}");
  if (begin < 0 || eind < begin) throw new Error("Geen JSON in het antwoord van Claude.");
  return JSON.parse(tekst.slice(begin, eind + 1));
}

// ---------- captions en overzicht ----------
export function zetCaption(uit, nr, caption, ytTitel) {
  mkdirSync(join(uit, "rapporten"), { recursive: true });
  const bestand = join(uit, "rapporten", "captions-studio.md");
  let tekst = existsSync(bestand) ? readFileSync(bestand, "utf8") : "# Captions uit de studio\n";
  // Een regel die met "## " begint zou als een nieuwe video gelezen worden.
  const blok = `## ${nr}\n\n${ytTitel ? `YouTube-titel: ${ytTitel.trim()}\n\n` : ""}${caption.trim().replace(/^## /gm, "# ")}\n`;
  const re = new RegExp(`^## ${nr}\\b[\\s\\S]*?(?=^## |(?![\\s\\S]))`, "m");
  tekst = re.test(tekst) ? tekst.replace(re, () => `${blok}\n`) : `${tekst.trimEnd()}\n\n${blok}`;
  writeFileSync(bestand, `${tekst.trimEnd()}\n`);
}
export function zetOverzicht(pad, nr, c, nummer) {
  const cel = (t) => eenRegel(t).replace(/\|/g, "/");
  const rij = `| ${nr} | ${cel(c.titel)} | ${cel(nummer.titel)} ${klok(c.van)}-${klok(c.tot)} | ${cel(c.setting)} | ${c.teksten.map((t) => cel(t.tekst).replace(/\s*\/\s*/g, " ")).join(" / ") || "geen"} | gemaakt door de studio |`;
  const regels = readFileSync(pad, "utf8").trimEnd().split(/\r?\n/);
  const i = regels.findIndex((r) => r.startsWith(`| ${nr} |`));
  if (i >= 0) regels[i] = rij; else regels.push(rij);
  writeFileSync(pad, `${regels.join("\n")}\n`);
}

export function maakMaker({ PROJECT, UIT, log, claude, droog, anderSlot = ANDER_SLOT, test = Boolean(process.env.STUDIO_TEST) }) {
  const WERK = join(UIT, "werkbestanden", "studio"); // staat in git
  const PYTHON = process.env.STUDIO_PYTHON ? [process.execPath, process.env.STUDIO_PYTHON] : [join(PROJECT, ".venv", "Scripts", "python.exe")]; // de eerste is voor tests
  const env = { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8", STUDIO_UIT: UIT, PATH: [FFMPEG_MAP, process.env.PATH || ""].filter(Boolean).join(";") };
  const beeldmap = (map) => join(UIT, "werkbestanden", "beelden", map); // staat niet in git
  const receptPad = (map) => join(PROJECT, "videos", map, "video.json");
  const inProject = (pad) => { const r = relative(PROJECT, pad).replace(/\\/g, "/"); return r.startsWith("..") ? pad : r; };
  // Wat er al is, als beeld: één blad met de video's van vóór de studio, plus de omslag van de zes nieuwste studiovideo's.
  function plaatjes(behalve) {
    const s = join(UIT, "stills"), nieuw = existsSync(s) ? readdirSync(s).filter((n) => /^\d+$/.test(n) && n !== behalve).sort((a, b) => b - a).map((n) => join(s, n, "poster.jpg")) : [];
    return [join(WERK, "eerdere-videos.jpg"), ...nieuw.filter((p) => existsSync(p)).slice(0, 6)].filter((p) => existsSync(p)).map(inProject);
  }

  // ---------- het render-script ----------
  async function python(args, { minuten, opRegel } = {}) {
    try {
      return (await draaiProces(PYTHON[0], [...PYTHON.slice(1), ...args], { cwd: PROJECT, env, minuten, opRegel })).stdout;
    } catch (err) {
      const fout = (err.stdout || "").match(/^FOUT: ([\s\S]*)/m);
      // Code 2 met uitleg: iets in het recept of thema dat Claude kan herstellen.
      if (err.code === 2 && fout) throw Object.assign(new Error(fout[1].trim().slice(0, 3500)), { herstelbaar: true });
      throw new Error(err.verlopen ? err.message : `${args[0]}: ${(err.stderr || err.stdout || err.message).trim().slice(-500)}`);
    }
  }
  async function render(recept, args, opties) {
    const m = (await python(["tools/studio_render.py", recept, ...args], opties)).match(/^RESULTAAT (.*)$/m);
    if (!m) throw new Error("Het render-script gaf geen resultaat.");
    return JSON.parse(m[1]);
  }
  // Twee zware renders tegelijk is te veel voor deze laptop: even wachten als de studio van Jij regelt 't bezig is.
  async function wachtOpAndere(stap) {
    const bezig = () => { try { return Date.now() - statSync(anderSlot).mtimeMs < 2 * 60000; } catch { return false; } };
    if (!bezig()) return;
    log("De studio van Jij regelt 't is bezig; ik wacht met renderen.");
    stap("Wacht tot de andere studio klaar is");
    for (let i = 0; i < 180 && bezig(); i++) await new Promise((ok) => setTimeout(ok, 15000));
  }

  // ---------- bestanden van één video ----------
  function lees(map) {
    const r = {}, t = join(PROJECT, "themes", map);
    for (const n of existsSync(t) ? readdirSync(t).sort() : []) if (/\.(py|frag)$/.test(n)) r[`themes/${map}/${n}`] = readFileSync(join(t, n), "utf8");
    if (existsSync(receptPad(map))) r[`videos/${map}/video.json`] = readFileSync(receptPad(map), "utf8");
    return r;
  }
  const gelijk = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function zetTerug(map, bestanden) {
    for (const naam of Object.keys(lees(map))) if (!(naam in bestanden)) rmSync(join(PROJECT, naam));
    for (const [naam, inhoud] of Object.entries(bestanden)) writeFileSync(join(PROJECT, naam), inhoud);
  }
  const leesRecept = (map) => {
    try { return JSON.parse(readFileSync(receptPad(map), "utf8")); } catch (err) { throw Object.assign(new Error(`video.json is geen geldige JSON: ${err.message}`), { herstelbaar: true }); }
  };
  const schrijfRecept = (map, r) => { mkdirSync(join(PROJECT, "videos", map), { recursive: true }); writeFileSync(receptPad(map), `${JSON.stringify(r, null, 2)}\n`); };
  // Is alleen de tekst in beeld (of de omslag) anders? Dan is er geen nieuwe 3D-render nodig.
  function alleenTekst(voor, na) {
    const kern = (b) => {
      const r = { ...b };
      const pad = Object.keys(r).find((n) => n.endsWith("video.json"));
      const { teksten, eindkaart, eindkaart_s, poster_s, titel, ...rest } = JSON.parse(r[pad]);
      return { ...r, [pad]: rest };
    };
    try { return gelijk(kern(voor), kern(na)); } catch { return false; }
  }
  // Wat Blessing goedkeurde komt zo in beeld: woorden, nummer en stuk mogen niet stiekem veranderen; kleine tijdsverschuivingen wel.
  function bewaak(map, afspraak) {
    let r;
    try { r = leesRecept(map); } catch { return; } // geen geldige JSON: dat meldt het render-script
    const nieuw = { ...r };
    for (const k of ["titel", "nummer", "fps", "formaat", "thema"]) nieuw[k] = afspraak[k];
    for (const k of ["van", "tot"]) if (!(Math.abs(r[k] - afspraak[k]) <= 0.6)) nieuw[k] = afspraak[k];
    if (afspraak.van === 0) { nieuw.van = 0; delete nieuw.fade_in; } // de intro blijft heel
    const zelfdeAantal = Array.isArray(r.teksten) && r.teksten.length === afspraak.teksten.length;
    nieuw.teksten = afspraak.teksten.map((t, i) => {
      const n = zelfdeAantal ? r.teksten[i] : null;
      return n ? { ...n, tekst: normaal(n.tekst) === normaal(t.tekst) ? n.tekst : t.tekst } : t;
    });
    if (normaal(r.eindkaart) !== normaal(afspraak.eindkaart)) nieuw.eindkaart = afspraak.eindkaart;
    if (!gelijk(r, nieuw)) { schrijfRecept(map, nieuw); log(`video.json van ${map}: goedgekeurde teksten en stuk teruggezet.`); }
  }
  const rechten = (map) => [`Edit(./themes/${map}/**)`, `Edit(./videos/${map}/video.json)`];

  // ---------- git: alleen de eigen bestanden ----------
  async function commit(bericht, paden) {
    if (test) return log("(test) geen commit");
    const g = (...a) => draaiProces(GIT, a, { cwd: PROJECT, minuten: 2 }).catch((err) => { throw new Error(`git ${a[0]}: ${(err.stderr || err.message).trim().slice(-300)}`); });
    const bestaat = paden.filter((p) => existsSync(join(PROJECT, p)));
    await g("add", "--", ...bestaat);
    if (!(await g("diff", "--cached", "--name-only", "--", ...bestaat)).stdout.trim()) return;
    await g("commit", "-q", "-m", `${bericht}\n\nCo-Authored-By: Claude <noreply@anthropic.com>`, "--", ...bestaat);
  }

  // ---------- muziek ----------
  async function muziekKaart(nummer) {
    const audio = join(PROJECT, "audio", nummer.bestand), s = statSync(audio);
    const kop = `# ${s.size} ${Math.round(s.mtimeMs)}`, pad = join(WERK, `muziek-${nummer.id}.txt`);
    if (existsSync(pad)) { const t = readFileSync(pad, "utf8"); if (t.startsWith(`${kop}\n`)) return t.slice(kop.length + 1); }
    const kaart = await python(["tools/studio_muziek.py", audio], { minuten: 5 });
    mkdirSync(WERK, { recursive: true });
    writeFileSync(pad, `${kop}\n${kaart}`);
    return kaart;
  }
  const nummerVoor = (id) => {
    const n = kiesNummer(leesNummers(PROJECT), id);
    if (!n) throw new Error("Er staat geen nummer in de map audio van het visualizer-project.");
    return n;
  };

  // ---------- A: aanvraag -> concept ----------
  async function schrijfConcept({ aanvraag, nr, versie, afwijzing, lopend }) {
    const nummer = nummerVoor(aanvraag.nummer);
    log(`Concept ${nr} v${versie} schrijven voor aanvraag ${aanvraag.id}: ${aanvraag.onderwerp}`);
    if (droog) return null;
    const muziek = await muziekKaart(nummer);
    const overzicht = readFileSync(join(PROJECT, "videos", "OVERZICHT.md"), "utf8").replace(/^# .*\n/, "");
    const vandaag = vandaagNL(), dag = aanvraag.postdatum > vandaag ? aanvraag.postdatum : vandaag;
    const vraag = conceptPrompt({ aanvraag, nr, nummer, over: overNummer(PROJECT, nummer, dag), muziek, overzicht, werkwijze: leesWerkwijze(PROJECT), lessen: leesLessen(PROJECT), lopend, afwijzing, plaatjes: plaatjes(nr), vandaag, dag });
    let c, fouten = [], sessie = null;
    for (let poging = 1; poging <= 3; poging++) {
      const a = await claude(poging === 1 ? vraag : `Dit klopt nog niet: ${fouten.join("; ")}. Verbeter het en antwoord weer met ALLEEN het volledige JSON-object.`, { sessie });
      sessie = a.sessie;
      try {
        c = haalJson(a.tekst);
        fouten = controleerConcept(c, nr);
        // Het render-script controleert of de teksten passen, op tijd staan en of het stuk binnen het nummer valt.
        if (!fouten.length) {
          const proef = join(beeldmap("_controle"), c.map, "video.json");
          mkdirSync(join(proef, ".."), { recursive: true });
          writeFileSync(proef, JSON.stringify(maakRecept(c, nummer)));
          try { await render(proef, [], { minuten: 3 }); } catch (err) { if (!err.herstelbaar) throw err; fouten = [err.message]; } finally { rmSync(join(proef, ".."), { recursive: true, force: true }); }
        }
      } catch (err) {
        if (!/JSON/.test(err.message)) throw err;
        fouten = [err.message];
      }
      if (!fouten.length) break;
      log(`Concept, poging ${poging}: ${fouten.join("; ").slice(0, 300)}`);
    }
    if (fouten.length) throw new Error(`Het concept voldoet niet: ${fouten.join("; ")}`);
    c = { ...c, titel: veiligeTitel(c.titel), basis: c.basis && existsSync(join(PROJECT, "themes", c.basis, "theme.py")) ? c.basis : "" };
    if (fase(nummer, dag) === "onbekend") c.opmerking = `${c.opmerking || ""} Ik weet niet wanneer "${nummer.titel}" uitkomt, dus de caption noemt geen datum. Vertel Hermes de releasedatum, dan klopt het bij de volgende video.`.trim();
    mkdirSync(WERK, { recursive: true });
    writeFileSync(join(WERK, `concept-${nr}-v${versie}.json`), `${JSON.stringify({ aanvraag_id: aanvraag.id, nr, versie, nummer: nummer.id, ...c }, null, 2)}\n`);
    return { concept: c, nummer, tekst: leesbaar(c, nummer), duur: Math.round((c.tot - c.van) * 10) / 10 };
  }

  // ---------- bouwen en bekijken tot het goed is ----------
  async function maakAf({ map, vraag, stap, afspraak = null, tijdlijn = [], feedback = null }) {
    const begin = lees(map);
    let goed = null, fout = null, sessie = null, antwoord = null, oordeel = "";
    for (let ronde = 1; ronde <= MAX_RONDES; ronde++) {
      stap(ronde === 1 ? (feedback ? "Claude verwerkt je feedback" : "Claude bouwt de scène") : fout ? "Claude herstelt een fout" : "Claude bekijkt de beelden en verbetert");
      const a = await claude(vraag, { schrijven: rechten(map), minuten: ronde === 1 ? 45 : 25, sessie,
        // Ronde 1 (bouw/verwerken) op Opus (zwaar maar creatief); controle-rondes op Sonnet (lichter voor de Pro-limiet).
        model: ronde === 1 ? null : "sonnet" });
      sessie = a.sessie;
      antwoord ??= a.tekst;
      if (goed) { oordeel = a.tekst; log(`Ronde ${ronde - 1} (${map}): ${a.tekst.replace(/\s+/g, " ").slice(0, 220)}`); }
      if (afspraak) bewaak(map, afspraak);
      const nu = lees(map);
      if (goed && gelijk(nu, goed)) { fout = null; break; } // bekeken en niets meer te verbeteren
      if (feedback && gelijk(nu, begin)) return { antwoord, veranderd: false };
      try {
        if (feedback && !goed && alleenTekst(begin, nu)) {
          await render(`videos/${map}/video.json`, [], { minuten: 3 }); // past het, en staat het in de veilige zone?
          return { antwoord, veranderd: true };
        }
        if (!nu[`themes/${map}/theme.py`] || !nu[`themes/${map}/scene.frag`]) throw Object.assign(new Error(`themes/${map}/theme.py en scene.frag moeten allebei bestaan.`), { herstelbaar: true });
        await wachtOpAndere(stap);
        stap("Losse beelden maken");
        rmSync(beeldmap(map), { recursive: true, force: true });
        const r = await render(`videos/${map}/video.json`, ["--proef", "--stills", kiesTijden(leesRecept(map), tijdlijn).join(","), "--uit", beeldmap(map)], { minuten: 10 });
        goed = nu;
        fout = null;
        vraag = kijkPrompt({ map, overzicht: inProject(r.overzicht), beelden: r.beelden.map(inProject), meting: r, laatste: ronde >= MAX_RONDES - 1, feedback });
      } catch (err) {
        if (!err.herstelbaar) throw err;
        fout = err;
        log(`Controle van ${map}: ${err.message.replace(/\s+/g, " ").slice(0, 300)}`);
        vraag = foutPrompt(err.message, map);
      }
    }
    if (!goed) throw new Error(`Claude kreeg de scène niet werkend: ${fout?.message.slice(0, 300)}`);
    if (fout) { zetTerug(map, goed); log(`Laatste wijziging werkte niet; terug naar de vorige versie (${map}).`); }
    return { antwoord, veranderd: true, oordeel };
  }

  async function eindvideo(map, stap) {
    await wachtOpAndere(stap);
    stap("Renderen");
    return render(`videos/${map}/video.json`, ["--video"], { minuten: 60, opRegel: (r) => { const m = r.match(/^VOORTGANG (\d+)$/); if (m) stap(`Renderen ${m[1]}%`); } });
  }
  // De eindcontrole kan nog iets vinden (bijna zwart, staat stil): dan mag Claude het één keer herstellen.
  async function renderAf(opties) {
    try { return await eindvideo(opties.map, opties.stap); } catch (err) {
      if (!err.herstelbaar) throw err;
      log(`Eindcontrole: ${err.message.slice(0, 200)}`);
      await maakAf({ ...opties, vraag: foutPrompt(err.message, opties.map) });
      return eindvideo(opties.map, opties.stap);
    }
  }

  // ---------- B1: goedgekeurd concept -> video ----------
  async function maakVideo(c, aanvraag, stap) {
    const begin = Date.now(), nr = c.nr;
    const bestand = join(WERK, `concept-${nr}-v${c.versie}.json`);
    if (!existsSync(bestand)) throw new Error(`Werkbestand ${bestand} ontbreekt. Ik kan dit concept niet maken.`);
    const concept = JSON.parse(readFileSync(bestand, "utf8"));
    const map = concept.map;
    if (!MAP_PATROON.test(map || "") || !map.startsWith(`${nr}-`)) throw new Error(`Ongeldige mapnaam in het concept: ${map}`);
    const nummer = nummerVoor(concept.nummer);

    // Paste Blessing de tekst aan, dan is die versie het akkoord.
    const aangepast = c.aangepaste_tekst?.trim() || null;
    if (aangepast) {
      const n = leesAanpassing(aangepast);
      if (n.teksten) concept.teksten = n.teksten;
      if (n.eindkaart !== null) concept.eindkaart = n.eindkaart;
      if (n.eindkaart_s) concept.eindkaart_s = n.eindkaart_s;
      if (n.van !== null && n.tot - n.van >= 8 && n.tot - n.van <= 60) { concept.van = n.van; concept.tot = n.tot; }
    }
    const recept = maakRecept(concept, nummer);
    log(`Video ${nr} maken uit concept ${c.id} (${map}).`);
    if (droog) return { klaar: false };

    // Een eerdere poging gaat verder waar hij was.
    const staatPad = join(UIT, "werkbestanden", "beelden", `bouw-${map}.json`);
    let bouw = {};
    try { bouw = JSON.parse(readFileSync(staatPad, "utf8")); } catch { /* eerste keer */ }
    const verder = bouw.concept === c.id && existsSync(receptPad(map));
    const bewaar = (velden) => { bouw = { concept: c.id, ...velden }; mkdirSync(join(staatPad, ".."), { recursive: true }); writeFileSync(staatPad, JSON.stringify(bouw)); };
    if (!verder) { schrijfRecept(map, recept); bewaar({}); }
    mkdirSync(join(PROJECT, "themes", map), { recursive: true });

    const opties = { map, stap, afspraak: recept, tijdlijn: concept.tijdlijn };
    if (!(verder && bouw.klaar && gelijk(bouw.klaar, lees(map)))) {
      await maakAf({ ...opties, vraag: bouwPrompt({ concept, map, aangepast, nummer, over: overNummer(PROJECT, nummer), werkwijze: leesWerkwijze(PROJECT), lessen: leesLessen(PROJECT), halfWerk: Object.keys(lees(map)).some((n) => n.startsWith("themes/")), plaatjes: plaatjes(nr), fps: recept.fps }) });
      bewaar({ klaar: lees(map) });
    }
    const r = await renderAf(opties);
    zetCaption(UIT, nr, concept.caption, concept.youtube_titel);
    if (!test) zetOverzicht(join(PROJECT, "videos", "OVERZICHT.md"), nr, concept, nummer);
    await commit(`feat: video ${nr} ${recept.titel}\n\nGemaakt door de studio uit concept ${c.id}.`, [`themes/${map}/`, `videos/${map}/video.json`, "videos/OVERZICHT.md", "out/rapporten/captions-studio.md", "out/werkbestanden/studio/"]);
    rmSync(staatPad, { force: true });
    log(`Video ${nr} klaar in ${Math.round((Date.now() - begin) / 60000)} min (${r.duur_s} s, ${r.mb} MB, renderen ${Math.round(r.render_s)} s). De bode zet hem in de studio.`);
    return { klaar: true };
  }

  // ---------- B2: feedback -> nieuwe versie ----------
  const zoekMap = (nr) => readdirSync(join(PROJECT, "videos")).find((d) => MAP_PATROON.test(d) && d.startsWith(`${nr}-`) && existsSync(receptPad(d))) || null;
  const zoekVideo = (nr) => { const m = join(UIT, "videos"), n = existsSync(m) && readdirSync(m).find((x) => x.startsWith(`${nr} - `) && x.endsWith(".mp4")); return n ? join(m, n) : null; };

  async function verwerkFeedback(video, lijst, eerder = [], stap = () => {}) {
    const nr = video.nr, map = zoekMap(nr), bestand = zoekVideo(nr);
    log(`Feedback op video ${nr} verwerken (${lijst.map((f) => f.id).join(", ")}).`);
    if (droog) return { klaar: false };

    // Beelden op de momenten van de feedback, zodat Claude ziet wat Blessing zag.
    const beelden = [];
    if (map && bestand) {
      const m = join(UIT, "werkbestanden", "beelden", `feedback-${nr}`);
      rmSync(m, { recursive: true, force: true });
      mkdirSync(m, { recursive: true });
      const momenten = lijst.filter((f) => f.over === "video" && f.tijdstip_s != null).map((f) => [Number(f.tijdstip_s), `feedback ${f.id}`]);
      if (!momenten.length && lijst.some((f) => f.over === "video")) for (const deel of [0.02, 0.35, 0.65, 0.95]) momenten.push([Number(video.duur_s || 10) * deel, "algemeen"]);
      for (const [s, wie] of momenten.slice(0, 12)) {
        const uit = join(m, `${wie.replace(" ", "-")}-${s.toFixed(1)}s.jpg`);
        try { await ffmpeg(["-ss", String(Math.max(0, Math.min(s, (video.duur_s || s + 1) - 0.1))), "-i", bestand, "-frames:v", "1", "-q:v", "3", uit]); beelden.push(`${inProject(uit)} (${wie}, ${sec(s)} s)`); } catch (err) { log(`Beeld voor ${wie} lukte niet: ${err.message.slice(0, 120)}`); }
      }
    }
    const recept = map ? leesRecept(map) : null;
    const nummer = recept ? nummerVan(leesNummers(PROJECT), recept.nummer) : null;
    const vraag = feedbackPrompt({ video, map, lijst, eerder, beelden, recept, nummer, over: nummer && overNummer(PROJECT, nummer), werkwijze: leesWerkwijze(PROJECT), dag: vandaagNL() });
    const wensen = lijst.map((f) => `- ${f.tekst}`).join("\n");
    let r;
    if (map) {
      const voor = lees(map);
      const tijdlijn = lijst.filter((f) => f.tijdstip_s != null).map((f) => ({ van: Number(f.tijdstip_s) - 0.3, tot: Number(f.tijdstip_s) + 0.3 }));
      try {
        r = await maakAf({ map, vraag, stap, feedback: wensen, tijdlijn });
        if (r.veranderd) await renderAf({ map, stap, feedback: wensen, tijdlijn });
      } catch (err) { zetTerug(map, voor); throw err; } // scène en video blijven bij elkaar passen
    } else r = { antwoord: (await claude(vraag)).tekst, veranderd: false };
    let uitkomst;
    try { uitkomst = haalJson(r.antwoord); } catch { uitkomst = { feedback: lijst.map((f) => ({ id: f.id, gedaan: r.veranderd, antwoord: r.veranderd ? "Aangepast. Bekijk de nieuwe versie." : "Dit lukte niet. Omschrijf het nog een keer, dan probeer ik het opnieuw." })) }; }

    if (map && !r.veranderd) {
      // Zegt Claude dat het beeld is aangepast terwijl er niets veranderde? Dan eerlijk melden dat het niet gelukt is.
      const alleenCaption = Boolean(uitkomst.caption?.trim() || uitkomst.youtube_titel?.trim());
      for (const f of uitkomst.feedback || []) if (f.gedaan && !alleenCaption) Object.assign(f, { gedaan: false, antwoord: `Er is niets veranderd in de video. ${f.antwoord || ""}`.trim() });
    }
    const caption = uitkomst.caption?.trim() || video.caption || "", ytTitel = uitkomst.youtube_titel?.trim() || video.youtube_titel || "";
    if (caption !== (video.caption || "") || ytTitel !== (video.youtube_titel || "")) zetCaption(UIT, nr, caption, ytTitel);
    const gedaan = (uitkomst.feedback || []).filter((f) => f.gedaan).map((f) => f.id);
    if (gedaan.length) await commit(`fix: video ${nr} aangepast op feedback\n\nFeedback ${gedaan.join(", ")} uit de studio.`, [...(map ? [`themes/${map}/`, `videos/${map}/video.json`] : []), "out/rapporten/captions-studio.md"]);
    return { klaar: true, uitkomst };
  }

  return { schrijfConcept, maakVideo, verwerkFeedback, muziekKaart, _test: { bewaak, alleenTekst, lees, zetTerug, maakAf } };
}
