// Posten via WoopSocial. De bode roept planRonde() elke ronde aan.
//
// - nieuw      -> het echte bestand van de laptop naar WoopSocial, post inplannen -> ingepland
// - annuleren  -> post uit WoopSocial halen (kan alleen zolang hij niet verstuurd wordt) -> geannuleerd
// - ingepland  -> nakijken: geplaatst? dan video op Online en melden; mislukt? melden
// - bezig      -> langer dan 10 minuten? Dan stopte de bode halverwege: opzoeken in WoopSocial
// Geeft Blessing feedback na het inplannen, dan gaat de post uit de planning (als dat nog kan).
//
// Beveiligingen: alleen goedgekeurde video's met de goedgekeurde versie, en alleen als het bestand op de laptop
// precies dat goedgekeurde bestand is; nooit iets met een video die al online staat; nooit twee keer (de database
// staat maar één lopende inplanning per video toe, en de bode pakt een rij met een voorwaardelijke update voordat
// hij iets doet); alleen naar de accounts die in WOOP_ACCOUNTS staan.
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bekijk, hashVan, maakInstagram, teZwaarVoorInstagram } from "./media.mjs";
import { hoortBij } from "./studio.mjs";

const WOOP = "https://api.woopsocial.com/v1";
const NAAM = { tiktok: "TikTok", instagram: "Instagram", youtube: "YouTube" };
const VAST_NA = 10 * 60 * 1000;
const DOOR_FEEDBACK = "Uit de planning gehaald omdat je feedback gaf. Keur de video daarna goed en plan hem opnieuw in.";
const opsomming = (lijst) => lijst.map((p) => NAAM[p] || p).join(", ").replace(/, ([^,]*)$/, " en $1");

// Het echte bestand van een video op de laptop.
export function zoekMaster(out, nr) {
  const map = join(out, "videos");
  try { const n = readdirSync(map).find((x) => x.startsWith(`${nr} - `) && x.endsWith(".mp4")); return n ? join(map, n) : null; } catch { return null; }
}
const ECHT = { zoek: zoekMaster, bekijk, hash: hashVan, maakInstagram };

export function maakPoster({ cfg, rest, log, meld, droog, haal = fetch, media = ECHT, wacht = (ms) => new Promise((ok) => setTimeout(ok, ms)) }) {
  async function woop(pad, opties = {}) {
    const r = await haal(WOOP + pad, {
      signal: AbortSignal.timeout(2 * 60000), // anders kan één aanroep de hele bode ophouden
      ...opties,
      headers: { Authorization: `Bearer ${cfg.woopSleutel}`, "Content-Type": "application/json", ...(opties.headers || {}) },
    });
    const tekst = await r.text();
    if (!r.ok) {
      const fout = new Error(`WoopSocial ${opties.method || "GET"} ${pad}: ${r.status} ${tekst.slice(0, 300)}`);
      fout.status = r.status;
      throw fout;
    }
    return tekst ? JSON.parse(tekst) : null;
  }

  let accounts = null;
  async function accountVoor(platform) {
    const naam = cfg.woopAccounts?.[platform];
    if (!naam) throw new Error(`Er is nog geen ${NAAM[platform]}-account ingesteld voor je muziek (WOOP_ACCOUNTS in bode/.env).`);
    accounts ||= await woop("/social-accounts");
    const a = accounts.find((x) => hoortBij(x, platform, naam));
    if (!a) throw new Error(`Het ${NAAM[platform]}-account "${naam}" staat niet in WoopSocial.`);
    if (a.status !== "CONNECTED") throw new Error(`Het ${NAAM[platform]}-account "${naam}" moet opnieuw gekoppeld worden in WoopSocial.`);
    return a;
  }

  const zet = (id, velden, voorwaarde = "") =>
    rest(`inplanningen?id=eq.${id}${voorwaarde}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({ ...velden, bijgewerkt: new Date().toISOString() }),
    });

  const wanneer = (iso) =>
    new Date(iso).toLocaleString("nl-NL", { timeZone: "Europe/Amsterdam", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

  function doelen(rij, account, instagramMedia) {
    return rij.platforms.map((p) => {
      const a = account[p];
      if (p === "youtube") return { platform: "YOUTUBE", socialAccountId: a.id, title: rij.youtube_titel, privacy: "public", category: "10", madeForKids: false };
      if (p === "instagram") {
        return { platform: "INSTAGRAM", socialAccountId: a.id, postType: "REEL", isAiGeneratedContent: false,
          ...(instagramMedia ? { contentOverride: [{ text: rij.caption, media: [{ type: "MEDIA_LIBRARY", mediaId: instagramMedia }] }] } : {}) };
      }
      const basis = {
        platform: "TIKTOK", socialAccountId: a.id, postType: "VIDEO", isAiGeneratedContent: false,
        allowComment: true, allowDuet: false, allowStitch: false, isYourBrand: false, isBrandedContent: false, autoAddMusic: false,
      };
      return rij.tiktok_modus === "inbox"
        ? { ...basis, postMode: "MEDIA_UPLOAD" }
        : { ...basis, postMode: "DIRECT_POST", privacyLevel: "PUBLIC_TO_EVERYONE" };
    });
  }

  // ---------- een groot bestand in stukken naar WoopSocial ----------
  async function laadOp(pad, projectId) {
    const grootte = statSync(pad).size;
    const s = await woop("/media/upload-sessions", { method: "POST", body: JSON.stringify({ projectId, fileSizeInBytes: grootte }) });
    const f = await open(pad, "r");
    try {
      for (const deel of s.parts) {
        const begin = (deel.partNumber - 1) * s.partSizeInBytes;
        const stuk = Buffer.alloc(Math.min(s.partSizeInBytes, grootte - begin));
        const { bytesRead } = await f.read(stuk, 0, stuk.length, begin);
        if (bytesRead !== stuk.length) throw new Error("Het videobestand veranderde tijdens het uploaden.");
        for (let poging = 1; ; poging++) {
          let r = null, reden = "";
          try { r = await haal(deel.uploadUrl, { method: "PUT", body: stuk, signal: AbortSignal.timeout(10 * 60000) }); } catch (err) { reden = err.message; }
          if (r?.ok) break;
          if (poging === 3) throw new Error(`Uploaden naar WoopSocial lukte niet (${r?.status || reden}).`);
          await wacht(5000 * poging);
        }
      }
    } finally { await f.close(); }
    let st = await woop(`/media/upload-sessions/${s.uploadSessionId}/complete`, { method: "POST" });
    for (let i = 0; i < 60 && !["READY", "FAILED", "ABORTED"].includes(st.status); i++) {
      await wacht(3000);
      st = await woop(`/media/upload-sessions/${s.uploadSessionId}`);
    }
    if (st.status !== "READY") throw new Error(`WoopSocial kon de video niet verwerken${st.failureMessage ? `: ${st.failureMessage}` : "."}`);
    return st.mediaId;
  }

  // ---------- nieuw: inplannen ----------
  async function plan(rij) {
    // Eerst de rij pakken, zodat hij nooit twee keer wordt opgepakt.
    const gepakt = await zet(rij.id, { status: "bezig" }, "&status=eq.nieuw");
    if (!gepakt?.length) return;
    let postId = null; // gezet zodra WoopSocial de post heeft: daarna nooit meer "mislukt"
    let verstuurd = false;
    try {
      const kijk = async () => {
        const [v] = await rest(`videos?nr=eq.${rij.video_nr}&select=nr,titel,status,versie,formaat,bestand_hash`);
        if (!v) throw new Error("Video bestaat niet meer.");
        if (v.status === "online") throw new Error("Video staat al online. Niet opnieuw geplaatst.");
        if (v.status !== "goedgekeurd") throw new Error("Video is niet meer goedgekeurd.");
        if (v.versie !== rij.versie) throw new Error(`Er is een nieuwe versie (v${v.versie}). Keur die eerst goed en plan opnieuw in.`);
        if (new Date(rij.tijd) < new Date(Date.now() + 2 * 60000)) throw new Error("Het tijdstip is al voorbij (stond de laptop uit?). Plan opnieuw in.");
        return v;
      };
      const v = await kijk();
      if (v.formaat === "liggend" && rij.platforms.some((p) => p !== "youtube")) throw new Error("Een liggende video past alleen op YouTube.");
      if (rij.platforms.includes("youtube") && !rij.youtube_titel) throw new Error("De titel voor YouTube ontbreekt.");
      const account = {};
      for (const p of rij.platforms) account[p] = await accountVoor(p);
      const projecten = [...new Set(Object.values(account).map((a) => a.projectId))];
      if (projecten.length > 1) throw new Error("De accounts staan in WoopSocial in verschillende projecten. Zet ze in hetzelfde project.");

      // Het echte bestand van de laptop, en alleen als het precies de goedgekeurde versie is.
      const master = media.zoek(cfg.out, rij.video_nr);
      if (!master) throw new Error("Het videobestand staat niet meer op de laptop.");
      if (await media.hash(master) !== v.bestand_hash) throw new Error("Het bestand op de laptop is anders dan de versie die je goedkeurde. Keur de nieuwe versie goed en plan opnieuw in.");
      const info = await media.bekijk(master);
      const apart = rij.platforms.includes("instagram") && teZwaarVoorInstagram(info); // Instagram neemt minder zware bestanden aan
      let hoofd = null, insta = null;
      if (!apart || rij.platforms.length > 1) hoofd = await laadOp(master, projecten[0]);
      if (apart) {
        const map = mkdtempSync(join(tmpdir(), "viz-insta-"));
        try { insta = await laadOp(await media.maakInstagram(master, join(map, `${rij.video_nr}.mp4`), info), projecten[0]); } finally { rmSync(map, { recursive: true, force: true }); }
      }
      await kijk(); // uploaden kan minuten duren: mag het nog steeds?

      const post = {
        content: [{ text: rij.caption, media: [{ type: "MEDIA_LIBRARY", mediaId: hoofd || insta }] }],
        schedule: { type: "SCHEDULE_FOR_LATER", scheduledFor: new Date(rij.tijd).toISOString() },
        socialAccounts: doelen(rij, account, hoofd && insta),
        autoDeleteMediaAfterPublish: true,
      };
      const check = await woop("/posts/validate", { method: "POST", body: JSON.stringify(post) });
      if (!check.isValid) throw new Error(check.errors.map((e) => e.message).join(" "));
      verstuurd = true;
      postId = (await woop("/posts", { method: "POST", body: JSON.stringify(post) })).id;
      await zet(rij.id, { status: "ingepland", woop_post_id: postId, fout: null });
      log(`Video ${rij.video_nr} ingepland op ${opsomming(rij.platforms)} voor ${rij.tijd} (WoopSocial ${postId}).`);
    } catch (err) {
      if (postId) {
        // De post staat al in WoopSocial. Blijf op "ingepland", anders kan hij opnieuw worden ingepland.
        log(`Video ${rij.video_nr}: post ${postId} staat in WoopSocial, maar bijwerken lukte niet: ${err.message}`);
        await zet(rij.id, { status: "ingepland", woop_post_id: postId }).catch((e) => log(`Kon post-id niet bewaren: ${e.message}`));
        return;
      }
      if (verstuurd && !(err.status < 500)) {
        // Geen duidelijk antwoord: de post kan er toch staan. Laat hem op "bezig"; herstel() zoekt het straks uit.
        log(`Video ${rij.video_nr}: onduidelijk of de post in WoopSocial staat (${err.message}). Ik kijk het over 10 minuten na.`);
        return;
      }
      log(`Inplannen van video ${rij.video_nr} mislukt: ${err.message}`);
      await zet(rij.id, { status: "mislukt", fout: err.message.slice(0, 500) });
      await meld({ titel: `Inplannen van video ${rij.video_nr} lukte niet`, tekst: err.message.slice(0, 180), pad: `#/video/${rij.video_nr}` });
      return;
    }
    await meld({
      titel: `Video ${rij.video_nr} ingepland`,
      tekst: `${opsomming(rij.platforms)}, ${wanneer(rij.tijd)}.`,
      pad: `#/video/${rij.video_nr}`,
    }).catch((e) => log(`Melding lukte niet: ${e.message}`));
  }

  // ---------- annuleren ----------
  async function annuleer(rij) {
    try {
      if (rij.woop_post_id) await woop(`/posts/${rij.woop_post_id}`, { method: "DELETE" });
      await zet(rij.id, { status: "geannuleerd" }, "&status=eq.annuleren");
      log(`Inplanning van video ${rij.video_nr} geannuleerd.`);
      await meld({ titel: `Video ${rij.video_nr} niet meer ingepland`, tekst: rij.fout === DOOR_FEEDBACK ? DOOR_FEEDBACK : "Hij is uit de planning gehaald.", pad: `#/video/${rij.video_nr}` });
    } catch (err) {
      if (err.status === 409) {
        // Wordt al verstuurd: niet meer te stoppen. Gewoon laten nakijken.
        await zet(rij.id, { status: "ingepland", fout: "Annuleren kon niet meer: de video werd al geplaatst." }, "&status=eq.annuleren");
        await meld({ titel: `Video ${rij.video_nr} kon niet meer geannuleerd worden`, tekst: "Hij werd al geplaatst.", pad: `#/video/${rij.video_nr}` });
      } else if (err.status === 404) {
        await zet(rij.id, { status: "geannuleerd" }, "&status=eq.annuleren");
      } else log(`Annuleren van video ${rij.video_nr} lukte niet: ${err.message}`);
    }
  }

  // ---------- feedback na het inplannen: post tegenhouden ----------
  async function stopBijFeedback(rij) {
    const fb = await rest(`feedback?video_nr=eq.${rij.video_nr}&gemaakt=gt.${encodeURIComponent(rij.gemaakt)}&select=id&limit=1`);
    if (!fb?.length) return false;
    if (rij.woop_post_id) {
      // Al (deels) verstuurd: niet meer te stoppen, gewoon nakijken.
      const post = await woop(`/posts/${rij.woop_post_id}`).catch((e) => { if (e.status === 404) return null; throw e; });
      if (post && !(post.socialAccountPosts || []).every((d) => d.deliveryStatus === "NOT_STARTED")) return false;
    }
    const gepakt = await zet(rij.id, { status: "annuleren", fout: DOOR_FEEDBACK }, `&status=eq.${rij.status}`);
    if (!gepakt?.length) return true; // net veranderd: volgende ronde opnieuw kijken
    log(`Video ${rij.video_nr}: feedback na het inplannen, dus uit de planning.`);
    await annuleer({ ...rij, status: "annuleren", fout: DOOR_FEEDBACK });
    return true;
  }

  // ---------- vastzittende inplanning ----------
  // Zoekt precies deze post: zelfde tijd, zelfde caption, gemaakt na het inplannen.
  async function zoekPost(rij) {
    let cursor = "";
    for (let i = 0; i < 20; i++) {
      const data = await woop(`/social-account-posts?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      if (!Array.isArray(data?.socialAccountPosts)) throw new Error("Onverwacht antwoord van WoopSocial.");
      const p = data.socialAccountPosts.find((x) => Date.parse(x.schedule?.scheduledFor) === Date.parse(rij.tijd)
        && Date.parse(x.createdAt) >= Date.parse(rij.gemaakt) - 5 * 60000
        && (x.content?.[0]?.text || "").trim() === rij.caption.trim());
      if (p) return p.postId;
      cursor = data.nextCursor;
      if (!cursor) return null;
    }
    throw new Error("Te veel posts om te doorzoeken.");
  }
  async function herstel(rij) {
    if (Date.now() - Date.parse(rij.bijgewerkt) < VAST_NA) return;
    // Lukt opzoeken niet, dan blijft hij op "bezig" en proberen we het de volgende ronde weer.
    const postId = rij.woop_post_id || await zoekPost(rij);
    if (postId) {
      await zet(rij.id, { status: "ingepland", woop_post_id: postId, fout: null }, "&status=eq.bezig");
      log(`Video ${rij.video_nr}: inplannen bleef hangen, maar de post staat in WoopSocial (${postId}).`);
      return;
    }
    const fout = "Het inplannen stopte halverwege. Er is niets geplaatst. Plan hem opnieuw in.";
    const gepakt = await zet(rij.id, { status: "mislukt", fout }, "&status=eq.bezig");
    if (!gepakt?.length) return;
    log(`Video ${rij.video_nr}: inplannen bleef hangen en de post staat niet in WoopSocial. Op mislukt gezet.`);
    await meld({ titel: `Inplannen van video ${rij.video_nr} lukte niet`, tekst: fout, pad: `#/video/${rij.video_nr}` });
  }

  // ---------- nakijken ----------
  async function kijkNa(rij) {
    if (!rij.woop_post_id) return;
    const post = await woop(`/posts/${rij.woop_post_id}`);
    const delen = post.socialAccountPosts || [];
    if (delen.some((d) => d.deliveryStatus === "NOT_STARTED" || d.deliveryStatus === "SENDING")) return;
    const links = {};
    const fouten = [];
    for (const d of delen) {
      const p = String(d.platform).toLowerCase();
      if (d.deliveryStatus === "PUBLISHED") links[p] = d.externalPostUrl || (p === "tiktok" && rij.tiktok_modus === "inbox" ? "inbox" : "");
      else fouten.push(`${NAAM[p] || p}: ${d.errorMessage || "onbekende fout"}`);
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
        : inbox ? `Video ${rij.video_nr} staat klaar in je TikTok-inbox` : `Video ${rij.video_nr} staat online`,
      tekst: [
        geplaatst ? `Gelukt: ${opsomming(Object.keys(links))}.` : "",
        inbox ? "TikTok: open je TikTok-inbox, plak de caption en plaats hem." : "",
        fouten.join(" "),
      ].filter(Boolean).join(" ").slice(0, 220),
      pad: `#/video/${rij.video_nr}`,
    });
  }

  let loopt = false; // rondes kunnen elkaar overlappen; posten doen we nooit dubbel
  return async function planRonde() {
    if (!cfg.woopSleutel || loopt) return;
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
    accounts = null;
    for (const r of rijen) {
      try {
        if (r.status === "bezig") await herstel(r);
        else if (r.status !== "annuleren" && await stopBijFeedback(r)) continue;
        else if (r.status === "nieuw") await plan(r);
        else if (r.status === "annuleren") await annuleer(r);
        else await kijkNa(r);
      } catch (err) {
        log(`Inplanning ${r.id} (video ${r.video_nr}): ${err.message}`);
      }
    }
  }
}
