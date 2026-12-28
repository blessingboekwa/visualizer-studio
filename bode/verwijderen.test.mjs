// node --test bode/verwijderen.test.mjs   (echte bode, nagemaakte database, tijdelijke mappen; geen internet)
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SLEUTEL, startNep } from "./test/nep-supabase.mjs";

const BODE = fileURLToPath(new URL("./bode.mjs", import.meta.url));

test("verwijderde video: bestanden weg, komt niet terug, andere video's blijven", async (t) => {
  const nep = await startNep(), m = mkdtempSync(join(tmpdir(), "bode-weg-")), project = join(m, "project"), out = join(project, "out");
  t.after(() => { nep.stop(); rmSync(m, { recursive: true, force: true, maxRetries: 5 }); });
  for (const d of ["audio", "videos", "themes", "out/videos", "out/rapporten", "out/stills/12"]) mkdirSync(join(project, d), { recursive: true });
  mkdirSync(join(m, "staat"));
  writeFileSync(join(m, ".env"), `SUPABASE_URL=${nep.url}\nSUPABASE_GEHEIME_SLEUTEL=${SLEUTEL}\nVIDEOS_MAP=${out}\nPROJECT_MAP=${project}\n`);
  const env = { ...process.env, STUDIO_ENV: join(m, ".env"), STUDIO_STAATMAP: join(m, "staat") };
  const bode = () => new Promise((ok) => execFile(process.execPath, [BODE], { env, encoding: "utf8", timeout: 60000 }, (err, uit, fouten) => ok(uit + fouten)));
  const bestand = (naam) => { const p = join(out, "videos", naam); writeFileSync(p, "nep"); const toen = new Date(Date.now() - 3600e3); utimesSync(p, toen, toen); return p; };
  const weg = bestand("12 - Lantaarn.mp4"), blijft = bestand("13 - Trein.mp4");
  writeFileSync(join(out, "stills", "12", "poster.jpg"), "nep");
  const zetBak = (pad) => nep.bakken.videos.set(pad, { inhoud: Buffer.from("x"), type: "video/mp4", gemaakt: new Date().toISOString() });
  zetBak("12/v1.mp4"); zetBak("12/v1.jpg"); zetBak("13/v1.mp4");
  nep.voeg("verwijderd", { nr: "12", titel: "Lantaarn" });

  // Tijdens een klus blijft alles nog staan.
  writeFileSync(join(m, "staat", "klus.lock"), "1");
  await bode();
  assert.ok(existsSync(weg)); assert.equal(nep.db.verwijderd[0].klaar, null);
  rmSync(join(m, "staat", "klus.lock"));

  let uit = await bode();
  assert.match(uit, /Video 12 \(Lantaarn\) verwijderd/);
  assert.ok(!existsSync(weg), "mp4 weg"); assert.ok(!existsSync(join(out, "stills", "12")), "stills weg"); assert.ok(existsSync(blijft));
  assert.deepEqual([...nep.bakken.videos.keys()], ["13/v1.mp4"]);
  assert.ok(nep.db.verwijderd[0].klaar);

  // Opnieuw gerenderd met hetzelfde nummer: niet terug in de studio en niet nog eens gewist.
  const nieuw = bestand("12 - Lantaarn.mp4");
  uit = await bode();
  assert.ok(existsSync(nieuw)); assert.ok(!nep.db.videos.some((v) => v.nr === "12"));
});
