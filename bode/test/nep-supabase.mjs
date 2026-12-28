// Een klein nagemaakt Supabase voor tests: tabellen, opslag en inloggen, alleen in het geheugen.
// Leest supabase/schema.sql: een kolom of status die daar niet in staat, geeft net als in het echt een fout.
// Regels (RLS) doet hij niet na; wel welke kolommen de app mag invullen.
//
//   import { startNep } from "./test/nep-supabase.mjs"
//   node bode/test/nep-supabase.mjs 8787     ook de app openen op http://localhost:8787 (elk mailadres, wachtwoord "test")
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
export const SLEUTEL = "sb_secret_test";
const JWT = ["{}", JSON.stringify({ sub: "gebruiker", role: "authenticated", exp: 4102444800 }), "x"].map((x) => Buffer.from(x).toString("base64url")).join(".");

export function leesSchema() {
  const sql = readFileSync(join(REPO, "supabase", "schema.sql"), "utf8").replace(/--[^\n]*/g, "");
  const tabellen = {};
  for (const [, naam, binnen] of sql.matchAll(/create table if not exists public\.(\w+) \(\n([\s\S]*?)\n\);/g)) {
    const t = (tabellen[naam] = { kolommen: {}, pk: [], insert: [], update: [] });
    for (const d of binnen.replace(/\n {4,}/g, " ").split("\n").map((r) => r.trim().replace(/,$/, ""))) {
      const pk = d.match(/^primary key \((.*)\)$/);
      if (pk) { t.pk = pk[1].split(/,\s*/); continue; }
      if (/^check\b/.test(d)) continue;
      const [, kolom, type] = d.match(/^(\w+) ([\w[\]]+)/);
      if (/primary key/.test(d)) t.pk = [kolom];
      const standaard = d.match(/default ('(?:[^']*)'|[\w.]+(?:\(\))?)/)?.[1];
      t.kolommen[kolom] = { type, verplicht: /not null|primary key/.test(d), standaard, identiteit: /generated always as identity/.test(d), keuze: d.match(new RegExp(`${kolom} in \\(([^)]*)\\)`))?.[1].match(/'([^']*)'/g).map((x) => x.slice(1, -1)) };
    }
  }
  for (const [, wat, kolommen, naam] of sql.matchAll(/grant (insert|update) \(([^)]*)\) on public\.(\w+) to authenticated/g)) tabellen[naam][wat] = kolommen.split(/,\s*/);
  return tabellen;
}

export async function startNep({ poort = 0, app = false } = {}) {
  const schema = leesSchema(), db = Object.fromEntries(Object.keys(schema).map((t) => [t, []]));
  const bakken = { videos: new Map(), audio: new Map() }, verzoeken = [];
  let teller = 100, uit = false;
  const fout = (code, status, message) => { throw Object.assign(new Error(message), { code, status }); };

  const zelfdeWaarde = (a, b) => (typeof a === "number" ? a === Number(b) : typeof a === "boolean" ? String(a) === b : a === b);
  const vergelijk = (a, b) => { const [x, y] = [a, b].map((v) => (typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v) ? Date.parse(v) : typeof v === "string" && v !== "" && !Number.isNaN(Number(v)) ? Number(v) : v)); return x < y ? -1 : x > y ? 1 : 0; };
  function test(rij, kolom, regel) {
    if (regel.startsWith("not.")) return !test(rij, kolom, regel.slice(4));
    const [, op, w] = regel.match(/^(\w+)\.([\s\S]*)$/), v = rij[kolom];
    if (op === "is") return w === "null" ? v == null : String(v) === w;
    if (v == null) return false;
    if (op === "eq") return zelfdeWaarde(v, w);
    if (op === "neq") return !zelfdeWaarde(v, w);
    if (op === "in") return w.slice(1, -1).split(",").some((x) => zelfdeWaarde(v, x.replace(/^"|"$/g, "")));
    const c = vergelijk(v, w);
    return op === "gt" ? c > 0 : op === "gte" ? c >= 0 : op === "lt" ? c < 0 : op === "lte" ? c <= 0 : fout("PGRST100", 400, `onbekende vergelijking ${op}`);
  }
  function controleer(tabel, velden, wat, dienst) {
    const t = schema[tabel];
    for (const [k, v] of Object.entries(velden)) {
      const kol = t.kolommen[k] || fout("PGRST204", 400, `kolom ${k} staat niet in ${tabel}`);
      if (!dienst && !t[wat].includes(k)) fout("42501", 403, `de app mag ${tabel}.${k} niet invullen`);
      if (v == null && kol.verplicht) fout("23502", 400, `${tabel}.${k} mag niet leeg zijn`);
      if (v != null && kol.keuze && !kol.keuze.includes(v)) fout("23514", 400, `${tabel}.${k} mag niet "${v}" zijn`);
    }
  }
  const standaard = (kol) => { const s = kol.standaard; if (s === "'{}'" && kol.type.endsWith("[]")) return []; return s === undefined ? null : s === "now()" ? new Date().toISOString() : s.startsWith("'") ? (kol.type === "jsonb" ? JSON.parse(s.slice(1, -1)) : s.slice(1, -1)) : /^\d+$/.test(s) ? Number(s) : null; };

  function tabelVerzoek(method, tabel, q, body, prefer, dienst) {
    const t = schema[tabel] || fout("PGRST205", 404, `tabel ${tabel} bestaat niet`), rijen = db[tabel];
    const filters = [...q].filter(([k]) => !["select", "order", "limit", "offset", "columns", "on_conflict"].includes(k));
    for (const [k] of filters) if (!t.kolommen[k]) fout("42703", 400, `kolom ${tabel}.${k} bestaat niet`);
    const past = (r) => filters.every(([k, v]) => test(r, k, v));
    const kies = (lijst) => {
      const s = q.get("select") || "*";
      if (s === "*") return structuredClone(lijst);
      const ks = s.split(",");
      for (const k of ks) if (!t.kolommen[k]) fout("42703", 400, `kolom ${tabel}.${k} bestaat niet`);
      return lijst.map((r) => Object.fromEntries(ks.map((k) => [k, structuredClone(r[k])])));
    };
    if (method === "GET") {
      let r = rijen.filter(past);
      const orde = (q.get("order") || "").split(",").filter(Boolean).map((o) => o.split("."));
      for (const [k] of orde) if (!t.kolommen[k]) fout("42703", 400, `kolom ${tabel}.${k} bestaat niet`);
      r = r.toSorted((a, b) => { for (const [k, richting] of orde) { const c = vergelijk(a[k], b[k]); if (c) return richting === "desc" ? -c : c; } return 0; });
      const van = Number(q.get("offset")) || 0;
      return kies(r.slice(van, van + (Number(q.get("limit")) || 1000)));
    }
    if (method === "DELETE") { const weg = rijen.filter(past); db[tabel] = rijen.filter((r) => !weg.includes(r)); return []; }
    if (method === "PATCH") {
      controleer(tabel, body, "update", dienst);
      const r = rijen.filter(past);
      for (const x of r) Object.assign(x, structuredClone(body));
      return prefer.includes("representation") ? kies(r) : [];
    }
    const nieuw = [].concat(body).map((velden) => {
      controleer(tabel, velden, "insert", dienst);
      const bestaand = prefer.includes("merge-duplicates") && rijen.find((r) => t.pk.every((k) => velden[k] !== undefined && r[k] === velden[k]));
      if (bestaand) return Object.assign(bestaand, structuredClone(velden));
      const r = Object.fromEntries(Object.entries(t.kolommen).map(([k, kol]) => [k, kol.identiteit ? ++teller : standaard(kol)]));
      Object.assign(r, structuredClone(velden));
      for (const [k, kol] of Object.entries(t.kolommen)) if (kol.verplicht && r[k] == null && !/uuid/.test(kol.type)) fout("23502", 400, `${tabel}.${k} mag niet leeg zijn`);
      if (rijen.some((x) => t.pk.every((k) => x[k] === r[k]))) fout("23505", 409, `dubbel in ${tabel}`);
      rijen.push(r);
      return r;
    });
    return prefer.includes("representation") ? kies(nieuw) : [];
  }

  // Net als bij Supabase staat de database op een ander adres dan de app, dus de browser vraagt eerst toestemming (CORS).
  const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,HEAD,OPTIONS", "access-control-allow-headers": "authorization,apikey,content-type,x-client-info,prefer,range,accept-profile,content-profile,x-supabase-api-version,x-retry-count,x-upsert", "access-control-expose-headers": "content-range" };
  function stuur(res, status, body, koppen = {}) { res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body), ...CORS, ...koppen }); res.end(body); }
  function stuurBestand(req, res, inhoud, type) {
    const m = (req.headers.range || "").match(/bytes=(\d+)-(\d*)/);
    if (!m) return stuur(res, 200, inhoud, { "content-type": type, "accept-ranges": "bytes" });
    const van = Number(m[1]), tot = m[2] ? Number(m[2]) : inhoud.length - 1;
    stuur(res, 206, inhoud.subarray(van, tot + 1), { "content-type": type, "accept-ranges": "bytes", "content-range": `bytes ${van}-${tot}/${inhoud.length}` });
  }
  const sessie = (email) => ({ access_token: JWT, token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "r", user: { id: "gebruiker", aud: "authenticated", role: "authenticated", email, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } });

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost"), pad = decodeURIComponent(url.pathname);
    const stukken = [];
    for await (const d of req) stukken.push(d);
    const ruw = Buffer.concat(stukken);
    if (uit) return res.destroy();
    if (req.method === "OPTIONS") return stuur(res, 200, "");
    try {
      const json = () => (ruw.length ? JSON.parse(ruw) : {});
      if (!/^\/(rest|storage|auth|realtime)\//.test(pad)) return app ? appBestand(pad, res) : stuur(res, 404, "{}");
      verzoeken.push(`${req.method} ${url.pathname}${decodeURIComponent(url.search)}`);
      if (pad.startsWith("/auth/v1/")) {
        if (pad.endsWith("/token")) { const b = json(); return url.searchParams.get("grant_type") === "password" && b.password !== "test" ? stuur(res, 400, JSON.stringify({ error_code: "invalid_credentials", msg: "Invalid login credentials" })) : stuur(res, 200, JSON.stringify(sessie(b.email))); }
        return stuur(res, 200, pad.endsWith("/user") ? JSON.stringify(sessie("test@example.invalid").user) : "{}");
      }
      const dienst = req.headers.apikey === SLEUTEL, getekend = /^\/storage\/v1\/object\/sign\//.test(pad) && req.method === "GET";
      if (!dienst && !getekend && req.headers.authorization !== `Bearer ${JWT}`) fout("42501", 401, "geen toegang");
      if (pad.startsWith("/rest/v1/rpc/")) {
        const b = json(), v = db.videos.find((x) => x.nr === b.p_nr), a = db.aanvragen.find((x) => x.id === b.p_id);
        ({ zet_voorrang: () => { v.voorrang = b.p_aan ? new Date().toISOString() : null; }, markeer_online: () => { v.status = "online"; }, verwijder_video: () => { db.verwijderd.push({ nr: v.nr, titel: v.titel, gevraagd: new Date().toISOString(), klaar: null }); db.videos.splice(db.videos.indexOf(v), 1); for (const t of ["feedback", "inplanningen"]) db[t] = db[t].filter((x) => x.video_nr !== v.nr); }, probeer_opnieuw: () => { a.fout = null; a.voortgang = null; } })[pad.slice(13)]();
        return stuur(res, 204, "");
      }
      if (pad.startsWith("/rest/v1/")) return stuur(res, 200, JSON.stringify(tabelVerzoek(req.method, pad.slice(9), url.searchParams, req.method === "GET" || req.method === "DELETE" ? null : json(), String(req.headers.prefer || ""), dienst)));

      // ---------- opslag ----------
      const [, actie, bak, bestand] = pad.match(/^\/storage\/v1\/object\/(?:(list|sign)\/)?(\w+)(?:\/(.+))?$/) || fout("404", 404, "onbekend pad");
      const b = bakken[bak] || fout("404", 404, `bak ${bak} bestaat niet`);
      if (actie === "list") {
        const { prefix, limit = 100, offset = 0 } = json(), begin = prefix ? `${prefix}/` : "", namen = new Map();
        for (const [p, x] of b) if (p.startsWith(begin)) { const [eerste, ...over] = p.slice(begin.length).split("/"); namen.set(eerste, over.length ? { name: eerste, id: null } : { name: eerste, id: p, created_at: x.gemaakt, metadata: { size: x.inhoud.length } }); }
        return stuur(res, 200, JSON.stringify([...namen.values()].slice(offset, offset + limit)));
      }
      if (getekend) return b.has(bestand) ? stuurBestand(req, res, b.get(bestand).inhoud, b.get(bestand).type) : stuur(res, 404, "{}");
      if (actie === "sign") return stuur(res, 200, JSON.stringify(bestand ? { signedURL: `/object/sign/${bak}/${bestand}?token=t` } : json().paths.map((path) => ({ path, signedURL: b.has(path) ? `/object/sign/${bak}/${path}?token=t` : null, error: b.has(path) ? null : "weg" }))));
      if (req.method === "DELETE") { for (const p of json().prefixes || [bestand]) b.delete(p); return stuur(res, 200, "[]"); }
      if (req.method === "GET") return b.has(bestand) ? stuurBestand(req, res, b.get(bestand).inhoud, b.get(bestand).type) : stuur(res, 404, "{}");
      if (ruw.length > 52428800) fout("413", 413, "te groot");
      if (!dienst && !(bak === "audio" && bestand.startsWith("nieuw/"))) fout("42501", 403, "de app mag hier niets neerzetten");
      b.set(bestand, { inhoud: ruw, type: req.headers["content-type"], gemaakt: new Date().toISOString() });
      return stuur(res, 200, JSON.stringify({ Key: `${bak}/${bestand}` }));
    } catch (err) { stuur(res, err.status || 500, JSON.stringify({ code: err.code || "500", message: err.message })); }
  });
  server.on("upgrade", (_, socket) => socket.destroy()); // geen live bijwerken

  function appBestand(pad, res) {
    if (pad === "/config.js") return stuur(res, 200, `window.STUDIO = { supabaseUrl: "http://127.0.0.1:${server.address().port}", supabaseKey: "sb_publishable_test", pushSleutel: "" };`, { "content-type": "text/javascript" });
    const type = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };
    try {
      let inhoud = readFileSync(join(REPO, "app", pad === "/" ? "index.html" : pad.replaceAll("..", "")));
      if (pad === "/") inhoud = String(inhoud).replaceAll("https://*.supabase.co", `http://127.0.0.1:${server.address().port}`).replace("wss://*.supabase.co", `ws://127.0.0.1:${server.address().port}`);
      stuur(res, 200, inhoud, { "content-type": type[extname(pad === "/" ? "x.html" : pad)] || "application/octet-stream" });
    } catch { stuur(res, 404, "weg"); }
  }

  await new Promise((ok) => server.listen(poort, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${server.address().port}`, poort: server.address().port, db, bakken, verzoeken, schema, zetUit: (v) => { uit = v; }, stop: () => { server.closeAllConnections(); server.close(); },
    // Zet een rij klaar en geeft de rij zelf terug, zodat een test latere veranderingen ziet.
    voeg: (tabel, velden) => { tabelVerzoek("POST", tabel, new URLSearchParams(), velden, "", true); return db[tabel].at(-1); } };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const n = await startNep({ poort: Number(process.argv[2]) || 8787, app: true });
  console.log(`Nagemaakte studio op http://localhost:${n.poort}`);
}
