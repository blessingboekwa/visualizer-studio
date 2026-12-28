// Houdt de laptop en de studio gelijk. De bode roept deze onderdelen elke minuut aan.
//   ontvang()   nieuwe feedback en aanvragen bevestigen
//   nummers()   liedjes die in de app zijn geüpload op de laptop zetten, en de lijst met nummers bijwerken
//   videos()    nieuwe en veranderde video's: verkleinde bekijkversie en omslag naar de studio
//   meldKlaar() één melding als er een concept of aanpassing klaarstaat
// De echte video's blijven op de laptop; daarvandaan worden ze ook gepost.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, appendFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { bekijk, geluidInfo, hashVan, maakPoster, maakPreview } from "./media.mjs";
import { leesNummers, voegNummerToe } from "./nummers.mjs";
import { isStoring } from "./rij.mjs";
import { maakVerwijderaar } from "./verwijderen.mjs";
import { LOCK, klok } from "./studio.mjs";

const PATCH = (velden) => ({ method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(velden) });
const UPSERT = (rijen) => ({ method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify(rijen) });
const nu = () => new Date().toISOString();

// Captions staan in out/rapporten/captions-*.md: "## NN", eventueel "YouTube-titel: ...", en dan de caption.
export function leesCaptions(out) {
  const map = join(out, "rapporten"), uit = {};
  if (!existsSync(map)) return uit;
  for (const naam of readdirSync(map).filter((n) => /^captions-.*\.md$/.test(n)).sort()) {
    for (const m of readFileSync(join(map, naam), "utf8").matchAll(/^## (\d{2,3})\b[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/gm)) {
      const tekst = m[2].split(/\r?\n/).filter((r) => !r.startsWith("```")).join("\n").trim();
      const yt = tekst.match(/^YouTube-titel:[ \t]*(.*)(?:\n|$)/);
      uit[m[1]] = { caption: (yt ? tekst.slice(yt[0].length) : tekst).trim(), youtube_titel: (yt?.[1] || "").trim().slice(0, 100) };
    }
  }
  return uit;
}
export function lokaleVideos(out) {
  const map = join(out, "videos");
  if (!existsSync(map)) return [];
  const caps = leesCaptions(out);
  return readdirSync(map).map((naam) => naam.match(/^(\d{2,3}) - (.+)\.mp4$/)).filter(Boolean)
    .map(([naam, nr, titel]) => ({ nr, titel, pad: join(map, naam), poster: join(out, "stills", nr, "poster.jpg"), caption: "", youtube_titel: "", ...caps[nr] }));
}

export function maakBijwerker({ cfg, api, rest, haalBestand, log, meld, droog, media }) {
  // Meld iets één keer (onthoudt wat al gemeld is in staat.json).
  async function meldEenKeer(staat, sleutel, bericht) {
    if (staat.gemeld.includes(sleutel)) return;
    if (await meld(bericht)) staat.gemeld.push(sleutel);
  }
  // Schrijf iets één keer in het logboek, in plaats van elke minuut opnieuw.
  function logEenKeer(staat, sleutel, tekst) {
    staat.gelogd ||= [];
    if (staat.gelogd.includes(sleutel)) return;
    staat.gelogd = [...staat.gelogd, sleutel].slice(-200);
    log(tekst);
  }

  const nieuweVersies = new Set(); // deze ronde bijgewerkt in de studio

  // ---------- feedback en aanvragen ----------
  async function ontvang() {
    const fb = await rest("feedback?status=eq.nieuw&select=id,video_nr&order=id");
    const av = await rest("aanvragen?status=eq.nieuw&select=id,onderwerp&order=id");
    for (const f of fb) log(`Feedback ${f.id} op video ${f.video_nr} ontvangen.`);
    for (const a of av) log(`Aanvraag ${a.id} ontvangen: ${a.onderwerp}`);
    if (!droog) {
      for (const f of fb) await rest(`feedback?id=eq.${f.id}&status=eq.nieuw`, PATCH({ status: "ontvangen", bijgewerkt: nu() }));
      for (const a of av) await rest(`aanvragen?id=eq.${a.id}&status=eq.nieuw`, PATCH({ status: "ontvangen", bijgewerkt: nu() }));
    }
    const delen = [fb.length && `${fb.length} keer feedback`, av.length && `${av.length} ${av.length > 1 ? "aanvragen" : "aanvraag"}`].filter(Boolean);
    if (delen.length) await meld({ titel: `Ontvangen: ${delen.join(" en ")}`, tekst: "Claude pakt het op." });
  }

  // Alleen van de laatste week: anders komen oude meldingen terug zodra het lijstje in staat.json vol is.
  async function meldKlaar(staat) {
    const week = encodeURIComponent(new Date(Date.now() - 7 * 864e5).toISOString());
    for (const c of await rest(`concepten?status=eq.wacht&gemaakt=gt.${week}&select=id,titel,versie,duur_s`)) {
      await meldEenKeer(staat, `concept-${c.id}`, { titel: `Concept klaar${c.versie > 1 ? ` (versie ${c.versie})` : ""}`, tekst: `${c.titel}${c.duur_s ? `, ${String(c.duur_s).replace(".", ",")} seconden` : ""}.\nLees het en keur het goed of af.`, pad: `#/concept/${c.id}` });
    }
    // Eén melding per video, ook als er drie keer feedback op stond.
    const sleutel = (f) => `feedback-${f.id}-${f.status}`;
    const open = (await rest(`feedback?status=in.(klaar,niet_gedaan)&bijgewerkt=gt.${week}&select=id,video_nr,status`)).filter((f) => !staat.gemeld.includes(sleutel(f)));
    if (existsSync(LOCK)) return; // "aangepast" pas melden als de nieuwe versie ook echt in de studio staat
    for (const nr of new Set(open.map((f) => f.video_nr))) {
      const lijst = open.filter((f) => f.video_nr === nr), niet = lijst.some((f) => f.status === "niet_gedaan");
      const bericht = niet ? { titel: `Feedback bij video ${nr} bekeken`, tekst: "Niet alles is aangepast. Lees waarom in de studio." } : { titel: `Aanpassing klaar bij video ${nr}`, tekst: "Bekijk het in de studio." };
      // Is net al gemeld dat er een nieuwe versie is, dan geen tweede melding over hetzelfde.
      if ((!niet && nieuweVersies.has(nr)) || await meld({ ...bericht, pad: `#/video/${nr}` })) staat.gemeld.push(...lijst.map(sleutel));
    }
    nieuweVersies.clear();
  }

  // ---------- nummers ----------
  // Grote bestanden komen in stukken binnen (pad.deel0van3, ...). Geeft terug wat er in de opslag stond.
  async function haalUpload(pad, doel) {
    const [map, naam] = pad.split("/");
    const lijst = await api("/storage/v1/object/list/audio", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefix: map, search: naam, limit: 100 }) });
    const rij = Array.isArray(lijst) ? lijst : await lijst.json();
    const delen = rij.map((x) => x.name.match(/\.deel(\d+)van(\d+)$/) && x.name).filter((x) => x && x.startsWith(`${naam}.deel`));
    if (!delen.length) { await haalBestand(`/storage/v1/object/audio/${pad}`, doel); return [pad]; }
    const n = Number(delen[0].match(/van(\d+)$/)[1]);
    writeFileSync(doel, "");
    for (let i = 0; i < n; i++) {
      const stuk = `${map}/${naam}.deel${i}van${n}`;
      await haalBestand(`/storage/v1/object/audio/${stuk}`, `${doel}.stuk`);
      appendFileSync(doel, readFileSync(`${doel}.stuk`));
    }
    rmSync(`${doel}.stuk`, { force: true });
    return Array.from({ length: n }, (_, i) => `${map}/${naam}.deel${i}van${n}`);
  }
  async function haalUploads() {
    for (const u of await rest("nummer_uploads?status=eq.nieuw&select=*&order=id")) {
      log(`Liedje ontvangen uit de app: ${u.bestandsnaam} (${u.soort === "versie" ? `nieuwe versie van ${u.nummer}` : `nieuw: ${u.titel}`}).`);
      if (droog) continue;
      const map = mkdtempSync(join(tmpdir(), "viz-audio-"));
      let status = "klaar", antwoord, stukken = [u.pad];
      try {
        const bron = join(map, `upload${extname(u.pad)}`);
        stukken = await haalUpload(u.pad, bron);
        antwoord = (await voegNummerToe({ project: cfg.project, bron, soort: u.soort, titel: u.titel || "", nummerId: u.nummer })).antwoord;
        if (u.soort === "nieuw") antwoord += " Vertel Hermes nog wanneer het uitkomt en waar het over gaat.";
      } catch (err) {
        if (isStoring(err.message)) throw err; // geen internet: volgende minuut opnieuw
        status = "mislukt";
        antwoord = err.uitleg ? err.message : "Het toevoegen lukte niet. Probeer het nog een keer.";
        log(`Liedje ${u.bestandsnaam}: ${err.message}`);
      } finally { rmSync(map, { recursive: true, force: true }); }
      await rest(`nummer_uploads?id=eq.${u.id}`, PATCH({ status, antwoord, bijgewerkt: nu() }));
      await api("/storage/v1/object/audio", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: stukken }) }).catch((err) => log(`Upload opruimen: ${err.message}`));
      await meld({ titel: status === "klaar" ? "Je liedje staat klaar" : "Liedje niet toegevoegd", tekst: antwoord.slice(0, 200), pad: "#/nummers" });
    }
  }
  async function duurVan(pad, onthouden) {
    const s = statSync(pad), oud = onthouden[pad];
    if (oud?.grootte === s.size && oud.tijd === s.mtimeMs) return oud.duur;
    const duur = Math.round((await geluidInfo(pad)).duur * 10) / 10;
    onthouden[pad] = { grootte: s.size, tijd: s.mtimeMs, duur };
    return duur;
  }
  async function nummers(staat) {
    await haalUploads();
    const m = media.lees(), rijen = [];
    for (const n of leesNummers(cfg.project)) {
      const pad = join(cfg.project, "audio", n.bestand);
      try {
        rijen.push({ id: n.id, titel: n.titel, bestand: n.bestand, duur_s: await duurVan(pad, m.duur), versies: 1 + (n.oudere || []).filter((o) => existsSync(join(cfg.project, "audio", o))).length, volgorde: rijen.length });
      } catch (err) { logEenKeer(staat, `nummer-${n.bestand}`, `Nummer ${n.bestand} is niet te lezen: ${err.message}`); } // wordt misschien nog gekopieerd
    }
    media.bewaar(m);
    if (!rijen.length) return; // map even niet bereikbaar: de lijst in de studio laten staan
    const plat = (l) => JSON.stringify(l.map((r) => [r.id, r.titel, r.bestand, Number(r.duur_s), r.versies, r.volgorde]));
    const db = await rest("nummers?select=*&order=volgorde");
    if (plat(db) === plat(rijen)) return;
    log(`Lijst met nummers bijgewerkt: ${rijen.map((r) => `${r.titel} (${klok(r.duur_s)})`).join(", ")}.`);
    if (droog) return;
    await rest("nummers", UPSERT(rijen.map((r) => ({ ...r, bijgewerkt: nu() }))));
    const weg = db.filter((d) => !rijen.some((r) => r.id === d.id)).map((d) => d.id);
    if (weg.length) await rest(`nummers?id=in.(${weg.join(",")})`, { method: "DELETE" });
  }

  // ---------- video's ----------
  const verwijder = maakVerwijderaar({ out: cfg.out, api, rest, log, droog });
  async function upload(pad, bestand, type) {
    await api(`/storage/v1/object/videos/${pad}`, { method: "POST", minuten: 15, headers: { "Content-Type": type, "x-upsert": "true", "Cache-Control": "max-age=3600" }, body: readFileSync(bestand) });
  }
  async function eenVideo(lv, oud, staat, m, stil) {
    const s = statSync(lv.pad);
    if (Date.now() - s.mtimeMs < 20000) return false; // wordt misschien nog geschreven
    const hash = await hashVan(lv.pad, m.hash);
    const tekst = { titel: lv.titel, caption: lv.caption, youtube_titel: lv.youtube_titel };
    if (oud?.bestand_hash === hash) {
      if (Object.keys(tekst).every((k) => oud[k] === tekst[k])) return false;
      log(`Video ${lv.nr}: titel of caption bijgewerkt.`);
      if (!droog) await rest(`videos?nr=eq.${lv.nr}`, PATCH({ ...tekst, bijgewerkt: nu() }));
      return true;
    }
    if (oud?.status === "online") {
      logEenKeer(staat, `online-${hash}`, `Video ${lv.nr} staat online en is op de laptop veranderd. Niet bijgewerkt: video's die online staan blijven zoals ze zijn.`);
      return false;
    }
    const versie = oud ? oud.versie + 1 : 1, info = await bekijk(lv.pad);
    log(`Video ${lv.nr}: ${oud ? `nieuwe versie ${versie}` : "nieuw"} (${Math.round(info.grootte / 1048576)} MB, ${info.duur} s). Bekijkversie maken.`);
    if (droog) return true;
    const map = mkdtempSync(join(tmpdir(), "viz-bekijk-"));
    try {
      const klein = await maakPreview(lv.pad, join(map, "v.mp4"), info);
      // De omslag van het render-script, maar alleen als die bij dit bestand hoort.
      let poster = lv.poster;
      if (!existsSync(poster) || statSync(poster).mtimeMs < s.mtimeMs - 60000) await maakPoster(lv.pad, poster = join(map, "p.jpg"), Math.min(1, info.duur / 4));
      await upload(`${lv.nr}/v${versie}.mp4`, klein, "video/mp4");
      await upload(`${lv.nr}/v${versie}.jpg`, poster, "image/jpeg");
    } finally { rmSync(map, { recursive: true, force: true }); }
    const [c] = await rest(`concepten?nr=eq.${lv.nr}&select=soort,nummer&order=id.desc&limit=1`);
    const liedjes = leesNummers(cfg.project), enige = liedjes.length === 1 ? liedjes[0].id : null; // een video van vóór de studio: hoort bij het enige liedje dat er is
    await rest("videos", UPSERT({
      nr: lv.nr, ...tekst, soort: c?.soort || oud?.soort || null, nummer: c?.nummer || oud?.nummer || enige, formaat: info.formaat, duur_s: info.duur, versie, status: oud ? "aangepast" : "wacht",
      video_pad: `${lv.nr}/v${versie}.mp4`, poster_pad: `${lv.nr}/v${versie}.jpg`, bestand_hash: hash, goedgekeurd_op: null, bijgewerkt: nu(),
    }));
    if (oud) nieuweVersies.add(lv.nr);
    if (!stil) await meldEenKeer(staat, `video-${lv.nr}-v${versie}`, { titel: oud ? `Nieuwe versie van video ${lv.nr}` : `Video ${lv.nr} staat klaar`, tekst: `${lv.titel}\nBekijk en keur goed.`, pad: `#/video/${lv.nr}` });
    return true;
  }
  async function videos(staat) {
    const bezig = existsSync(LOCK), verwijderd = await verwijder({ bezig }); // eerst wissen wat in de app is verwijderd
    if (bezig) return 0; // er loopt een klus: die schrijft misschien net een video of caption
    const db = await rest("videos?select=nr,titel,caption,youtube_titel,versie,status,bestand_hash,soort,nummer");
    // De eerste keer staan er alleen video's van vóór de studio: geen rij meldingen sturen.
    if (!db.length && !verwijderd.size) staat.eersteImport = true;
    const m = media.lees(), lokaal = lokaleVideos(cfg.out).filter((v) => !verwijderd.has(v.nr));
    let veranderd = 0;
    try {
      for (const lv of lokaal) {
        if (Date.now() - (staat.videoFout?.[lv.nr] || 0) < 30 * 60000) continue; // ging net mis; niet elke minuut al het rekenwerk opnieuw
        try {
          if (await eenVideo(lv, db.find((v) => v.nr === lv.nr), staat, m, staat.eersteImport)) veranderd++;
        } catch (err) {
          if (isStoring(err.message)) throw err;
          const versie = statSync(lv.pad, { throwIfNoEntry: false })?.mtimeMs;
          logEenKeer(staat, `video-${lv.nr}-${versie}`, `Video ${lv.nr} overgeslagen: ${err.message}`);
          if (/^ffprobe|EBUSY|EPERM/.test(err.message)) continue; // wordt misschien nog gekopieerd: volgende minuut weer kijken
          staat.videoFout = { ...staat.videoFout, [lv.nr]: Date.now() };
          await meldEenKeer(staat, `video-fout-${lv.nr}-${versie}`, { titel: `Video ${lv.nr} komt niet in de studio`, tekst: "Er ging iets mis bij het klaarzetten. Ik probeer het elk half uur opnieuw." });
        }
      }
      delete staat.eersteImport;
    } finally {
      for (const soort of ["hash", "duur"]) for (const pad of Object.keys(m[soort])) if (!existsSync(pad)) delete m[soort][pad];
      media.bewaar(m);
    }
    return veranderd;
  }

  return { ontvang, meldKlaar, nummers, videos };
}
