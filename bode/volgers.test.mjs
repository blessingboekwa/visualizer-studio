// node --test bode/volgers.test.mjs   (nagebootste Composio, geen internet)
import { test } from "node:test";
import assert from "node:assert/strict";
import { linkId, maakVolgers } from "./volgers.mjs";
import { dagNL } from "./statistieken.mjs";

const ACC = { tiktok: "blessing.boekwa", instagram: "blessing.boekwa", youtube: "Blessing Boekwa" };
const MUZIEK = { tiktok: ["blessing.boekwa", 120], instagram: ["blessing.boekwa", 95], youtube: ["Blessing Boekwa", 41] };
const SLUG = { TIKTOK_GET_USER_STATS: "tiktok", INSTAGRAM_GET_USER_INFO: "instagram", YOUTUBE_GET_CHANNEL_STATISTICS: "youtube" };
const vorm = { tiktok: ([n, v]) => ({ data: { user: { username: n, follower_count: v } } }), instagram: ([n, v]) => ({ username: n, followers_count: v }), youtube: ([n, v]) => ({ items: [{ snippet: { title: n }, statistics: { subscriberCount: String(v) } }] }) };

// gekoppeld: wat er onder de alias "muziek" hangt. inlog: met welk account Blessing achtereenvolgens inlogt.
function opzet({ gekoppeld = {}, inlog = {}, accounts = ACC } = {}) {
  const lijst = {}, bewaard = [], acties = [], open = [];
  for (const [pf, a] of Object.entries(gekoppeld)) lijst[pf] = [{ id: `${pf}_0`, alias: "muziek", status: "active", a }];
  const haal = async (_url, o) => {
    const b = JSON.parse(o.body), antwoord = (d) => ({ ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), text: async () => JSON.stringify({ result: { content: [{ type: "text", text: JSON.stringify(d) }] } }) });
    if (b.method !== "tools/call") return antwoord({});
    const { name, arguments: w } = b.params;
    if (name === "COMPOSIO_MULTI_EXECUTE_TOOL") {
      const { tool_slug, account } = w.tools[0], pf = SLUG[tool_slug];
      assert.equal(account, "muziek");
      const x = (lijst[pf] || []).find((y) => y.alias === account && y.status === "active");
      return antwoord({ data: { results: [x ? (x.a === "stuk" ? { response: { successful: false, error: "token verlopen" } } : x.a === "vol" ? { response: { successful: false, error: '{"error":{"code":403,"message":"you have exceeded your quota"}}' } } : { response: { successful: true, data: vorm[pf](x.a) } }) : { error: 'No account found matching "muziek"' }] } });
    }
    const { name: pf, action, alias, account_id } = w.toolkits[0], l = (lijst[pf] ||= []);
    if (action !== "list") acties.push(`${pf} ${action}`);
    if (action === "add") l.push({ id: `${pf}_${l.length + 1}`, alias, status: "initializing", a: inlog[pf].shift() });
    if (action === "rename") l.find((x) => x.id === account_id).alias = alias;
    return antwoord({ data: { results: { [pf]: { accounts: l, ...(action === "add" ? { redirect_url: "https://connect.composio.dev/link/lk_x" } : {}) } } } });
  };
  const rest = async (tabel, o) => { assert.equal(tabel, "stat_accounts"); bewaard.push(...JSON.parse(o.body)); };
  const v = maakVolgers({ cfg: { composioSleutel: "geheim", bufferAccounts: accounts }, rest, log: () => {}, haal });
  const koppel = async (antwoorden) => {
    const beeld = [];
    const klaar = await v.koppel({ zeg: (t) => beeld.push(t), open: (u) => open.push(u), vrager: { vraag: async (t) => { beeld.push(t); assert.ok(antwoorden.length, `onverwachte vraag: ${t}`); return antwoorden.shift(); }, sluit() {} },
      wacht: async () => { for (const l of Object.values(lijst)) for (const x of l) x.status = "active"; } });
    return { klaar, tekst: beeld.join("\n") };
  };
  return { v, koppel, bewaard, acties, open, lijst };
}
const rij = (platform, volgers) => ({ platform, dag: dagNL(), volgers });

test("volgers van de muziekaccounts, alleen die ene kolom", async () => {
  const o = opzet({ gekoppeld: MUZIEK });
  await o.v.haalOp();
  assert.deepEqual(o.bewaard, [rij("tiktok", 120), rij("instagram", 95), rij("youtube", 41)]);
});
test("nog niet gekoppeld is geen fout", async () => {
  const o = opzet(); assert.deepEqual(await o.v.haalOp(), []); assert.deepEqual(o.bewaard, []);
});
test("een ander account telt nooit mee; de rest gaat gewoon door", async () => {
  const o = opzet({ gekoppeld: { ...MUZIEK, tiktok: ["jijregelthet", 2], instagram: "stuk" } });
  await assert.rejects(o.v.haalOp(), /jijregelthet gekoppeld, en dat is niet je muziekaccount.*token verlopen/);
  assert.deepEqual(o.bewaard, [rij("youtube", 41)]);
});
test("inloggen: verkeerd account eerst, dan goed; er wordt nooit iets verwijderd", async () => {
  const o = opzet({ inlog: { tiktok: [["jijregelthet", 2], MUZIEK.tiktok], instagram: [MUZIEK.instagram] } });
  const r = await o.koppel(["", "", "", "o"]);
  assert.deepEqual(r.klaar, ["tiktok", "instagram"]); assert.match(r.tekst, /Dit is jijregelthet, en niet blessing\.boekwa/);
  assert.deepEqual(o.acties, ["tiktok add", "tiktok rename", "tiktok add", "instagram add"]); assert.equal(o.open.length, 3);
  assert.deepEqual(o.bewaard, [rij("tiktok", 120), rij("instagram", 95)]);
});
test("al gekoppeld: niet opnieuw vragen", async () => {
  const o = opzet({ gekoppeld: MUZIEK }), r = await o.koppel([]);
  assert.equal(r.klaar.length, 3); assert.deepEqual(o.acties, []);
});

test("cijfers per video: herkend aan de link, onbekende posts tellen niet, leeg blijft staan", async () => {
  assert.deepEqual([linkId("tiktok", "https://www.tiktok.com/@x/video/77?utm_source=1"), linkId("instagram", "https://www.instagram.com/reel/Dh_-1/"), linkId("youtube", "https://youtube.com/shorts/GYwDn8FCXbM"), linkId("youtube", "https://www.youtube.com/watch?v=MRGhO76D9P8"), linkId("tiktok", null)], ["77", "Dh_-1", "GYwDn8FCXbM", "MRGhO76D9P8", null]);
  const posts = [{ id: "t", platform: "tiktok", url: "https://www.tiktok.com/@x/video/77", weergaven: 0, saves: 3 }, { id: "i", platform: "instagram", url: "https://www.instagram.com/reel/AB/" }, { id: "y", platform: "youtube", url: "https://youtube.com/shorts/GYwDn8FCXbM", weergaven: 5, shares: 2 }];
  const data = { TIKTOK_LIST_VIDEOS: { data: { videos: [{ id: "77", view_count: 210, like_count: 9, comment_count: 1, share_count: 0 }, { id: "99", view_count: 5000 }] } },
    INSTAGRAM_GET_IG_USER_MEDIA: { data: [{ permalink: "https://www.instagram.com/reel/AB/", like_count: 4 }] }, // nog geen weergaven
    YOUTUBE_GET_VIDEO_DETAILS_BATCH: { items: [{ id: "GYwDn8FCXbM", statistics: { viewCount: "61", likeCount: "2", commentCount: "0" } }] } };
  const haal = async (_u, o) => { const t = JSON.parse(o.body).params?.arguments?.tools?.[0]; return { ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), text: async () => JSON.stringify({ result: t ? { content: [{ type: "text", text: JSON.stringify({ data: { results: [{ response: { successful: true, data: data[t.tool_slug] } }] } }) }] } : {} }) }; };
  const patch = {}; let dagen;
  const rest = async (pad, o) => { if (!o) return posts; if (o.method === "PATCH") patch[pad.split("eq.")[1]] = JSON.parse(o.body); else dagen = JSON.parse(o.body); };
  assert.equal(await maakVolgers({ cfg: { composioSleutel: "x", bufferAccounts: ACC }, rest, log: () => {}, haal }).haalVideos(), 2);
  assert.deepEqual(Object.keys(patch), ["t", "y"]); assert.deepEqual([patch.t.weergaven, patch.t.saves, patch.y.weergaven, patch.y.shares], [210, 3, 61, 2]);
  assert.deepEqual(dagen[0], { id: "t", dag: dagNL(), weergaven: 210, likes: 9, reacties: 1, shares: 0, saves: 3 });
});

test("daglimiet van Google op: duidelijke melding, niet opnieuw laten inloggen", async () => {
  const o = opzet({ gekoppeld: { ...MUZIEK, youtube: "vol" } }), r = await o.koppel([]);
  assert.deepEqual(r.klaar, ["tiktok", "instagram"]); assert.match(r.tekst, /Je hoeft niet opnieuw in te loggen/); assert.deepEqual(o.acties, []);
  await assert.rejects(o.v.haalOp(), /YouTube: de daglimiet van Google is op/);
});
