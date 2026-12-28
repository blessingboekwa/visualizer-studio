// node --test bode/bode.test.mjs   (echte bode, nagemaakte database, tijdelijke mappen; geen internet)
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { leesCaptions } from "./bijwerken.mjs";
import { bekijk, ffmpeg, previewMbit } from "./media.mjs";
import { leesNummers, naarId } from "./nummers.mjs";
import { DOEL, VOL, maakOpruimer } from "./opslag.mjs";
import { SLEUTEL, startNep } from "./test/nep-supabase.mjs";

const BODE = fileURLToPath(new URL("./bode.mjs", import.meta.url));
const VOORRAAD = mkdtempSync(join(tmpdir(), "bode-test-"));
const v = (naam) => join(VOORRAAD, naam);
before(async () => {
  const beeld = (s, kleur, maat = "270x480") => ["-f", "lavfi", "-i", `color=${kleur}:s=${maat}:r=30:d=${s}`, "-f", "lavfi", "-i", `sine=220:d=${s}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest"];
  await Promise.all([
    ffmpeg([...beeld(3, "red"), v("a.mp4")]), ffmpeg([...beeld(3, "blue"), v("b.mp4")]), ffmpeg([...beeld(2, "green", "480x270"), v("breed.mp4")]),
    ffmpeg(["-f", "lavfi", "-i", "sine=330:d=8", v("lied.wav")]), ffmpeg(["-f", "lavfi", "-i", "sine=440:d=11", v("lied2.wav")]), ffmpeg(["-f", "lavfi", "-i", "sine=550:d=9", v("lied3.mp3")]),
    ffmpeg(["-f", "lavfi", "-i", "sine=220:d=2", v("kort.wav")]),
  ]);
  writeFileSync(v("tekst.mp3"), "dit is geen muziek");
});
after(() => rmSync(VOORRAAD, { recursive: true, force: true }));

async function opzet(t, { nummers = true, buffer = false } = {}) {
  const nep = await startNep(), m = mkdtempSync(join(tmpdir(), "bode-test-")), project = join(m, "project"), out = join(project, "out");
  t.after(() => { nep.stop(); rmSync(m, { recursive: true, force: true, maxRetries: 5 }); });
  for (const d of ["audio", "videos", "themes", "out/videos", "out/rapporten"]) mkdirSync(join(project, d), { recursive: true });
  mkdirSync(join(m, "staat"));
  if (nummers) {
    copyFileSync(v("lied.wav"), join(project, "audio", "Kerst.wav"));
    writeFileSync(join(project, "audio", "nummers.json"), JSON.stringify({ uitleg: "blijft staan", nummers: [{ id: "kerst", titel: "Kerst", bestand: "Kerst.wav", eigen: "intro heel laten" }], negeren: [] }));
  }
  writeFileSync(join(m, ".env"), `SUPABASE_URL=${nep.url}\nSUPABASE_GEHEIME_SLEUTEL=${SLEUTEL}\nVIDEOS_MAP=${out}\nPROJECT_MAP=${project}\n${buffer === true ? "BUFFER_API_KEY=proef\n" : ""}`);
  const env = { ...process.env, STUDIO_ENV: join(m, ".env"), STUDIO_STAATMAP: join(m, "staat"), ...(buffer ? { NEP_BUFFER: join(m, "buffer.json"), NODE_OPTIONS: `--import ${new URL("./test/nep-buffer.mjs", import.meta.url)}` } : {}) };
  const bode = (...args) => new Promise((ok) => {
    const invoer = typeof args.at(-1) === "object" ? args.pop().invoer : "";
    execFile(process.execPath, [BODE, ...args], { env, encoding: "utf8", timeout: 60000 }, (err, uit, fouten) => ok({ code: err ? err.code ?? 1 : 0, uit: uit + fouten })).stdin.end(invoer);
  });
  // Een video neerzetten die al even op de laptop staat.
  const zet = (bron, naam) => { const p = join(out, "videos", naam); copyFileSync(v(bron), p); const toen = new Date(Date.now() - 3600e3 + Math.random() * 1000); utimesSync(p, toen, toen); };
  return { nep, m, project, out, bode, zet, staat: (n) => JSON.parse(readFileSync(join(m, "staat", n), "utf8")), video: (nr) => nep.db.videos.find((x) => x.nr === nr), uploads: () => nep.verzoeken.filter((x) => x.startsWith("POST /storage/v1/object/videos/")) };
}

describe("bode", { concurrency: 3 }, () => {
  test("nieuwe video: bekijkversie, omslag en captions in de studio; daarna alleen wat verandert", async (t) => {
    const o = await opzet(t);
    o.zet("a.mp4", "12 - Lantaarn.mp4"); o.zet("breed.mp4", "13 - Breed.mp4");
    writeFileSync(join(o.out, "videos", "_bezig-14.mp4"), "half");
    writeFileSync(join(o.out, "rapporten", "captions-studio.md"), "# Captions\n\n## 12\n\nYouTube-titel: Lantern\n\nEerste regel\n#tag\n");
    o.nep.voeg("concepten", { nr: "12", titel: "Lantaarn", tekst: "x", soort: "verhaal", nummer: "kerst", status: "goedgekeurd" });
    let r = await o.bode();
    assert.equal(r.code, 0, r.uit);
    const a = o.video("12");
    assert.deepEqual([a.titel, a.caption, a.youtube_titel, a.soort, a.nummer, a.formaat, a.versie, a.status, a.video_pad, a.poster_pad], ["Lantaarn", "Eerste regel\n#tag", "Lantern", "verhaal", "kerst", "staand", 1, "wacht", "12/v1.mp4", "12/v1.jpg"]);
    assert.deepEqual([o.video("13").formaat, o.video("13").nummer, o.video("13").soort], ["liggend", "kerst", null]); // zonder concept: het enige liedje dat er is
    assert.equal(o.nep.db.videos.length, 2);
    assert.deepEqual(o.nep.db.nummers.map((n) => [n.id, n.titel, n.duur_s, n.versies]), [["kerst", "Kerst", 8, 1]]);
    assert.equal(o.nep.db.bode_status.length, 1);
    writeFileSync(join(o.m, "terug.mp4"), o.nep.bakken.videos.get("12/v1.mp4").inhoud);
    const info = await bekijk(join(o.m, "terug.mp4")); assert.equal(info.duur, 3); assert.ok(info.geluid);
    assert.equal(o.uploads().length, 4);
    assert.deepEqual(o.staat("staat.json").gemeld, []); // de eerste keer geen rij meldingen

    r = await o.bode(); assert.equal(o.uploads().length, 4, "niets veranderd, niets opnieuw");
    writeFileSync(join(o.out, "rapporten", "captions-studio.md"), "# Captions\n\n## 12\n\nAndere tekst\n");
    await o.bode();
    assert.deepEqual([o.video("12").caption, o.video("12").youtube_titel, o.video("12").versie], ["Andere tekst", "", 1]); assert.equal(o.uploads().length, 4);

    o.zet("b.mp4", "12 - Lantaarn.mp4"); Object.assign(o.video("12"), { status: "goedgekeurd", goedgekeurd_op: "2026-12-22T10:00:00Z" });
    await o.bode();
    assert.deepEqual([o.video("12").versie, o.video("12").status, o.video("12").goedgekeurd_op, o.video("12").video_pad], [2, "aangepast", null, "12/v2.mp4"]);
    assert.ok(o.staat("staat.json").gemeld.includes("video-12-v2"));

    o.video("12").status = "online"; o.zet("a.mp4", "12 - Lantaarn.mp4");
    r = await o.bode(); assert.match(r.uit, /staat online en is op de laptop veranderd/); assert.equal(o.video("12").versie, 2);
    r = await o.bode(); assert.doesNotMatch(r.uit, /staat online en is/); // één keer in het logboek is genoeg
  });

  test("tijdens een klus blijven video's liggen; feedback wordt wel bevestigd", async (t) => {
    const o = await opzet(t);
    o.zet("a.mp4", "12 - Lantaarn.mp4"); writeFileSync(join(o.m, "staat", "klus.lock"), "1");
    o.nep.voeg("videos", { nr: "11", titel: "Eerder" }); o.nep.voeg("feedback", { video_nr: "11", versie: 1, over: "video", tijdstip_s: 1, tekst: "Lichter" }); o.nep.voeg("aanvragen", { onderwerp: "Een trein", soort: "sfeer" });
    await o.bode();
    assert.equal(o.video("12"), undefined); assert.equal(o.nep.db.feedback[0].status, "ontvangen"); assert.equal(o.nep.db.aanvragen[0].status, "ontvangen");
    rmSync(join(o.m, "staat", "klus.lock")); await o.bode(); assert.equal(o.video("12").versie, 1);
  });

  test("één melding per video, ook bij meer feedback en een nieuwe versie; oude feedback blijft stil", async (t) => {
    const o = await opzet(t);
    const f = (velden) => o.nep.voeg("feedback", { video_nr: "11", versie: 1, over: "caption", tekst: "x", status: "klaar", bijgewerkt: new Date().toISOString(), ...velden }).id;
    o.nep.voeg("videos", { nr: "11", titel: "Eerder" }); o.nep.voeg("videos", { nr: "12", titel: "Lantaarn", bestand_hash: "oud", versie: 1 }); o.zet("a.mp4", "12 - Lantaarn.mp4");
    const ids = [f({}), f({}), f({ video_nr: "12" })], oud = f({ bijgewerkt: "2026-11-01T00:00:00Z" });
    await o.bode();
    const { gemeld } = o.staat("staat.json");
    for (const id of ids) assert.ok(gemeld.includes(`feedback-${id}-klaar`)); assert.ok(!gemeld.includes(`feedback-${oud}-klaar`)); assert.ok(gemeld.includes("video-12-v2"));
  });

  test("liedje uploaden in de app: nieuw, nieuwe versie, en een verkeerd bestand", async (t) => {
    const o = await opzet(t);
    const app = (bron, velden) => { const pad = `nieuw/${crypto.randomUUID()}.${bron.split(".").pop()}`; o.nep.bakken.audio.set(pad, { inhoud: readFileSync(v(bron)), type: "audio/wav", gemaakt: new Date().toISOString() }); return o.nep.voeg("nummer_uploads", { bestandsnaam: bron, pad, ...velden }); };
    const nieuw = app("lied3.mp3", { soort: "nieuw", titel: "Zomer: nacht?" }), versie = app("lied2.wav", { soort: "versie", nummer: "kerst" }), fout = app("tekst.mp3", { soort: "nieuw", titel: "Kapot" });
    // Een groot bestand komt in stukken binnen: zet het liedje in drie delen in de bak.
    const heel = [...o.nep.bakken.audio.keys()].find((p) => p.endsWith(".mp3")), geheel = o.nep.bakken.audio.get(heel), derde = Math.ceil(geheel.inhoud.length / 3);
    o.nep.bakken.audio.delete(heel);
    for (let i = 0; i < 3; i++) o.nep.bakken.audio.set(`${heel}.deel${i}van3`, { ...geheel, inhoud: geheel.inhoud.subarray(i * derde, (i + 1) * derde) });
    const r = await o.bode(); assert.equal(r.code, 0, r.uit);
    assert.equal(nieuw.status, "klaar"); assert.match(nieuw.antwoord, /"Zomer: nacht\?" staat in de lijst \(0:09\).*wav of flac/);
    assert.equal(versie.status, "klaar"); assert.match(versie.antwoord, /deze versie \(0:11\).*3 seconden langer/);
    assert.equal(fout.status, "mislukt"); assert.match(fout.antwoord, /geen geluidsbestand/);
    assert.equal(o.nep.bakken.audio.size, 0, "de bak is weer leeg");
    const lijst = JSON.parse(readFileSync(join(o.project, "audio", "nummers.json"), "utf8"));
    assert.equal(lijst.uitleg, "blijft staan"); assert.deepEqual(lijst.nummers[0].oudere, ["Kerst.wav"]); assert.equal(lijst.nummers[0].eigen, "intro heel laten");
    assert.match(lijst.nummers[0].bestand, /^Kerst - versie \d{4}-\d\d-\d\d\.wav$/); assert.equal(lijst.nummers[1].bestand, "Zomer nacht.mp3");
    assert.ok(existsSync(join(o.project, "audio", "Kerst.wav")), "het oude bestand blijft staan");
    assert.deepEqual(o.nep.db.nummers.map((n) => [n.id, n.duur_s, n.versies]), [["kerst", 11, 2], ["zomer-nacht", 9, 1]]);
    assert.deepEqual(readdirSync(join(o.project, "audio")).filter((n) => /deel/.test(n)), []);
  });

  test("Hermes: --audio vraagt nieuw of versie, weigert dubbel en onzin, en kan terug naar een oudere versie", async (t) => {
    const o = await opzet(t);
    let r = await o.bode("--audio", v("lied2.wav")); assert.equal(r.code, 1); assert.match(r.uit, /nieuw liedje of een nieuwe versie\?.*kerst \(Kerst\)/);
    r = await o.bode("--audio", v("lied2.wav"), "--titel", "Kerst"); assert.equal(r.code, 1); assert.match(r.uit, /Er is al een nummer dat "Kerst" heet/);
    r = await o.bode("--audio", v("lied2.wav"), "--versie-van", "bestaatniet"); assert.match(r.uit, /ken geen nummer/);
    r = await o.bode("--audio", v("lied.wav"), "--titel", "Nieuw"); assert.match(r.uit, /staat er al, bij "Kerst"/);
    r = await o.bode("--audio", v("kort.wav"), "--titel", "Kort"); assert.match(r.uit, /korter dan 5 seconden/);
    r = await o.bode("--audio", v("a.mp4"), "--titel", "Video"); assert.match(r.uit, /geen geluidsbestand/);
    assert.deepEqual(readdirSync(join(o.project, "audio")).sort(), ["Kerst.wav", "nummers.json"], "bij een weigering verandert er niets");
    r = await o.bode("--audio", v("lied2.wav"), "--versie-van", "kerst"); assert.equal(r.code, 0, r.uit); assert.match(r.uit, /gebruiken nu deze versie/);
    r = await o.bode("--audio", v("lied2.wav"), "--versie-van", "kerst"); assert.match(r.uit, /precies het bestand/);
    r = await o.bode("--audio", v("lied.wav"), "--versie-van", "kerst"); assert.equal(r.code, 0, r.uit);
    assert.equal(leesNummers(o.project)[0].bestand, "Kerst.wav"); assert.equal(leesNummers(o.project).length, 1);
    // Zelf een bestand in de map gezet? Dat staat eerst los in de lijst en kan daarna bij een nummer.
    copyFileSync(v("lied3.mp3"), join(o.project, "audio", "Kerst master 4.mp3"));
    r = await o.bode("--nummers"); assert.match(r.uit, /kerst-master-4: Kerst master 4/);
    r = await o.bode("--audio", join(o.project, "audio", "Kerst master 4.mp3"), "--versie-van", "kerst"); assert.equal(r.code, 0, r.uit);
    assert.deepEqual(leesNummers(o.project).map((n) => [n.id, n.bestand]), [["kerst", "Kerst master 4.mp3"]]);
  });

  test("Hermes: weten en onthouden, en een nieuw liedje met releasedatum", async (t) => {
    const o = await opzet(t);
    let r = await o.bode("--audio", v("lied2.wav"), "--titel", "Lente", "--uit", "2027-02-31"); assert.equal(r.code, 1); assert.match(r.uit, /JJJJ-MM-DD/); assert.equal(leesNummers(o.project).length, 1, "eerst controleren, dan pas toevoegen");
    r = await o.bode("--audio", v("lied2.wav"), "--titel", "Lente", "--uit", "2099-03-01", "--verhaal", "Over opnieuw beginnen"); assert.equal(r.code, 0, r.uit); assert.match(r.uit, /komt uit op 1 maart 2099/);
    r = await o.bode("--onthoud", "Alleen buiten filmen", "--nummer", "lente"); assert.equal(r.code, 0, r.uit); r = await o.bode("--onthoud", "Altijd rustig"); assert.equal(r.code, 0, r.uit);
    r = await o.bode("--weet"); assert.match(r.uit, /Kerst \(kerst\): releasedatum niet bekend/); assert.match(r.uit, /1\. .*Altijd rustig/); assert.doesNotMatch(r.uit, /Alleen buiten/);
    r = await o.bode("--weet", "lente"); assert.match(r.uit, /Over opnieuw beginnen[^]*1\. .*Alleen buiten filmen/); r = await o.bode("--nummers"); assert.match(r.uit, /lente: Lente.*komt uit op 1 maart 2099/);
    r = await o.bode("--over", "kerst", "--uit", "2026-12-18"); assert.match(r.uit, /uit sinds 18 december 2026/); r = await o.bode("--vergeet", "1", "--nummer", "lente"); assert.match(r.uit, /Weggehaald bij "Lente"/);
    r = await o.bode("--vergeet", "7"); assert.equal(r.code, 1); assert.match(r.uit, /regel van 1 tot 1/); r = await o.bode("--onthoud", "Droog", "--droog"); assert.doesNotMatch((await o.bode("--weet")).uit, /Droog/);
  });

  test("allereerste liedje in een lege map", async (t) => {
    const o = await opzet(t, { nummers: false });
    const r = await o.bode("--audio", v("lied.wav"), "--titel", "Été 🎄"); assert.equal(r.code, 0, r.uit);
    assert.deepEqual(leesNummers(o.project).map((n) => [n.id, n.bestand]), [["ete", "Été 🎄.wav"]]);
    await o.bode(); assert.equal(o.nep.db.nummers[0].titel, "Été 🎄");
  });

  test("aanvraag en overzichten vanaf de opdrachtregel", async (t) => {
    const o = await opzet(t);
    let r = await o.bode("--aanvraag", "Een trein in de nacht", "--soort", "sfeer", "--datum", "2027-01-15"); assert.equal(r.code, 0, r.uit);
    assert.deepEqual([o.nep.db.aanvragen[0].nummer, o.nep.db.aanvragen[0].soort, o.nep.db.aanvragen[0].postdatum], ["kerst", "sfeer", "2027-01-15"]);
    r = await o.bode("--aanvraag", "Iets", "--nummer", "fout"); assert.equal(r.code, 1); assert.match(r.uit, /ken geen nummer "fout"/);
    await o.bode("--audio", v("lied2.wav"), "--titel", "Tweede");
    r = await o.bode("--aanvraag", "Iets"); assert.equal(r.code, 1); assert.match(r.uit, /Bij welk nummer\?/); assert.equal(o.nep.db.aanvragen.length, 1);
    o.nep.voeg("videos", { nr: "11", titel: "Eerder", status: "aangepast" });
    r = await o.bode("--overzicht"); assert.equal(r.code, 0, r.uit); assert.match(r.uit, /11 Eerder/); assert.match(r.uit, /Een trein in de nacht/);
    for (const vlag of ["--werk", "--statistieken", "--opruimen"]) { r = await o.bode(vlag); assert.equal(r.code, 0, r.uit); }
    for (const soort of ["dag", "week"]) { r = await o.bode("--rapport", soort); assert.equal(r.code, 0, r.uit); }
    await o.bode("--online", "11"); assert.equal(o.video("11").status, "online");
  });

  test("muziekaccounts: eerst laten zien, en pas na vastleggen kan er gepost worden", async (t) => {
    const o = await opzet(t, { buffer: true }), env = () => readFileSync(join(o.m, ".env"), "utf8"), voor = env();
    let r = await o.bode("--accounts"); assert.match(r.uit, /TikTok: MijnMuziek \(nog niet ingesteld\)/); assert.match(r.uit, /mag alles wat nodig is/); assert.equal(env(), voor);
    await o.bode(); assert.deepEqual(o.nep.db.bode_status[0].platforms, []);
    r = await o.bode("--accounts", "vast"); assert.match(r.uit, /Vastgelegd/); assert.equal(env(), `${voor}BUFFER_ACCOUNTS=tiktok:MijnMuziek, instagram:mijnmuziek, youtube:Mijn Muziek\n`);
    await o.bode(); assert.deepEqual(o.nep.db.bode_status[0].platforms, ["tiktok:MijnMuziek", "instagram:mijnmuziek", "youtube:Mijn Muziek"]);
  });
  test("koppelen: verkeerde sleutel, nee, en dan ja; de sleutel komt nergens in beeld", async (t) => {
    const o = await opzet(t, { buffer: "leeg" }), env = () => readFileSync(join(o.m, ".env"), "utf8"), voor = env();
    let r = await o.bode("--koppel", { invoer: "verkeerd\n" }); assert.equal(r.code, 1); assert.match(r.uit, /de sleutel werkt niet/); assert.equal(env(), voor);
    r = await o.bode("--koppel", { invoer: "verkeerd\nproef\nnee\n\nmisschien\nJa\n" }); assert.equal(r.code, 0, r.uit);
    assert.match(r.uit, /TikTok: MijnMuziek\nInstagram: mijnmuziek\nYouTube: Mijn Muziek/); assert.match(r.uit, /Haal het verkeerde account weg/); assert.match(r.uit, /Klaar\./);
    assert.doesNotMatch(r.uit, /proef|verkeerd\n/); assert.match(r.uit, /Sleutel: \*{8}\n/);
    assert.equal(env(), `${voor}BUFFER_API_KEY=proef\nBUFFER_ACCOUNTS=tiktok:MijnMuziek, instagram:mijnmuziek, youtube:Mijn Muziek\n`);
  });
  test("geen internet: nette foutcode en niets kwijt", async (t) => {
    const o = await opzet(t);
    o.nep.zetUit(true); let r = await o.bode(); assert.equal(r.code, 1); assert.match(r.uit, /Geen verbinding/); assert.equal(r.uit.trim().split("\n").length, 1);
    o.nep.zetUit(false); r = await o.bode(); assert.equal(r.code, 0, r.uit); assert.equal(o.nep.db.nummers.length, 1);
  });

  test("droog: verandert niets", async (t) => {
    const o = await opzet(t);
    o.zet("a.mp4", "12 - Lantaarn.mp4"); await o.bode("--droog");
    assert.ok(o.nep.verzoeken.every((x) => x.startsWith("GET ") || x.startsWith("POST /storage/v1/object/list/")), o.nep.verzoeken.join("\n")); assert.deepEqual(readdirSync(join(o.m, "staat")), []);
  });
});

test("opruimen: oude versies weg, en pas als het vol raakt bekijkversies van wat online staat", async () => {
  const nep = await startNep(), oud = new Date(Date.now() - 3 * 864e5).toISOString(), nu = new Date().toISOString();
  const zet = (pad, mb, gemaakt = oud, bak = "videos") => nep.bakken[bak].set(pad, { inhoud: { length: mb * 1048576 }, type: "video/mp4", gemaakt });
  try {
    for (const [nr, status, bijgewerkt] of [["01", "online", "2026-01-01T00:00:00Z"], ["02", "online", "2026-02-01T00:00:00Z"], ["03", "online", "2026-03-01T00:00:00Z"], ["04", "wacht", "2025-01-01T00:00:00Z"]]) { nep.voeg("videos", { nr, titel: nr, status, bijgewerkt, video_pad: `${nr}/v2.mp4`, poster_pad: `${nr}/v2.jpg` }); zet(`${nr}/v2.mp4`, 230); zet(`${nr}/v2.jpg`, 0); }
    zet("04/v1.mp4", 40); zet("04/v3.mp4", 1, nu); zet("nieuw/a.wav", 40, oud, "audio"); zet("nieuw/b.wav", 40, nu, "audio");
    const { maakApi } = await import("./studio.mjs"), { api, rest } = maakApi({ url: nep.url, sleutel: SLEUTEL });
    const r = await maakOpruimer({ cfg: {}, api, rest, log: () => {}, master: (nr) => nr !== "01" })();
    assert.deepEqual(r.weg, ["02"]); // 01 heeft geen bestand op de laptop, dus die blijft; 02 is daarna de oudste
    assert.ok(r.mb * 1048576 <= DOEL && VOL > DOEL && !r.vol);
    assert.deepEqual([...nep.bakken.videos.keys()].sort(), ["01/v2.jpg", "01/v2.mp4", "02/v2.jpg", "03/v2.jpg", "03/v2.mp4", "04/v2.jpg", "04/v2.mp4", "04/v3.mp4"]);
    assert.deepEqual([...nep.bakken.audio.keys()], ["nieuw/b.wav"]);
    assert.equal(nep.db.videos.find((x) => x.nr === "02").video_pad, null);
  } finally { nep.stop(); }
});

test("captions lezen en namen omzetten", (t) => {
  const m = mkdtempSync(join(tmpdir(), "bode-test-")); t.after(() => rmSync(m, { recursive: true, force: true }));
  mkdirSync(join(m, "rapporten"));
  writeFileSync(join(m, "rapporten", "captions-studio.md"), "# Kop\n\n## 09\n\nTekst met YouTube-titel: erin\n\n## 10 - Titel\r\n\r\nYouTube-titel: Yt\r\n\r\n```\r\nRegel 1\r\n\r\nRegel 2\r\n```\r\n\r\n## 101\n\nHonderd\n");
  assert.deepEqual(leesCaptions(m), { "09": { caption: "Tekst met YouTube-titel: erin", youtube_titel: "" }, 10: { caption: "Regel 1\n\nRegel 2", youtube_titel: "Yt" }, 101: { caption: "Honderd", youtube_titel: "" } });
  assert.equal(naarId("Forever - Master4.wav"), "forever-master4"); assert.equal(naarId("🎄.mp3"), "");
  // De bekijkversie blijft altijd onder de 50 MB van Supabase (met geluid erbij).
  for (const s of [5, 20, 60, 156, 200]) assert.ok((previewMbit(s) + 0.16) * s / 8 < 50, `${s} s`);
});
