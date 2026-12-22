#!/usr/bin/env node
// De bode: houdt de laptop en de studio gelijk, plant goedgekeurde video's in en start de klusjesman.
// Maakt alleen verbinding naar buiten (Supabase, Buffer); er wordt niets opengezet.
//
//   node bode.mjs              één keer bijwerken
//   node bode.mjs --blijf      blijven draaien, elke minuut bijwerken
//   node bode.mjs --droog      alleen laten zien wat er zou gebeuren
//   node bode.mjs --overzicht  kort overzicht van de studio (voor Hermes)
//   node bode.mjs --nummers    de liedjes waaruit je kunt kiezen
//   node bode.mjs --aanvraag "onderwerp" [--nummer forever] [--soort verhaal] [--datum 2027-01-15] [--toelichting "..."]
//                              vraag een nieuwe video aan (zoals de knop in de studio)
//   node bode.mjs --audio "C:\pad\liedje.wav" --titel "Naam"          voeg een nieuw liedje toe
//   node bode.mjs --audio "C:\pad\liedje.wav" --versie-van forever    nieuwe versie van een bestaand nummer
//                              bij een nieuw liedje mag ook meteen --uit en --verhaal
//   node bode.mjs --weet [forever]   wat de studio weet: alle nummers en de werkwijze voor elke video, of alles over één nummer
//   node bode.mjs --over forever [--uit 2026-12-18|onbekend] [--verhaal "..."]   releasedatum en waar het over gaat
//   node bode.mjs --onthoud "..." [--nummer forever]   onthouden bij dit nummer, of zonder --nummer voor elke video
//   node bode.mjs --vergeet 2 [--nummer forever]       regel 2 uit die lijst weghalen (nummering: zie --weet)
//   node bode.mjs --online 02,03     markeer video's als online (al gepost)
//   node bode.mjs --werk             toon open feedback, aanvragen en goedgekeurde concepten
//   node bode.mjs --statistieken [--vernieuw] [--periode 7]
//                              cijfers van TikTok, Instagram en YouTube; --vernieuw haalt eerst op
//   node bode.mjs --rapport avond  cijfers ophalen, Claude laten analyseren, lessen bewaren (LESSEN.md) en het rapport tonen
//   node bode.mjs --rapport dag|week [--vernieuw]
//                              dagrapport (gisteren geplaatst) of weekrapport (voor Telegram)
//   node bode.mjs --koppel           sleutel van Buffer invoeren en de muziekaccounts bevestigen (dubbelklik: Muziekaccounts koppelen.cmd)
//   node bode.mjs --koppel-volgers   inloggen voor het aantal volgers (dubbelklik: Volgers koppelen.cmd)
//   node bode.mjs --accounts [vast]  welke accounts in Buffer gekoppeld zijn, en of de sleutel alles mag wat nodig is;
//                                    "vast" legt ze vast als de accounts waarop gepost mag worden
//   node bode.mjs --opruimen         ruim oude bekijkversies in de opslag op (gebeurt ook elke dag vanzelf)
//   node bode.mjs --telegram-koppel  zoek je chat-id na /start aan je bot
//   node bode.mjs --test-melding     stuur één testmelding (app, anders Telegram)
//   node bode.mjs --push-sleutels    maak eenmalig de sleutels voor meldingen in de app
//
// Instellingen in bode/.env (zie .env.voorbeeld). De geheime sleutel komt nooit in de app, in git of in het logboek.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { maakBackup } from "./backup.mjs";
import { maakBijwerker } from "./bijwerken.mjs";
import { NAAM, hoortBij, maakBuffer } from "./buffer.mjs";
import { maakClaude } from "./claude.mjs";
import { maakLeren } from "./leren.mjs";
import { kanaalRegel, kiesAccounts, koppelAccounts } from "./koppelen.mjs";
import { maakMelder, maakVapidSleutels } from "./melden.mjs";
import { leesNummers, voegNummerToe } from "./nummers.mjs";
import { maakOpruimer } from "./opslag.mjs";
import { maakPoster } from "./posten.mjs";
import { isStoring } from "./rij.mjs";
import { maakStatistieken } from "./statistieken.mjs";
import { maakVolgers } from "./volgers.mjs";
import { faseTekst, leesOver, onthoud, vergeet, watWeten, zetOver } from "./weten.mjs";
import { ENVPAD, HIER, LOCK, POORT, SOORTEN, STAATMAP, klok, leesInstellingen, maakApi, maakLog, maakStaat } from "./studio.mjs";

const VERSIE = "1";
const ELKE = 60 * 1000; // elke minuut: snel reageren, kost bijna niets
const UUR = 60 * 60 * 1000;
const DAG = 24 * UUR;

const args = process.argv.slice(2);
const heeft = (vlag) => args.includes(vlag);
const waarde = (vlag) => { const v = heeft(vlag) ? args[args.indexOf(vlag) + 1] || "" : ""; return v.startsWith("--") ? "" : v; };
const droog = heeft("--droog"), blijf = heeft("--blijf");
function stop(tekst) {
  console.error(tekst);
  process.exit(1);
}

let cfg;
try { cfg = leesInstellingen(); } catch (err) { stop(err.message); }
const log = maakLog(droog);
const { api, rest, haalBestand } = maakApi(cfg);
const STAAT = maakStaat("staat.json", { gemeld: [] }, droog);
const media = maakStaat("media-staat.json", { hash: {}, duur: {} }, droog);
const meld = maakMelder(cfg, log, droog);
const werk = maakBijwerker({ cfg, api, rest, haalBestand, log, meld, droog, media });
const planRonde = maakPoster({ cfg, rest, log, meld, droog });
const stats = maakStatistieken({ cfg, rest, log, droog });
const volgers = maakVolgers({ cfg, rest, log, droog });
const ruimOp = maakOpruimer({ cfg, api, rest, log, droog });
const gekoppeld = cfg.bufferSleutel ? Object.entries(cfg.bufferAccounts) : []; // [platform, naam]

// ---------- elke minuut ----------
// Elke drie uur de statistieken ophalen: Buffer telt één keer per dag, maar zo staat een nieuwe video er snel bij. Mislukt het, dan over een uur opnieuw.
async function statRonde(staat) {
  if (!gekoppeld.length) return;
  if (Date.now() - (staat.statPoging || 0) < (staat.statFout ? UUR : 3 * UUR)) return;
  staat.statPoging = Date.now();
  try {
    await stats.haalOp();
    staat.statFout = false;
  } catch (err) {
    staat.statFout = true;
    log(`Statistieken: ${err.message}`);
    await stats.bewaarFout(err);
  }
}
// Vier keer per dag het aantal volgers (Composio). Na de cijfers van Buffer, zodat een fout in de app blijft staan.
async function volgersRonde(staat) {
  if (!gekoppeld.length || !cfg.composioSleutel) return;
  if (Date.now() - (staat.volgersPoging || 0) < (staat.volgersFout ? UUR : 6 * UUR)) return;
  staat.volgersPoging = Date.now();
  try {
    await volgers.haalOp();
    staat.volgersFout = false;
  } catch (err) {
    staat.volgersFout = true;
    log(err.message);
    await stats.bewaarFout(err);
  }
}
// Elke twee uur verse cijfers per video. Niet vaker: Jij regelt 't deelt dezelfde 10.000 gratis verzoeken per maand.
async function verseCijfers() { try { await volgers.haalVideos(); } finally { await stats.telDagen(); } } // ook als één platform hapert
async function versRonde(staat) {
  if (!gekoppeld.length || !cfg.composioSleutel || Date.now() - (staat.versPoging || 0) < 2 * UUR) return;
  staat.versPoging = Date.now();
  await verseCijfers();
}
async function opslagRonde(staat) {
  if (Date.now() - (staat.opgeruimd || 0) < DAG) return;
  staat.opgeruimd = Date.now();
  const r = await ruimOp();
  if (r.vol) await meld({ titel: "De opslag van de studio is bijna vol", tekst: `Er staat ${r.mb} MB aan bekijkversies. Markeer video's die online staan in de studio; dan ruim ik ze op.` });
}

let bezig = false, offline = false;
async function ronde() {
  if (bezig) return; // de vorige ronde is nog aan het uploaden
  bezig = true;
  const staat = STAAT.lees();
  try {
    const { gemeld } = staat;
    if (!droog) await rest("bode_status", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ id: 1, laatst_gezien: new Date().toISOString(), versie: VERSIE, platforms: gekoppeld.map((x) => x.join(":")) }) });
    if (offline) { log("De verbinding is terug."); offline = false; }
    // Eerst wat snel moet; daarna het zware werk. Gaat er één ding mis, dan gaat de rest gewoon door.
    for (const [naam, doe] of [
      ["Ontvangen", () => werk.ontvang()], ["Posten", planRonde], ["Nummers", () => werk.nummers(staat)], ["Video's", () => werk.videos(staat)],
      ["Meldingen", () => werk.meldKlaar(staat)], ["Statistieken", () => statRonde(staat)], ["Volgers", () => volgersRonde(staat)], ["Verse cijfers", () => versRonde(staat)], ["Opruimen", () => opslagRonde(staat)],
    ]) {
      try { await doe(); } catch (err) {
        if (isStoring(err.message)) throw err;
        log(`${naam}: ${err.message}`);
      }
    }
    staat.gemeld = gemeld.slice(-500);
    if (droog) log("Klaar (droog: er is niets veranderd).");
  } catch (err) {
    // Zonder internet één regel in het logboek, niet elke minuut een.
    if (!isStoring(err.message)) log(`Fout: ${err.message}`);
    else if (!offline) { log(`Geen verbinding (${err.message.slice(0, 120)}). Ik blijf het proberen.`); offline = true; }
    if (!blijf) process.exitCode = 1;
  } finally {
    STAAT.bewaar(staat);
    bezig = false;
  }
}

// De klusjesman (klus.mjs) los starten, zonder erop te wachten: een klus kan een uur duren
// en de bode moet intussen doordraaien. klus.mjs zorgt zelf dat er nooit twee tegelijk draaien.
function startKlus() {
  if (droog) return;
  try {
    spawn(process.execPath, [join(HIER, "klus.mjs")], { cwd: HIER, detached: true, stdio: "ignore", windowsHide: true }).unref();
  } catch (err) { log(`Klus niet gestart: ${err.message}`); }
}

// ---------- overzichten ----------
async function toonWerk() {
  const fb = await rest("feedback?status=in.(nieuw,ontvangen,bezig)&select=*&order=id");
  const av = await rest("aanvragen?status=in.(nieuw,ontvangen,concept_klaar,goedgekeurd)&select=*&order=id");
  const co = await rest("concepten?status=in.(wacht,goedgekeurd,afgewezen)&select=*&order=id");
  const regels = [];
  for (const f of fb) regels.push(`FEEDBACK ${f.id} · video ${f.video_nr} v${f.versie} · ${f.over === "caption" ? "caption" : `bij ${f.tijdstip_s}s`} · ${f.status}${f.voortgang ? ` · ${f.voortgang}` : ""}\n  ${f.tekst}`);
  for (const a of av) regels.push(`AANVRAAG ${a.id} · ${a.soort}${a.nummer ? ` · nummer ${a.nummer}` : ""}${a.postdatum ? ` · posten ${a.postdatum}` : ""} · ${a.status}${a.voortgang ? ` · ${a.voortgang}` : ""}${a.fout ? `\n  GESTOPT: ${a.fout}` : ""}\n  ${a.onderwerp}${a.toelichting ? `\n  ${a.toelichting}` : ""}`);
  for (const c of co) regels.push(`CONCEPT ${c.id} · ${c.nr} ${c.titel} v${c.versie} · ${c.status}${c.reden ? `\n  reden: ${c.reden}` : ""}${c.aangepaste_tekst ? "\n  (met aanpassing van Blessing)" : ""}`);
  console.log(regels.length ? regels.join("\n\n") : "Niets te doen.");
}

// Kort overzicht van de studio, zonder geheimen en zonder links die verlopen.
async function toonOverzicht() {
  const v = await rest("videos?select=nr,titel,status&order=nr");
  const co = await rest("concepten?status=eq.wacht&select=id,nr,titel&order=id");
  const av = await rest("aanvragen?status=in.(nieuw,ontvangen,concept_klaar,goedgekeurd)&select=onderwerp,soort,status,voortgang,fout&order=id");
  const fb = await rest("feedback?status=in.(nieuw,ontvangen,bezig)&select=video_nr,tekst&order=id");
  const pl = await rest("inplanningen?status=in.(nieuw,bezig,ingepland)&select=video_nr,tijd,platforms&order=tijd");
  const nm = await rest("nummers?select=id,titel&order=volgorde");
  const groep = (...st) => v.filter((x) => st.includes(x.status)).map((x) => `${x.nr} ${x.titel}`);
  const wanneer = (iso) => new Date(iso).toLocaleString("nl-NL", { timeZone: "Europe/Amsterdam", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  console.log([
    `Wacht op Blessing (video's): ${groep("wacht", "aangepast").join("; ") || "geen"}`,
    `Wacht op Blessing (concepten): ${co.map((c) => `${c.nr} ${c.titel}`).join("; ") || "geen"}`,
    `Goedgekeurd, nog niet online: ${groep("goedgekeurd").join("; ") || "geen"}`,
    `Ingepland: ${pl.map((p) => `${p.video_nr} op ${wanneer(p.tijd)} (${p.platforms.join(", ")})`).join("; ") || "geen"}`,
    `Online: ${groep("online").map((x) => x.split(" ")[0]).join(", ") || "geen"}`,
    `Aanvragen in behandeling: ${av.filter((a) => a.status !== "concept_klaar").map((a) => `${a.onderwerp} (${a.fout ? "gestopt, in de studio kun je op Probeer opnieuw tikken" : a.voortgang || a.status})`).join("; ") || "geen"}`,
    `Open feedback: ${fb.map((f) => `video ${f.video_nr}: ${f.tekst.slice(0, 80)}`).join("; ") || "geen"}`,
    `Nummers: ${nm.map((n) => `${n.titel} (${n.id})`).join("; ") || "geen"}`,
    `Studio: ${cfg.studio}`,
  ].join("\n"));
}

function toonNummers() {
  const lijst = leesNummers(cfg.project), duur = media.lees().duur;
  if (!lijst.length) return console.log("Er staat nog geen nummer in de map audio.");
  for (const n of lijst) {
    const d = duur[join(cfg.project, "audio", n.bestand)]?.duur;
    console.log(`${n.id}: ${n.titel}${d ? ` (${klok(Math.floor(d))})` : ""}, ${faseTekst(n)}, bestand ${n.bestand}${n.oudere?.length ? `, ${n.oudere.length} oudere ${n.oudere.length === 1 ? "versie" : "versies"}` : ""}`);
  }
}

// ---------- iets toevoegen ----------
// Nieuwe video aanvragen, net als de knop in de studio. De klusjesman maakt er een concept van.
async function maakAanvraag() {
  const onderwerp = waarde("--aanvraag").trim(), soort = waarde("--soort") || "anders", datum = waarde("--datum"), nummer = waarde("--nummer");
  if (onderwerp.length < 3 || onderwerp.length > 300) stop("Geef een onderwerp van 3 tot 300 tekens.");
  if (!SOORTEN.includes(soort)) stop(`Soort moet een van deze zijn: ${SOORTEN.join(", ")}.`);
  if (datum && !/^\d{4}-\d{2}-\d{2}$/.test(datum)) stop("Datum als JJJJ-MM-DD.");
  const nummers = leesNummers(cfg.project);
  if (nummer && !nummers.some((n) => n.id === nummer)) stop(`Ik ken geen nummer "${nummer}". Kies uit: ${nummers.map((n) => `${n.id} (${n.titel})`).join(", ")}.`);
  if (!nummer && nummers.length > 1) stop(`Bij welk nummer? Geef --nummer met een van deze: ${nummers.map((n) => `${n.id} (${n.titel})`).join(", ")}.`);
  const rij = { onderwerp, soort, nummer: nummer || nummers[0]?.id || null, postdatum: datum || null, toelichting: waarde("--toelichting").slice(0, 3000) || null, status: "nieuw" };
  if (droog) return console.log("(droog) Aanvraag:", JSON.stringify(rij));
  await rest("aanvragen", { method: "POST", body: JSON.stringify(rij) });
  log(`Aanvraag gemaakt via de opdrachtregel: ${onderwerp}`);
  console.log("De aanvraag staat in de studio. Binnen een paar minuten komt er een concept om goed te keuren.");
}

// Liedje toevoegen vanaf een bestand op de laptop (Hermes doet dit met een bestand uit Telegram).
async function voegAudioToe() {
  const bron = waarde("--audio"), versieVan = waarde("--versie-van"), titel = waarde("--titel");
  if (!bron) stop('Gebruik: --audio "pad naar het bestand" met --titel "naam" of --versie-van nummer.');
  if (Boolean(titel) === Boolean(versieVan)) stop(`Is dit een nieuw liedje of een nieuwe versie? Geef --titel "naam" voor een nieuw liedje, of --versie-van met een van deze: ${leesNummers(cfg.project).map((n) => `${n.id} (${n.titel})`).join(", ")}.`);
  if (droog) return console.log(`(droog) ${versieVan ? `Nieuwe versie van ${versieVan}` : `Nieuw liedje "${titel}"`}: ${bron}`);
  await metUitleg(async () => {
    const over = { uit: waarde("--uit"), verhaal: waarde("--verhaal") }, extra = Object.keys(leesOver(over)).length > 0; // eerst controleren, dan pas toevoegen
    const r = await voegNummerToe({ project: cfg.project, bron: resolve(bron), soort: versieVan ? "versie" : "nieuw", titel, nummerId: versieVan });
    log(`Liedje toegevoegd via de opdrachtregel: ${r.titel} (${r.bestand}).`);
    console.log(r.antwoord);
    if (extra) console.log(zetOver(cfg.project, r.id, over));
  });
}
// Fouten met .uitleg zijn bedoeld om aan Blessing te laten zien; de rest is een echte fout.
async function metUitleg(doe) {
  try { await doe(); } catch (err) {
    if (!err.uitleg) throw err;
    stop(err.message);
  }
}

// ---------- weten en onthouden ----------
const vastleggen = (doe) => () => metUitleg(() => {
  if (droog) return console.log("(droog) er wordt niets vastgelegd.");
  const antwoord = doe();
  log(`Vastgelegd via de opdrachtregel: ${antwoord.split("\n")[0].slice(0, 120)}`);
  console.log(antwoord);
});

async function markeerOnline() {
  const nrs = waarde("--online").split(",").map((s) => s.trim()).filter((s) => /^\d{2,3}$/.test(s));
  if (!nrs.length) stop("Gebruik: node bode.mjs --online 02,03");
  log(`Markeer als online: ${nrs.join(", ")}`);
  if (!droog) await rest(`videos?nr=in.(${nrs.join(",")})`, { method: "PATCH", body: JSON.stringify({ status: "online", bijgewerkt: new Date().toISOString() }) });
}

// ---------- eenmalig instellen ----------
// Zet één regel in .env, zonder de rest te veranderen of te tonen.
function zetInEnv(naam, inhoud) {
  const env = readFileSync(ENVPAD, "utf8"), regel = new RegExp(`^${naam}=.*$`, "m");
  writeFileSync(ENVPAD, regel.test(env) ? env.replace(regel, () => `${naam}=${inhoud}`) : `${env.trimEnd()}\n${naam}=${inhoud}\n`);
}

// Na /start aan je bot: chat-id opzoeken en in .env zetten (zonder de token te tonen).
async function koppelTelegram() {
  if (!cfg.telegramToken) stop("TELEGRAM_TOKEN ontbreekt in bode/.env.");
  const data = await (await fetch(`https://api.telegram.org/bot${cfg.telegramToken}/getUpdates`)).json();
  if (!data.ok) stop("Telegram gaf een fout. Klopt de token?");
  const chats = [...new Map(data.result.map((u) => u.message?.chat).filter((c) => c && c.type === "private").map((c) => [c.id, c])).values()];
  if (chats.length !== 1) stop(chats.length ? `Meer dan één chat gevonden (${chats.length}); stuur /start alleen vanaf je eigen account.` : "Geen chat gevonden. Stuur eerst /start aan je bot in Telegram.");
  zetInEnv("TELEGRAM_CHAT_ID", chats[0].id);
  console.log(`Gekoppeld aan de chat van ${chats[0].first_name || "jou"}.`);
}

// Sleutelpaar voor meldingen. Het geheime deel gaat alleen in .env; het openbare deel hoort in app/config.js (pushSleutel).
function maakPushSleutels() {
  let env = readFileSync(ENVPAD, "utf8");
  if (/^VAPID_PRIVE=.+$/m.test(env)) return console.log("Er zijn al sleutels. Openbare sleutel:", (env.match(/^VAPID_PUBLIEK=(.*)$/m) || [])[1]);
  const { publiek, prive } = maakVapidSleutels();
  env = env.replace(/^VAPID_(PUBLIEK|PRIVE)=.*\r?\n?/gm, "").replace(/\s*$/, `\nVAPID_PUBLIEK=${publiek}\nVAPID_PRIVE=${prive}\n`);
  writeFileSync(ENVPAD, env);
  console.log("Sleutels gemaakt. Openbare sleutel (voor app/config.js):", publiek);
}

// Statistieken of rapport tonen (Hermes stuurt de uitvoer door naar Telegram).
async function toonStatistieken() {
  const rapport = heeft("--rapport") ? waarde("--rapport") : null;
  if (rapport === "avond" && gekoppeld.length) return avondRapport();
  if (rapport !== null && !["dag", "week"].includes(rapport)) stop("Gebruik: --rapport avond, --rapport dag of --rapport week");
  if (!gekoppeld.length) return console.log("Er zijn nog geen cijfers: de muziekaccounts zijn nog niet gekoppeld in Buffer.");
  if (heeft("--vernieuw")) {
    try { await stats.haalOp(); if (cfg.composioSleutel) await verseCijfers(); } catch (err) {
      log(`Statistieken: ${err.message}`);
      console.log("Nieuwe cijfers ophalen lukte niet; dit zijn de laatst bewaarde.\n");
    }
  }
  const periode = Math.min(366, Math.max(1, parseInt(waarde("--periode"), 10) || 7));
  console.log(rapport === "dag" ? await stats.dagrapport() : rapport === "week" ? await stats.weekrapport() : await stats.overzicht(periode));
}

// Wat er in Buffer gekoppeld is, en welke daarvan zijn ingesteld (alleen daar post de bode op).
// Vastleggen gebeurt pas nadat Blessing de namen heeft gezien.
async function toonAccounts() {
  if (!cfg.bufferSleutel) stop("Er is nog geen Buffer-sleutel. Dubbelklik op \"Muziekaccounts koppelen\" in de map visualizer-studio.");
  const { kanalen, mist } = await maakBuffer({ sleutel: cfg.bufferSleutel }).controle();
  for (const k of kanalen) console.log(`${kanaalRegel(k)} (${gekoppeld.some(([p, n]) => hoortBij(k, p, n)) ? "ingesteld" : "nog niet ingesteld"})`);
  if (!kanalen.length) console.log("Er is nog geen account gekoppeld in Buffer.");
  for (const [p, n] of gekoppeld) if (!kanalen.some((k) => hoortBij(k, p, n))) console.log(`Ingesteld maar niet gevonden: ${NAAM[p]} "${n}".`);
  if (waarde("--accounts") === "vast") {
    zetInEnv("BUFFER_ACCOUNTS", kiesAccounts(kanalen));
    console.log("Vastgelegd. Binnen vijf minuten kun je in de app op deze accounts inplannen.");
  }
  console.log(mist.length ? `De sleutel mag niet alles:\n- ${mist.join("\n- ")}` : kanalen.length ? "De sleutel mag alles wat nodig is." : "");
}

// Het laatste rapport voor in de app: één bestandje in de afgeschermde map van de video's.
const bewaarOnline = (rapport) => api("/storage/v1/object/videos/rapport/laatste.json", { method: "POST", headers: { "Content-Type": "application/json", "x-upsert": "true", "Cache-Control": "no-cache" }, body: JSON.stringify(rapport) });
// Het avondrapport: verse cijfers, dan leert Claude ervan. Mislukt er iets, dan komt er toch een rapport.
async function avondRapport() {
  for (const doe of [() => stats.haalOp(), () => volgers.haalOp(), verseCijfers]) await doe().catch((err) => log(err.message));
  console.log(await maakLeren({ cfg, rest, bewaarOnline, volgers, claude: maakClaude({ project: cfg.project, log }), log, droog }).avond());
}

// ---------- starten ----------
const OPDRACHTEN = {
  "--online": markeerOnline, "--werk": toonWerk, "--overzicht": toonOverzicht, "--nummers": toonNummers, "--aanvraag": maakAanvraag, "--audio": voegAudioToe,
  "--weet": () => metUitleg(() => console.log(watWeten(cfg.project, waarde("--weet")))),
  "--over": vastleggen(() => zetOver(cfg.project, waarde("--over"), { uit: waarde("--uit"), verhaal: waarde("--verhaal") })),
  "--onthoud": vastleggen(() => onthoud(cfg.project, waarde("--onthoud"), waarde("--nummer"))),
  "--vergeet": vastleggen(() => vergeet(cfg.project, waarde("--vergeet"), waarde("--nummer"))),
  "--telegram-koppel": koppelTelegram, "--push-sleutels": maakPushSleutels, "--statistieken": toonStatistieken, "--rapport": toonStatistieken, "--accounts": toonAccounts,
  "--koppel": () => koppelAccounts({ sleutel: cfg.bufferSleutel, zetInEnv }),
  "--koppel-volgers": () => volgers.koppel({ naKoppelen: verseCijfers }),
  "--opruimen": async () => { const r = await ruimOp(); console.log(`In gebruik: ${r.mb} MB van ongeveer 1000 MB.`); },
  "--test-melding": async () => console.log((await meld({ titel: "Test vanuit de visualizer studio", tekst: "Meldingen werken." })) ? "Testmelding verstuurd." : "Niet verstuurd."),
};
const opdracht = Object.keys(OPDRACHTEN).find(heeft);
if (opdracht) {
  try { await OPDRACHTEN[opdracht](); } catch (err) {
    log(`Fout: ${err.message}`);
    process.exitCode = 1;
  }
} else if (!blijf) await ronde();
else {
  // Er mag maar één bode tegelijk draaien. De Taakplanner start hem elke 5 minuten; draait hij al, dan stopt deze
  // nieuwe meteen. Een poort op de eigen laptop dient als slot: die komt vanzelf vrij als de bode stopt of crasht.
  const { createServer } = await import("node:net");
  const slot = createServer();
  const vrij = await new Promise((ok) => {
    slot.once("error", () => ok(false));
    slot.listen(POORT, "127.0.0.1", () => ok(true));
  });
  if (!vrij) process.exit(0);
  slot.unref();
  log("De bode draait. Elke minuut kijkt hij of er iets nieuws is.");
  // Eén keer per dag een back-up van het visualizer-project naar GitHub (zie backup.mjs).
  const backup = maakBackup({ project: cfg.project, map: STAATMAP, lock: LOCK, log, meld });
  const envTijd = () => { try { return statSync(ENVPAD).mtimeMs; } catch { return 0; } }, begonnen = envTijd();
  const elkeKeer = async () => {
    if (bezig) return;
    // Een nieuwe sleutel of een nieuw account? Dan stoppen: de Taakplanner start hem binnen vijf minuten opnieuw.
    if (envTijd() !== begonnen) { log("De instellingen zijn veranderd; ik begin zo opnieuw."); process.exit(0); }
    await ronde();
    if (!droog) await backup().catch((err) => log(`Back-up: ${err.message}`));
    startKlus();
  };
  setInterval(elkeKeer, ELKE);
  elkeKeer();
}
