// node --test bode/weten.test.mjs   (tijdelijke mappen; geen internet)
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bouwPrompt, conceptPrompt, feedbackPrompt } from "./prompts.mjs";
import { fase, faseTekst, leesOver, leesWerkwijze, onthoud, overNummer, vergeet, watWeten, zetOver } from "./weten.mjs";

const DAG = "2026-12-22";
function project(t) {
  const m = mkdtempSync(join(tmpdir(), "weten-test-")), lijst = { uitleg: "blijft staan", nummers: [{ id: "kerst", titel: "Kerst", bestand: "Kerst.wav", uit: "2026-12-18", eigen: "blijft staan" }, { id: "nieuw", titel: "Nieuw", bestand: "Nieuw.wav" }], negeren: [] };
  t.after(() => rmSync(m, { recursive: true, force: true }));
  mkdirSync(join(m, "audio"));
  for (const n of ["Kerst.wav", "Nieuw.wav", "Los liedje.wav"]) writeFileSync(join(m, "audio", n), "x");
  writeFileSync(join(m, "audio", "nummers.json"), JSON.stringify(lijst));
  return { m, json: () => JSON.parse(readFileSync(join(m, "audio", "nummers.json"), "utf8")), md: (id) => readFileSync(join(m, id ? `nummers/${id}.md` : "WERKWIJZE.md"), "utf8") };
}
const uitleg = (deel) => (err) => err.uitleg === true && deel.test(err.message);

test("uit, komt nog of onbekend: op de dag zelf is het uit", () => {
  const n = { uit: "2026-12-18" };
  assert.deepEqual(["2026-12-17", "2026-12-18", "2026-12-19"].map((d) => fase(n, d)), ["komt", "uit", "uit"]);
  assert.equal(fase({}), "onbekend");
  assert.equal(faseTekst(n, "2026-12-01"), "komt uit op 18 december 2026"); assert.equal(faseTekst(n, "2027-01-01"), "uit sinds 18 december 2026");
});

test("releasedatum en verhaal: vastleggen, veranderen, wissen, en onzin weigeren", (t) => {
  const p = project(t);
  assert.match(zetOver(p.m, "nieuw", { uit: "2027-02-14", verhaal: "Een lied   over\nthuiskomen." }), /Nieuw, komt uit op 14 februari 2027\. Waar het over gaat: Een lied over thuiskomen\./);
  assert.equal(p.json().nummers[1].uit, "2027-02-14"); assert.equal(p.md("nieuw"), "# Nieuw\n\n## Waar het over gaat\n\nEen lied over thuiskomen.\n");
  mkdirSync(join(p.m, "nummers"), { recursive: true });
  writeFileSync(join(p.m, "nummers", "kerst.md"), "# Kerst\n\n## Waar het over gaat\n\nOud verhaal\nover twee regels.\n\n## Gegevens\n\n| Soort | Piano |\n\n## Onthouden\n\n- Eerste\n");
  zetOver(p.m, "kerst", { verhaal: "Nieuw verhaal met $& erin" });
  assert.equal(p.md("kerst"), "# Kerst\n\n## Waar het over gaat\n\nNieuw verhaal met $& erin\n\n## Gegevens\n\n| Soort | Piano |\n\n## Onthouden\n\n- Eerste\n");
  zetOver(p.m, "nieuw", { uit: "onbekend" }); assert.ok(!("uit" in p.json().nummers[1]));
  assert.equal(p.json().uitleg, "blijft staan"); assert.equal(p.json().nummers[0].eigen, "blijft staan"); assert.equal(p.json().nummers[0].uit, "2026-12-18");
  const voor = JSON.stringify(p.json());
  for (const uit of ["2027-02-30", "14-02-2027", "morgen", "2027-13-01"]) assert.throws(() => zetOver(p.m, "nieuw", { uit, verhaal: "Dit mag niet half bewaard worden." }), uitleg(/JJJJ-MM-DD/));
  assert.throws(() => zetOver(p.m, "nieuw", {}), uitleg(/minstens één/)); assert.throws(() => zetOver(p.m, "fout", { uit: "onbekend" }), uitleg(/ken geen nummer "fout".*kerst \(Kerst\)/)); assert.throws(() => zetOver(p.m, "", { uit: "onbekend" }), uitleg(/ken geen nummer/));
  assert.throws(() => leesOver({ verhaal: "x".repeat(1501) }), uitleg(/1500/));
  assert.equal(JSON.stringify(p.json()), voor); assert.match(p.md("nieuw"), /thuiskomen/);
  zetOver(p.m, "los-liedje", { uit: "2026-01-01" }); // een los bestand in audio/ komt dan vast in de lijst
  assert.deepEqual(p.json().nummers.at(-1), { id: "los-liedje", titel: "Los liedje", bestand: "Los liedje.wav", eindkaart: "Los liedje", uit: "2026-01-01" });
});

test("onthouden en vergeten: per nummer en voor elke video, zonder iets anders kwijt te raken", (t) => {
  const p = project(t);
  assert.equal(onthoud(p.m, "Intro heel laten", "kerst", DAG), 'Onthouden bij "Kerst": Intro heel laten'); assert.equal(p.md("kerst"), `# Kerst\n\n## Onthouden\n\n- ${DAG}: Intro heel laten\n`);
  assert.match(onthoud(p.m, "intro HEEL laten", "kerst"), /stond er al/);
  writeFileSync(join(p.m, "WERKWIJZE.md"), "# Werkwijze\r\n\r\nUitleg.\r\n\r\n## Onthouden\r\n\r\nZelf getypt:\r\n- Eerste regel\r\n  loopt door\r\n- Tweede\r\n\r\n## Los stuk erna\r\n\r\nBlijft staan.\r\n");
  onthoud(p.m, "  Geen\n  tekst onderin ", "", DAG);
  assert.equal(p.md(), `# Werkwijze\n\nUitleg.\n\n## Onthouden\n\nZelf getypt:\n\n- Eerste regel loopt door\n- Tweede\n- ${DAG}: Geen tekst onderin\n\n## Los stuk erna\n\nBlijft staan.\n`);
  assert.match(watWeten(p.m), /Kerst \(kerst\): uit sinds 18 december 2026\. Alles over dit nummer: --weet kerst\nNieuw \(nieuw\): releasedatum niet bekend/); assert.match(watWeten(p.m), /\n1\. Eerste regel loopt door\n2\. Tweede\n3\. /);
  assert.match(watWeten(p.m, "kerst"), /^Kerst \(kerst\): uit sinds[^]*\n1\. 2026-12-22: Intro heel laten$/); assert.match(watWeten(p.m, "nieuw"), /nog niets over dit nummer/);
  assert.equal(vergeet(p.m, "2"), "Weggehaald voor elke video: Tweede"); assert.match(p.md(), /- Eerste regel loopt door\n- 2026-12-22: Geen tekst onderin\n\n## Los stuk erna\n\nBlijft staan\.\n$/);
  for (const nr of ["0", "9", "-1", "abc", ""]) assert.throws(() => vergeet(p.m, nr), uitleg(/regel van 1 tot 2/));
  vergeet(p.m, 1, "kerst"); assert.equal(p.md("kerst"), "# Kerst\n"); assert.throws(() => vergeet(p.m, 1, "kerst"), uitleg(/niets in de lijst/));
  for (const tekst of ["", "ab", "x".repeat(601)]) assert.throws(() => onthoud(p.m, tekst), uitleg(/3 tot 600/));
  assert.throws(() => onthoud(p.m, "Iets nieuws", "../../fout"), uitleg(/ken geen nummer/));
  for (let i = 0; i < 40; i++) onthoud(p.m, `Regel ${i}`, "nieuw"); assert.throws(() => onthoud(p.m, "Eén te veel", "nieuw"), uitleg(/al 40 dingen/));
  assert.ok(!existsSync(join(p.m, "WERKWIJZE.md.deel")));
});

test("Claude krijgt de werkwijze, het nummer en de juiste regel over de release", (t) => {
  const p = project(t); onthoud(p.m, "Altijd een lichtje", "", DAG); onthoud(p.m, "Alleen silhouetten", "kerst", DAG);
  const n = (uit) => ({ id: "kerst", titel: "Kerst", bestand: "Kerst.wav", eindkaart: 'KERST\n"Naam"', uit });
  const concept = (uit, dag) => conceptPrompt({ aanvraag: { onderwerp: "x", soort: "sfeer" }, nr: "11", nummer: n(uit), over: overNummer(p.m, n(uit), dag), muziek: "", overzicht: "", werkwijze: leesWerkwijze(p.m), plaatjes: [], vandaag: DAG, dag });
  const uit = concept("2026-12-18", DAG); assert.match(uit, /Het nummer is UIT.*"Kerst" is out now/); assert.match(uit, /Altijd een lichtje/); assert.match(uit, /Alleen silhouetten/); assert.match(uit, /"eindkaart": "KERST\\n\\"Naam\\"",/);
  assert.match(concept("2027-01-10", DAG), /NOG NIET uit/); assert.match(concept("2027-01-10", "2027-01-10"), /Het nummer is UIT/); assert.match(concept(undefined, DAG), /geen releasedatum bekend/);
  const rest = { map: "11-x", nummer: n("2026-12-18"), over: overNummer(p.m, n("2026-12-18"), DAG), werkwijze: leesWerkwijze(p.m), dag: DAG };
  const bouw = bouwPrompt({ ...rest, concept: { van: 0, tot: 12 }, plaatjes: [], fps: 30 }); assert.match(bouw, /Altijd een lichtje/); assert.match(bouw, /Alleen silhouetten/);
  const fb = feedbackPrompt({ ...rest, video: { nr: "11", titel: "x" }, lijst: [{ id: 1, over: "caption", tekst: "Zeg dat het uit is" }], eerder: [], beelden: [], recept: { nummer: "Kerst.wav" } }); assert.match(fb, /Het nummer is UIT/); assert.match(fb, /Altijd een lichtje/);
  const oud = feedbackPrompt({ ...rest, map: null, nummer: null, over: null, video: { nr: "02", titel: "x" }, lijst: [{ id: 1, over: "caption", tekst: "x" }], eerder: [], beelden: [], recept: null }); assert.doesNotMatch(oud, /undefined|null\n/);
  for (const tekst of [uit, bouw, fb]) assert.doesNotMatch(tekst, /undefined|\[object/);
});
