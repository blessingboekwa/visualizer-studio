// node --test bode/leren.test.mjs   (nagebootste cijfers en Claude, geen internet)
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { maakLeren } from "./leren.mjs";
import { bouwPrompt, conceptPrompt } from "./prompts.mjs";
import { leesLessen } from "./weten.mjs";

const NU = new Date("2026-12-22T21:00:00Z");
const POSTS = [
  { id: "t", platform: "tiktok", video_nr: "10", url: "https://www.tiktok.com/@x/video/77", tekst: "Hoi", geplaatst: "2026-12-22T18:01:00Z", weergaven: 206, likes: 13 },
  { id: "i", platform: "instagram", video_nr: "10", url: "https://www.instagram.com/reel/AB/", tekst: "Hoi", geplaatst: "2026-12-22T18:01:00Z", weergaven: 180, likes: 0 },
  { id: "y", platform: "youtube", video_nr: "10", url: "https://www.youtube.com/shorts/soGnzKHoWBI", tekst: "Hoi", geplaatst: "2026-12-22T18:00:00Z", weergaven: 0, likes: 0 },
  { id: "s", platform: "instagram", video_nr: null, url: "https://www.instagram.com/stories/x/1", tekst: "", geplaatst: "2026-12-22T18:10:00Z", weergaven: 91, likes: 0 },
];
const ANTWOORD = JSON.stringify({ goed: "De zin stond er meteen.", beter: "77% klikt snel weg.", volgende: "Begin sneller.", samenvatting: "Veel mensen klikten snel weg.", lessen: [{ les: "Zet de zin meteen groot in beeld.", bewijs: "video 10", zeker: "laag" }], proef: "Begin met een gezichtje in het raam.", idee: { titel: "Vuurtoren in de sneeuw", onderwerp: "Een vuurtoren in de sneeuw waar iemand op je wacht", nummer: "forever", soort: "verhaal" } });

function opzet(t, { claude = async () => ({ tekst: ANTWOORD }), stuk = [], aanvragen = [] } = {}) {
  const project = mkdtempSync(join(tmpdir(), "leren-")); t.after(() => rmSync(project, { recursive: true, force: true }));
  const vragen = [], gevraagd = [], online = [];
  mkdirSync(join(project, "audio")); writeFileSync(join(project, "audio", "f.wav"), "x"); writeFileSync(join(project, "audio", "nummers.json"), JSON.stringify({ nummers: [{ id: "forever", titel: "A Forever Christmas", bestand: "f.wav", uit: "2026-12-18" }] }));
  const volgers = { verbind: async () => {}, voer: async (pf) => {
    if (stuk.includes(pf)) throw new Error("daglimiet");
    return pf === "instagram" ? { data: [{ permalink: "https://www.instagram.com/reel/AB/", insights: { data: [["reach", 124], ["ig_reels_avg_watch_time", 3640], ["reels_skip_rate", 76.6]].map(([name, value]) => ({ name, values: [{ value }] })) } }] }
      : { rows: [["soGnzKHoWBI", 50, 9, 63.2], ["onbekend000", 9, 1, 2]] };
  } };
  const rest = async (pad, o) => (pad === "aanvragen" ? void gevraagd.push(JSON.parse(o.body)) : pad.startsWith("aanvragen?status") ? aanvragen.filter((a) => a.open) : pad.startsWith("aanvragen?toel") ? aanvragen.filter((a) => a.zelf) : pad.startsWith("stat_posts") ? POSTS : pad.startsWith("videos") ? [{ nr: "10", titel: "Someone Misses You", soort: "verhaal", nummer: "forever", duur_s: 14.3 }] : [{ platform: "tiktok", weergaven: 206, volgers: 612 }]);
  const haal = async (_u, o) => { const q = JSON.parse(o.body).query, data = /organizations/.test(q) ? { account: { organizations: [{ id: "o" }] } } : /channels\(/.test(q) ? { channels: [{ id: "k", service: "tiktok", name: "muziek" }] } : { posts: { edges: [{ node: { id: "t", metrics: [{ type: "averageTimeWatched", value: 2.31 }, { type: "reach", value: 283 }] } }], pageInfo: { hasNextPage: false } } }; return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ data }) }; };
  const maak = (c = claude) => maakLeren({ cfg: { project, studio: "https://studio", bufferSleutel: "x", bufferAccounts: { tiktok: "muziek", instagram: "m", youtube: "M" } }, rest, bewaarOnline: async (d) => { online.push(d); }, volgers, claude: async (v) => { vragen.push(v); return c(v); }, log: () => {}, haal, nu: () => NU });
  return { project, vragen, gevraagd, online, maak };
}

test("avondrapport: kijktijd en wegklikken erin, lessen bewaard en mee naar de volgende video", async (t) => {
  const o = opzet(t), r = await o.maak().avond();
  assert.match(r, /📊 Avondrapport · di 22 dec/); assert.match(r, /\+206 weergaven\n🎵 TikTok: \+206 · 612 volgers/); assert.match(r, /Someone Misses You\n386 weergaven · 13 likes/);
  assert.match(r, /✅ Goed: De zin/); assert.match(r, /⚠️ Kan beter: 77%/); assert.match(r, /🧪 Volgende video: Begin sneller/); assert.ok(r.length < 700, `te lang: ${r.length}`);
  assert.deepEqual(o.online[0].videos[0].kijk.map((k) => [k.platform, k.seconden, k.bekeken, k.weg]), [["instagram", 3.6, 25, 77], ["tiktok", 2.3, 16, null], ["youtube", 9, 63, null]]);
  assert.equal(o.online[0].videos.length, 1, "een Story telt niet als video");
  assert.match(o.vragen[0], /TikTok: 206 weergaven, bereik 283.*weggeklikt in de eerste 3 s: –/);
  const lessen = leesLessen(o.project); assert.match(lessen, /Zet de zin meteen groot/); assert.ok(existsSync(join(o.project, "cijfers", "2026-12-22.md")));
  const nummer = { id: "forever", titel: "A Forever Christmas" }, aanvraag = { onderwerp: "x", soort: "verhaal" };
  assert.match(conceptPrompt({ aanvraag, nr: "12", nummer, over: "", muziek: "", overzicht: "", werkwijze: "", lessen, plaatjes: [], vandaag: "2026-12-23" }), /Zet de zin meteen groot/);
  assert.match(bouwPrompt({ concept: {}, map: "12-x", nummer, over: "", werkwijze: "", lessen, plaatjes: [], fps: 30 }), /Zet de zin meteen groot/);
  await o.maak().avond(); assert.match(o.vragen[1], /De lessen van gisteren[\s\S]*Zet de zin meteen groot/);
});
test("lukt de analyse niet, dan blijven de oude lessen en komt er toch een rapport", async (t) => {
  const o = opzet(t); writeFileSync(join(o.project, "LESSEN.md"), "oud");
  for (const c of [async () => { throw new Error("limiet"); }, async () => ({ tekst: "{}" })]) assert.match(await o.maak(c).avond(), /386 weergaven[\s\S]*analyse lukte vanavond niet/);
  assert.equal(readFileSync(join(o.project, "LESSEN.md"), "utf8"), "oud");
});
test("hapert één platform, dan gaat de rest door en staat dat erbij", async (t) => {
  const o = opzet(t, { stuk: ["youtube"] }); await o.maak().avond(); assert.deepEqual(o.online[0].geenKijktijd, ["YouTube"]); assert.equal(o.online[0].videos[0].kijk.length, 2);
});

test("daarna vanzelf een nieuw concept, maar nooit een stapel en hooguit één per dag", async (t) => {
  const o = opzet(t), r = await o.maak().avond();
  assert.match(r, /💡 Nieuw concept: Vuurtoren in de sneeuw/); assert.equal(o.gevraagd.length, 1);
  assert.deepEqual([o.gevraagd[0].nummer, o.gevraagd[0].soort, o.gevraagd[0].status], ["forever", "verhaal", undefined]); assert.match(o.gevraagd[0].toelichting, /^Vanzelf aangevraagd.*Probeer hierbij: Begin/);
  const vol = opzet(t, { aanvragen: [{ open: true }] }); assert.match(await vol.maak().avond(), /Er staat er nog één open/); assert.equal(vol.gevraagd.length, 0);
  const al = opzet(t, { aanvragen: [{ zelf: true, gemaakt: "2026-12-22T20:59:00Z" }] }); await al.maak().avond(); assert.equal(al.gevraagd.length, 0);
});
