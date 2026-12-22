#!/usr/bin/env node
// De klusjesman: pakt één klus uit de studio en laat Claude Code die doen.
//   aanvraag -> concept -> (akkoord van Blessing) -> video -> feedback -> nieuwe versie
//
//   node klus.mjs           doe hooguit één klus en stop
//   node klus.mjs --droog   laat zien welke klus er zou komen, zonder Claude te starten
//
// Wordt elke minuut gestart door de bode. Er draait nooit meer dan één klus tegelijk (klus.lock).
// Claude krijgt geen toegang tot Supabase, sleutels, internet of opdrachten: hij leest het
// visualizer-project en schrijft alleen in de map van de video waar het om gaat (zie maken.mjs).
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { maakMaker } from "./maken.mjs";
import { maakMelder } from "./melden.mjs";
import { draaiProces } from "./processen.mjs";
import { MAX_POGINGEN, MAX_STORINGEN, doeEerste, isLimiet, isStoring, magNu, naFout, naLimiet } from "./rij.mjs";
import { maakSlot } from "./slot.mjs";
import { LOCK, leesInstellingen, maakApi, maakLog, maakStaat } from "./studio.mjs";

const droog = process.argv.includes("--droog");
const log = maakLog(droog, "klus");
const cfg = leesInstellingen();
const { rest } = maakApi(cfg);
const meld = maakMelder(cfg, log, droog);
// Vast pad: de Taakplanner kent ~/.local/bin niet altijd. STUDIO_CLAUDE (een .mjs-bestand) is voor tests.
const CLAUDE = process.env.STUDIO_CLAUDE ? [process.execPath, process.env.STUDIO_CLAUDE] : [[join(homedir(), ".local", "bin", "claude.exe")].find(existsSync) || "claude"];
// Eigen staat: hoe vaak een klus mislukte. Los van de staat van de bode, zodat ze elkaar niet overschrijven.
const STAAT = maakStaat("klus-staat.json", { mislukt: {} }, droog);
const slot = maakSlot({ pad: LOCK, log });
const nu = () => new Date().toISOString();
const PATCH = (pad, velden) => rest(pad, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(velden) });

// ---------- Claude Code zonder venster ----------
// Standaard alleen lezen en zoeken in het visualizer-project. `schrijven` = de paden die hij wel mag veranderen.
// Met `sessie` gaat hij verder in hetzelfde gesprek. Geeft { tekst, sessie }.
async function claude(prompt, { schrijven = [], minuten = 25, sessie = null } = {}) {
  const args = [...CLAUDE.slice(1), "-p", "--output-format", "json", "--strict-mcp-config", "--disable-slash-commands", "--permission-mode", "default",
    ...(sessie ? ["--resume", sessie] : []),
    "--tools", schrijven.length ? "Read,Glob,Grep,Edit,Write" : "Read,Glob,Grep",
    "--allowedTools", "Read(./**)", ...schrijven,
    "--disallowedTools", "Bash", "PowerShell", "NotebookEdit", "WebFetch", "WebSearch", "Agent", "Read(./.env)", "Read(./.env.*)", "Read(./**/.env)"];
  let uit;
  try {
    uit = (await draaiProces(CLAUDE[0], args, { cwd: cfg.project, minuten, invoer: prompt })).stdout;
  } catch (err) {
    if (err.verlopen) throw new Error(`Claude deed er langer dan ${minuten} minuten over.`);
    let tekst = err.stderr || err.stdout || "";
    try { tekst = JSON.parse(err.stdout).result || tekst; } catch { /* dan de ruwe tekst */ }
    throw Object.assign(new Error(`Claude stopte: ${err.message} ${tekst.slice(-300)}`), { limiet: isLimiet(tekst) });
  }
  let res;
  try { res = JSON.parse(uit); } catch { throw new Error(`Onleesbaar antwoord van Claude: ${uit.slice(0, 300)}`); }
  if (res.is_error) throw Object.assign(new Error(`Claude gaf een fout: ${String(res.result).slice(0, 300)}`), { limiet: isLimiet(String(res.result)) });
  const u = res.usage || {};
  log(`Claude: ${Math.round(res.duration_ms / 1000)} s, ${res.num_turns} stappen, ${Math.round(((u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.output_tokens || 0)) / 1000)}k tokens.`);
  return { tekst: String(res.result), sessie: res.session_id };
}
const maker = maakMaker({ PROJECT: cfg.project, UIT: cfg.out, log, claude, droog });

// Laat in de app zien waar hij is. Bijzaak: lukt het niet, dan gaat de klus gewoon door.
function stapper(pad) {
  let vorige = "";
  return (tekst) => {
    if (tekst === vorige || droog) return;
    vorige = tekst;
    PATCH(pad, { voortgang: tekst }).catch(() => {});
  };
}

// ---------- de klussen ----------
async function conceptKlus({ aanvraag, nr, versie, afwijzing, oud }) {
  const lopend = (await rest("concepten?status=in.(wacht,goedgekeurd)&select=nr,titel,tekst&order=id")).filter((c) => c.nr !== nr).map((c) => `${c.nr} ${c.titel}: ${c.tekst.split("\n")[1] || ""}`).join("; ");
  const stap = stapper(`aanvragen?id=eq.${aanvraag.id}`);
  stap("Claude bedenkt een concept");
  const r = await maker.schrijfConcept({ aanvraag, nr, versie, afwijzing, lopend });
  if (!r) return;
  const c = r.concept;
  await rest("concepten", { method: "POST", body: JSON.stringify({
    aanvraag_id: aanvraag.id, nr, titel: c.titel, soort: c.soort, nummer: r.nummer.id, formaat: c.formaat === "liggend" ? "liggend" : "staand",
    tekst: r.tekst, caption: c.caption, youtube_titel: c.youtube_titel, duur_s: r.duur, versie, status: "wacht",
  }) });
  if (oud) await PATCH(`concepten?id=eq.${oud.id}`, { status: "vervangen" });
  await PATCH(`aanvragen?id=eq.${aanvraag.id}`, { status: "concept_klaar", voortgang: null, bijgewerkt: nu() });
  log(`Concept ${nr} v${versie} staat in de studio: ${c.titel}.`); // de melding doet de bode
}

async function videoKlus(c, a) {
  if (a.status === "concept_klaar") {
    const gepakt = await PATCH(`aanvragen?id=eq.${a.id}&status=eq.concept_klaar`, { status: "goedgekeurd", bijgewerkt: nu() });
    if (!gepakt?.length) return;
  }
  const r = await maker.maakVideo(c, a, stapper(`aanvragen?id=eq.${a.id}`));
  if (r.klaar) await PATCH(`aanvragen?id=eq.${a.id}`, { status: "gemaakt", voortgang: null, bijgewerkt: nu() });
}

async function feedbackKlus(video, lijst) {
  const ids = lijst.map((f) => f.id).join(",");
  await PATCH(`feedback?id=in.(${ids})&status=eq.ontvangen`, { status: "bezig", bijgewerkt: nu() });
  try {
    // Eerdere feedback op deze video (met Claudes antwoord), zodat "akkoord" ergens bij hoort.
    const eerder = await rest(`feedback?video_nr=eq.${video.nr}&status=in.(klaar,niet_gedaan)&select=id,tekst,antwoord,status&order=id.desc&limit=6`);
    const r = await maker.verwerkFeedback(video, lijst, eerder.reverse(), stapper(`feedback?id=in.(${ids})`));
    if (!r.klaar) return;
    if (video.voorrang) await PATCH(`videos?nr=eq.${video.nr}`, { voorrang: null }).catch(() => {});
    for (const f of lijst) {
      const u = (r.uitkomst.feedback || []).find((x) => Number(x.id) === f.id);
      await PATCH(`feedback?id=eq.${f.id}`, { status: u?.gedaan ? "klaar" : "niet_gedaan", antwoord: (u?.antwoord || "Claude gaf hier geen antwoord op.").slice(0, 1000), voortgang: null, bijgewerkt: nu() });
    }
  } catch (err) {
    await PATCH(`feedback?id=in.(${ids})&status=eq.bezig`, { status: "ontvangen", voortgang: null }).catch(() => {});
    throw err;
  }
}

// ---------- welke klus? ----------
// Feedback: per video alles in één keer. Video's met voorrang eerst.
async function zoekFeedback(alleenVoorrang, mag) {
  const fb = await rest("feedback?status=eq.ontvangen&select=*&order=id");
  if (!fb.length) return null;
  const videos = await rest("videos?select=*");
  const voorrang = (nr) => Date.parse(videos.find((v) => v.nr === nr)?.voorrang || 0) || 0;
  for (const nr of [...new Set(fb.map((f) => f.video_nr))].sort((a, b) => voorrang(b) - voorrang(a))) {
    const video = videos.find((v) => v.nr === nr);
    const lijst = fb.filter((f) => f.video_nr === nr);
    if (!video || video.status === "online") {
      if (!droog) await PATCH(`feedback?id=in.(${lijst.map((f) => f.id).join(",")})`, { status: "niet_gedaan", antwoord: "Deze video staat al online en wordt niet meer aangepast. Ik neem het mee voor volgende video's.", bijgewerkt: nu() });
      continue;
    }
    if (alleenVoorrang && !video.voorrang) continue;
    const sleutel = `feedback-${lijst.map((f) => f.id).join("-")}`;
    if (mag(sleutel)) return { sleutel, doe: () => feedbackKlus(video, lijst) };
  }
  return null;
}

// Eerste vrije nummer, ook ten opzichte van de mappen op de laptop.
async function vrijNummer() {
  const v = await rest("videos?select=nr"), c = await rest("concepten?select=nr&status=neq.vervangen");
  const mappen = ["videos", "themes"].flatMap((m) => { try { return readdirSync(join(cfg.project, m)); } catch { return []; } }).map((n) => n.match(/^(\d{1,3})-/)?.[1]).filter((n) => n && n !== "99");
  return String(Math.max(9, ...[...v, ...c].map((x) => parseInt(x.nr, 10)).filter(Number.isFinite), ...mappen.map(Number)) + 1).padStart(2, "0");
}

async function volgendeKlus(overgeslagen = new Set()) {
  const staat = STAAT.lees();
  const mag = (sleutel) => !overgeslagen.has(sleutel) && magNu(staat, sleutel);
  // Een aanvraag waar de klusjesman mee stopte heeft `fout`. Tikt Blessing op "Probeer opnieuw", dan is die leeg en begint het tellen opnieuw.
  const magAanvraag = (sleutel, a) => {
    if (a.fout) return false;
    if ((staat.mislukt[sleutel] || 0) >= MAX_POGINGEN) { delete staat.mislukt[sleutel]; delete staat.storing?.[sleutel]; STAAT.bewaar(staat); }
    return mag(sleutel);
  };
  // We hebben het slot, dus er draait geen andere klus: feedback die nog op "bezig" staat is blijven hangen.
  const hangt = await rest("feedback?status=eq.bezig&select=id");
  if (hangt.length && !droog) {
    await PATCH(`feedback?id=in.(${hangt.map((f) => f.id).join(",")})&status=eq.bezig`, { status: "ontvangen", voortgang: null, bijgewerkt: nu() });
    log(`Feedback ${hangt.map((f) => f.id).join(", ")} bleef op "bezig" hangen; terug in de rij gezet.`);
  }
  // 0. Feedback op een video met voorrang gaat voor alles.
  const snel = await zoekFeedback(true, mag);
  if (snel) return snel;
  const aanvraag = async (id) => (await rest(`aanvragen?id=eq.${id}&select=*`))[0];
  // 1. Afgewezen concept waarvan de aanvraag nog openstaat: nieuwe versie.
  for (const c of await rest("concepten?status=eq.afgewezen&aanvraag_id=not.is.null&select=*&order=id")) {
    const a = await aanvraag(c.aanvraag_id), sleutel = `herschrijf-${c.id}`;
    if (a?.status !== "concept_klaar" || !magAanvraag(sleutel, a)) continue;
    return { sleutel, aanvraag: a.id, doe: () => conceptKlus({ aanvraag: a, nr: c.nr, versie: c.versie + 1, afwijzing: { tekst: c.tekst, reden: c.reden }, oud: c }) };
  }
  // 2. Goedgekeurd concept: video maken.
  for (const c of await rest("concepten?status=eq.goedgekeurd&aanvraag_id=not.is.null&select=*&order=id")) {
    const a = await aanvraag(c.aanvraag_id), sleutel = `video-${c.id}`;
    if (!["concept_klaar", "goedgekeurd"].includes(a?.status) || !magAanvraag(sleutel, a)) continue;
    return { sleutel, aanvraag: a.id, doe: () => videoKlus(c, a) };
  }
  // 3. Feedback op een video die nog niet online staat.
  const fb = await zoekFeedback(false, mag);
  if (fb) return fb;
  // 4. Nieuwe aanvraag.
  const a = (await rest("aanvragen?status=eq.ontvangen&select=*&order=id")).find((x) => magAanvraag(`aanvraag-${x.id}`, x));
  if (!a) return null;
  return { sleutel: `aanvraag-${a.id}`, aanvraag: a.id, doe: async () => conceptKlus({ aanvraag: a, nr: await vrijNummer(), versie: 1 }) };
}

// ---------- als het misgaat ----------
async function verwerkFout(err, klus) {
  const staat = STAAT.lees();
  const melding = (m) => meld(m).catch((e) => log(`Melding lukte niet: ${e.message}`));
  const zetAanvraag = (velden) => (klus.aanvraag ? PATCH(`aanvragen?id=eq.${klus.aanvraag}`, { ...velden, bijgewerkt: nu() }).catch(() => {}) : null);
  // Limiet van het abonnement: geen fout van de klus. Alles wacht een uur en gaat dan vanzelf verder.
  if (err.limiet) {
    const melden = naLimiet(staat);
    STAAT.bewaar(staat);
    log("Limiet van Claude bereikt; over een uur opnieuw.");
    await zetAanvraag({ voortgang: "Claude heeft pauze (limiet bereikt); gaat vanzelf verder" });
    if (melden) await melding({ titel: "Claude heeft even pauze", tekst: "De limiet van je Claude-abonnement is bereikt. Ik ga vanzelf verder zodra het weer kan." });
    return;
  }
  // Internet weg of laptop in slaap: niet meetellen, over tien minuten opnieuw.
  const uitkomst = naFout(staat, klus.sleutel, isStoring(err.message) || slot.geslapen());
  STAAT.bewaar(staat);
  if (uitkomst === "storing") log("Storing (internet of slaapstand): telt niet als poging, over tien minuten opnieuw.");
  const kort = err.message.replace(/\s+/g, " ").slice(0, 300);
  if (uitkomst === "gestopt") {
    await zetAanvraag({ voortgang: null, fout: kort });
    // Feedback niet laten hangen, maar uitleggen in de studio.
    if (klus.sleutel.startsWith("feedback-")) await PATCH(`feedback?id=in.(${klus.sleutel.slice(9).split("-").join(",")})&status=in.(ontvangen,bezig)`, { status: "niet_gedaan", antwoord: `Dit lukte niet automatisch: ${kort}`, voortgang: null, bijgewerkt: nu() }).catch(() => {});
  } else await zetAanvraag({ voortgang: uitkomst === "storing" ? "Even geen internet; gaat vanzelf verder" : "Ging mis; ik probeer het opnieuw" });
  if (uitkomst === "storing" && staat.storing[klus.sleutel].aantal !== MAX_STORINGEN) return;
  await melding({ titel: "Er ging iets mis bij een klus", tekst: `${kort.slice(0, 200)}\n${uitkomst !== "gestopt" ? "Ik probeer het straks opnieuw." : klus.aanvraag ? "Ik stop met deze klus. In de studio kun je op \"Probeer opnieuw\" tikken." : "Lees de uitleg in de studio."}` });
}

// ---------- starten ----------
if (!(await slot.pak())) process.exit(0);
let klus = null;
try {
  const gedaan = await doeEerste(volgendeKlus, (k) => {
    klus = k;
    if (k) log(`${droog ? "(droog) Klus" : "Klus"}: ${k.sleutel}`);
  });
  if (!gedaan && droog) log("Geen klus.");
  if (gedaan && !droog) {
    const staat = STAAT.lees();
    delete staat.limiet;
    for (const soort of ["storing", "mislukt"]) if (staat[soort]) delete staat[soort][gedaan.sleutel];
    STAAT.bewaar(staat);
  }
} catch (err) {
  log(`Fout: ${err.message}`);
  if (klus && !droog) await verwerkFout(err, klus);
} finally {
  slot.geef();
}
