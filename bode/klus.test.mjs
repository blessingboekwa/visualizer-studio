// node --test bode/klus.test.mjs   (tijdelijke mappen, nagemaakte database, Claude en renderer; geen internet)
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { draaiProces } from "./processen.mjs";
import { maakSlot } from "./slot.mjs";
import { doeEerste, isLimiet, isStoring, magNu, naFout, naLimiet } from "./rij.mjs";
import { controleerConcept, kiesTijden, leesAanpassing, leesbaar, maakRecept, zetCaption } from "./maken.mjs";
import { ffmpeg } from "./media.mjs";
import { SLEUTEL, startNep } from "./test/nep-supabase.mjs";

const wacht = (ms) => new Promise((r) => setTimeout(r, ms));
const BASH = "C:\\Program Files\\Git\\bin\\bash.exe";
const map = (t) => { const m = mkdtempSync(join(tmpdir(), "klus-test-")).replaceAll("\\", "/"); t.after(() => rmSync(m, { recursive: true, force: true, maxRetries: 5 })); return m; };

describe("klusjesman", { concurrency: true }, () => {
  for (const [naam, opdracht] of [
    ["script met npx (zoals een render)", (m) => `bash "${m}/script.sh"`],
    ["alleen npx (bash vervangt zichzelf)", (m) => `npx -c 'node "${m}/kind.mjs" "${m}/uit.txt"'`],
    ["programma met pijp", (m) => `node "${m}/kind.mjs" "${m}/uit.txt" | tail -3`],
  ]) test(`time-out stopt alles: ${naam}`, async (t) => {
    const m = map(t);
    writeFileSync(`${m}/kind.mjs`, `import { appendFileSync } from "node:fs"; setInterval(() => appendFileSync(process.argv[2], "x"), 100); setTimeout(() => process.exit(), 40000);`);
    writeFileSync(`${m}/script.sh`, `npx -c 'node "${m}/kind.mjs" "${m}/uit.txt"' | tail -3\necho klaar\n`);
    await assert.rejects(draaiProces(BASH, ["-c", opdracht(m)], { minuten: 10 / 60 }), /langer dan/);
    const grootte = statSync(`${m}/uit.txt`).size;
    assert.ok(grootte > 0, "het programma heeft echt gelopen");
    await wacht(1500);
    assert.equal(statSync(`${m}/uit.txt`).size, grootte, "er loopt niets door");
  });

  test("valt de klusjesman zelf weg, dan stopt ook alles wat hij gestart had", async (t) => {
    const m = map(t);
    writeFileSync(`${m}/kind.mjs`, `import { appendFileSync } from "node:fs"; setInterval(() => appendFileSync(process.argv[2], "x"), 100); setTimeout(() => process.exit(), 40000);`);
    writeFileSync(`${m}/klus.mjs`, `import { draaiProces } from ${JSON.stringify(new URL("./processen.mjs", import.meta.url).href)}; await draaiProces(${JSON.stringify(BASH)}, ["-c", \`npx -c 'node "${m}/kind.mjs" "${m}/uit.txt"'\`]);`);
    const p = spawn(process.execPath, [`${m}/klus.mjs`], { stdio: "ignore" });
    for (let i = 0; i < 300 && !existsSync(`${m}/uit.txt`); i++) await wacht(100);
    p.kill();
    await wacht(3000);
    const grootte = statSync(`${m}/uit.txt`).size;
    await wacht(1500);
    assert.equal(statSync(`${m}/uit.txt`).size, grootte);
  });

  test("als los programma: resultaat komt terug en het sluit daarna vanzelf", async (t) => {
    const m = map(t);
    writeFileSync(`${m}/los.mjs`, `import { draaiProces } from ${JSON.stringify(new URL("./processen.mjs", import.meta.url).href)};
      const node = process.execPath; for (let i = 0; i < 3; i++) console.log((await draaiProces(node, ["-p", "'goed' + " + i])).stdout.trim());
      await draaiProces(node, ["-e", "process.exit(4)"]).catch((e) => console.log("code", e.code));
      await draaiProces(node, ["-e", "setInterval(()=>{},9)"], { minuten: 0.02 }).catch((e) => console.log("verlopen", e.verlopen));`);
    const uit = execFileSync(process.execPath, [`${m}/los.mjs`], { encoding: "utf8", timeout: 40000 });
    assert.deepEqual(uit.trim().split(/\r?\n/), ["goed0", "goed1", "goed2", "code 4", "verlopen true"]);
  });

  test("gewone uitvoer, invoer en fouten komen goed door", async () => {
    assert.equal((await draaiProces(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"], { invoer: "één" })).stdout, "één");
    await assert.rejects(draaiProces(process.execPath, ["-e", "console.error('stuk');process.exit(3)"]), (e) => e.code === 3 && /stuk/.test(e.stderr));
    await assert.rejects(draaiProces("bestaat-niet-xyz", []));
  });

  test("slot: levende klus houdt zijn slot, ook als het na slaapstand oud lijkt", async (t) => {
    const pad = join(map(t), "klus.lock");
    const oud = () => utimesSync(pad, new Date(Date.now() - 18 * 3600e3), new Date(Date.now() - 18 * 3600e3));
    let gestopt = 0;
    const basis = { pad, log: () => {}, isLevend: () => true, opdracht: async () => "node klus.mjs", stop: async () => { gestopt++; }, bedenktijd: 400 };
    const a = maakSlot({ ...basis, pid: 11, tik: 100 }), b = maakSlot({ ...basis, pid: 22 });
    assert.equal(await a.pak(), true);
    assert.equal(await b.pak(), false);
    oud(); // laptop sliep; a wordt wakker en ververst
    assert.equal(await b.pak(), false);
    assert.equal(gestopt, 0);
    b.geef(); assert.ok(existsSync(pad), "niet het slot van een ander weghalen");
    a.geef(); assert.ok(!existsSync(pad));
  });

  test("slot: hangende klus wordt gestopt, dode klus opgeruimd, bode met rust gelaten", async (t) => {
    const pad = join(map(t), "klus.lock");
    const zet = (pid) => { writeFileSync(pad, String(pid)); utimesSync(pad, new Date(0), new Date(0)); };
    const gestopt = [];
    const maak = (extra) => maakSlot({ pad, log: () => {}, pid: 33, bedenktijd: 50, isLevend: () => true, stop: async (p) => gestopt.push(p), ...extra });
    for (const [wat, levend, verwacht, stops] of [["node klus.mjs", true, true, [44]], ["", false, true, []], ["node bode.mjs", true, false, []], ["excel.exe", true, true, []]]) {
      zet(44); gestopt.length = 0;
      const s = maak({ isLevend: () => levend, opdracht: async () => wat });
      assert.equal(await s.pak(), verwacht, wat); assert.deepEqual(gestopt, stops, wat);
      if (verwacht) assert.equal(readFileSync(pad, "utf8"), "33");
      s.geef(); rmSync(pad, { force: true });
    }
  });

  test("slot: van acht starters tegelijk wint er precies één", async (t) => {
    const m = map(t), pad = `${m}/klus.lock`;
    writeFileSync(pad, "999999"); // eigenaar bestaat niet meer
    writeFileSync(`${m}/s.mjs`, `import { maakSlot } from ${JSON.stringify(new URL("./slot.mjs", import.meta.url).href)}; const s = maakSlot({ pad: ${JSON.stringify(pad)}, log() {} }); await new Promise(r => setTimeout(r, Number(process.argv[2]) - Date.now())); const w = await s.pak(); console.log(w ? "win" : "nee"); setTimeout(() => process.exit(), 2500);`);
    const start = String(Date.now() + 3000);
    const uit = await Promise.all(Array.from({ length: 8 }, () => new Promise((ok) => { let d = ""; const p = spawn(process.execPath, [`${m}/s.mjs`, start]); p.stdout.on("data", (x) => (d += x)); p.on("close", () => ok(d.trim())); })));
    assert.equal(uit.filter((x) => x === "win").length, 1, uit.join());
  });

  test("rij: wachtende klus wordt overgeslagen, orde blijft", async () => {
    const gedaan = [];
    const rij = [["a", "wacht"], ["b", undefined], ["c", undefined]].map(([sleutel, r]) => ({ sleutel, doe: async () => { gedaan.push(sleutel); return r; } }));
    assert.equal((await doeEerste(async (over) => rij.find((k) => !over.has(k.sleutel)))).sleutel, "b");
    assert.deepEqual(gedaan, ["a", "b"]);
    assert.equal(await doeEerste(async (over) => (over.has("a") ? null : rij[0])), null);
  });

  test("storing telt niet als poging, echte fouten wel", () => {
    assert.ok(isStoring("fetch failed")); assert.ok(isStoring("getaddrinfo ENOTFOUND x")); assert.ok(!isStoring("De code klopt niet"));
    const s = { mislukt: {} };
    assert.equal(naFout(s, "k", true, 1000), "storing");
    assert.equal(s.mislukt.k, undefined);
    assert.equal(magNu(s, "k", 2000), false); assert.equal(magNu(s, "k", 1000 + 10 * 60000), true);
    assert.equal(naFout(s, "k", false), "opnieuw"); assert.equal(naFout(s, "k", false), "gestopt"); assert.equal(magNu(s, "k"), false);
    const eindeloos = {}; let r; for (let i = 0; i < 4; i++) r = naFout(eindeloos, "k", true);
    assert.equal(r, "opnieuw"); // na drie storingen toch meetellen
    assert.equal(naFout(eindeloos, "k", true), "gestopt"); // dus nooit meer dan vijf keer
  });

  test("limiet van Claude: alles wacht een uur, en het wordt één keer gemeld", () => {
    for (const x of ["You've hit your session limit · resets 3pm", "Claude usage limit reached", "You're out of extra usage"]) assert.ok(isLimiet(x), x);
    assert.ok(!isLimiet("FOUT: te veel stappen in de lus"));
    const s = {}; assert.equal(naLimiet(s, 1000), true); assert.equal(magNu(s, "x", 1000 + 59 * 60000), false); assert.equal(magNu(s, "x", 1000 + 60 * 60000), true); assert.equal(naLimiet(s, 4e6), false);
  });
});

// ---------- concept en recept ----------
const NUMMER = { id: "kerst", titel: "Kerst", bestand: "Kerst.wav" };
const CONCEPT = { titel: "Lantaarn", map: "12-lantaarn", soort: "verhaal", formaat: "staand", setting: "Een lantaarn in de sneeuw, rustig.", anders: "x", van: 51.1, tot: 71.4, waarom: "Rustig stuk.", fade_uit: 0.5, tijdlijn: [{ van: 0, tot: 5, beeld: "a" }, { van: 5, tot: null, beeld: "b" }],
  teksten: [{ tekst: "some lights\nwait for you", van: 0, tot: 3.8, plek: "boven" }, { tekst: "so come home", van: 3.8, tot: null, plek: "onder" }], eindkaart: "Kerst", eindkaart_s: 3, caption: "Hoi daar", youtube_titel: "Kerst", basis: "" };

test("aangepaste tekst van Blessing: teksten, tijden, eindkaart en stuk komen goed terug", () => {
  const tekst = leesbaar(CONCEPT, NUMMER), terug = leesAanpassing(tekst);
  assert.deepEqual(terug.teksten, CONCEPT.teksten); assert.equal(terug.eindkaart, "Kerst"); assert.deepEqual([terug.van, terug.tot], [51.1, 71.4]);
  const anders = leesAanpassing(tekst.replace("so come home", "please come home").replace(/Eindkaart.*/, "Eindkaart: geen").replace("0:51,1 tot 1:11,4", "0:00 tot 0:20"));
  assert.equal(anders.teksten[1].tekst, "please come home"); assert.equal(anders.eindkaart, ""); assert.deepEqual([anders.van, anders.tot], [0, 20]);
  assert.equal(leesAanpassing("Maak de tekst wat korter graag").teksten, null); // vrije tekst: dan leest Claude het zelf
});
test("concept controleren en momenten kiezen", () => {
  assert.deepEqual(controleerConcept(CONCEPT, "12"), []);
  for (const [velden, reden] of [[{ map: "../weg" }, /map/], [{ map: "13-x-y" }, /map/], [{ tot: 53 }, /8 tot 60/], [{ teksten: [] }, /geen tekst/], [{ soort: "reclame" }, /soort/], [{ teksten: [{ tekst: "a", van: 2 }] }, /op 0 beginnen/], [{ basis: "../x" }, /basis/]]) assert.match(controleerConcept({ ...CONCEPT, ...velden }, "12").join(), reden);
  const t = kiesTijden(maakRecept(CONCEPT, NUMMER), CONCEPT.tijdlijn);
  assert.equal(t[0], 0); assert.equal(t.at(-1), 20.2); assert.ok(t.length >= 6 && t.length <= 12); assert.deepEqual(t, t.toSorted((a, b) => a - b));
});
test("caption bewaren: vervangt alleen het eigen blok", (t) => {
  const m = map(t);
  zetCaption(m, "12", "Eerste $& tekst", "Titel"); zetCaption(m, "13", "Andere", ""); zetCaption(m, "12", "## Nieuw\nregel", "");
  assert.equal(readFileSync(join(m, "rapporten", "captions-studio.md"), "utf8"), "# Captions uit de studio\n\n## 12\n\n# Nieuw\nregel\n\n## 13\n\nAndere\n");
});

// ---------- van aanvraag tot video, met de echte klusjesman en de echte bode ----------
const HIER = fileURLToPath(new URL(".", import.meta.url));
let voorbeeld = null; // een heel klein filmpje, één keer gemaakt
const maakVoorbeeld = () => (voorbeeld ??= (async () => { const p = join(mkdtempSync(join(tmpdir(), "klus-test-")), "v.mp4"); await ffmpeg(["-f", "lavfi", "-i", "color=red:s=270x480:r=30:d=3", "-f", "lavfi", "-i", "sine=220:d=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", p]); return p; })());

async function studio(t) {
  const NEP_VIDEO = await maakVoorbeeld(), nep = await startNep(), m = map(t), project = join(m, "project"), schakel = join(m, "nep"), staat = join(m, "staat");
  t.after(() => nep.stop());
  for (const d of ["project/audio", "project/videos", "project/themes", "project/out", "nep", "staat"]) mkdirSync(join(m, d), { recursive: true });
  writeFileSync(join(project, "audio", "Kerst.wav"), "x"); writeFileSync(join(project, "audio", "nummers.json"), JSON.stringify({ nummers: [NUMMER], negeren: [] }));
  writeFileSync(join(project, "videos", "OVERZICHT.md"), "# Overzicht\n\n| nr | titel |\n|---|---|\n| 02 | Cozy |\n"); writeFileSync(join(project, ".gitignore"), "audio/*.wav\n*.mp4\nout/*\n!out/rapporten/\n!out/werkbestanden/\nout/werkbestanden/*\n!out/werkbestanden/studio/\n");
  writeFileSync(join(project, "eigen.txt"), "van Blessing");
  const g = (...a) => execFileSync("git", a, { cwd: project, encoding: "utf8", stdio: "pipe" }).trim();
  g("init", "-q", "-b", "main"); g("config", "user.email", "t@example.invalid"); g("config", "user.name", "t"); g("add", "."); g("commit", "-qm", "begin");
  writeFileSync(join(project, "eigen.txt"), "bezig met iets anders");
  writeFileSync(join(m, ".env"), `SUPABASE_URL=${nep.url}\nSUPABASE_GEHEIME_SLEUTEL=${SLEUTEL}\nVIDEOS_MAP=${join(project, "out")}\nPROJECT_MAP=${project}\n`);
  const env = { ...process.env, STUDIO_ENV: join(m, ".env"), STUDIO_STAATMAP: staat, STUDIO_CLAUDE: join(HIER, "test", "nep-claude.mjs"), STUDIO_PYTHON: join(HIER, "test", "nep-render.mjs"), STUDIO_ANDER_SLOT: "", NEP_CLAUDE: schakel, NEP_VIDEO };
  const draai = (naam) => new Promise((ok) => execFile(process.execPath, [join(HIER, naam)], { env, encoding: "utf8", timeout: 90000 }, (err, uit, fouten) => ok(uit + fouten)));
  const zet = (naam, aan = true) => (aan ? writeFileSync(join(schakel, naam), "") : rmSync(join(schakel, naam), { force: true }));
  const lees = (pad) => { try { return readFileSync(join(m, pad), "utf8"); } catch { return ""; } };
  const klusStaat = (f) => { const p = join(staat, "klus-staat.json"), x = JSON.parse(readFileSync(p, "utf8")); f(x); writeFileSync(p, JSON.stringify(x)); };
  return { nep, db: nep.db, m, project, g, zet, lees, klusStaat, klus: () => draai("klus.mjs"), bode: () => draai("bode.mjs"), recept: () => JSON.parse(readFileSync(join(project, "videos", "10-lantaarn", "video.json"), "utf8")) };
}

describe("van aanvraag tot video", { concurrency: 3 }, () => {
  test("het nummer van een verwijderde video wordt niet opnieuw gebruikt", async (t) => {
    const o = await studio(t);
    o.nep.voeg("verwijderd", { nr: "40", titel: "Weg" });
    o.nep.voeg("aanvragen", { onderwerp: "Een lantaarn", soort: "verhaal", nummer: "kerst", status: "ontvangen" });
    const uit = await o.klus();
    assert.equal(o.db.concepten[0]?.nr, "41", uit);
  });

  test("concept, afwijzen, aanpassen, video, en feedback op beeld, tekst en caption", async (t) => {
    const o = await studio(t), a = o.nep.voeg("aanvragen", { onderwerp: "Een lantaarn", soort: "verhaal", nummer: "kerst", toelichting: "Rustig graag", status: "ontvangen" });
    o.zet("eerst-fout"); // het eerste concept is te kort en de eerste shader stuk: allebei moet hij zelf herstellen
    let uit = await o.klus();
    assert.equal(a.status, "concept_klaar", uit);
    const [c1] = o.db.concepten; assert.deepEqual([c1.nr, c1.versie, c1.status, c1.soort, c1.nummer, c1.duur_s, c1.youtube_titel], ["10", 1, "wacht", "verhaal", "kerst", 12, "Kerst | visualizer"]);
    let opdracht = o.lees("nep/opdrachten.txt"); assert.match(opdracht, /Rustig graag/); assert.match(opdracht, /02 \| Cozy/); assert.match(opdracht, /# muziekkaart/); assert.match(opdracht, /--resume s1/);
    assert.match(opdracht, /--disallowedTools Bash PowerShell/); assert.doesNotMatch(opdracht, new RegExp(SLEUTEL));
    assert.doesNotMatch(o.lees("nep/render.txt"), /--/, "voor een concept wordt niet gerenderd");

    Object.assign(c1, { status: "afgewezen", reden: "Te donker idee" });
    uit = await o.klus(); const c2 = o.db.concepten[1];
    assert.deepEqual([c1.status, c2?.versie, c2?.nr, c2?.titel], ["vervangen", 2, "10", "Lantaarn twee"], uit); assert.match(o.lees("nep/opdrachten.txt"), /Te donker idee/);
    assert.match(await o.klus(), /^$/, "zonder akkoord gebeurt er niets");

    Object.assign(c2, { status: "goedgekeurd", aangepaste_tekst: c2.tekst.replace("come home", "come home soon") }); o.zet("verbeter");
    uit = await o.klus(); assert.equal(a.status, "gemaakt", uit); assert.equal(a.voortgang, null);
    const r = o.recept(); assert.deepEqual([r.teksten[0].tekst, r.teksten[1].tekst, r.teksten[1].van, r.nummer, r.poster_s], ["some lights\nwait for you", "come home soon", 4.2, "Kerst.wav", 2]);
    assert.equal(o.lees("project/themes/10-lantaarn/scene.frag"), "// hersteld\n// beter\n");
    assert.match(o.lees("project/videos/OVERZICHT.md"), /\| 10 \| Lantaarn twee \| Kerst 0:00-0:12 \|.*\| some lights wait for you \/ come home/);
    assert.equal(o.g("status", "--porcelain"), "M eigen.txt", "eigen werk van Blessing blijft buiten de commit"); assert.match(o.g("log", "-1", "--format=%s"), /feat: video 10 Lantaarn twee/);
    assert.ok(!existsSync(join(o.m, "staat", "klus.lock")));

    await o.bode(); const v = o.db.videos[0]; assert.deepEqual([v.nr, v.titel, v.versie, v.status, v.soort, v.nummer, v.caption, v.youtube_titel], ["10", "Lantaarn twee", 1, "wacht", "verhaal", "kerst", "Some lights wait.\n#christmas", "Kerst | visualizer"]);
    const fb = (tekst, over = "video") => o.nep.voeg("feedback", { video_nr: "10", versie: v.versie, over, tijdstip_s: over === "video" ? 1 : null, tekst });
    const f1 = fb("Mag het lichter?"), f2 = fb("Andere caption", "caption"); o.zet("verbeter", false);
    await o.bode(); assert.equal(f1.status, "ontvangen"); uit = await o.klus(); assert.deepEqual([f1.status, f2.status, f1.antwoord], ["klaar", "klaar", "Gedaan."], uit);
    await o.bode(); assert.deepEqual([v.versie, v.status, v.caption], [2, "aangepast", "Nieuwe caption"]);
    const stills = () => o.lees("nep/render.txt").split("--stills").length, voor = stills(), f3 = fb("De tekst: come on home"); await o.bode(); uit = await o.klus(); await o.bode();
    assert.deepEqual([f3.status, v.versie, o.recept().teksten[1].tekst], ["klaar", 3, "come on home"], uit); assert.equal(stills(), voor, "alleen tekst: geen nieuwe beelden nodig");
    assert.equal(o.g("status", "--porcelain"), "M eigen.txt");
    v.status = "online"; const f4 = fb("Toch anders"); await o.bode(); await o.klus(); assert.equal(f4.status, "niet_gedaan"); assert.match(f4.antwoord, /staat al online/); assert.equal(v.versie, 3);
  });

  test("gaat het twee keer mis, dan stopt hij; Probeer opnieuw begint weer", async (t) => {
    const o = await studio(t), a = o.nep.voeg("aanvragen", { onderwerp: "Een lantaarn", soort: "verhaal", status: "ontvangen" }); o.zet("stuk");
    await o.klus(); assert.equal(a.fout, null); assert.match(a.voortgang, /probeer het opnieuw/); await o.klus(); assert.match(a.fout, /Er ging iets mis/); assert.equal(a.status, "ontvangen");
    const n = o.lees("nep/opdrachten.txt").length; await o.klus(); assert.equal(o.lees("nep/opdrachten.txt").length, n, "gestopt is gestopt");
    o.zet("stuk", false); Object.assign(a, { fout: null, voortgang: null }); const uit = await o.klus(); assert.equal(a.status, "concept_klaar", uit);
  });

  test("limiet bereikt: telt niet als fout, wacht een uur en gaat dan verder", async (t) => {
    const o = await studio(t), a = o.nep.voeg("aanvragen", { onderwerp: "Een lantaarn", soort: "verhaal", status: "ontvangen" }); o.zet("limiet");
    await o.klus(); assert.match(a.voortgang, /pauze/); const n = o.lees("nep/opdrachten.txt").length; await o.klus(); assert.equal(o.lees("nep/opdrachten.txt").length, n);
    o.zet("limiet", false); o.klusStaat((s) => { assert.deepEqual(s.mislukt, {}); s.limiet.laatst -= 3600e3; }); const uit = await o.klus(); assert.equal(a.status, "concept_klaar", uit);
  });

  test("render mislukt bij feedback: scène en video blijven de oude, en na twee keer uitleg", async (t) => {
    const o = await studio(t), a = o.nep.voeg("aanvragen", { onderwerp: "Een lantaarn", soort: "verhaal", status: "ontvangen" }); await o.klus(); o.db.concepten[0].status = "goedgekeurd"; await o.klus(); await o.bode(); assert.equal(a.status, "gemaakt");
    const shader = o.lees("project/themes/10-lantaarn/scene.frag"), f = o.nep.voeg("feedback", { video_nr: "10", versie: 1, over: "video", tijdstip_s: 1, tekst: "lichter", status: "ontvangen" }); o.zet("render-stuk");
    await o.klus(); assert.equal(f.status, "ontvangen"); assert.equal(o.lees("project/themes/10-lantaarn/scene.frag"), shader);
    await o.klus(); assert.equal(f.status, "niet_gedaan"); assert.match(f.antwoord, /lukte niet automatisch/); assert.equal(o.lees("project/themes/10-lantaarn/scene.frag"), shader); assert.equal(o.g("status", "--porcelain"), "M eigen.txt");
    await o.bode(); assert.equal(o.db.videos[0].versie, 1);
  });
});
