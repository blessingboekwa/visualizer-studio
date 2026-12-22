// Posten via Buffer. De bode roept planRonde() elke ronde aan.
//
// - nieuw      -> het echte bestand van de laptop naar Buffer, en per platform een post inplannen -> ingepland
// - annuleren  -> de posts uit Buffer halen (kan alleen zolang er nog niets verstuurd wordt) -> geannuleerd
// - ingepland  -> na het tijdstip nakijken: geplaatst? dan video op Online en melden; mislukt? melden
// - bezig      -> langer dan 10 minuten? Dan stopte de bode halverwege: opzoeken in Buffer
// Inplannen is alles of niets: lukt één platform niet, dan gaan de andere ook weer uit de planning.
// Geeft Blessing feedback na het inplannen, dan gaat de video uit de planning (als dat nog kan).
//
// Beveiligingen: alleen goedgekeurde video's met de goedgekeurde versie, en alleen als het bestand op de laptop
// precies dat goedgekeurde bestand is; nooit iets met een video die al online staat; nooit twee keer (de database
// staat maar één lopende inplanning per video toe, en de bode pakt een rij met een voorwaardelijke update voordat
// hij iets doet); alleen naar de accounts die in BUFFER_ACCOUNTS staan.
//
// De kolom woop_post_id heet nog naar de dienst van de andere studio; hier staan de posts van Buffer in (zie buffer.mjs).
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_BESTAND, NAAM, hoortBij, leesIds, maakBuffer, opsomming, schrijfIds } from "./buffer.mjs";
import { bekijk, hashVan, maakLichter, teZwaarVoorInstagram } from "./media.mjs";
import { eersteRegel } from "./studio.mjs";

const MINUUT = 60 * 1000;
const VAST_NA = 10 * MINUUT;
const DOOR_FEEDBACK = "Uit de planning gehaald omdat je feedback gaf. Keur de video daarna goed en plan hem opnieuw in.";
const TE_LAAT = "Annuleren kon niet meer: de video werd al geplaatst.";

// Het echte bestand van een video op de laptop.
export function zoekMaster(out, nr) {
  const map = join(out, "videos");
  try { const n = readdirSync(map).find((x) => x.startsWith(`${nr} - `) && x.endsWith(".mp4")); return n ? join(map, n) : null; } catch { return null; }
}
const ECHT = { zoek: zoekMaster, bekijk, hash: hashVan, maakLichter };

export function maakPoster({ cfg, rest, log, meld, droog, haal = fetch, media = ECHT, wacht, stuk }) {
  const buffer = maakBuffer({ sleutel: cfg.bufferSleutel, haal, wacht, stuk });

  let kanalen = null; // elke ronde opnieuw ophalen, maar alleen als het nodig is
  const zoekKanaal = async (platform) => {
    kanalen ||= await buffer.kanalen();
    return kanalen.find((k) => hoortBij(k, platform, cfg.bufferAccounts?.[platform]));
  };
  async function kanaalVoor(platform, herinnering) {
    const naam = cfg.bufferAccounts?.[platform], wie = `Het ${NAAM[platform]}-account "${naam}"`;
    if (!naam) throw new Error(`Er is nog geen ${NAAM[platform]}-account ingesteld voor je muziek (BUFFER_ACCOUNTS in bode/.env).`);
    const k = await zoekKanaal(platform);
    if (!k) throw new Error(`${wie} staat niet in Buffer.`);
    if (k.isDisconnected) throw new Error(`${wie} moet opnieuw gekoppeld worden in Buffer.`);
    if (k.isLocked) throw new Error(`${wie} staat in Buffer op slot. Gratis passen er drie accounts in.`);
    if (k.isQueuePaused) throw new Error(`${wie} staat in Buffer op pauze.`);
    if (platform === "instagram" && k.type === "profile") throw new Error(`${wie} is een persoonlijk account en daar mag Buffer niet op posten. Zet het in Instagram om naar een professioneel account (gratis) en koppel het opnieuw in Buffer.`);
    if (herinnering && !k.hasActiveMemberDevice) throw new Error("Voor een herinnering heb je de Buffer-app op je telefoon nodig, met meldingen aan.");
    return k;
  }

  const zet = (id, velden, voorwaarde = "") =>
    rest(`inplanningen?id=eq.${id}${voorwaarde}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({ ...velden, bijgewerkt: new Date().toISOString() }),
    });
  const wanneer = (iso) =>
    new Date(iso).toLocaleString("nl-NL", { timeZone: "Europe/Amsterdam", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

  // Lukt iets niet, of wordt er nog geplaatst: niet elke minuut opnieuw vragen, want Buffer staat er maar 600 per dag toe.
  const beurt = new Map();
  const sleutel = (rij) => `${rij.id}:${rij.status}`;
  const straks = (rij, minuten, mis = 0) => beurt.set(sleutel(rij), { vanaf: Date.now() + minuten * MINUUT, mis });

  // Haalt posts weer uit Buffer. false = er wordt er al een geplaatst; dan blijft alles staan.
  async function haalWeg(ids) {
    const posts = [];
    for (const id of Object.values(ids)) { const p = await buffer.post(id); if (p) posts.push(p); }
    if (posts.some((p) => p.status === "sending" || p.status === "sent")) return false;
    for (const p of posts) await buffer.verwijder(p.id);
    return true;
  }

  // ---------- nieuw: inplannen ----------
  // Elk platform krijgt het echte bestand, tenzij het daar te zwaar voor is. Hetzelfde bestand gaat maar één keer omhoog.
  async function uploadBestanden(rij, kanaal, master, info) {
    const map = mkdtempSync(join(tmpdir(), "viz-post-")), klaar = {}, bestand = {};
    try {
      for (const p of rij.platforms) {
        const soort = p === "instagram" && teZwaarVoorInstagram(info) ? "instagram" : info.grootte > MAX_BESTAND ? "groot" : "echt";
        const pad = klaar[soort] ? null : soort === "echt" ? master : await media.maakLichter(master, join(map, `${soort}.mp4`), info, soort);
        bestand[p] = klaar[soort] ||= await buffer.upload(pad, kanaal[p].organisatie, `video-${rij.video_nr}.mp4`);
      }
    } finally { rmSync(map, { recursive: true, force: true }); }
    return bestand;
  }

  function maakInvoer(rij, p, kanaal, bestand, info) {
    const video = { id: bestand };
    // Omslag: het beeld op 1 seconde, net als in de studio. Sommige video's beginnen namelijk zwart.
    if (p !== "youtube") video.metadata = { thumbnailOffset: 1000 };
    const invoer = {
      channelId: kanaal.id, text: rij.caption, assets: [{ video }],
      mode: "customScheduled", dueAt: new Date(rij.tijd).toISOString(),
      schedulingType: p === "tiktok" && rij.tiktok_modus === "inbox" ? "notification" : "automatic",
    };
    if (p === "instagram") invoer.metadata = { instagram: { type: "reel", shouldShareToFeed: true } };
    if (p === "youtube") {
      const kort = info.formaat === "staand" && info.duur <= 180; // langer mag geen Short zijn
      invoer.metadata = { youtube: { title: rij.youtube_titel, categoryId: "10", privacy: "public", madeForKids: false, type: kort ? "short" : "regularVideo" } };
    }
    return invoer;
  }

  async function plan(rij) {
    // Eerst de rij pakken, zodat hij nooit twee keer wordt opgepakt.
    const gepakt = await zet(rij.id, { status: "bezig", fout: null }, "&status=eq.nieuw");
    if (!gepakt?.length) return;
    const ids = {};
    try {
      const kijk = async () => {
        const [v] = await rest(`videos?nr=eq.${rij.video_nr}&select=nr,titel,status,versie,formaat,bestand_hash`);
        if (!v) throw new Error("Video bestaat niet meer.");
        if (v.status === "online") throw new Error("Video staat al online. Niet opnieuw geplaatst.");
        if (v.status !== "goedgekeurd") throw new Error("Video is niet meer goedgekeurd.");
        if (v.versie !== rij.versie) throw new Error(`Er is een nieuwe versie (v${v.versie}). Keur die eerst goed en plan opnieuw in.`);
        if (new Date(rij.tijd) < new Date(Date.now() + 2 * MINUUT)) throw new Error("Het tijdstip is al voorbij (stond de laptop uit?). Plan opnieuw in.");
        return v;
      };
      const v = await kijk();
      if (v.formaat === "liggend" && rij.platforms.some((p) => p !== "youtube")) throw new Error("Een liggende video past alleen op YouTube.");
      if (rij.platforms.includes("youtube") && !rij.youtube_titel) throw new Error("De titel voor YouTube ontbreekt.");
      const kanaal = {};
      for (const p of rij.platforms) kanaal[p] = await kanaalVoor(p, p === "tiktok" && rij.tiktok_modus === "inbox");

      // Het echte bestand van de laptop, en alleen als het precies de goedgekeurde versie is.
      const master = media.zoek(cfg.out, rij.video_nr);
      if (!master) throw new Error("Het videobestand staat niet meer op de laptop.");
      if (await media.hash(master) !== v.bestand_hash) throw new Error("Het bestand op de laptop is anders dan de versie die je goedkeurde. Keur de nieuwe versie goed en plan opnieuw in.");
      const info = await media.bekijk(master);
      const bestand = await uploadBestanden(rij, kanaal, master, info);
      await kijk(); // uploaden kan minuten duren: mag het nog steeds?

      for (const p of rij.platforms) {
        try { ids[p] = await buffer.maakPost(maakInvoer(rij, p, kanaal[p], bestand[p], info)); } catch (err) {
          throw Object.assign(new Error(`${NAAM[p]} lukte niet. ${err.message}`), { onzeker: !err.zeker });
        }
      }
      await zet(rij.id, { status: "ingepland", woop_post_id: schrijfIds(ids), fout: null });
      log(`Video ${rij.video_nr} ingepland op ${opsomming(rij.platforms)} voor ${rij.tijd} (Buffer ${schrijfIds(ids)}).`);
    } catch (err) {
      if (rij.platforms.every((p) => ids[p])) {
        // Alles staat al in Buffer. Blijf op "ingepland", anders kan hij opnieuw worden ingepland.
        log(`Video ${rij.video_nr}: staat in Buffer (${schrijfIds(ids)}), maar bijwerken lukte niet: ${err.message}`);
        await zet(rij.id, { status: "ingepland", woop_post_id: schrijfIds(ids) }).catch((e) => log(`Kon de posts niet bewaren: ${e.message}`));
        return;
      }
      if (err.onzeker || !(await haalWeg(ids).catch(() => false))) {
        // Geen duidelijk antwoord: er kan toch iets in Buffer staan. Laat hem op "bezig"; herstel() zoekt het straks uit.
        log(`Video ${rij.video_nr}: onduidelijk wat er in Buffer staat (${err.message}). Ik kijk het over 10 minuten na.`);
        await zet(rij.id, { fout: err.message.slice(0, 400) }).catch(() => {});
        return;
      }
      await nietGelukt(rij, err.message);
      return;
    }
    await meld({
      titel: `Video ${rij.video_nr} ingepland`,
      tekst: `${opsomming(rij.platforms)}, ${wanneer(rij.tijd)}.`,
      pad: `#/video/${rij.video_nr}`,
    }).catch((e) => log(`Melding lukte niet: ${e.message}`));
  }

  async function nietGelukt(rij, reden) {
    log(`Inplannen van video ${rij.video_nr} mislukt: ${reden}`);
    const gezet = await zet(rij.id, { status: "mislukt", fout: reden.slice(0, 500) }, "&status=eq.bezig");
    if (gezet?.length) await meld({ titel: `Inplannen van video ${rij.video_nr} lukte niet`, tekst: reden.slice(0, 180), pad: `#/video/${rij.video_nr}` });
  }

  // ---------- annuleren ----------
  // Lukt het niet (geen verbinding), dan blijft de rij op "annuleren" en komt hij vanzelf weer aan de beurt.
  async function annuleer(rij) {
    if (!(await haalWeg(leesIds(rij.woop_post_id)))) {
      await zet(rij.id, { status: "ingepland", fout: TE_LAAT }, "&status=eq.annuleren");
      await meld({ titel: `Video ${rij.video_nr} kon niet meer geannuleerd worden`, tekst: "Hij werd al geplaatst.", pad: `#/video/${rij.video_nr}` });
      return;
    }
    await zet(rij.id, { status: "geannuleerd" }, "&status=eq.annuleren");
    log(`Inplanning van video ${rij.video_nr} geannuleerd.`);
    await meld({ titel: `Video ${rij.video_nr} niet meer ingepland`, tekst: rij.fout === DOOR_FEEDBACK ? DOOR_FEEDBACK : "Hij is uit de planning gehaald.", pad: `#/video/${rij.video_nr}` });
  }

  // ---------- feedback na het inplannen: tegenhouden ----------
  async function stopBijFeedback(rij) {
    if (rij.status === "ingepland" && (rij.fout === TE_LAAT || new Date(rij.tijd) <= new Date())) return false; // te laat: gewoon nakijken
    const fb = await rest(`feedback?video_nr=eq.${rij.video_nr}&gemaakt=gt.${encodeURIComponent(rij.gemaakt)}&select=id&limit=1`);
    if (!fb?.length) return false;
    const gepakt = await zet(rij.id, { status: "annuleren", fout: DOOR_FEEDBACK }, `&status=eq.${rij.status}`);
    if (!gepakt?.length) return true; // net veranderd: volgende ronde opnieuw kijken
    log(`Video ${rij.video_nr}: feedback na het inplannen, dus uit de planning.`);
    await annuleer({ ...rij, status: "annuleren", fout: DOOR_FEEDBACK });
    return true;
  }

  // ---------- vastzittende inplanning ----------
  // Zoekt precies deze posts: zelfde account, zelfde tijd, zelfde eerste regel, gemaakt na het inplannen.
  async function zoekPosts(rij) {
    const ids = {}, vanaf = new Date(Date.parse(rij.gemaakt) - 5 * MINUUT).toISOString();
    for (const p of rij.platforms) {
      const k = await zoekKanaal(p);
      if (!k) continue;
      const posts = await buffer.posts(k.organisatie, { channelIds: [k.id], createdAt: { start: vanaf } }, "id text dueAt");
      const mijn = posts.find((x) => Math.abs(Date.parse(x.dueAt) - Date.parse(rij.tijd)) < MINUUT && eersteRegel(x.text) === eersteRegel(rij.caption));
      if (mijn) ids[p] = mijn.id;
    }
    return ids;
  }

  async function herstel(rij) {
    if (Date.now() - Date.parse(rij.bijgewerkt) < VAST_NA) return; // kan nog gewoon bezig zijn
    const ids = await zoekPosts(rij);
    const compleet = rij.platforms.every((p) => ids[p]);
    if (!compleet && await haalWeg(ids)) return nietGelukt(rij, `${rij.fout || "Inplannen stopte halverwege (ging de laptop uit?)."} Er staat niets in de planning.`);
    // Alles staat er, of er wordt er al een geplaatst: verder als ingepland. kijkNa() meldt wat er ontbreekt.
    await zet(rij.id, { status: "ingepland", woop_post_id: schrijfIds(ids), fout: null }, "&status=eq.bezig");
    log(`Video ${rij.video_nr}: teruggevonden in Buffer (${schrijfIds(ids)}).`);
  }

  // ---------- nakijken ----------
  async function kijkNa(rij) {
    const na = Date.now() - Date.parse(rij.tijd);
    if (na < 0 && rij.fout !== TE_LAAT) return; // Buffer plaatst hem zelf; tot die tijd valt er niets te vragen
    const ids = leesIds(rij.woop_post_id), links = {}, fouten = [], nog = [];
    for (const p of rij.platforms) {
      const post = ids[p] ? await buffer.post(ids[p]) : null;
      if (!post) fouten.push(`${NAAM[p]}: ${ids[p] ? "staat niet meer in Buffer" : "was niet ingepland"}.`);
      else if (post.status === "sent") links[p] = p === "tiktok" && rij.tiktok_modus === "inbox" ? "inbox" : post.externalLink || "";
      else if (post.status === "error") fouten.push(`${NAAM[p]}: ${post.error?.message || "onbekende fout"} (opnieuw proberen kan in Buffer).`);
      else nog.push(p);
    }
    if (nog.length) {
      // Vlak na het tijdstip vaak kijken, daarna steeds minder.
      straks(rij, na > 24 * 60 * MINUUT ? 360 : na > 20 * MINUUT || na < 0 ? 30 : 2);
      if (na < 60 * MINUUT || rij.fout) return;
      const fout = `${opsomming(nog)}: na een uur nog niet geplaatst. Kijk in Buffer wat er aan de hand is.`;
      await zet(rij.id, { fout }, "&status=eq.ingepland");
      return meld({ titel: `Video ${rij.video_nr} staat nog niet online`, tekst: fout, pad: `#/video/${rij.video_nr}` });
    }
    const geplaatst = Object.keys(links).length > 0;
    if (geplaatst) {
      // Ook bij een gedeeltelijke mislukking: op Online, zodat hij nooit dubbel geplaatst wordt.
      await rest(`videos?nr=eq.${rij.video_nr}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "online", bijgewerkt: new Date().toISOString() }),
      });
    }
    await zet(rij.id, { status: fouten.length ? "mislukt" : "geplaatst", links, fout: fouten.join(" ") || null }, "&status=eq.ingepland");
    log(`Video ${rij.video_nr}: ${geplaatst ? `geplaatst (${Object.keys(links).join(", ")})` : "niet geplaatst"}${fouten.length ? `; fouten: ${fouten.join(" ")}` : ""}`);
    const inbox = links.tiktok === "inbox";
    await meld({
      titel: fouten.length ? `Video ${rij.video_nr}: niet alles geplaatst`
        : inbox ? `Video ${rij.video_nr}: plaats hem nu in TikTok` : `Video ${rij.video_nr} staat online`,
      tekst: [
        geplaatst ? `Gelukt: ${opsomming(Object.keys(links))}.` : "",
        inbox ? "TikTok: tik op de melding van de Buffer-app en plaats hem zelf." : "",
        fouten.join(" "),
      ].filter(Boolean).join(" ").slice(0, 220),
      pad: `#/video/${rij.video_nr}`,
    });
  }

  let loopt = false; // rondes kunnen elkaar overlappen; posten doen we nooit dubbel
  return async function planRonde() {
    if (!cfg.bufferSleutel || loopt) return;
    loopt = true;
    try { await ronde(); } finally { loopt = false; }
  };

  async function ronde() {
    const rijen = await rest("inplanningen?status=in.(nieuw,bezig,annuleren,ingepland)&select=*&order=id").catch((err) => {
      if (/PGRST205|42P01/.test(err.message)) return null; // de database is nog niet ingericht
      throw err;
    });
    if (!rijen) return;
    if (droog) {
      for (const r of rijen) log(`(droog) Inplanning ${r.id}: video ${r.video_nr}, ${r.status}, ${r.platforms.join("+")}, ${r.tijd}`);
      return;
    }
    kanalen = null;
    for (const r of rijen) {
      const b = beurt.get(sleutel(r));
      if (b && Date.now() < b.vanaf) continue;
      try {
        if (r.status === "bezig") await herstel(r);
        else if (r.status !== "annuleren" && await stopBijFeedback(r)) continue;
        else if (r.status === "nieuw") await plan(r);
        else if (r.status === "annuleren") await annuleer(r);
        else await kijkNa(r);
      } catch (err) {
        const mis = (b?.mis || 0) + 1;
        straks(r, Math.min(30, 2 ** (mis - 1)), mis); // na 1, 2, 4, 8, 16 en dan elke 30 minuten
        log(`Inplanning ${r.id} (video ${r.video_nr}): ${err.message}`);
      }
    }
  }
}
