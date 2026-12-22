// node --test bode/backup.test.mjs   (gebruikt alleen tijdelijke mappen, geen internet)
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { maakBackup } from "./backup.mjs";

const IGNORE = "audio/*\n!audio/nummers.json\n*.mp4\n.env\nout/*\n!out/rapporten/\n";

function opzet(t) {
  const basis = mkdtempSync(join(tmpdir(), "backup-test-"));
  t.after(() => rmSync(basis, { recursive: true, force: true }));
  const project = join(basis, "project"), ver = join(basis, "ver.git"), map = join(basis, "bode");
  for (const m of [map, join(project, "out/rapporten"), join(project, "out/videos"), join(project, "audio"), join(project, "themes/x")]) mkdirSync(m, { recursive: true });
  const g = (...a) => execFileSync("git", a, { cwd: project, encoding: "utf8", stdio: "pipe" }).trim();
  execFileSync("git", ["init", "-q", "--bare", ver]);
  g("init", "-q", "-b", "main"); g("config", "user.email", "test@example.invalid"); g("config", "user.name", "test");
  writeFileSync(join(project, ".gitignore"), IGNORE);
  writeFileSync(join(project, "themes/x/theme.py"), "a");
  writeFileSync(join(project, "themes/x/oud.frag"), "a");
  g("add", "."); g("commit", "-qm", "begin"); g("remote", "add", "origin", ver);
  const meldingen = [], klok = { nu: Date.parse("2026-12-22T10:00:00Z") };
  let online = true;
  const ronde = maakBackup({ project, map, log: () => {}, nu: () => klok.nu, meld: async (m) => { if (!online) throw new Error("offline"); meldingen.push(m); return true; } });
  return { project, ver, map, g, meldingen, klok, ronde, zetOnline: (v) => { online = v; },
    gelijk: () => g("rev-parse", "main") === g("ls-remote", "origin", "refs/heads/main").split("\t")[0] };
}

// Elke test heeft een eigen tijdelijke map, dus ze kunnen tegelijk.
describe("back-up", { concurrency: true }, () => {

test("neemt nieuw, veranderd en verwijderd werk mee, maar geen audio, video, sleutels of grote bestanden", async (t) => {
  const o = opzet(t);
  for (const [naam, inhoud] of [["out/rapporten/captions.md", "x"], ["themes/x/theme.py", "nieuw"], ["themes/x/sneeuw 🎄.frag", "x"], ["audio/nummers.json", "{}"], ["audio/lied.wav", "x"], ["out/videos/a.mp4", "x"], [".env", "GEHEIM=1"], ["themes/x/groot.bin", Buffer.alloc(21 * 1024 * 1024)]]) writeFileSync(join(o.project, naam), inhoud);
  rmSync(join(o.project, "themes/x/oud.frag"));
  assert.equal(await o.ronde(), "gelukt");
  assert.ok(o.gelijk());
  const inGit = o.g("-c", "core.quotepath=false", "ls-files").split("\n").sort();
  assert.deepEqual(inGit, [".gitignore", "audio/nummers.json", "out/rapporten/captions.md", "themes/x/sneeuw 🎄.frag", "themes/x/theme.py"]);
  assert.equal(o.g("show", "HEAD:themes/x/theme.py"), "nieuw");
  assert.ok(!existsSync(join(o.map, "klus.lock")));
  assert.equal(await o.ronde(), "al gedaan");
});

test("pusht ook commits van de klusjesman als er verder niets nieuw is", async (t) => {
  const o = opzet(t);
  await o.ronde();
  o.g("commit", "-q", "--allow-empty", "-m", "feat: video");
  o.klok.nu += 24 * 3600e3;
  assert.equal(await o.ronde(), "gelukt");
  assert.ok(o.gelijk());
});

test("zonder repo op GitHub: doet niets en meldt niets", async (t) => {
  const o = opzet(t);
  o.g("remote", "remove", "origin");
  writeFileSync(join(o.project, "themes/x/theme.py"), "nieuw");
  assert.equal(await o.ronde(), "nog geen repo");
  assert.match(o.g("status", "--porcelain"), /theme\.py/);
  assert.equal(o.meldingen.length, 0);
});

test("wacht als er een klus draait en laat dat slot staan", async (t) => {
  const o = opzet(t);
  writeFileSync(join(o.map, "klus.lock"), "123");
  assert.equal(await o.ronde(), "slot bezet");
  assert.ok(existsSync(join(o.map, "klus.lock")));
});

test("mislukt: elk uur opnieuw, één melding per dag, ook na internetuitval", async (t) => {
  const o = opzet(t);
  o.g("remote", "set-url", "origin", join(o.map, "bestaat-niet"));
  o.zetOnline(false);
  assert.equal(await o.ronde(), "mislukt");
  assert.equal(o.meldingen.length, 0);
  o.zetOnline(true); o.klok.nu += 60e3;
  assert.equal(await o.ronde(), "wacht");
  assert.equal(o.meldingen.length, 1);
  o.klok.nu += 3600e3;
  assert.equal(await o.ronde(), "mislukt");
  assert.equal(o.meldingen.length, 1);
  o.g("remote", "set-url", "origin", o.ver); o.klok.nu += 3600e3;
  assert.equal(await o.ronde(), "gelukt");
  assert.ok(o.gelijk());
});

});
