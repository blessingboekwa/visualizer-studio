// Gedeeld door de bode en de klusjesman: instellingen, logboek en Supabase (zonder pakketten).
import { appendFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

export const HIER = dirname(fileURLToPath(import.meta.url));
// Voor tests: andere instellingen en een andere map voor staat, slot en logboek.
export const ENVPAD = process.env.STUDIO_ENV || join(HIER, ".env");
export const STAATMAP = process.env.STUDIO_STAATMAP ? resolve(process.env.STUDIO_STAATMAP) : HIER;
export const LOCK = join(STAATMAP, "klus.lock");
export const POORT = 47832; // eigen poort: 47831 is van de studio van Jij regelt 't
// Zelfde lijst als in supabase/schema.sql en app/app.js.
export const SOORTEN = ["verhaal", "sfeer", "aankondiging", "anders"];
export const PLATFORMS = ["tiktok", "instagram", "youtube"];

const ingevuld = (v) => (v && !v.includes("JOUW") ? v : null);

// Leest bode/.env. Geeft een fout met uitleg als er iets ontbreekt; toont nooit een waarde.
export function leesInstellingen() {
  if (!existsSync(ENVPAD)) throw new Error(`Geen ${ENVPAD}. Kopieer .env.voorbeeld naar .env en vul hem in.`);
  const env = {};
  for (const regel of readFileSync(ENVPAD, "utf8").split(/\r?\n/)) {
    const m = regel.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  for (const k of ["SUPABASE_URL", "SUPABASE_GEHEIME_SLEUTEL"]) {
    if (!ingevuld(env[k])) throw new Error(`${k} ontbreekt in bode/.env.`);
  }
  const out = resolve(HIER, env.VIDEOS_MAP || "../../../visualizer/out");
  return {
    url: env.SUPABASE_URL.replace(/\/$/, ""),
    sleutel: env.SUPABASE_GEHEIME_SLEUTEL,
    studio: (ingevuld(env.STUDIO_ADRES) || "https://blessingboekwa.github.io/visualizer-studio").replace(/\/$/, ""),
    out,
    project: resolve(HIER, env.PROJECT_MAP || join(out, "..")),
    telegramToken: ingevuld(env.TELEGRAM_TOKEN),
    telegramChat: env.TELEGRAM_CHAT_ID || null,
    vapidPubliek: env.VAPID_PUBLIEK || null,
    vapidPrive: env.VAPID_PRIVE || null,
    bufferSleutel: ingevuld(env.BUFFER_API_KEY),
    composioSleutel: leesComposio(env.COMPOSIO_ENV),
    bufferAccounts: leesAccounts(env.BUFFER_ACCOUNTS),
  };
}

// Voor de volgers. De sleutel staat op één plek: in de .env van de Jij regelt 't studio. Tests lezen hem nooit.
function leesComposio(ander) {
  if (process.env.STUDIO_ENV && !ander) return null;
  try { return ingevuld(readFileSync(resolve(HIER, ander || "../../jijregelt-studio/bode/.env"), "utf8").match(/^\s*COMPOSIO_API_KEY\s*=\s*["']?([^"'\s]+)/m)?.[1]); } catch { return null; }
}

// "tiktok:naam, instagram:naam, youtube:naam" -> { tiktok: "naam", ... }. Zonder deze lijst plaatst de bode nergens iets.
export function leesAccounts(tekst) {
  const r = {};
  for (const deel of (tekst || "").split(",")) {
    const m = deel.trim().match(/^(tiktok|instagram|youtube)\s*:\s*@?(.+)$/i);
    if (m && ingevuld(m[2])) r[m[1].toLowerCase()] = m[2].trim();
  }
  return r;
}

export function maakLog(droog, wie = "") {
  return (tekst) => {
    const regel = `${new Date().toISOString()} ${wie ? `[${wie}] ` : ""}${tekst}`;
    console.log(regel);
    if (droog) return;
    const pad = join(STAATMAP, "log", "bode.log");
    mkdirSync(join(STAATMAP, "log"), { recursive: true });
    try { if (statSync(pad).size > 3e6) renameSync(pad, join(STAATMAP, "log", "bode.oud.log")); } catch { /* er is nog geen logboek */ }
    appendFileSync(pad, regel + "\n");
  };
}

// api(): alles van Supabase. rest(): de tabellen. Een aanroep mag nooit eindeloos blijven hangen.
export function maakApi({ url, sleutel }) {
  const koppen = (extra = {}) => {
    const h = { apikey: sleutel, ...extra };
    // Oude sleutels (JWT) moeten ook als Bearer mee; nieuwe sb_secret_-sleutels niet.
    if (sleutel.startsWith("eyJ")) h.Authorization = `Bearer ${sleutel}`;
    return h;
  };
  async function api(pad, opties = {}) {
    const { minuten = 1, ...o } = opties;
    const r = await fetch(url + pad, { ...o, headers: koppen(o.headers), signal: AbortSignal.timeout(minuten * 60000) });
    const tekst = await r.text();
    if (!r.ok) throw new Error(`${o.method || "GET"} ${pad.split("?")[0]}: ${r.status} ${tekst.slice(0, 200)}`);
    return tekst ? JSON.parse(tekst) : null;
  }
  const rest = (pad, opties = {}) =>
    api(`/rest/v1/${pad}`, opties.body ? { ...opties, headers: { "Content-Type": "application/json", ...opties.headers } } : opties);
  // Een bestand uit de opslag op de laptop zetten, zonder het helemaal in het geheugen te laden.
  async function haalBestand(pad, doel, minuten = 15) {
    const r = await fetch(url + pad, { headers: koppen(), signal: AbortSignal.timeout(minuten * 60000) });
    if (!r.ok) throw new Error(`GET ${pad}: ${r.status} ${(await r.text()).slice(0, 200)}`);
    await pipeline(Readable.fromWeb(r.body), createWriteStream(doel));
  }
  return { api, rest, haalBestand };
}

// Kleine staatbestanden (json). Bestaat hij niet of is hij stuk, dan de beginstand.
export function maakStaat(naam, begin = {}, droog = false) {
  const pad = join(STAATMAP, naam);
  return {
    lees() { try { return { ...structuredClone(begin), ...JSON.parse(readFileSync(pad, "utf8")) }; } catch { return structuredClone(begin); } },
    bewaar(staat) { if (!droog) writeFileSync(pad, JSON.stringify(staat, null, 2)); },
  };
}

export const eersteRegel = (t) => String(t || "").split(/\r?\n/)[0].trim();
// Bestandsnaam uit een titel, precies zoals tools/studio_render.py dat doet.
export const veiligeTitel = (t) => String(t).replace(/[<>:"/\\|?*\x00-\x1f]/g, "").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "").slice(0, 90) || "video";
// Seconden als "1:14,6" (met cijfers achter de komma alleen als het nodig is).
export const klok = (s) => {
  const t = Math.round(Number(s) * 10) / 10;
  const rest = Math.round((t % 60) * 10) / 10;
  return `${Math.floor(t / 60)}:${rest < 10 ? "0" : ""}${String(rest).replace(".", ",")}`;
};
