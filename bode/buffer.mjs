// De verbinding met Buffer: dat plaatst de video's en telt de cijfers. Uitleg: https://developers.buffer.com
//
// Gratis passen er drie kanalen in, met 10 ingeplande posts per kanaal en hooguit 600 vragen per dag
// (en 1000 per kanaal per 30 dagen). Vraag Buffer dus nooit elke minuut iets. Uploads tellen niet mee.
import { statSync } from "node:fs";
import { open } from "node:fs/promises";

const API = "https://api.buffer.com";
const UPLOAD = "https://uploads.buffer.com/uploads";
const STUK = 48 * 1024 * 1024; // Buffer neemt hooguit 100 MB per keer aan
export const MAX_BESTAND = 1000 * 1000 * 1000; // en 1 GB per video

export const NAAM = { tiktok: "TikTok", instagram: "Instagram", youtube: "YouTube" };
export const opsomming = (lijst) => lijst.map((p) => NAAM[p] || p).join(", ").replace(/, ([^,]*)$/, " en $1");

// Per platform is er een aparte post. In de database staan ze samen in één veld: "tiktok:ID instagram:ID".
export const leesIds = (tekst) => Object.fromEntries((tekst || "").split(" ").filter((d) => d.includes(":")).map((d) => [d.slice(0, d.indexOf(":")), d.slice(d.indexOf(":") + 1)]));
export const schrijfIds = (ids) => Object.entries(ids).map(([p, id]) => `${p}:${id}`).join(" ");

// Is dit het account dat Blessing voor dit platform heeft ingesteld? Nooit "het eerste het beste": bij het koppelen
// kan er per ongeluk een ander account in Buffer komen, bijvoorbeeld dat van Jij regelt 't.
export const hoortBij = (kanaal, platform, gewenst) =>
  kanaal.service === platform && [kanaal.name, kanaal.displayName, kanaal.serviceId, kanaal.id].some((x) => String(x || "").trim().replace(/^@/, "").toLowerCase() === gewenst?.toLowerCase());

const SLEUTEL_STUK = "de sleutel werkt niet (meer). Maak in Buffer een nieuwe sleutel en dubbelklik op \"Muziekaccounts koppelen\" in de map visualizer-studio.";
const UITLEG = {
  UNAUTHENTICATED: SLEUTEL_STUK, // zo heet het in het echt; in de uitleg van Buffer staat UNAUTHORIZED
  UNAUTHORIZED: SLEUTEL_STUK,
  FORBIDDEN: "de sleutel mag dit niet. Maak in Buffer een nieuwe sleutel met alle rechten.",
  RATE_LIMIT_EXCEEDED: "het maximum aantal vragen is bereikt. Ik ga vanzelf verder als het weer mag.",
};
const ZEKER = [...Object.keys(UITLEG), "NOT_FOUND", "BAD_USER_INPUT", "GRAPHQL_VALIDATION_FAILED", "GRAPHQL_PARSE_FAILED"];

export function maakBuffer({ sleutel, haal = fetch, wacht = (ms) => new Promise((ok) => setTimeout(ok, ms)), stuk = STUK }) {
  let rustTot = 0;

  // err.zeker: Buffer weigerde duidelijk, dus er is niets gebeurd. Anders weten we het niet.
  const fout = (tekst, zeker = false, code = "") => Object.assign(new Error(`Buffer: ${tekst}`), { zeker, code });

  async function vraag(query, variables = {}) {
    if (Date.now() < rustTot) throw fout(UITLEG.RATE_LIMIT_EXCEEDED, true, "RATE_LIMIT_EXCEEDED");
    const r = await haal(API, {
      method: "POST",
      signal: AbortSignal.timeout(60000), // anders kan één aanroep de hele bode ophouden
      headers: { Authorization: `Bearer ${sleutel}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    const tekst = await r.text();
    if (r.status === 429) rustTot = Date.now() + (Number(r.headers.get("retry-after")) || 900) * 1000;
    let uit = null;
    try { uit = JSON.parse(tekst); } catch { /* geen json: dan is het hieronder een fout */ }
    const e = uit?.errors?.[0];
    if (r.ok && !e && uit?.data) return uit.data;
    const code = e?.extensions?.code || (r.status === 401 ? "UNAUTHENTICATED" : r.status === 429 ? "RATE_LIMIT_EXCEEDED" : String(r.status));
    throw fout(UITLEG[code] || (e?.message ? String(e.message).slice(0, 300) : `onverwacht antwoord (${r.status}).`), ZEKER.includes(code) || (r.status >= 400 && r.status < 500), code);
  }

  // Alle gekoppelde accounts, met de organisatie waar ze bij horen.
  async function kanalen() {
    const { account } = await vraag("query { account { organizations { id } } }");
    const lijst = [];
    for (const { id } of account.organizations) {
      const { channels } = await vraag(`query($org: OrganizationId!) { channels(input: { organizationId: $org }) {
        id name displayName service serviceId type isDisconnected isLocked isQueuePaused hasActiveMemberDevice } }`, { org: id });
      lijst.push(...channels.map((k) => ({ ...k, organisatie: id })));
    }
    return lijst;
  }

  // ---------- posts ----------
  async function posts(organisatie, filter, velden, hooguit = 1000) {
    const lijst = [];
    let na = null;
    do {
      const { posts: p } = await vraag(`query($invoer: PostsInput!, $na: String) { posts(first: ${Math.min(50, hooguit)}, after: $na, input: $invoer) {
        edges { node { ${velden} } } pageInfo { hasNextPage endCursor } } }`, { invoer: { organizationId: organisatie, filter }, na });
      lijst.push(...(p.edges || []).map((x) => x.node));
      na = p.pageInfo.hasNextPage ? p.pageInfo.endCursor : null;
    } while (na && lijst.length < hooguit);
    return lijst;
  }

  // Een post die er niet is meldt Buffer op twee manieren: met een code, of (bij verwijderen) alleen met deze tekst.
  const isWeg = (err) => err.code === "NOT_FOUND" || /post not found/i.test(err.message);

  // null = de post bestaat niet (meer).
  async function post(id) {
    try {
      return (await vraag("query($id: PostId!) { post(input: { id: $id }) { id status dueAt externalLink error { message } } }", { id })).post;
    } catch (err) { if (isWeg(err)) return null; throw err; }
  }

  async function maakPost(invoer) {
    const { createPost: r } = await vraag(`mutation($invoer: CreatePostInput!) { createPost(input: $invoer) {
      __typename ... on PostActionSuccess { post { id } } ... on MutationError { message } } }`, { invoer });
    if (r.post) return r.post.id;
    // Bij deze twee weten we niet zeker of de post er toch staat.
    throw fout(r.message, !["UnexpectedError", "RestProxyError"].includes(r.__typename), r.__typename);
  }

  async function verwijder(id) {
    try {
      const { deletePost: r } = await vraag("mutation($id: PostId!) { deletePost(input: { id: $id }) { __typename ... on MutationError { message } } }", { id });
      if (r.message) throw fout(r.message);
    } catch (err) { if (!isWeg(err)) throw err; }
  }

  // ---------- een groot bestand in stukken (tus) ----------
  const opslag = (url, opties) => haal(url, {
    signal: AbortSignal.timeout(10 * 60000), ...opties,
    headers: { Authorization: `Bearer ${sleutel}`, "Tus-Resumable": "1.0.0", ...opties.headers },
  });
  async function uploadFout(r) {
    const tekst = await r.text().catch(() => "");
    let j = null;
    try { j = JSON.parse(tekst); } catch { /* gewone tekst */ }
    if (r.status === 401) return fout(SLEUTEL_STUK, true);
    if (j?.error === "insufficient_scope") return fout(`de sleutel mist het recht ${[].concat(j.requiredScopes || "assets:write").join(", ")}. Maak in Buffer een nieuwe sleutel met alle rechten.`, true);
    return fout(`uploaden lukte niet (${r.status} ${String(j?.error || tekst).slice(0, 160)}).`, r.status < 500);
  }

  async function beginUpload(organisatie, naam, grootte) {
    const b64 = (t) => Buffer.from(t).toString("base64");
    const r = await opslag(UPLOAD, { method: "POST", headers: { "Upload-Length": String(grootte), "Upload-Metadata": `filename ${b64(naam)},organizationId ${b64(organisatie)}` } });
    if (r.status !== 201) throw await uploadFout(r);
    const plek = r.headers.get("location"), url = plek && new URL(plek, UPLOAD);
    // De sleutel gaat met elk stuk mee, dus nooit naar een ander adres dan dat van Buffer.
    if (!url || url.origin !== new URL(UPLOAD).origin) throw fout("gaf geen bruikbaar adres om naar te uploaden.");
    return url.href;
  }

  async function stuurBestand(pad, organisatie, naam) {
    const grootte = statSync(pad).size;
    const f = await open(pad, "r");
    try {
      const url = await beginUpload(organisatie, naam, grootte);
      let plek = 0, mis = 0;
      for (;;) {
        const deel = Buffer.alloc(Math.min(stuk, grootte - plek));
        const { bytesRead } = await f.read(deel, 0, deel.length, plek);
        if (bytesRead !== deel.length) throw new Error("Het videobestand veranderde tijdens het uploaden.");
        let r = null, reden = "";
        try {
          r = await opslag(url, { method: "PATCH", body: deel, headers: { "Content-Type": "application/offset+octet-stream", "Upload-Offset": String(plek) } });
        } catch (err) { reden = err.message; }
        if (r?.status === 204) { plek += deel.length; mis = 0; if (plek < grootte) continue; }
        if (r?.status === 200) {
          const asset = await r.json();
          if (!asset.id || (asset.status && asset.status !== "ready")) throw fout("kon de video niet verwerken.");
          return asset.id;
        }
        if (r && r.status >= 400 && r.status < 500 && ![408, 409, 423, 429].includes(r.status)) throw await uploadFout(r);
        if (++mis === 4) throw fout(`uploaden lukte niet (${r?.status || reden}).`);
        await wacht(5000 * mis);
        // Waar waren we gebleven? Is alles al binnen maar misten we het antwoord, dan helemaal opnieuw.
        const h = await opslag(url, { method: "HEAD" }).catch(() => null);
        if (h?.ok) plek = Number(h.headers.get("upload-offset")) || 0;
        if (plek >= grootte) throw fout("het antwoord op de upload ging verloren.");
      }
    } finally { await f.close(); }
  }
  // Geeft het nummer van het bestand bij Buffer. Een haperende verbinding krijgt één keer een nieuwe kans.
  async function upload(pad, organisatie, naam) {
    try { return await stuurBestand(pad, organisatie, naam); } catch (err) {
      if (err.zeker) throw err;
      await wacht(10000);
      return stuurBestand(pad, organisatie, naam);
    }
  }

  // ---------- controle bij het instellen ----------
  // Mag deze sleutel alles wat nodig is? Er wordt niets geplaatst of veranderd: de proef-upload is leeg en gaat meteen
  // weer weg, en verwijderen wordt geprobeerd met een nummer dat niet bestaat.
  async function controle() {
    const lijst = await kanalen(), mist = [];
    const org = lijst[0]?.organisatie;
    const proef = async (wat, doe) => { try { await doe(); } catch (err) { mist.push(`${wat}: ${err.message}`); } };
    if (org) {
      await proef("cijfers lezen", () => posts(org, { status: ["sent"] }, "id metrics { type value } metricsUpdatedAt", 1));
      await proef("posts maken", () => verwijder("000000000000000000000000"));
      await proef("video's uploaden", async () => { await opslag(await beginUpload(org, "proef.mp4", 1024), { method: "DELETE" }); });
    }
    return { kanalen: lijst, mist };
  }

  return { kanalen, posts, post, maakPost, verwijder, upload, controle };
}
