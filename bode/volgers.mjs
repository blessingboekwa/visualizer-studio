// Volgers en verse cijfers per video van TikTok, Instagram en YouTube, via Composio (Buffer geeft geen volgers
// en telt maar één keer per dag). Alleen lezen: dit bestand
// post, plant of verwijdert nooit iets.
//
// In hetzelfde Composio-account staan ook de accounts van Jij regelt 't. Daarom leest deze studio alleen
// accounts met de alias "muziek", en telt een aantal pas mee als de naam die van je muziekaccount is.
// Blessing logt in met "Volgers koppelen.cmd" (node bode.mjs --koppel-volgers).
import { execFile } from "node:child_process";
import { NAAM } from "./buffer.mjs";
import { maakVrager } from "./koppelen.mjs";
import { dagNL } from "./statistieken.mjs";
import { PLATFORMS } from "./studio.mjs";

const MCP = "https://connect.composio.dev/mcp";
const ALIAS = "muziek";
const NIET_GEKOPPELD = /No account found matching|No active connection found/i;
const plat = (t) => String(t || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const getal = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

// Per platform: welke vraag, en waar de namen en het aantal in het antwoord staan.
const VRAAG = {
  tiktok: { slug: "TIKTOK_GET_USER_STATS", args: { fields: ["follower_count", "username", "display_name"] },
    lees: (d) => { const u = d?.data?.user || {}; return { namen: [u.username, u.display_name], volgers: getal(u.follower_count) }; } },
  instagram: { slug: "INSTAGRAM_GET_USER_INFO", args: { ig_user_id: "me", fields: "username,followers_count" },
    lees: (d) => ({ namen: [d?.username], volgers: getal(d?.followers_count) }) },
  youtube: { slug: "YOUTUBE_GET_CHANNEL_STATISTICS", args: { mine: true, part: "snippet,statistics" },
    lees: (d) => { const k = (d?.items || d?.data?.items || d?.channels || [])[0] || {}; return { namen: [k.snippet?.title, k.snippet?.customUrl], volgers: k.statistics?.hiddenSubscriberCount ? null : getal(k.statistics?.subscriberCount) }; } },
};

// Een post herkennen we aan zijn link: het id van de video bij TikTok of YouTube, of de korte code van Instagram.
const IN_LINK = { tiktok: /\/video\/(\d+)/, instagram: /instagram\.com\/(?:[\w.]+\/)?(?:reel|p|tv)\/([\w-]+)/, youtube: /(?:shorts\/|[?&]v=|youtu\.be\/)([\w-]{11})/ };
export const linkId = (platform, url) => String(url || "").match(IN_LINK[platform])?.[1] || null;
// Composio kort een lang antwoord in; daarom alleen de nieuwste video's. Oudere ververst Buffer elke dag.
const VIDEOS = {
  tiktok: () => ({ slug: "TIKTOK_LIST_VIDEOS", args: { max_count: 10 },
    lees: (d) => (d?.data?.videos || d?.videos || []).map((x) => [String(x.id), { weergaven: x.view_count, likes: x.like_count, reacties: x.comment_count, shares: x.share_count }]) }),
  instagram: () => ({ slug: "INSTAGRAM_GET_IG_USER_MEDIA", args: { ig_user_id: "me", limit: 15, fields: "id,permalink,like_count,comments_count,insights.metric(views,saved,shares)" },
    lees: (d) => (Array.isArray(d?.data) ? d.data : d?.data?.data || []).map((x) => {
      const m = (n) => x.insights?.data?.find((y) => y.name === n)?.values?.[0]?.value;
      return [linkId("instagram", x.permalink), { weergaven: m("views"), likes: x.like_count, reacties: x.comments_count, shares: m("shares"), saves: m("saved") }];
    }) }),
  youtube: (ids) => ({ slug: "YOUTUBE_GET_VIDEO_DETAILS_BATCH", args: { id: ids.slice(0, 25), parts: ["statistics"] },
    lees: (d) => (d?.items || d?.data?.items || d?.videos || []).map((x) => [x.id, { weergaven: x.statistics?.viewCount, likes: x.statistics?.likeCount, reacties: x.statistics?.commentCount }]) }),
};

export function maakVolgers({ cfg, rest, log, droog, haal = fetch }) {
  const sleutel = cfg.composioSleutel;
  let sessie = null, nr = 0;
  async function rpc(method, params, melding = false) {
    const r = await haal(MCP, {
      method: "POST", signal: AbortSignal.timeout(60000),
      headers: { "x-consumer-api-key": sleutel, "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(sessie ? { "mcp-session-id": sessie } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", ...(melding ? {} : { id: ++nr }), method, params }),
    });
    sessie = r.headers.get("mcp-session-id") || sessie;
    const tekst = await r.text();
    if (!r.ok) throw new Error(`Composio: ${r.status} ${tekst.replaceAll(sleutel, "<sleutel>").slice(0, 200)}`);
    if (melding) return null;
    const j = JSON.parse((r.headers.get("content-type") || "").includes("event-stream") ? tekst.split("\n").filter((l) => l.startsWith("data:")).at(-1).slice(5) : tekst);
    if (j.error) throw new Error(`Composio: ${j.error.message || "fout"}`);
    return j.result;
  }
  async function verbind() {
    if (!sleutel) throw new Error("De Composio-sleutel is niet gevonden. Die hoort in de instellingen van de Jij regelt 't studio te staan.");
    sessie = null;
    await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "visualizer-studio-bode", version: "1" } });
    await rpc("notifications/initialized", {}, true);
  }
  const roep = async (name, args) => JSON.parse((await rpc("tools/call", { name, arguments: args }))?.content?.find((c) => c.type === "text")?.text || "{}");
  const beheer = async (pf, action, extra = {}) => (await roep("COMPOSIO_MANAGE_CONNECTIONS", { toolkits: [{ name: pf, action, ...extra }] }))?.data?.results?.[pf] || {};

  // null = nog niet gekoppeld. "klopt" zegt of het echt het ingestelde muziekaccount is.
  async function voer(pf, slug, args) {
    const uit = await roep("COMPOSIO_MULTI_EXECUTE_TOOL", { tools: [{ tool_slug: slug, arguments: args, account: ALIAS }], sync_response_to_workbench: false, thought: "Statistieken lezen voor de studio" });
    const r = uit?.data?.results?.[0], fout = r?.error || r?.response?.error;
    if (NIET_GEKOPPELD.test(fout || "")) return null;
    // Google geeft Composio een daglimiet die alle gebruikers delen; hij begint rond negen uur 's ochtends opnieuw.
    if (/quota/i.test(typeof fout === "string" ? fout : JSON.stringify(fout || ""))) throw new Error(`${NAAM[pf]}: de daglimiet van Google is op. Ik probeer het vanzelf opnieuw.`);
    if (!r?.response || r.response.successful === false) throw new Error(`${NAAM[pf]}: ${String(fout || uit?.error || "geen antwoord").slice(0, 200)}`);
    if (r.response.data === undefined) throw new Error(`${NAAM[pf]}: het antwoord was te lang.`);
    return r.response.data;
  }
  async function meet(pf) {
    const { slug, args, lees } = VRAAG[pf], data = await voer(pf, slug, args);
    if (data === null) return null;
    const { namen, volgers } = lees(data), gewenst = plat(cfg.bufferAccounts[pf]);
    const echt = namen.filter(Boolean);
    return { naam: echt[0] || null, volgers, klopt: Boolean(gewenst) && echt.some((n) => plat(n) === gewenst) };
  }
  const bewaar = (rijen) => (rijen.length && !droog
    ? rest("stat_accounts", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify(rijen) }) // alleen deze kolom; de weergaven blijven staan
    : null);

  async function haalOp() {
    await verbind();
    const rijen = [], fouten = [];
    for (const pf of PLATFORMS.filter((p) => cfg.bufferAccounts[p])) {
      try {
        const m = await meet(pf);
        if (!m) continue;
        if (!m.klopt) fouten.push(`${NAAM[pf]}: bij Composio is ${m.naam || "een onbekend account"} gekoppeld, en dat is niet je muziekaccount.`);
        else if (m.volgers == null) fouten.push(`${NAAM[pf]} geeft geen aantal volgers.`);
        else rijen.push({ platform: pf, dag: dagNL(), volgers: m.volgers });
      } catch (err) { fouten.push(err.message); }
    }
    await bewaar(rijen);
    if (rijen.length) log(`${droog ? "(droog) " : ""}Volgers opgehaald: ${rijen.map((r) => `${r.platform} ${r.volgers}`).join(", ")}.`);
    if (fouten.length) throw new Error(`Volgers: ${fouten.join(" ")}`);
    return rijen;
  }

  // Verse cijfers voor de posts die de studio al kent. Een post van een ander account past nooit bij zo'n link.
  async function haalVideos() {
    const velden = ["weergaven", "likes", "reacties", "shares", "saves"];
    const posts = await rest(`stat_posts?select=id,platform,url,${velden.join(",")}&order=geplaatst.desc&limit=200`);
    await verbind();
    const nu = new Date().toISOString(), dagen = [], fouten = [];
    for (const pf of PLATFORMS.filter((p) => cfg.bufferAccounts[p])) {
      const perId = Object.fromEntries(posts.filter((p) => p.platform === pf).map((p) => [linkId(pf, p.url), p]).filter(([id]) => id));
      if (!Object.keys(perId).length) continue;
      try {
        const { slug, args, lees } = VIDEOS[pf](posts.map((p) => p.platform === pf && linkId(pf, p.url)).filter(Boolean)), data = await voer(pf, slug, args);
        if (data === null) continue;
        for (const [id, c] of lees(data)) {
          const p = perId[id];
          if (!p || getal(c.weergaven) == null) continue; // geen aantal is iets anders dan nul
          const rij = Object.fromEntries(velden.map((k) => [k, getal(c[k]) ?? p[k] ?? null]));
          if (!droog) await rest(`stat_posts?id=eq.${encodeURIComponent(p.id)}`, { method: "PATCH", body: JSON.stringify({ ...rij, gemeten: nu, opgehaald: nu }) });
          dagen.push({ id: p.id, dag: dagNL(), ...rij });
        }
      } catch (err) { fouten.push(err.message); }
    }
    if (dagen.length && !droog) await rest("stat_posts_dag", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify(dagen) });
    if (dagen.length) log(`${droog ? "(droog) " : ""}Verse cijfers van ${dagen.length} posts.`);
    if (fouten.length) throw new Error(`Cijfers per video: ${fouten.join(" ")}`);
    return dagen.length;
  }

  // Het venster waarin Blessing inlogt: per app opent de inlogpagina vanzelf, daarna controleert de studio de naam.
  async function koppel({ zeg = console.log, vrager = maakVrager(), open = openBrowser, naKoppelen = async () => {}, wacht = (ms) => new Promise((ok) => setTimeout(ok, ms)) } = {}) {
    const klaar = [];
    try {
      zeg("Volgers en cijfers van je muziek koppelen aan de Visualizer studio\n");
      await verbind();
      for (const pf of PLATFORMS.filter((p) => cfg.bufferAccounts[p])) {
        for (;;) {
          let m, vol = false;
          try { m = await meet(pf); } catch (err) { vol = /daglimiet/.test(err.message); zeg(vol ? `${err.message} Je hoeft niet opnieuw in te loggen.` : `${err.message}\nLog opnieuw in.`); }
          if (vol) break;
          if (!m) {
            const a = await vrager.vraag(`\n${NAAM[pf]}: log in je browser eerst in als ${cfg.bufferAccounts[pf]}.\nDruk dan op Enter en de inlogpagina gaat open (typ o om over te slaan): `);
            if (/^o$/i.test(a)) break;
            const { redirect_url: link, accounts = [] } = await beheer(pf, "add", { alias: ALIAS });
            if (!/^https:\/\/[\w.-]+\.composio\.dev\//.test(link || "")) throw new Error(`Composio gaf geen inloglink voor ${NAAM[pf]}.`);
            const id = accounts.find((x) => x.alias === ALIAS)?.id;
            open(link);
            zeg(`Gaat er niets open? Ga dan zelf naar:\n${link}\nIk wacht tot je klaar bent...`);
            // De link werkt tien minuten.
            let actief = false;
            for (let i = 0; i < 100 && !actief; i++) {
              await wacht(6000);
              actief = ((await beheer(pf, "list").catch(() => ({}))).accounts || []).some((x) => (id ? x.id === id : x.alias === ALIAS) && x.status === "active");
            }
            if (!actief) { zeg("Het inloggen is niet afgerond. We proberen het nog een keer."); continue; }
            continue; // terug naar boven: daar wordt de naam gecontroleerd
          }
          if (m?.klopt) {
            if (m.volgers != null) await bewaar([{ platform: pf, dag: dagNL(), volgers: m.volgers }]);
            klaar.push(pf);
            zeg(`Gelukt: ${NAAM[pf]} ${m.naam}${m.volgers == null ? " (geeft geen aantal volgers)" : `, ${m.volgers} ${m.volgers === 1 ? "volger" : "volgers"}`}.`);
            break;
          }
          // Verkeerd account: de alias eraf, zodat de studio het niet leest. Niet verwijderen: het kan dat van Jij regelt 't zijn.
          const fout = ((await beheer(pf, "list")).accounts || []).find((x) => x.alias === ALIAS);
          if (!fout) throw new Error(`Het ${NAAM[pf]}-account is niet terug te vinden bij Composio.`);
          await beheer(pf, "rename", { account_id: fout.id, alias: `verkeerd-${Date.now()}` });
          zeg(`\nDit is ${m?.naam || "een ander account"}, en niet ${cfg.bufferAccounts[pf]}. Log in je browser uit bij ${NAAM[pf]} en log in met je muziekaccount.`);
        }
      }
      zeg(klaar.length ? "\nKlaar. Open Statistieken in de app om je volgers te zien." : "\nEr is niets gekoppeld.");
      if (klaar.length) await naKoppelen().catch((err) => zeg(`De cijfers per video komen later: ${err.message}`));
    } finally { vrager.sluit(); }
    return klaar;
  }
  return { haalOp, haalVideos, koppel, verbind, voer };
}

function openBrowser(link) {
  execFile("rundll32", ["url.dll,FileProtocolHandler", link], () => {}); // de link staat er ook bij, als dit niet lukt
}
