// Doet tools/studio_render.py en studio_muziek.py na: zelfde vlaggen en uitvoer, zonder videokaart.
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
const [script, recept, ...vlaggen] = process.argv.slice(2), map = process.env.NEP_CLAUDE;
if (script.endsWith("studio_muziek.py")) { console.log("# muziekkaart"); process.exit(0); }
const fout = (t) => { console.log(`FOUT: ${t}`); process.exit(2); };
const r = JSON.parse(readFileSync(recept, "utf8")), naam = basename(dirname(recept)), thema = join("themes", naam, "scene.frag"), uit = process.env.STUDIO_UIT;
appendFileSync(join(map, "render.txt"), `${naam} ${vlaggen.filter((v) => v.startsWith("--")).join(" ")}\n`);
if (!existsSync(join("audio", r.nummer))) fout(`nummer '${r.nummer}' staat niet in audio/`);
if (vlaggen.length && readFileSync(thema, "utf8") === "FOUT") fout("shader compileert niet: regel 3");
const na = (v) => vlaggen[vlaggen.indexOf(v) + 1];
if (vlaggen.includes("--stills")) {
  const m = na("--uit"); mkdirSync(m, { recursive: true });
  const beelden = na("--stills").split(",").map((s) => { const p = join(m, `beeld-${s}s.jpg`); writeFileSync(p, "x"); return p; });
  writeFileSync(join(m, "overzicht.jpg"), "x");
  console.log(`RESULTAAT ${JSON.stringify({ overzicht: join(m, "overzicht.jpg"), beelden, s_per_beeld: 0.05, minuten: 0.3 })}`);
} else if (vlaggen.includes("--video")) {
  if (existsSync(join(map, "render-stuk"))) { console.error("GPU weg"); process.exit(1); }
  console.log("VOORTGANG 50");
  mkdirSync(join(uit, "videos"), { recursive: true });
  const doel = join(uit, "videos", `${naam.slice(0, 2)} - ${r.titel}.mp4`), inhoud = readFileSync(thema, "utf8") + JSON.stringify(r);
  copyFileSync(process.env.NEP_VIDEO, doel); appendFileSync(doel, inhoud); // achter een mp4 mag tekst staan: zo is elke versie anders
  utimesSync(doel, new Date(), new Date(Date.now() - 60000)); // de bode wacht 20 seconden met een vers bestand; de test niet
  console.log(`RESULTAAT ${JSON.stringify({ bestand: doel, modus: "volledig", render_s: 1, duur_s: 3, mb: 1 })}`);
} else console.log("RESULTAAT {}");
