// Statistieken van TikTok, Instagram en YouTube, via Buffer. Alleen lezen: dit bestand
// post, plant of verwijdert nooit iets. Kijkt alleen naar de accounts in BUFFER_ACCOUNTS.
//
// - haalOp()        cijfers ophalen bij Buffer en in Supabase zetten (de bode doet dit vier keer per dag)
// - overzicht(n)    kort overzicht van de laatste n dagen (voor Hermes: --statistieken)
// - dagrapport()    video's die gisteren online kwamen, met hun eerste cijfers (--rapport dag)
// - weekrapport()   samenvatting van de afgelopen 7 dagen (--rapport week)
//
// Buffer telt één keer per dag. Vaker ophalen maakt de cijfers niet verser; de rapporten zeggen
// daarom altijd tot wanneer ze lopen. Volgers geeft Buffer niet; die komen uit volgers.mjs.

import { NAAM, hoortBij, leesIds, maakBuffer } from "./buffer.mjs";
import { eersteRegel } from "./studio.mjs";

const TELLERS = ["weergaven", "likes", "reacties", "shares", "saves"];
// Sinds deze dag meten we elke dag. Van ervoor is alleen het totaal per post bekend, dus daarmee vergelijken zou niet eerlijk zijn.
const METEN_VANAF = "2026-12-22";

const TZ = "Europe/Amsterdam";
// Datum als JJJJ-MM-DD in Nederlandse tijd.
export const dagNL = (d = new Date()) => new Date(d).toLocaleDateString("sv-SE", { timeZone: TZ });
const plusDagen = (dag, n) => {
  const d = new Date(`${dag}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const getal = (n) => (n == null ? "–" : Number(n).toLocaleString("nl-NL"));
const korteDag = (dag) => new Date(`${dag}T12:00:00Z`).toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const tijdNL = (iso) => new Date(iso).toLocaleString("nl-NL", { timeZone: TZ, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const verschil = (nu, toen) => {
  if (!toen) return "";
  const p = Math.round(((nu - toen) / toen) * 100);
  return ` (${p >= 0 ? "+" : ""}${p}% t.o.v. de periode ervoor)`;
};
const meervoud = (n, een, meer) => `${getal(n)} ${n === 1 ? een : meer}`;

// Buffer geeft per post alleen het totaal. De groei op een dag is dus het verschil met de vorige meting van die post.
// Wat er bij de eerste meting al stond, telt op de dag van plaatsen: zo kloppen ook video's van vóór de koppeling.
export function groeiPerDag(metingen, posts) {
  const post = Object.fromEntries(posts.map((p) => [p.id, p])), vorige = {}, dagen = {}, bereik = {};
  const rij = (platform, dag) => (dagen[`${platform}|${dag}`] ||= { platform, dag, ...Object.fromEntries(TELLERS.map((k) => [k, 0])) });
  for (const m of [...metingen].sort((x, y) => x.dag.localeCompare(y.dag))) {
    const p = post[m.id], v = vorige[m.id];
    vorige[m.id] = m;
    if (!p) continue;
    const dag = v ? m.dag : dagNL(p.geplaatst), r = rij(p.platform, dag), b = (bereik[p.platform] ||= { van: dag, tot: m.dag });
    if (dag < b.van) b.van = dag;
    if (m.dag > b.tot) b.tot = m.dag;
    for (const k of TELLERS) r[k] += Math.max(0, (m[k] || 0) - (v?.[k] || 0));
  }
  // Dagen zonder groei zijn nul, geen gat.
  for (const [pf, { van, tot }] of Object.entries(bereik)) for (let d = van; d <= tot; d = plusDagen(d, 1)) rij(pf, d);
  return Object.values(dagen).sort((x, y) => x.dag.localeCompare(y.dag) || x.platform.localeCompare(y.platform));
}

export function maakStatistieken({ cfg, rest, log, droog, haal = fetch }) {
  const buffer = maakBuffer({ sleutel: cfg.bufferSleutel, haal });
  const upsert = (tabel, rijen) =>
    rijen.length && !droog
      ? rest(tabel, { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify(rijen) })
      : null;
  // Supabase geeft hooguit 1000 rijen per keer.
  async function alles(pad) {
    const lijst = [];
    for (;;) {
      const deel = await rest(`${pad}&limit=1000&offset=${lijst.length}`);
      lijst.push(...deel);
      if (deel.length < 1000) return lijst;
    }
  }

  // ---------- ophalen ----------
  async function haalOp() {
    if (!cfg.bufferSleutel) throw new Error("BUFFER_API_KEY ontbreekt in bode/.env.");
    const vandaag = dagNL();
    // Alleen de ingestelde muziekaccounts.
    const kanalen = (await buffer.kanalen()).filter((k) => Object.entries(cfg.bufferAccounts || {}).some(([p, naam]) => hoortBij(k, p, naam)));
    if (!kanalen.length) throw new Error("De ingestelde muziekaccounts staan niet in Buffer.");

    // Buffer ververst de cijfers van een post 30 dagen lang (YouTube 90 dagen); wat ouder is, staat al in de studio.
    const posts = [];
    for (const org of new Set(kanalen.map((k) => k.organisatie))) {
      posts.push(...await buffer.posts(org,
        { status: ["sent"], channelIds: kanalen.filter((k) => k.organisatie === org).map((k) => k.id), dueAt: { start: `${plusDagen(vandaag, -95)}T00:00:00Z` } }, // startDate slaat zelf geplaatste video's over
        "id text channelService sentAt externalLink notificationStatus metrics { type value } metricsUpdatedAt"));
    }

    // Koppelen aan de studio: inplanning -> video -> soort. Anders op de eerste regel van de caption.
    const inpl = await rest("inplanningen?select=id,video_nr,woop_post_id&woop_post_id=not.is.null");
    const vids = await rest("videos?select=nr,caption,soort");
    const planVanPost = Object.fromEntries(inpl.flatMap((i) => Object.values(leesIds(i.woop_post_id)).map((id) => [id, i])));
    const videoVanCaption = Object.fromEntries(vids.filter((v) => eersteRegel(v.caption)).map((v) => [eersteRegel(v.caption), v.nr]));
    const soortVanVideo = Object.fromEntries(vids.map((v) => [v.nr, v.soort]));

    const nu = new Date().toISOString();
    // Een herinnering ("notified") is nog geen post: die plaatst Blessing zelf.
    const postRijen = posts.filter((p) => p.sentAt && p.notificationStatus !== "notified").map((p) => {
      const plan = planVanPost[p.id], nr = plan?.video_nr || videoVanCaption[eersteRegel(p.text)] || null;
      const m = Object.fromEntries((p.metrics || []).map((x) => [x.type, Math.round(x.value)]));
      return {
        id: p.id, post_id: plan ? `plan-${plan.id}` : p.id, platform: p.channelService,
        video_nr: nr, soort: (nr && soortVanVideo[nr]) || null,
        tekst: String(p.text || "").slice(0, 2200), url: p.externalLink || null, geplaatst: p.sentAt,
        weergaven: m.views ?? null, likes: m.reactions ?? null, reacties: m.comments ?? null, shares: m.shares ?? null, saves: m.saves ?? null,
        gemeten: (p.metrics && p.metricsUpdatedAt) || null, opgehaald: nu,
      };
    });
    // Is er al een versere meting (volgers.mjs meet vaker), dan blijft die staan.
    const vers = Object.fromEntries((await alles(`stat_posts?select=id,post_id,video_nr,soort,gemeten,${TELLERS.join(",")}&order=id`)).map((r) => [r.id, r])), ouder = new Set();
    for (const r of postRijen) {
      const v = vers[r.id];
      // Is de video verwijderd uit de studio, dan houdt de post de koppeling die hij al had.
      if (v?.video_nr && !r.video_nr) Object.assign(r, { video_nr: v.video_nr, soort: v.soort, post_id: v.post_id });
      if (!v?.gemeten || (r.gemeten && Date.parse(r.gemeten) >= Date.parse(v.gemeten))) continue;
      ouder.add(r.id);
      for (const k of ["gemeten", ...TELLERS]) r[k] = v[k] ?? null;
    }
    const dagRijen = postRijen.filter((r) => r.gemeten && !ouder.has(r.id)).map((r) => ({ id: r.id, dag: dagNL(r.gemeten), ...Object.fromEntries(TELLERS.map((k) => [k, r[k]])) }));
    await upsert("stat_posts", postRijen);
    await upsert("stat_posts_dag", dagRijen);

    await telDagen();
    await upsert("stat_status", [{ id: 1, opgehaald: nu, fout: null }]);
    log(`${droog ? "(droog) " : ""}Statistieken opgehaald: ${kanalen.length} accounts, ${postRijen.length} posts (${postRijen.filter((r) => r.video_nr).length} gekoppeld aan een video).`);
    return { accounts: kanalen.length, posts: postRijen.length };
  }

  async function telDagen() {
    // Per dag en platform, altijd uit alle bewaarde metingen: dan is het antwoord elke keer hetzelfde.
    const metingen = await alles(`stat_posts_dag?select=id,dag,${TELLERS.join(",")}&order=dag,id`), bekend = await alles("stat_posts?select=id,platform,geplaatst&order=id");
    await upsert("stat_accounts", droog ? [] : groeiPerDag(metingen, bekend));
  }

  async function bewaarFout(err) {
    if (droog) return;
    await rest("stat_status?id=eq.1", { method: "PATCH", body: JSON.stringify({ fout: err.message.slice(0, 300) }) }).catch(() => {});
  }

  // ---------- lezen voor de rapporten ----------
  async function lees() {
    const [acc, posts, vids, status] = await Promise.all([
      rest("stat_accounts?select=*&order=dag"),
      rest("stat_posts?select=*&order=geplaatst.desc"),
      rest("videos?select=nr,titel"),
      rest("stat_status?select=*"),
    ]);
    const titel = Object.fromEntries(vids.map((v) => [v.nr, v.titel]));
    return { acc, posts, titel, status: status[0] || null };
  }
  const naamVan = (p, titel) => (p.video_nr && titel[p.video_nr] ? `${p.video_nr} ${titel[p.video_nr]}` : eersteRegel(p.tekst).slice(0, 70) || "(zonder tekst)");
  const platforms = (acc, posts) => [...new Set([...acc.map((a) => a.platform), ...posts.map((p) => p.platform)])].sort();

  // Per platform: weergaven in [van, tot] en de periode ervoor, laatste volgers, laatste dag met cijfers.
  function accountCijfers(acc, platform, van, tot, dagen) {
    const rijen = acc.filter((a) => a.platform === platform);
    const som = (a, b) => rijen.filter((r) => r.dag >= a && r.dag <= b).reduce((s, r) => s + (r.weergaven || 0), 0);
    const metVolgers = rijen.filter((r) => r.volgers != null);
    const volgersNu = metVolgers.at(-1)?.volgers ?? null;
    const volgersToen = metVolgers.filter((r) => r.dag < van).at(-1)?.volgers ?? metVolgers[0]?.volgers ?? null;
    const laatsteDag = rijen.filter((r) => r.weergaven != null).at(-1)?.dag || null; // de laatste dag waarop Buffer geteld heeft
    return { weergaven: som(van, tot), ervoor: plusDagen(van, -dagen) >= METEN_VANAF ? som(plusDagen(van, -dagen), plusDagen(van, -1)) : 0, volgersNu, volgersGroei: volgersNu != null && volgersToen != null ? volgersNu - volgersToen : null, laatsteDag };
  }
  // Dezelfde video op meerdere platforms samenvoegen.
  function perVideo(posts) {
    const groepen = {};
    for (const p of posts) (groepen[p.video_nr ? `v${p.video_nr}` : p.post_id] ||= []).push(p);
    return Object.values(groepen).map((g) => ({ posts: g, eerste: g[0], weergaven: g.reduce((s, p) => s + (p.weergaven || 0), 0) }));
  }
  function perSoort(posts) {
    const s = {};
    for (const v of perVideo(posts.filter((p) => p.gemeten))) {
      const k = v.eerste.soort || "onbekend";
      (s[k] ||= { aantal: 0, weergaven: 0 }).aantal++;
      s[k].weergaven += v.weergaven;
    }
    return Object.entries(s).map(([soort, x]) => ({ soort, aantal: x.aantal, gem: Math.round(x.weergaven / x.aantal) })).sort((a, b) => b.gem - a.gem);
  }
  const voet = (status) => (status
    ? `Cijfers opgehaald ${tijdNL(status.opgehaald)}. Buffer telt één keer per dag.`
    : "Nog geen cijfers opgehaald.");

  function blokPeriode({ acc, posts, titel }, van, tot, dagen) {
    const regels = [];
    for (const pf of platforms(acc, posts)) {
      const c = accountCijfers(acc, pf, van, tot, dagen);
      regels.push(`${NAAM[pf] || pf}: ${getal(c.weergaven)} weergaven${verschil(c.weergaven, c.ervoor)}${c.volgersNu == null ? "" : `, ${meervoud(c.volgersNu, "volger", "volgers")}`}${c.volgersGroei ? ` (${c.volgersGroei > 0 ? "+" : ""}${c.volgersGroei})` : ""}${c.laatsteDag && c.laatsteDag < plusDagen(tot, -1) ? `. Accountcijfers t/m ${korteDag(c.laatsteDag)}` : ""}.`);
    }
    const inPeriode = posts.filter((p) => dagNL(p.geplaatst) >= van && dagNL(p.geplaatst) <= tot);
    const videos = perVideo(inPeriode).sort((a, b) => b.weergaven - a.weergaven);
    regels.push("", `${videos.length} video${videos.length === 1 ? "" : "'s"} geplaatst.`);
    if (videos.length) {
      regels.push("Top 3:");
      videos.slice(0, 3).forEach((v, i) => regels.push(`${i + 1}. ${naamVan(v.eerste, titel)}: ${getal(v.weergaven)} (${v.posts.map((p) => `${NAAM[p.platform] || p.platform} ${getal(p.weergaven)}`).join(", ")})`));
      const soorten = perSoort(inPeriode).filter((s) => s.soort !== "onbekend");
      if (soorten.length) regels.push("", `Beste soort: ${soorten[0].soort} (gemiddeld ${getal(soorten[0].gem)} weergaven per video).`);
      const pp = {};
      for (const p of inPeriode.filter((x) => x.gemeten)) (pp[p.platform] ||= []).push(p.weergaven || 0);
      regels.push(`Gemiddeld per video: ${Object.entries(pp).map(([pf, l]) => `${NAAM[pf] || pf} ${getal(Math.round(l.reduce((a, b) => a + b, 0) / l.length))}`).join(", ")}.`);
    }
    return regels;
  }

  async function overzicht(dagen = 7) {
    const d = await lees();
    const tot = dagNL();
    const van = plusDagen(tot, -(dagen - 1));
    return [`Statistieken laatste ${dagen} dagen (${korteDag(van)} t/m ${korteDag(tot)})`, "", ...blokPeriode(d, van, tot, dagen), "", voet(d.status)].join("\n");
  }

  async function dagrapport() {
    const d = await lees();
    const gisteren = plusDagen(dagNL(), -1);
    const videos = perVideo(d.posts.filter((p) => dagNL(p.geplaatst) === gisteren));
    const regels = [`Dagrapport ${korteDag(gisteren)}`, ""];
    if (!videos.length) regels.push("Gisteren is er niets geplaatst.");
    for (const v of videos) {
      regels.push(naamVan(v.eerste, d.titel));
      for (const p of v.posts) {
        const c = [`${getal(p.weergaven)} weergaven`, `${getal(p.likes)} likes`, `${getal(p.reacties)} reacties`, `${getal(p.shares)} shares`];
        if (p.platform === "instagram") c.push(`${getal(p.saves)} saves`);
        regels.push(`  ${NAAM[p.platform] || p.platform}: ${p.gemeten ? c.join(", ") : "nog geen cijfers"}${p.gemeten ? ` (gemeten ${tijdNL(p.gemeten)})` : ""}`);
      }
      regels.push("");
    }
    // Hoe de rest het deed: weergaven op accountniveau gisteren.
    const gist = platforms(d.acc, d.posts).map((pf) => {
      const r = d.acc.find((a) => a.platform === pf && a.dag === gisteren);
      return r && r.weergaven != null ? `${NAAM[pf] || pf} ${getal(r.weergaven)}` : null;
    }).filter(Boolean);
    if (gist.length && gisteren > METEN_VANAF) regels.push(`Alle video's samen gisteren: ${gist.join(", ")} weergaven.`);
    regels.push(voet(d.status));
    return regels.join("\n");
  }

  // Kort en met emoticons, zodat het op de telefoon in Telegram goed leest.
  async function weekrapport() {
    const d = await lees();
    const tot = plusDagen(dagNL(), -1);
    const van = plusDagen(tot, -6);
    const dm = (dag) => new Date(`${dag}T12:00:00Z`).toLocaleDateString("nl-NL", { day: "numeric", month: "short", timeZone: "UTC" });
    const ICOON = { tiktok: "🎵", instagram: "📸", youtube: "▶️" }, VOLGORDE = Object.keys(ICOON), PLEK = ["🥇", "🥈", "🥉"];
    const kort = (t) => (t.length <= 60 ? t : `${t.slice(0, 61).replace(/\s+\S*$/, "")}…`);
    const trend = (nu, ervoor) => (!ervoor || nu === ervoor ? "" : ` ${nu > ervoor ? "📈 +" : "📉 "}${Math.round(((nu - ervoor) / ervoor) * 100)}%`);
    const regels = [`📊 Weekrapport muziek · ${dm(van)} t/m ${dm(tot)}`, ""];

    const cijfers = platforms(d.acc, d.posts).map((pf) => ({ pf, ...accountCijfers(d.acc, pf, van, tot, 7) })).sort((a, b) => b.weergaven - a.weergaven);
    const som = (k) => cijfers.reduce((t, c) => t + c[k], 0);
    // Alleen vergelijken als elk kanaal een vorige week heeft, anders lijkt de groei te groot.
    const vergelijk = cijfers.every((c) => c.ervoor || !c.weergaven);
    regels.push(`👀 ${getal(som("weergaven"))} keer bekeken${vergelijk ? trend(som("weergaven"), som("ervoor")) : ""}`);
    for (const c of cijfers) {
      const volgers = c.volgersNu == null ? "" : `   👥 ${meervoud(c.volgersNu, "volger", "volgers")}${c.volgersGroei ? ` (${c.volgersGroei > 0 ? "+" : ""}${c.volgersGroei})` : ""}`;
      regels.push(`${ICOON[c.pf] || "▫️"} ${NAAM[c.pf] || c.pf}: ${getal(c.weergaven)}${volgers}`);
      if (c.laatsteDag && c.laatsteDag < plusDagen(tot, -1)) regels.push(`     ⚠️ cijfers t/m ${korteDag(c.laatsteDag)}`);
    }

    const inPeriode = d.posts.filter((p) => dagNL(p.geplaatst) >= van && dagNL(p.geplaatst) <= tot);
    const videos = perVideo(inPeriode).sort((a, b) => b.weergaven - a.weergaven);
    regels.push("", videos.length ? `🎬 ${meervoud(videos.length, "video", "video's")} geplaatst` : "😴 Deze week is er niets geplaatst.", "");
    if (videos.length) {
      regels.push(videos.length > 3 ? "🏆 Top 3" : "🏆 Je video's", "");
      videos.slice(0, 3).forEach((v, i) => {
        const gemeten = v.posts.filter((p) => p.gemeten);
        const tel = (k) => gemeten.reduce((t, p) => t + (p[k] || 0), 0);
        const c = [...v.posts].sort((a, b) => VOLGORDE.indexOf(a.platform) - VOLGORDE.indexOf(b.platform))
          .map((p) => `${ICOON[p.platform] || NAAM[p.platform] || p.platform} ${p.gemeten ? getal(p.weergaven) : "–"}`);
        if (gemeten.length) c.push(`❤️ ${getal(tel("likes"))}`);
        for (const [icoon, k] of [["💬", "reacties"], ["🔁", "shares"], ["🔖", "saves"]]) if (tel(k)) c.push(`${icoon} ${getal(tel(k))}`);
        regels.push(`${PLEK[i]} ${kort(naamVan(v.eerste, d.titel).replace(/^\d{2,3} /, ""))}`, `     ${c.join("   ")}`, "");
      });
      const beste = perSoort(inPeriode).find((x) => x.soort !== "onbekend");
      if (beste) regels.push(`💡 Beste soort: ${beste.soort} (gemiddeld ${getal(beste.gem)} keer bekeken)`);
    }
    // Alleen iets over het ophalen zeggen als de cijfers oud zijn.
    if (!d.status?.opgehaald) regels.push("⚠️ Nog geen cijfers opgehaald.");
    else if (Date.now() - new Date(d.status.opgehaald) > 3 * 3600e3) regels.push(`⚠️ Let op: deze cijfers zijn van ${tijdNL(d.status.opgehaald)}.`);
    return regels.join("\n").trim();
  }

  return { haalOp, telDagen, bewaarFout, overzicht, dagrapport, weekrapport };
}
