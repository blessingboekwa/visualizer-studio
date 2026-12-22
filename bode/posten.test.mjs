// node --test bode/posten.test.mjs   (nagebootste database en WoopSocial, geen internet)
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { maakPoster } from "./posten.mjs";
import { leesAccounts } from "./studio.mjs";

const MAP = mkdtempSync(join(tmpdir(), "posten-test-"));
after(() => rmSync(MAP, { recursive: true, force: true }));
const MASTER = join(MAP, "18 - t.mp4"), INSTA = join(MAP, "insta.mp4");
writeFileSync(MASTER, Buffer.from("0123456789ABCDEFGHIJKLMNO")); // 25 bytes: drie stukken van 10
writeFileSync(INSTA, Buffer.from("klein"));

const geleden = (min) => new Date(Date.now() - min * 60000).toISOString();
const over = (min) => new Date(Date.now() + min * 60000).toISOString();
const antwoord = (status, data) => ({ ok: status < 400, status, text: async () => (data === undefined ? "" : JSON.stringify(data)) });
const ACCOUNTS = [
  { id: "vreemd-tt", platform: "TIKTOK", status: "CONNECTED", projectId: "p", username: "iemandanders", externalAccountId: "1" },
  { id: "tt", platform: "TIKTOK", status: "CONNECTED", projectId: "p", username: "MijnMuziek", externalAccountId: "2" },
  { id: "ig", platform: "INSTAGRAM", status: "CONNECTED", projectId: "p", username: "@mijnmuziek", externalAccountId: "3" },
  { id: "yt", platform: "YOUTUBE", status: "CONNECTED", projectId: "p", username: "Mijn Muziek", externalAccountId: "UC123" },
];

function opzet({ rij, video = {}, feedback = [], posts = [], woop = () => undefined, accounts = "tiktok:mijnmuziek, instagram:mijnmuziek, youtube:uc123", hash = "goed", info = {}, master = MASTER }) {
  rij = { id: 1, video_nr: "18", versie: 1, tijd: over(120), platforms: ["tiktok"], tiktok_modus: "direct", caption: "Hoi", youtube_titel: null, woop_post_id: null, fout: null, gemaakt: geleden(60), bijgewerkt: geleden(60), ...rij };
  const v = { nr: "18", titel: "t", status: "goedgekeurd", versie: 1, formaat: "staand", bestand_hash: "goed", ...video };
  const verzoeken = [], meldingen = [], stukken = [], verstuurd = [];
  const rest = async (pad, o = {}) => {
    if (pad.startsWith("feedback?")) {
      const na = decodeURIComponent(pad.match(/gemaakt=gt\.([^&]+)/)[1]);
      return feedback.filter((f) => Date.parse(f) > Date.parse(na)).map((_, id) => ({ id }));
    }
    if (pad.startsWith("videos?")) { if (o.method === "PATCH") Object.assign(v, JSON.parse(o.body)); return [{ ...v }]; }
    if (o.method !== "PATCH") return pad.match(/in\.\((.*?)\)/)[1].split(",").includes(rij.status) ? [{ ...rij }] : [];
    const eis = pad.match(/&status=eq\.(\w+)/)?.[1];
    if (eis && eis !== rij.status) return [];
    Object.assign(rij, JSON.parse(o.body));
    return [rij];
  };
  let sessies = 0;
  const haal = async (url, o = {}) => {
    const pad = url.replace("https://api.woopsocial.com/v1", ""), wat = `${o.method || "GET"} ${pad}`;
    verzoeken.push(wat);
    const eigen = woop(wat, v);
    if (eigen) return eigen;
    if (pad === "/social-accounts") return antwoord(200, ACCOUNTS);
    if (wat === "POST /media/upload-sessions") {
      const { fileSizeInBytes: n } = JSON.parse(o.body), id = `s${++sessies}`, aantal = Math.ceil(n / 10);
      return antwoord(200, { uploadSessionId: id, partSizeInBytes: 10, partCount: aantal, parts: Array.from({ length: aantal }, (_, i) => ({ partNumber: i + 1, uploadUrl: `https://opslag/${id}/${i + 1}` })) });
    }
    if (wat.startsWith("PUT https://opslag/")) { stukken.push([wat.slice(19), o.body.toString(), Object.keys(o.headers || {})]); return antwoord(200); }
    if (/^POST \/media\/upload-sessions\/s\d\/complete$/.test(wat)) return antwoord(200, { uploadSessionId: "s", status: "UPLOADED" });
    if (/^GET \/media\/upload-sessions\/s\d$/.test(wat)) return antwoord(200, { status: "READY", mediaId: `media-${wat.at(-1)}` });
    if (pad === "/posts/validate") return antwoord(200, { isValid: true });
    if (wat === "POST /posts") { verstuurd.push(JSON.parse(o.body)); return antwoord(200, { id: "nieuw" }); }
    if (pad.startsWith("/social-account-posts")) return antwoord(200, { socialAccountPosts: posts });
    if (wat.startsWith("DELETE")) return antwoord(204);
    return antwoord(200, { socialAccountPosts: [{ platform: "TIKTOK", deliveryStatus: "NOT_STARTED" }] });
  };
  const media = { zoek: () => master, hash: async () => hash, bekijk: async () => ({ mbit: 15, grootte: 25, fps: 60, ...info }), maakInstagram: async () => INSTA };
  const ronde = maakPoster({ cfg: { woopSleutel: "x", url: "", out: MAP, woopAccounts: leesAccounts(accounts) }, rest, log: () => {}, meld: async (m) => { meldingen.push(m); return true; }, haal, media, wacht: async () => {} });
  return { rij, v, verzoeken, meldingen, stukken, verstuurd, ronde, verwijderd: () => verzoeken.some((x) => x.startsWith("DELETE")) };
}

test("feedback na inplannen haalt de post uit WoopSocial en meldt dat", async () => {
  const o = opzet({ rij: { status: "ingepland", woop_post_id: "9" }, feedback: [geleden(1)] });
  await o.ronde();
  assert.equal(o.rij.status, "geannuleerd");
  assert.ok(o.verzoeken.includes("DELETE /posts/9"));
  assert.match(o.meldingen[0].tekst, /feedback/);
  assert.match(o.rij.fout, /feedback/);
});
test("feedback van vóór het inplannen verandert niets", async () => {
  const o = opzet({ rij: { status: "ingepland", woop_post_id: "9" }, feedback: [geleden(90)] });
  await o.ronde();
  assert.equal(o.rij.status, "ingepland"); assert.ok(!o.verwijderd());
});
test("een post die al verstuurd wordt, blijft staan", async () => {
  const o = opzet({ rij: { status: "ingepland", woop_post_id: "9" }, feedback: [geleden(1)], woop: (w) => (w === "GET /posts/9" ? antwoord(200, { socialAccountPosts: [{ platform: "TIKTOK", deliveryStatus: "SENDING" }] }) : undefined) });
  await o.ronde();
  assert.equal(o.rij.status, "ingepland"); assert.ok(!o.verwijderd());
});
test("feedback voordat hij in WoopSocial staat: helemaal niet inplannen", async () => {
  const o = opzet({ rij: { status: "nieuw" }, feedback: [geleden(1)] });
  await o.ronde();
  assert.equal(o.rij.status, "geannuleerd"); assert.ok(!o.verzoeken.includes("POST /posts")); assert.equal(o.stukken.length, 0);
});
test("verwijderen lukt niet: blijft op annuleren en gaat de volgende ronde weg", async () => {
  let stuk = true;
  const o = opzet({ rij: { status: "ingepland", woop_post_id: "9" }, feedback: [geleden(1)], woop: (w) => (stuk && w.startsWith("DELETE") ? antwoord(500, {}) : undefined) });
  await o.ronde(); assert.equal(o.rij.status, "annuleren");
  stuk = false;
  await o.ronde(); assert.equal(o.rij.status, "geannuleerd"); assert.match(o.meldingen[0].tekst, /feedback/);
});
test("vast op bezig, post bestaat: terug naar ingepland", async () => {
  const o = opzet({ rij: { status: "bezig" } });
  const tijd = o.rij.tijd;
  const p = opzet({ rij: { status: "bezig", tijd }, posts: [
    { postId: "fout", createdAt: geleden(20), schedule: { scheduledFor: tijd }, content: [{ text: "Iets anders" }] },
    { postId: "goed", createdAt: geleden(20), schedule: { scheduledFor: tijd }, content: [{ text: "Hoi" }] }] });
  await p.ronde();
  assert.equal(p.rij.status, "ingepland"); assert.equal(p.rij.woop_post_id, "goed");
});
test("vast op bezig, geen post: mislukt met melding", async () => {
  const o = opzet({ rij: { status: "bezig" } });
  await o.ronde();
  assert.equal(o.rij.status, "mislukt"); assert.equal(o.meldingen.length, 1);
});
test("net begonnen of WoopSocial onbereikbaar: niets veranderen", async () => {
  const a = opzet({ rij: { status: "bezig", bijgewerkt: geleden(2) } });
  await a.ronde(); assert.equal(a.rij.status, "bezig"); assert.equal(a.verzoeken.length, 0);
  const b = opzet({ rij: { status: "bezig" }, woop: () => antwoord(503, {}) });
  await b.ronde(); assert.equal(b.rij.status, "bezig");
});
test("gewoon inplannen werkt nog", async () => {
  const o = opzet({ rij: { status: "nieuw" } });
  await o.ronde();
  assert.equal(o.rij.status, "ingepland"); assert.equal(o.rij.woop_post_id, "nieuw");
});
test("onduidelijk antwoord bij plaatsen: op bezig laten; duidelijke weigering: mislukt", async () => {
  const a = opzet({ rij: { status: "nieuw" }, woop: (w) => { if (w === "POST /posts") throw new Error("fetch failed"); } });
  await a.ronde(); assert.equal(a.rij.status, "bezig");
  const b = opzet({ rij: { status: "nieuw" }, woop: (w) => (w === "POST /posts" ? antwoord(400, {}) : undefined) });
  await b.ronde(); assert.equal(b.rij.status, "mislukt");
});

// ---------- nieuw in de visualizer studio ----------
const nietGepost = (o, reden) => { assert.equal(o.rij.status, "mislukt"); assert.match(o.rij.fout, reden); assert.equal(o.verstuurd.length, 0); assert.equal(o.meldingen.length, 1); };

test("het echte bestand gaat in de goede stukken naar WoopSocial, zonder sleutel bij de opslag", async () => {
  const o = opzet({ rij: { status: "nieuw" } });
  await o.ronde();
  assert.deepEqual(o.stukken, [["s1/1", "0123456789", []], ["s1/2", "ABCDEFGHIJ", []], ["s1/3", "KLMNO", []]]);
  assert.equal(o.verstuurd[0].content[0].media[0].mediaId, "media-1");
  assert.equal(o.verstuurd[0].socialAccounts.length, 1);
});
test("alleen naar het ingestelde account, nooit naar een ander account in dezelfde WoopSocial", async () => {
  const o = opzet({ rij: { status: "nieuw", platforms: ["tiktok", "instagram", "youtube"], youtube_titel: "Lied" } });
  await o.ronde();
  assert.deepEqual(o.verstuurd[0].socialAccounts.map((a) => a.socialAccountId), ["tt", "ig", "yt"]);
  const zonder = opzet({ rij: { status: "nieuw" }, accounts: "" });
  await zonder.ronde(); nietGepost(zonder, /nog geen TikTok-account ingesteld/);
  const onbekend = opzet({ rij: { status: "nieuw" }, accounts: "tiktok:bestaatniet" });
  await onbekend.ronde(); nietGepost(onbekend, /staat niet in WoopSocial/);
  assert.equal(onbekend.stukken.length, 0);
});
test("bestand op de laptop is anders dan goedgekeurd, of weg: niet posten en niets uploaden", async () => {
  const a = opzet({ rij: { status: "nieuw" }, hash: "anders" });
  await a.ronde(); nietGepost(a, /anders dan de versie die je goedkeurde/); assert.equal(a.stukken.length, 0);
  const b = opzet({ rij: { status: "nieuw" }, master: null });
  await b.ronde(); nietGepost(b, /niet meer op de laptop/);
});
test("YouTube: titel, openbaar en categorie muziek; zonder titel niet", async () => {
  const o = opzet({ rij: { status: "nieuw", platforms: ["youtube"], youtube_titel: "A Forever Christmas" } });
  await o.ronde();
  assert.deepEqual(o.verstuurd[0].socialAccounts, [{ platform: "YOUTUBE", socialAccountId: "yt", title: "A Forever Christmas", privacy: "public", category: "10", madeForKids: false }]);
  const z = opzet({ rij: { status: "nieuw", platforms: ["youtube"] } });
  await z.ronde(); nietGepost(z, /titel voor YouTube/);
});
test("te zwaar voor Instagram: alleen Instagram krijgt een lichtere versie", async () => {
  const o = opzet({ rij: { status: "nieuw", platforms: ["tiktok", "instagram"] }, info: { mbit: 60 } });
  await o.ronde();
  const [tt, ig] = o.verstuurd[0].socialAccounts;
  assert.equal(o.verstuurd[0].content[0].media[0].mediaId, "media-1");
  assert.equal(tt.contentOverride, undefined);
  assert.deepEqual(ig.contentOverride, [{ text: "Hoi", media: [{ type: "MEDIA_LIBRARY", mediaId: "media-2" }] }]);
  const alleen = opzet({ rij: { status: "nieuw", platforms: ["instagram"] }, info: { mbit: 60 } });
  await alleen.ronde();
  assert.deepEqual(alleen.stukken.map((s) => s[1]), ["klein"]); // de zware versie gaat niet voor niets mee
  assert.equal(alleen.verstuurd[0].socialAccounts[0].contentOverride, undefined);
});
test("liggend gaat alleen naar YouTube", async () => {
  const o = opzet({ rij: { status: "nieuw", platforms: ["tiktok"] }, video: { formaat: "liggend" } });
  await o.ronde(); nietGepost(o, /alleen op YouTube/);
});
test("goedkeuring ingetrokken tijdens het uploaden: niet posten", async () => {
  const o = opzet({ rij: { status: "nieuw" }, woop: (w, v) => { if (w.startsWith("PUT")) v.status = "wacht"; } });
  await o.ronde(); nietGepost(o, /niet meer goedgekeurd/);
});
test("haperend uploaden wordt herhaald; blijft het stuk, dan netjes mislukt", async () => {
  let n = 0;
  const o = opzet({ rij: { status: "nieuw" }, woop: (w) => (w.startsWith("PUT") && ++n < 3 ? antwoord(503) : undefined) });
  await o.ronde(); assert.equal(o.rij.status, "ingepland");
  const s = opzet({ rij: { status: "nieuw" }, woop: (w) => (w.startsWith("PUT") ? antwoord(503) : undefined) });
  await s.ronde(); nietGepost(s, /Uploaden naar WoopSocial lukte niet/);
});
test("nakijken: links per platform, video op online, gedeeltelijk mislukt wordt gemeld", async () => {
  const klaar = (delen) => (w) => (w === "GET /posts/9" ? antwoord(200, { socialAccountPosts: delen }) : undefined);
  const o = opzet({ rij: { status: "ingepland", woop_post_id: "9", platforms: ["instagram", "youtube"] }, woop: klaar([{ platform: "INSTAGRAM", deliveryStatus: "PUBLISHED", externalPostUrl: "https://ig" }, { platform: "YOUTUBE", deliveryStatus: "PUBLISHED", externalPostUrl: "https://yt" }]) });
  await o.ronde();
  assert.equal(o.rij.status, "geplaatst"); assert.deepEqual(o.rij.links, { instagram: "https://ig", youtube: "https://yt" }); assert.equal(o.v.status, "online");
  const h = opzet({ rij: { status: "ingepland", woop_post_id: "9", platforms: ["instagram", "youtube"] }, woop: klaar([{ platform: "INSTAGRAM", deliveryStatus: "PUBLISHED", externalPostUrl: "https://ig" }, { platform: "YOUTUBE", deliveryStatus: "FAILED", errorMessage: "quota" }]) });
  await h.ronde();
  assert.equal(h.rij.status, "mislukt"); assert.match(h.rij.fout, /YouTube: quota/); assert.equal(h.v.status, "online"); // nooit nog een keer posten
});
