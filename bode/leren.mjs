// Leren van de cijfers. Elke avond om 22:00 (Hermes, --rapport avond):
//   1. kijkcijfers ophalen: hoe lang mensen kijken en hoeveel er wegklikken (alleen lezen)
//   2. Claude vergelijkt alle video's en schrijft de lessen op
//   3. de lessen komen in LESSEN.md van het visualizer-project; elke nieuwe video krijgt ze mee (zie prompts.mjs)
//   4. staat er niets meer open, dan vraagt hij zelf een nieuw concept aan (Blessing keurt goed of af)
// Alles blijft bewaard: cijfers/kijkcijfers.json (per dag) en cijfers/JJJJ-MM-DD.md (het rapport).
//
// Wat een platform niet geeft, blijft leeg: TikTok geeft geen wegklikken, YouTube ook niet.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NAAM, hoortBij, maakBuffer } from "./buffer.mjs";
import { haalJson } from "./maken.mjs";
import { leerPrompt } from "./prompts.mjs";
import { dagNL } from "./statistieken.mjs";
import { linkId } from "./volgers.mjs";
import { leesNummers } from "./nummers.mjs";
import { faseTekst, leesLessen, leesWerkwijze } from "./weten.mjs";

const rond = (n, d = 1) => (n == null || !Number.isFinite(Number(n)) ? null : Math.round(Number(n) * 10 ** d) / 10 ** d);
const nl = (n) => (n == null ? "–" : Number(n).toLocaleString("nl-NL"));
const eenRegel = (t, max) => String(t || "").replace(/\s+/g, " ").trim().slice(0, max);

const ZELF = "Vanzelf aangevraagd na de avondanalyse.";

export function maakLeren({ cfg, rest, volgers, claude, log, droog, haal = fetch, nu = () => new Date() }) {
  const map = join(cfg.project, "cijfers"), PAD = join(map, "kijkcijfers.json");
  const schrijf = (pad, tekst) => { if (droog) return; mkdirSync(map, { recursive: true }); writeFileSync(`${pad}.deel`, tekst); renameSync(`${pad}.deel`, pad); };

  // { id van de post: { kijktijd_s, bekeken_pct, weggeklikt_pct, bereik } }
  async function kijkcijfers(posts) {
    const uit = {}, perLink = Object.fromEntries(posts.map((p) => [`${p.platform}:${linkId(p.platform, p.url)}`, p.id]));
    const zet = (id, c) => { if (id) uit[id] = { ...uit[id], ...Object.fromEntries(Object.entries(c).filter(([, w]) => w != null)) }; };
    const bronnen = {
      TikTok: async () => {
        const b = maakBuffer({ sleutel: cfg.bufferSleutel, haal }), k = (await b.kanalen()).filter((x) => hoortBij(x, "tiktok", cfg.bufferAccounts.tiktok));
        for (const org of new Set(k.map((x) => x.organisatie))) {
          for (const p of await b.posts(org, { status: ["sent"], channelIds: k.map((x) => x.id) }, "id metrics { type value }")) {
            const m = Object.fromEntries((p.metrics || []).map((x) => [x.type, x.value]));
            if (posts.some((x) => x.id === p.id) && m.averageTimeWatched) zet(p.id, { kijktijd_s: rond(m.averageTimeWatched), bereik: m.reach });
          }
        }
      },
      Instagram: async () => {
        const d = await volgers.voer("instagram", "INSTAGRAM_GET_IG_USER_MEDIA", { ig_user_id: "me", limit: 15, fields: "id,permalink,insights.metric(reach,ig_reels_avg_watch_time,reels_skip_rate)" });
        for (const x of (Array.isArray(d?.data) ? d.data : d?.data?.data) || []) {
          const m = (n) => x.insights?.data?.find((y) => y.name === n)?.values?.[0]?.value, ms = m("ig_reels_avg_watch_time");
          zet(perLink[`instagram:${linkId("instagram", x.permalink)}`], { kijktijd_s: ms ? rond(ms / 1000) : null, weggeklikt_pct: ms ? rond(m("reels_skip_rate"), 0) : null, bereik: m("reach") });
        }
      },
      YouTube: async () => {
        const van = new Date(nu().getTime() - 180 * 864e5).toISOString().slice(0, 10);
        const d = await volgers.voer("youtube", "YOUTUBE_QUERY_ANALYTICS", { ids: "channel==MINE", startDate: van, endDate: dagNL(nu()), metrics: "views,averageViewDuration,averageViewPercentage", dimensions: "video", sort: "-views", maxResults: 50 });
        for (const [id, w, s, pct] of d?.rows || []) if (w) zet(perLink[`youtube:${id}`], { kijktijd_s: rond(s), bekeken_pct: rond(pct, 0) });
      },
    };
    const fouten = [];
    await volgers.verbind().catch(() => {});
    for (const [naam, doe] of Object.entries(bronnen)) if (cfg.bufferAccounts[naam.toLowerCase()]) await doe().catch((err) => { fouten.push(naam); log(`Kijkcijfers ${naam}: ${err.message}`); });
    return { uit, fouten };
  }

  async function verzamel() {
    const posts = await rest("stat_posts?select=*&order=geplaatst.desc&limit=300"), vids = await rest("videos?select=nr,titel,soort,nummer,duur_s");
    const { uit, fouten } = await kijkcijfers(posts);
    let alles = {};
    try { alles = JSON.parse(readFileSync(PAD, "utf8")); } catch { /* de eerste avond */ }
    const vorige = Object.assign({}, ...Object.keys(alles).sort().map((d) => alles[d])); // lukt ophalen niet, dan het laatst bekende
    alles[dagNL(nu())] = uit;
    schrijf(PAD, JSON.stringify(alles, null, 1));
    const groepen = {};
    for (const p of posts) (groepen[p.video_nr || eenRegel(String(p.tekst).split("\n")[0], 60) || p.id] ||= []).push({ ...p, ...vorige[p.id], ...uit[p.id] });
    const lijst = Object.entries(groepen).map(([nr, g]) => {
      const v = vids.find((x) => x.nr === nr), op = g.map((p) => p.geplaatst).sort()[0];
      return { nr: v ? nr : null, titel: v?.titel || nr, soort: v?.soort || null, nummer: v?.nummer || null, duur: Number(v?.duur_s) || null, op, uren: Math.round((nu() - new Date(op)) / 36e5), posts: g.sort((a, b) => a.platform.localeCompare(b.platform)) };
    }).sort((a, b) => b.op.localeCompare(a.op));
    return { lijst, fouten };
  }

  const pct = (p, duur) => p.bekeken_pct ?? (p.kijktijd_s && duur ? Math.round((p.kijktijd_s / duur) * 100) : null);
  // Voor Claude: elke video, elk platform, elk cijfer.
  const tabel = (lijst) => lijst.map((v) => [`${v.nr ? `Video ${v.nr} ` : ""}"${v.titel}" · ${[v.soort, v.nummer, v.duur && `${nl(rond(v.duur))} s lang`].filter(Boolean).join(" · ")} · geplaatst ${v.op.slice(0, 16).replace("T", " ")} UTC (${v.uren < 72 ? `${v.uren} uur` : `${Math.round(v.uren / 24)} dagen`} geleden)`,
    ...v.posts.map((p) => `  ${NAAM[p.platform] || p.platform}: ${nl(p.weergaven)} weergaven, bereik ${nl(p.bereik)}, ${nl(p.likes)} likes (${p.weergaven ? nl(rond((p.likes / p.weergaven) * 100)) : "–"}%), ${nl(p.reacties)} reacties, ${nl(p.shares)} shares, ${nl(p.saves)} opgeslagen, gemiddelde kijktijd ${nl(p.kijktijd_s)} s (${nl(pct(p, v.duur))}% van de video), weggeklikt in de eerste 3 s: ${p.weggeklikt_pct == null ? "–" : `${p.weggeklikt_pct}%`}`)].join("\n")).join("\n");
  // Voor Blessing: kort, de nieuwste vijf.
  const kort = (lijst) => lijst.slice(0, 5).map((v) => {
    const som = (k) => v.posts.reduce((s, p) => s + (p[k] || 0), 0);
    return [`${v.titel}: ${nl(som("weergaven"))} weergaven, ${nl(som("likes"))} likes`, ...v.posts.filter((p) => p.kijktijd_s || p.weggeklikt_pct != null).map((p) =>
      `  ${NAAM[p.platform]}: ${[p.kijktijd_s && `${nl(p.kijktijd_s)} s gekeken${pct(p, v.duur) ? ` (${pct(p, v.duur)}%)` : ""}`, p.weggeklikt_pct != null && `${p.weggeklikt_pct}% klikt binnen 3 s weg`].filter(Boolean).join(", ")}`)].join("\n");
  }).join("\n");

  function controleer(r) {
    const lessen = (Array.isArray(r?.lessen) ? r.lessen : []).slice(0, 10).map((l) => ({ les: eenRegel(l.les, 300), bewijs: eenRegel(l.bewijs, 300), zeker: ["hoog", "matig", "laag"].includes(l.zeker) ? l.zeker : "laag" })).filter((l) => l.les);
    if (!lessen.length || !r.samenvatting) throw new Error("Claude gaf geen bruikbare analyse.");
    return { samenvatting: eenRegel(r.samenvatting, 1200), lessen, proef: eenRegel(r.proef, 300), idee: r.idee };
  }

  // Hooguit één nieuw concept per dag, en alleen als er geen aanvraag of concept meer openstaat: dan ontstaat er nooit een stapel.
  async function vraagAan(r, nummers) {
    const onderwerp = eenRegel(r.idee?.onderwerp, 300), nummer = nummers.find((n) => n.id === r.idee?.nummer);
    if (onderwerp.length < 10 || !nummer) return "";
    const open = await rest("aanvragen?status=in.(nieuw,ontvangen,concept_klaar,goedgekeurd)&select=id");
    if (open.length) return "Er staat nog een aanvraag of concept open. Pas als dat klaar is, komt er vanzelf een nieuw.";
    const laatste = (await rest(`aanvragen?toelichting=like.${encodeURIComponent(`${ZELF}*`)}&select=gemaakt&order=id.desc&limit=1`))[0];
    if (laatste && dagNL(laatste.gemaakt) === dagNL(nu())) return "";
    if (!droog) await rest("aanvragen", { method: "POST", body: JSON.stringify({ onderwerp, soort: ["verhaal", "sfeer", "aankondiging"].includes(r.idee.soort) ? r.idee.soort : "verhaal", nummer: nummer.id, toelichting: `${ZELF} ${r.proef ? `Probeer hierbij: ${r.proef}` : ""}`.trim() }) });
    log(`Nieuw concept aangevraagd na de analyse: ${onderwerp}`);
    return `Nieuw concept: ${onderwerp}\nJe krijgt een melding als het in de studio staat. Goedkeuren doe jij.`;
  }

  async function avond() {
    const dag = dagNL(nu()), { lijst, fouten } = await verzamel();
    const kop = `Avondrapport ${nu().toLocaleDateString("nl-NL", { timeZone: "Europe/Amsterdam", weekday: "long", day: "numeric", month: "long" })}`;
    if (!lijst.length) return `${kop}\n\nEr is nog niets geplaatst.`;
    const vandaag = await rest(`stat_accounts?select=*&dag=eq.${dag}`);
    const groei = vandaag.map((a) => `${NAAM[a.platform] || a.platform} +${nl(a.weergaven || 0)}${a.volgers == null ? "" : ` (${nl(a.volgers)} volgers)`}`).join(", ");
    const feiten = [kop, "", `Nieuwe weergaven vandaag: ${groei || "nog niet geteld"}.`, "", "Nieuwste video's:", kort(lijst), ...(fouten.length ? ["", `Geen nieuwe kijktijd van ${fouten.join(" en ")}; daarvoor telt de vorige meting.`] : [])];
    let r;
    const nummers = leesNummers(cfg.project);
    try {
      const overzicht = existsSync(join(cfg.project, "videos", "OVERZICHT.md")) ? readFileSync(join(cfg.project, "videos", "OVERZICHT.md"), "utf8") : "";
      const a = await claude(leerPrompt({ cijfers: tabel(lijst), overzicht, werkwijze: leesWerkwijze(cfg.project), vorige: leesLessen(cfg.project), vandaag: dag, nummers: nummers.map((n) => `- ${n.id}: ${n.titel}, ${faseTekst(n, dag)}`).join("\n") }), { minuten: 15 });
      r = controleer(haalJson(a.tekst));
    } catch (err) {
      log(`Analyse: ${err.message}`);
      return [...feiten, "", "De analyse lukte vanavond niet. De lessen van de vorige keer blijven gelden."].join("\n");
    }
    schrijf(join(cfg.project, "LESSEN.md"), `# Lessen uit de cijfers\n\nBijgewerkt op ${dag} door de avondanalyse. Niet met de hand aanpassen: elke avond wordt dit opnieuw geschreven. Vaste regels horen in WERKWIJZE.md.\n\n${r.lessen.map((l) => `- ${l.les} (${l.zeker}; ${l.bewijs})`).join("\n")}\n${r.proef ? `\nBij de volgende video proberen: ${r.proef}\n` : ""}`);
    const nieuw = await vraagAan(r, nummers).catch((err) => { log(`Nieuw concept: ${err.message}`); return "Een nieuw concept aanvragen lukte vanavond niet."; });
    const rapport = [...feiten, "", r.samenvatting, "", "Dit neemt Claude mee:", ...r.lessen.slice(0, 5).map((l) => `- ${l.les}${l.zeker === "laag" ? " (nog onzeker)" : ""}`), ...(r.proef ? ["", `Volgende video proberen: ${r.proef}`] : []), ...(nieuw ? ["", nieuw] : [])].join("\n");
    schrijf(join(map, `${dag}.md`), `${rapport}\n\n## Alle cijfers\n\n${tabel(lijst)}\n\n## Alle lessen\n\n${r.lessen.map((l) => `- ${l.les} (${l.zeker}; ${l.bewijs})`).join("\n")}\n`);
    log(`Avondanalyse klaar: ${lijst.length} video's, ${r.lessen.length} lessen.`);
    return rapport;
  }
  return { avond, verzamel, tabel };
}
