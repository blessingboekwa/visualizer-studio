// node --test bode/posten.test.mjs   (nagebootste database en Buffer, geen internet)
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { postMbit } from "./media.mjs";
import { maakPoster } from "./posten.mjs";
import { leesAccounts } from "./studio.mjs";

const MAP = mkdtempSync(join(tmpdir(), "posten-test-"));
after(() => rmSync(MAP, { recursive: true, force: true }));
const MASTER = join(MAP, "18 - t.mp4"), LICHT = join(MAP, "licht.mp4");
writeFileSync(MASTER, "0123456789ABCDEFGHIJKLMNO"); // 25 bytes: drie stukken van 10
writeFileSync(LICHT, "licht");

const MIN = 60000;
const geleden = (min) => new Date(Date.now() - min * MIN).toISOString();
const over = (min) => geleden(-min);
const antwoord = (status, data, koppen = {}) => ({
  ok: status < 400, status, headers: { get: (n) => koppen[n.toLowerCase()] ?? null },
  text: async () => (data === undefined ? "" : JSON.stringify(data)), json: async () => data,
});
const goed = (data) => antwoord(200, { data });
const fout = (code, status = 200, koppen) => antwoord(status, { data: null, errors: [{ message: code, extensions: { code } }] }, koppen);
const weiger = (message, soort = "InvalidInputError") => goed({ createPost: { __typename: soort, message } });
const KANALEN = [
  { id: "vreemd", service: "tiktok", name: "iemandanders", type: "business" },
  { id: "tt", service: "tiktok", name: "MijnMuziek", type: "business", hasActiveMemberDevice: true },
  { id: "ig", service: "instagram", name: "@mijnmuziek", type: "business" },
  { id: "yt", service: "youtube", name: "Mijn Muziek", serviceId: "UC123", type: "channel" },
];
const ALLE = ["tiktok", "instagram", "youtube"];

// stoor(wat) mag een ander antwoord geven of een fout gooien. wat = "kanalen", "maak tt", "weg ID", "post ID", "posts tt", "upload", "stuk" of "waar".
function opzet({ rij, video = {}, feedback = [], inBuffer = {}, stoor = () => undefined, kanaal = {}, accounts = "tiktok:mijnmuziek, instagram:MijnMuziek, youtube:uc123", hash = "goed", info = {}, master = MASTER }) {
  rij = { id: 1, video_nr: "18", versie: 1, tijd: over(120), platforms: ["tiktok"], tiktok_modus: "direct", caption: "Hoi\n#kerst", youtube_titel: null, woop_post_id: null, fout: null, gemaakt: geleden(60), bijgewerkt: geleden(60), ...rij };
  const v = { nr: "18", titel: "t", status: "goedgekeurd", versie: 1, formaat: "staand", bestand_hash: "goed", ...video };
  const vragen = [], meldingen = [], uploads = [], gemaakt = [], versies = [];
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
  const haal = async (url, o = {}) => {
    assert.equal(o.headers.Authorization, "Bearer geheim");
    assert.match(url, /^https:\/\/(api|uploads)\.buffer\.com(\/|$)/); // de sleutel gaat nergens anders heen
    const kop = Object.fromEntries(Object.entries(o.headers).map(([k, w]) => [k.toLowerCase(), w]));
    const doe = (wat, gewoon) => { vragen.push(wat); return stoor(wat, v) ?? gewoon(); };
    if (url.startsWith("https://uploads.")) {
      const u = uploads[url.split("/").at(-1) - 1];
      assert.equal(kop["tus-resumable"], "1.0.0");
      if (o.method === "POST") {
        return doe("upload", () => {
          const meta = Object.fromEntries(kop["upload-metadata"].split(",").map((x) => x.split(" ")).map(([k, w]) => [k, Buffer.from(w, "base64").toString()]));
          uploads.push({ lengte: Number(kop["upload-length"]), binnen: "", ...meta });
          return antwoord(201, undefined, { location: `/uploads/${uploads.length}` });
        });
      }
      if (o.method === "HEAD") return doe("waar", () => antwoord(200, undefined, { "upload-offset": String(u.binnen.length) }));
      return doe("stuk", () => {
        if (Number(kop["upload-offset"]) !== u.binnen.length) return antwoord(409);
        u.binnen += o.body.toString();
        return u.binnen.length < u.lengte ? antwoord(204) : antwoord(200, { id: `bestand${uploads.length}`, status: "ready" });
      });
    }
    const { query: q, variables: w } = JSON.parse(o.body);
    if (/organizations/.test(q)) return doe("account", () => goed({ account: { organizations: [{ id: "org" }] } }));
    if (/channels\(/.test(q)) return doe("kanalen", () => goed({ channels: KANALEN.map((k) => ({ ...k, ...kanaal[k.id] })) }));
    if (/createPost\(/.test(q)) {
      const i = w.invoer;
      return doe(`maak ${i.channelId}`, () => { const id = `nieuw-${i.channelId}`; gemaakt.push(i); inBuffer[id] = { status: "scheduled", channelId: i.channelId, text: i.text, dueAt: i.dueAt }; return goed({ createPost: { __typename: "PostActionSuccess", post: { id } } }); });
    }
    if (/deletePost\(/.test(q)) return doe(`weg ${w.id}`, () => { if (!inBuffer[w.id]) return goed({ deletePost: { __typename: "VoidMutationError", message: "Post not found" } }); delete inBuffer[w.id]; return goed({ deletePost: { __typename: "DeletePostSuccess" } }); });
    if (/posts\(/.test(q)) {
      const [k] = w.invoer.filter.channelIds;
      return doe(`posts ${k}`, () => goed({ posts: { edges: Object.entries(inBuffer).filter(([, p]) => p.channelId === k).map(([id, p]) => ({ node: { id, ...p } })), pageInfo: { hasNextPage: false } } }));
    }
    return doe(`post ${w.id}`, () => (inBuffer[w.id] ? goed({ post: { id: w.id, ...inBuffer[w.id] } }) : fout("NOT_FOUND")));
  };
  const media = {
    zoek: () => master, hash: async () => hash, bekijk: async () => ({ mbit: 15, grootte: 25, fps: 60, duur: 20, formaat: v.formaat, ...info }),
    maakLichter: async (_pad, _uit, _info, doel) => { versies.push(doel); return LICHT; },
  };
  const planRonde = maakPoster({ cfg: { bufferSleutel: "geheim", out: MAP, bufferAccounts: leesAccounts(accounts) }, rest, log: () => {}, meld: async (m) => { meldingen.push(m); return true; }, haal, media, wacht: async () => {}, stuk: 10 });
  return { rij, v, vragen, meldingen, uploads, gemaakt, versies, inBuffer, ronde: planRonde };
}
// Een klok die we zelf vooruit zetten, met elke minuut een ronde (zoals de bode doet).
function metKlok(t) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  return async (o, minuten) => { for (let i = 0; i < minuten; i++) { t.mock.timers.tick(MIN); await o.ronde(); } };
}
const ingepland = (extra = {}) => ({ status: "ingepland", woop_post_id: "tiktok:9", ...extra });
const wachtend = (extra = {}) => ({ 9: { status: "scheduled", channelId: "tt", ...extra } });
const nietGepost = (o, reden) => { assert.equal(o.rij.status, "mislukt"); assert.match(o.rij.fout, reden); assert.deepEqual(o.inBuffer, {}); assert.equal(o.meldingen.length, 1); };

// ---------- inplannen ----------
test("inplannen: per platform een post op het goede account, met de goede tijd en instellingen", async () => {
  const o = opzet({ rij: { status: "nieuw", platforms: ALLE, youtube_titel: "A Forever Christmas" } });
  await o.ronde();
  assert.equal(o.rij.status, "ingepland");
  assert.equal(o.rij.woop_post_id, "tiktok:nieuw-tt instagram:nieuw-ig youtube:nieuw-yt");
  const vast = { text: "Hoi\n#kerst", mode: "customScheduled", dueAt: o.rij.tijd, schedulingType: "automatic" };
  const omslag = [{ video: { id: "bestand1", metadata: { thumbnailOffset: 1000 } } }];
  assert.deepEqual(o.gemaakt, [
    { channelId: "tt", ...vast, assets: omslag },
    { channelId: "ig", ...vast, assets: omslag, metadata: { instagram: { type: "reel", shouldShareToFeed: true } } },
    { channelId: "yt", ...vast, assets: [{ video: { id: "bestand1" } }], metadata: { youtube: { title: "A Forever Christmas", categoryId: "10", privacy: "public", madeForKids: false, type: "short" } } },
  ]);
  assert.match(o.meldingen[0].tekst, /TikTok, Instagram en YouTube/);
});
test("het bestand gaat in stukken omhoog, één keer voor alle platforms", async () => {
  const o = opzet({ rij: { status: "nieuw", platforms: ALLE, youtube_titel: "Lied" } });
  await o.ronde();
  assert.deepEqual(o.uploads, [{ lengte: 25, binnen: "0123456789ABCDEFGHIJKLMNO", filename: "video-18.mp4", organizationId: "org" }]);
  assert.equal(o.vragen.filter((x) => x === "stuk").length, 3);
});
test("haperend uploaden gaat verder waar het bleef; blijft het stuk, dan netjes mislukt", async () => {
  let n = 0;
  const o = opzet({ rij: { status: "nieuw" }, stoor: (w) => {
    if (w === "stuk" && ++n === 2) { o.uploads[0].binnen += "ABCDEFGHIJ"; throw new Error("fetch failed"); } // wel aangekomen, maar het antwoord niet
    if (w === "stuk" && n === 3) return antwoord(503);
  } });
  await o.ronde();
  assert.equal(o.rij.status, "ingepland"); assert.equal(o.uploads.length, 1); assert.equal(o.uploads[0].binnen, "0123456789ABCDEFGHIJKLMNO");
  const s = opzet({ rij: { status: "nieuw" }, stoor: (w) => (w === "stuk" ? antwoord(503) : undefined) });
  await s.ronde(); nietGepost(s, /uploaden lukte niet/); assert.equal(s.uploads.length, 2); // één keer helemaal opnieuw geprobeerd
});
test("alles is binnen maar het antwoord raakt kwijt: opnieuw uploaden", async () => {
  let n = 0;
  const o = opzet({ rij: { status: "nieuw" }, stoor: (w) => { if (w === "stuk" && ++n === 3) { o.uploads[0].binnen += "KLMNO"; throw new Error("socket hang up"); } } });
  await o.ronde();
  assert.equal(o.rij.status, "ingepland"); assert.equal(o.gemaakt[0].assets[0].video.id, "bestand2");
});
test("de sleutel mist het recht om te uploaden: niet blijven proberen, wel uitleggen", async () => {
  const o = opzet({ rij: { status: "nieuw" }, stoor: (w) => (w === "upload" ? antwoord(403, { error: "insufficient_scope", requiredScopes: ["assets:write"] }) : undefined) });
  await o.ronde(); nietGepost(o, /mist het recht assets:write/); assert.equal(o.vragen.filter((x) => x === "upload").length, 1);
});
test("de sleutel werkt niet: uitleggen wat er moet gebeuren", async () => {
  const o = opzet({ rij: { status: "nieuw" }, stoor: () => fout("UNAUTHENTICATED", 401) });
  await o.ronde(); nietGepost(o, /sleutel werkt niet/);
});
test("alleen naar het ingestelde account, nooit naar een ander account in Buffer", async () => {
  const zonder = opzet({ rij: { status: "nieuw" }, accounts: "" });
  await zonder.ronde(); nietGepost(zonder, /nog geen TikTok-account ingesteld/);
  const onbekend = opzet({ rij: { status: "nieuw" }, accounts: "tiktok:bestaatniet" });
  await onbekend.ronde(); nietGepost(onbekend, /"bestaatniet" staat niet in Buffer/);
  assert.equal(onbekend.uploads.length, 0);
});
test("account niet bruikbaar: niets uploaden en vertellen wat er moet gebeuren", async () => {
  for (const [platform, id, stand, reden] of [
    ["instagram", "ig", { type: "profile" }, /professioneel account/], ["tiktok", "tt", { isDisconnected: true }, /opnieuw gekoppeld/],
    ["tiktok", "tt", { isLocked: true }, /op slot/], ["tiktok", "tt", { isQueuePaused: true }, /op pauze/]]) {
    const o = opzet({ rij: { status: "nieuw", platforms: [platform] }, kanaal: { [id]: stand } });
    await o.ronde(); nietGepost(o, reden); assert.equal(o.uploads.length, 0);
  }
});
test("bestand op de laptop is anders dan goedgekeurd, of weg: niet posten en niets uploaden", async () => {
  const a = opzet({ rij: { status: "nieuw" }, hash: "anders" });
  await a.ronde(); nietGepost(a, /anders dan de versie die je goedkeurde/); assert.equal(a.uploads.length, 0);
  const b = opzet({ rij: { status: "nieuw" }, master: null });
  await b.ronde(); nietGepost(b, /niet meer op de laptop/);
});
test("YouTube: zonder titel niet; langer dan drie minuten of liggend is geen Short", async () => {
  const z = opzet({ rij: { status: "nieuw", platforms: ["youtube"] } });
  await z.ronde(); nietGepost(z, /titel voor YouTube/);
  for (const [info, video, type] of [[{ duur: 156 }, {}, "short"], [{ duur: 200 }, {}, "regularVideo"], [{}, { formaat: "liggend" }, "regularVideo"]]) {
    const o = opzet({ rij: { status: "nieuw", platforms: ["youtube"], youtube_titel: "Lied" }, info, video });
    await o.ronde(); assert.equal(o.gemaakt[0].metadata.youtube.type, type);
  }
});
test("te zwaar: Instagram krijgt een lichtere versie, en boven 1 GB alle platforms", async () => {
  const o = opzet({ rij: { status: "nieuw", platforms: ["tiktok", "instagram"] }, info: { mbit: 33 } });
  await o.ronde();
  assert.deepEqual(o.versies, ["instagram"]);
  assert.deepEqual(o.gemaakt.map((g) => g.assets[0].video.id), ["bestand1", "bestand2"]);
  assert.deepEqual(o.uploads.map((u) => u.binnen), ["0123456789ABCDEFGHIJKLMNO", "licht"]);
  const alleen = opzet({ rij: { status: "nieuw", platforms: ["instagram"] }, info: { mbit: 33 } });
  await alleen.ronde(); assert.deepEqual(alleen.uploads.map((u) => u.binnen), ["licht"]); // het zware bestand gaat niet voor niets mee
  const heel = opzet({ rij: { status: "nieuw", platforms: ALLE, youtube_titel: "Lied" }, info: { mbit: 71, grootte: 1.4e9, duur: 156 } });
  await heel.ronde(); assert.deepEqual(heel.versies, ["groot", "instagram"]); assert.equal(heel.uploads.length, 2);
  assert.equal(postMbit("instagram", 20), 22); // kort: de grens van Instagram zelf
  assert.ok((postMbit("instagram", 156) + 0.128) * 156 / 8 <= 290 && (postMbit("groot", 240) + 0.32) * 240 / 8 <= 960); // lang: onder 300 MB en 1 GB
});
test("liggend gaat alleen naar YouTube", async () => {
  const o = opzet({ rij: { status: "nieuw", platforms: ["tiktok"] }, video: { formaat: "liggend" } });
  await o.ronde(); nietGepost(o, /alleen op YouTube/);
});
test("goedkeuring ingetrokken tijdens het uploaden: niet posten", async () => {
  const o = opzet({ rij: { status: "nieuw" }, stoor: (w, v) => { if (w === "stuk") v.status = "wacht"; } });
  await o.ronde(); nietGepost(o, /niet meer goedgekeurd/);
});
test("één platform geweigerd: de andere gaan ook weer uit de planning", async () => {
  const o = opzet({ rij: { status: "nieuw", platforms: ALLE, youtube_titel: "Lied" }, stoor: (w) => (w === "maak ig" ? weiger("Too many hashtags") : undefined) });
  await o.ronde();
  nietGepost(o, /Instagram lukte niet. Buffer: Too many hashtags/);
  assert.ok(o.vragen.includes("weg nieuw-tt")); assert.ok(!o.vragen.includes("maak yt"));
});

// ---------- onduidelijk of halverwege gestopt ----------
test("geen duidelijk antwoord bij het plaatsen: niets doen, na 10 minuten opzoeken", async (t) => {
  const door = metKlok(t);
  for (const [stoor, eind] of [
    [(w) => { if (w === "maak ig") throw new Error("fetch failed"); }, "mislukt"], // hij kwam nooit aan
    [(w) => { if (w === "maak ig") { o.inBuffer.x = { status: "scheduled", channelId: "ig", text: "Hoi\n#kerst", dueAt: o.rij.tijd }; return weiger("oeps", "UnexpectedError"); } }, "ingepland"]]) { // hij kwam toch aan
    var o = opzet({ rij: { status: "nieuw", platforms: ["tiktok", "instagram"] }, stoor });
    await o.ronde();
    assert.equal(o.rij.status, "bezig"); assert.equal(o.meldingen.length, 0);
    const n = o.vragen.length;
    await door(o, 9); assert.equal(o.vragen.length, n);
    await door(o, 2); assert.equal(o.rij.status, eind);
    if (eind === "ingepland") assert.equal(o.rij.woop_post_id, "tiktok:nieuw-tt instagram:x");
    else nietGepost(o, /Instagram lukte niet.*niets in de planning/);
  }
});
test("vast op bezig: gevonden is ingepland, niets gevonden is mislukt", async () => {
  const tijd = over(120), post = (text, extra) => ({ status: "scheduled", channelId: "tt", text, dueAt: tijd, ...extra });
  const p = opzet({ rij: { status: "bezig", tijd }, inBuffer: { fout: post("Iets anders"), later: post("Hoi", { dueAt: over(300) }), goed: post("Hoi\n#kerst") } });
  await p.ronde();
  assert.equal(p.rij.status, "ingepland"); assert.equal(p.rij.woop_post_id, "tiktok:goed");
  const o = opzet({ rij: { status: "bezig" } });
  await o.ronde(); nietGepost(o, /stopte halverwege/);
});
test("vast op bezig en één platform is al geplaatst: de rest melden, nooit opnieuw plaatsen", async () => {
  const tijd = geleden(1);
  const o = opzet({ rij: { status: "bezig", tijd, platforms: ["tiktok", "instagram"] }, inBuffer: { a: { status: "sent", channelId: "tt", text: "Hoi", dueAt: tijd, externalLink: "https://tt" } } });
  await o.ronde(); assert.equal(o.rij.status, "ingepland");
  await o.ronde(); assert.equal(o.rij.status, "mislukt"); assert.match(o.rij.fout, /Instagram: was niet ingepland/);
  assert.equal(o.v.status, "online"); assert.deepEqual(o.rij.links, { tiktok: "https://tt" });
});
test("net begonnen: afblijven. Buffer onbereikbaar: niets veranderen en steeds minder vaak vragen", async (t) => {
  const a = opzet({ rij: { status: "bezig", bijgewerkt: geleden(2) } });
  await a.ronde(); assert.equal(a.rij.status, "bezig"); assert.equal(a.vragen.length, 0);
  const door = metKlok(t), b = opzet({ rij: { status: "bezig" }, stoor: () => antwoord(503) });
  await door(b, 600); assert.equal(b.rij.status, "bezig"); assert.ok(b.vragen.length < 30, `${b.vragen.length} vragen in 10 uur`);
});

// ---------- feedback en annuleren ----------
test("feedback na inplannen haalt alle posts uit Buffer en meldt dat", async () => {
  const o = opzet({ rij: ingepland({ platforms: ["tiktok", "instagram"], woop_post_id: "tiktok:9 instagram:10" }), inBuffer: { ...wachtend(), 10: { status: "scheduled" } }, feedback: [geleden(1)] });
  await o.ronde();
  assert.equal(o.rij.status, "geannuleerd"); assert.deepEqual(o.inBuffer, {});
  assert.match(o.meldingen[0].tekst, /feedback/); assert.match(o.rij.fout, /feedback/);
});
test("feedback van vóór het inplannen verandert niets", async () => {
  const o = opzet({ rij: ingepland(), inBuffer: wachtend(), feedback: [geleden(90)] });
  await o.ronde(); assert.equal(o.rij.status, "ingepland"); assert.equal(o.vragen.length, 0);
});
test("feedback voordat hij in Buffer staat: helemaal niet inplannen", async () => {
  const o = opzet({ rij: { status: "nieuw" }, feedback: [geleden(1)] });
  await o.ronde(); assert.equal(o.rij.status, "geannuleerd"); assert.equal(o.vragen.length, 0);
});
test("wordt hij al geplaatst, dan blijft hij staan en komt er maar één melding", async (t) => {
  const door = metKlok(t), o = opzet({ rij: ingepland(), inBuffer: wachtend({ status: "sending" }), feedback: [geleden(1)] });
  await o.ronde();
  assert.equal(o.rij.status, "ingepland"); assert.match(o.rij.fout, /Annuleren kon niet meer/); assert.ok(o.inBuffer[9]);
  Object.assign(o.inBuffer[9], { status: "sent", externalLink: "https://tt" });
  await door(o, 31);
  assert.equal(o.rij.status, "geplaatst"); assert.equal(o.v.status, "online"); assert.equal(o.meldingen.length, 2);
});
test("annuleren van een post die al uit Buffer weg is: gewoon geannuleerd", async () => {
  const o = opzet({ rij: ingepland({ status: "annuleren" }), inBuffer: {} });
  await o.ronde(); assert.equal(o.rij.status, "geannuleerd", o.rij.fout);
});

test("annuleren lukt niet: blijft op annuleren en gaat later alsnog weg", async (t) => {
  let stuk = true;
  const door = metKlok(t), o = opzet({ rij: ingepland(), inBuffer: wachtend(), feedback: [geleden(1)], stoor: (w) => (stuk && w.startsWith("weg") ? fout("UNEXPECTED", 500) : undefined) });
  await o.ronde(); assert.equal(o.rij.status, "annuleren");
  stuk = false;
  await door(o, 2); assert.equal(o.rij.status, "geannuleerd"); assert.match(o.meldingen[0].tekst, /feedback/);
});

// ---------- nakijken ----------
test("vóór het tijdstip krijgt Buffer geen enkele vraag", async (t) => {
  const door = metKlok(t), o = opzet({ rij: ingepland(), inBuffer: wachtend() });
  await door(o, 119); assert.equal(o.vragen.length, 0);
});
test("nakijken: links per platform, video op online, gedeeltelijk mislukt wordt gemeld", async () => {
  const twee = { platforms: ["instagram", "youtube"], woop_post_id: "instagram:1 youtube:2", tijd: geleden(1) };
  const o = opzet({ rij: ingepland(twee), inBuffer: { 1: { status: "sent", externalLink: "https://ig" }, 2: { status: "sent", externalLink: "https://yt" } } });
  await o.ronde();
  assert.equal(o.rij.status, "geplaatst"); assert.deepEqual(o.rij.links, { instagram: "https://ig", youtube: "https://yt" }); assert.equal(o.v.status, "online");
  const h = opzet({ rij: ingepland(twee), inBuffer: { 1: { status: "sent", externalLink: "https://ig" }, 2: { status: "error", error: { message: "quota" } } } });
  await h.ronde();
  assert.equal(h.rij.status, "mislukt"); assert.match(h.rij.fout, /YouTube: quota/); assert.equal(h.v.status, "online"); // nooit nog een keer posten
});
test("nog niet geplaatst: afwachten, na een uur één waarschuwing, en zuinig met vragen", async (t) => {
  const door = metKlok(t), o = opzet({ rij: ingepland({ tijd: over(1) }), inBuffer: wachtend() });
  await door(o, 55); assert.equal(o.meldingen.length, 0); assert.equal(o.rij.status, "ingepland");
  await door(o, 23 * 60);
  assert.equal(o.meldingen.length, 1); assert.match(o.rij.fout, /na een uur nog niet geplaatst/);
  assert.ok(o.vragen.length < 70, `${o.vragen.length} vragen op een dag`);
});
test("zelf uit Buffer gehaald: melden, en de video blijft goedgekeurd", async () => {
  const o = opzet({ rij: ingepland({ tijd: geleden(1) }) });
  await o.ronde(); nietGepost(o, /staat niet meer in Buffer/); assert.equal(o.v.status, "goedgekeurd");
});
test("TikTok zelf plaatsen: herinnering via de Buffer-app, en alleen als die er is", async () => {
  const o = opzet({ rij: { status: "nieuw", tiktok_modus: "inbox" } });
  await o.ronde(); assert.equal(o.gemaakt[0].schedulingType, "notification");
  Object.assign(o.inBuffer["nieuw-tt"], { status: "sent" }); o.rij.tijd = geleden(1);
  await o.ronde(); assert.deepEqual(o.rij.links, { tiktok: "inbox" }); assert.match(o.meldingen[1].tekst, /Buffer-app/);
  const z = opzet({ rij: { status: "nieuw", tiktok_modus: "inbox" }, kanaal: { tt: { hasActiveMemberDevice: false } } });
  await z.ronde(); nietGepost(z, /Buffer-app op je telefoon/);
});
test("maximum aantal vragen bereikt: stil zijn tot het weer mag", async (t) => {
  let vol = true;
  const door = metKlok(t), o = opzet({ rij: ingepland({ tijd: geleden(1) }), inBuffer: wachtend({ status: "sent" }), stoor: () => (vol ? fout("RATE_LIMIT_EXCEEDED", 429, { "retry-after": "1800" }) : undefined) });
  await o.ronde(); vol = false;
  await door(o, 29); assert.equal(o.vragen.length, 1); assert.equal(o.rij.status, "ingepland");
  await door(o, 32); assert.equal(o.rij.status, "geplaatst");
});
