// Dagelijkse back-up van het visualizer-project naar de privé-repo op GitHub: thema's, recepten, captions,
// rapporten en concepten. Wat in .gitignore staat (audio, video's, sleutels) en alles boven 20 MB gaat niet mee.
// Nooit met --force. Is er nog geen repo op GitHub gekoppeld, dan doet dit niets.
import { execFile } from "node:child_process";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const UUR = 60 * 60 * 1000;
const TE_GROOT = 20 * 1024 * 1024;
const dagVan = (ms) => new Date(ms).toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
const GIT_VAST = "C:\\Program Files\\Git\\cmd\\git.exe";

export function maakBackup({ project, map, lock = join(map, "klus.lock"), log, meld, git = existsSync(GIT_VAST) ? GIT_VAST : "git", nu = Date.now }) {
  const STAAT = join(map, "backup-staat.json");
  let bezig = false;

  const lees = () => { try { return JSON.parse(readFileSync(STAAT, "utf8")); } catch { return {}; } };
  const bewaar = (staat) => writeFileSync(STAAT, JSON.stringify(staat, null, 2));

  function draai(args, minuten = 1, invoer = "") {
    // Zonder vraag om in te loggen: niemand ziet dat venster, dus liever een fout.
    const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" };
    return new Promise((ok, fout) => {
      const p = execFile(git, args, { cwd: project, env, windowsHide: true, timeout: minuten * 60000, encoding: "utf8", maxBuffer: 32e6 }, (err, uit, fouten) => {
        if (err) return fout(new Error(`git ${args[0]}: ${(fouten || err.message).trim().slice(-300)}`));
        ok(uit);
      });
      p.stdin.on("error", () => { /* git was al klaar */ });
      p.stdin.end(invoer);
    });
  }

  async function maak() {
    const branch = (await draai(["rev-parse", "--abbrev-ref", "HEAD"])).trim();
    if (branch !== "main") throw new Error(`Het visualizer-project staat op "${branch}" in plaats van main.`);
    // Alles wat nieuw of veranderd is; .gitignore bepaalt wat meedoet. Met -z zijn ook emoji in namen geen probleem.
    const nieuw = (await draai(["ls-files", "-z", "--others", "--modified", "--deleted", "--exclude-standard"])).split("\0").filter(Boolean);
    const paden = [...new Set(nieuw)].filter((p) => (statSync(join(project, p), { throwIfNoEntry: false })?.size || 0) <= TE_GROOT);
    if (paden.length) {
      const lijst = paden.join("\0");
      await draai(["add", "--all", "--pathspec-from-file=-", "--pathspec-file-nul"], 2, lijst);
      if ((await draai(["diff", "--cached", "--name-only"])).trim()) await draai(["commit", "-q", "-m", "chore: dagelijkse back-up", "--pathspec-from-file=-", "--pathspec-file-nul"], 2, lijst);
    }
    // Ook pushen als er niets vast te leggen was: de klusjesman pusht zelf niet.
    await draai(["push", "-q", "origin", "main"], 5);
    return (await draai(["rev-parse", "--short", "HEAD"])).trim();
  }

  // Elke minuut aanroepen; doet hooguit één gelukte back-up per dag. Gooit nooit een fout.
  return async function backupRonde() {
    if (bezig) return "bezig";
    const staat = lees();
    const vandaag = dagVan(nu());
    if (staat.gelukt && dagVan(staat.gelukt) === vandaag) return "al gedaan";

    let uitkomst = "wacht";
    if (nu() - (staat.poging || 0) >= UUR) {
      if (!(await draai(["remote"]).catch(() => "")).split(/\s+/).includes("origin")) return "nog geen repo";
      // Slot pakken, zodat er geen klus start tijdens de back-up. Bezet: volgende minuut opnieuw.
      try {
        writeFileSync(lock, String(process.pid), { flag: "wx" });
      } catch (err) {
        if (err.code !== "EEXIST") log(`Back-up: ${err.message}`);
        return "slot bezet";
      }
      bezig = true;
      try {
        const versie = await maak();
        bewaar({ gelukt: nu() });
        log(`Back-up van het visualizer-project staat op GitHub (${versie}).`);
        return "gelukt";
      } catch (err) {
        staat.poging = nu();
        staat.fout = err.message;
        bewaar(staat);
        log(`Back-up mislukt: ${err.message}`);
        uitkomst = "mislukt";
      } finally {
        rmSync(lock, { force: true });
        bezig = false;
      }
    }
    // Hooguit één melding per dag, en pas afvinken als hij echt is aangekomen.
    if (staat.fout && staat.gemeld !== vandaag) {
      bezig = true;
      try {
        if (await meld({ titel: "Back-up van je visualizers lukte niet", tekst: "Ik probeer het elk uur opnieuw. Blijft dit komen? Vraag Claude Code om te kijken." })) {
          staat.gemeld = vandaag;
          bewaar(staat);
        }
      } catch { /* geen internet: volgende minuut opnieuw */ } finally { bezig = false; }
    }
    return uitkomst;
  };
}
