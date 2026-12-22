// node --test bode/statistieken.test.mjs   (nagebootste database en Buffer, geen internet)
import { test } from "node:test";
import assert from "node:assert/strict";
import { dagNL, groeiPerDag, maakStatistieken } from "./statistieken.mjs";

const dag = (n) => dagNL(new Date(Date.now() - n * 864e5));
const om = (n, uur = 9) => new Date(Date.parse(`${dag(n)}T00:00:00Z`) + uur * 36e5).toISOString();
const meting = (id, n, weergaven) => ({ id, dag: dag(n), weergaven, likes: null, reacties: null, shares: null, saves: null });

test("weergaven per dag zijn het verschil met de vorige meting", () => {
  const posts = [{ id: "a", platform: "tiktok", geplaatst: om(3) }, { id: "b", platform: "tiktok", geplaatst: om(2) }, { id: "oud", platform: "tiktok", geplaatst: om(30) }];
  const per = Object.fromEntries(groeiPerDag([
    meting("a", 1, 250), meting("a", 2, 100), meting("a", 0, 240), // door elkaar; een kleine correctie omlaag telt als 0
    meting("b", 1, 40), meting("b", 0, 45),
    meting("oud", 1, 9000), meting("oud", 0, 9010), // stond er al vóór de koppeling: telt op de dag van plaatsen
    meting("weg", 1, 5)], posts).map((r) => [r.dag, r.weergaven]));
  assert.equal(Object.keys(per).length, 31); // elke dag een rij, ook als er niets bij kwam
  assert.deepEqual(Object.fromEntries(Object.entries(per).filter(([, w]) => w)), { [dag(30)]: 9000, [dag(3)]: 100, [dag(2)]: 40, [dag(1)]: 150, [dag(0)]: 0 + 5 + 10 });
});

function opzet({ posts, metingen = [], inplanningen = [], videos = [], accounts = { tiktok: "MijnMuziek", instagram: "mijnmuziek" } }) {
  const bewaard = {}, vragen = [];
  const rest = async (pad, o = {}) => {
    const tabel = pad.split("?")[0];
    if (o.method === "POST") { bewaard[tabel] = JSON.parse(o.body); return null; }
    if (tabel === "stat_posts_dag") {
      const lijst = [...metingen, ...(bewaard.stat_posts_dag || [])], van = Number(pad.match(/offset=(\d+)/)[1]);
      return lijst.slice(van, van + 1000);
    }
    return { inplanningen, videos, stat_accounts: bewaard.stat_accounts || [], stat_posts: bewaard.stat_posts || [], stat_status: bewaard.stat_status || [] }[tabel];
  };
  const haal = async (url, o) => {
    const { query: q, variables: w } = JSON.parse(o.body);
    vragen.push(w);
    const data = /organizations/.test(q) ? { account: { organizations: [{ id: "org" }] } }
      : /channels\(/.test(q) ? { channels: [{ id: "tt", service: "tiktok", name: "mijnmuziek" }, { id: "ig", service: "instagram", name: "mijnmuziek" }, { id: "jrt", service: "tiktok", name: "iets-anders" }] }
      : { posts: { edges: posts.slice(w.na || 0, (w.na || 0) + 2).map((node) => ({ node })), pageInfo: { hasNextPage: (w.na || 0) + 2 < posts.length, endCursor: (w.na || 0) + 2 } } };
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ data }) };
  };
  return { bewaard, vragen, stats: maakStatistieken({ cfg: { bufferSleutel: "x", bufferAccounts: accounts }, rest, log: () => {}, haal }) };
}
const cijfers = (views, reactions) => [{ type: "views", value: views }, { type: "reactions", value: reactions }, { type: "comments", value: 1 }, { type: "engagementRate", value: 3.4 }];

test("ophalen: gekoppeld aan de video, alle bladzijden, alleen de ingestelde accounts", async () => {
  const o = opzet({
    videos: [{ nr: "10", caption: "Some people\n#kerst", soort: "verhaal" }, { nr: "11", caption: "Via de studio", soort: "sfeer" }],
    inplanningen: [{ id: 7, video_nr: "11", woop_post_id: "tiktok:p1 instagram:p2" }],
    metingen: Array.from({ length: 1000 }, (_, i) => meting(`x${i}`, 3, 1)).concat(meting("p1", 1, 100)), // meer dan Supabase in één keer geeft
    posts: [
      { id: "p1", text: "Aangepast", channelService: "tiktok", sentAt: om(2), externalLink: "https://tt/1", metrics: cijfers(130, 12), metricsUpdatedAt: om(0) },
      { id: "p2", text: "Via de studio", channelService: "instagram", sentAt: om(2), metrics: null, metricsUpdatedAt: null },
      { id: "p3", text: "Some people\nandere tekst", channelService: "tiktok", sentAt: om(40), metrics: cijfers(5000, 300), metricsUpdatedAt: om(0) },
      { id: "p4", text: "Herinnering", channelService: "tiktok", sentAt: om(0), notificationStatus: "notified", metrics: null },
    ],
  });
  await o.stats.haalOp();
  const filter = o.vragen.at(-1).invoer.filter; assert.deepEqual(filter.channelIds, ["tt", "ig"]);
  assert.ok(filter.dueAt.start && !filter.startDate); // met startDate geeft Buffer geen zelf geplaatste video's
  const [p1, p2, p3, ...rest] = o.bewaard.stat_posts;
  assert.equal(rest.length, 0); // een herinnering is nog geen post
  assert.deepEqual([p1.post_id, p1.video_nr, p1.soort, p1.weergaven, p1.likes, p1.reacties, p1.saves, p1.url], ["plan-7", "11", "sfeer", 130, 12, 1, null, "https://tt/1"]);
  assert.deepEqual([p2.post_id, p2.video_nr, p2.weergaven, p2.gemeten], ["plan-7", "11", null, null]); // nog geen cijfers is iets anders dan nul
  assert.deepEqual([p3.post_id, p3.video_nr], ["p3", "10"]); // zelf geplaatst: herkend aan de eerste regel
  assert.deepEqual(o.bewaard.stat_accounts.filter((r) => r.weergaven), [
    { platform: "tiktok", dag: dag(40), weergaven: 5000, likes: 300, reacties: 1, shares: 0, saves: 0 },
    { platform: "tiktok", dag: dag(2), weergaven: 100, likes: 0, reacties: 0, shares: 0, saves: 0 },
    { platform: "tiktok", dag: dag(0), weergaven: 30, likes: 12, reacties: 1, shares: 0, saves: 0 }]);
  const week = await o.stats.overzicht(7);
  assert.match(week, /TikTok: 130 weergaven\./); assert.doesNotMatch(week, /volger/); assert.match(week, /Buffer telt één keer per dag/);
});
test("staat het ingestelde account niet in Buffer, dan niets ophalen en dat zeggen", async () => {
  const o = opzet({ posts: [], accounts: { tiktok: "bestaatniet" } });
  await assert.rejects(o.stats.haalOp(), /staan niet in Buffer/); assert.deepEqual(o.bewaard, {});
});

test("een versere meting wordt niet overschreven door de dagtelling van Buffer", async () => {
  const o = opzet({ posts: [{ id: "p1", text: "x", channelService: "tiktok", sentAt: om(1), metrics: cijfers(0, 0), metricsUpdatedAt: om(1, 10) }] });
  o.bewaard.stat_posts = [{ id: "p1", platform: "tiktok", geplaatst: om(1), weergaven: 210, likes: 9, gemeten: om(0, 8) }];
  await o.stats.haalOp();
  assert.deepEqual([o.bewaard.stat_posts[0].weergaven, o.bewaard.stat_posts[0].gemeten], [210, om(0, 8)]); assert.equal(o.bewaard.stat_posts_dag, undefined);
});
