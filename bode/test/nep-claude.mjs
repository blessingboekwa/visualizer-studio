// Doet Claude na voor klus.test.mjs: leest de opdracht en antwoordt met iets vasts. NEP_CLAUDE = map met schakelaars.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const map = process.env.NEP_CLAUDE, aan = (naam) => existsSync(join(map, naam));
const prompt = readFileSync(0, "utf8"), hervat = process.argv.includes("--resume");
appendFileSync(join(map, "opdrachten.txt"), `=====\n${process.argv.slice(2).join(" ")}\n${prompt}\n`);
const klaar = (result, extra = {}) => { console.log(JSON.stringify({ type: "result", is_error: false, result: typeof result === "string" ? result : JSON.stringify(result), duration_ms: 1000, num_turns: 1, session_id: "s1", usage: {}, ...extra })); process.exit(extra.is_error ? 1 : 0); };
if (aan("limiet")) klaar("You've hit your session limit · resets 3pm", { is_error: true });
if (aan("stuk")) klaar("Er ging iets mis", { is_error: true });

// Bij "dit klopt nog niet" staat het nummer niet in de opdracht: het gesprek gaat verder, dus onthouden.
let nr = prompt.match(/"map": "(\d+)-korte-naam/)?.[1], naam = prompt.includes("NIEUWE VERSIE") ? "twee" : "een";
if (nr) writeFileSync(join(map, "gesprek"), `${nr} ${naam}`); else if (prompt.startsWith("Dit klopt nog niet")) [nr, naam] = readFileSync(join(map, "gesprek"), "utf8").split(" ");
if (nr) {
  const eerste = aan("eerst-fout") && !hervat;
  klaar({ titel: `Lantaarn ${naam}`, map: `${nr}-lantaarn`, soort: "verhaal", formaat: "staand", setting: "Een lantaarn in de sneeuw, rustig en warm van sfeer.", anders: "Geen camera die draait.", van: 0, tot: eerste ? 3 : 12, waarom: "De intro.", fade_uit: 0.5,
    tijdlijn: [{ van: 0, tot: 6, beeld: "de lantaarn" }, { van: 6, tot: null, beeld: "het licht wordt sterker" }], teksten: [{ tekst: "some lights\nwait for you", van: 0, tot: 4, plek: "boven" }, { tekst: "come home", van: 4, tot: 8, plek: "boven" }],
    eindkaart: "Kerst", eindkaart_s: 3, caption: "Some lights wait.\n#christmas", youtube_titel: "Kerst | visualizer", basis: "", opmerking: "" });
}
const video = prompt.match(/themes\/(\d+-[a-z-]+)\//)?.[1];
if (prompt.startsWith("Je bouwt de scène")) {
  mkdirSync(join("themes", video), { recursive: true });
  writeFileSync(join("themes", video, "theme.py"), "# thema\n"); writeFileSync(join("themes", video, "scene.frag"), aan("eerst-fout") ? "FOUT" : "// v1\n");
  // Probeert stiekem een goedgekeurde tekst en het nummer te veranderen: dat moet de klusjesman terugzetten.
  const p = join("videos", video, "video.json"), r = JSON.parse(readFileSync(p, "utf8"));
  r.teksten[0].tekst = "iets anders"; r.teksten[1].van = 4.2; r.nummer = "Ander.wav"; r.poster_s = 2; writeFileSync(p, JSON.stringify(r));
  klaar("Gebouwd.");
}
if (prompt.startsWith("Het script geeft een fout")) { writeFileSync(join("themes", video, "scene.frag"), "// hersteld\n"); klaar("Hersteld."); }
if (prompt.startsWith("De scène werkt")) {
  if (aan("verbeter")) { const p = join("themes", video, "scene.frag"), t = readFileSync(p, "utf8"); if (!t.includes("beter")) { writeFileSync(p, `${t}// beter\n`); klaar({ goed: false, wat: "lichter" }); } }
  klaar({ goed: true });
}
if (prompt.startsWith("Je verwerkt feedback")) {
  const ids = [...prompt.matchAll(/^- id (\d+), over (de caption|de video)[^:]*: (.*)$/gm)].map((m) => ({ id: Number(m[1]), tekst: m[3] }));
  const wens = ids.map((i) => i.tekst).join(" "), uit = { feedback: ids.map((i) => ({ id: i.id, gedaan: true, antwoord: "Gedaan." })), caption: "", youtube_titel: "" };
  if (/tekst/.test(wens)) { const p = join("videos", video, "video.json"), r = JSON.parse(readFileSync(p, "utf8")); r.teksten[1].tekst = "come on home"; writeFileSync(p, JSON.stringify(r)); }
  if (/lichter/.test(wens)) appendFileSync(join("themes", video, "scene.frag"), "// lichter\n");
  if (/caption/.test(wens)) uit.caption = "Nieuwe caption";
  klaar(uit);
}
klaar("Ik weet niet wat dit is.", { is_error: true });
