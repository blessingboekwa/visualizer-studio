// Claude Code starten zonder venster, voor de klusjesman (klus.mjs) en de avondanalyse (leren.mjs).
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { draaiProces } from "./processen.mjs";
import { isLimiet } from "./rij.mjs";

// Vast pad: de Taakplanner kent ~/.local/bin niet altijd. STUDIO_CLAUDE (een .mjs-bestand) is voor tests.
const CLAUDE = process.env.STUDIO_CLAUDE ? [process.execPath, process.env.STUDIO_CLAUDE] : [[join(homedir(), ".local", "bin", "claude.exe")].find(existsSync) || "claude"];

export function maakClaude({ project, log }) {
  // ---------- Claude Code zonder venster ----------
  // Standaard alleen lezen en zoeken in het visualizer-project. `schrijven` = de paden die hij wel mag veranderen.
  // Met `sessie` gaat hij verder in hetzelfde gesprek. Geeft { tekst, sessie }.
  return async function claude(prompt, { schrijven = [], minuten = 25, sessie = null, model = null } = {}) {
    // model: alleen als expliciet meegegeven; anders de Pro-standaard (Opus). Controle- en herstel-rondes
    // gebruiken Sonnet: zelfde controles, veel lichter voor je Pro-limiet. De eerste (bouw/verwerk) ronde
    // blijft op de standaard, want daarin zit het echte creatieve werk.
    const args = [...CLAUDE.slice(1), "-p", "--output-format", "json", "--strict-mcp-config", "--disable-slash-commands", "--permission-mode", "default",
      ...(model ? ["--model", model] : []),
      ...(sessie ? ["--resume", sessie] : []),
      "--tools", schrijven.length ? "Read,Glob,Grep,Edit,Write" : "Read,Glob,Grep",
      "--allowedTools", "Read(./**)", ...schrijven,
      "--disallowedTools", "Bash", "PowerShell", "NotebookEdit", "WebFetch", "WebSearch", "Agent", "Read(./.env)", "Read(./.env.*)", "Read(./**/.env)"];
    let uit;
    try {
      uit = (await draaiProces(CLAUDE[0], args, { cwd: project, minuten, invoer: prompt })).stdout;
    } catch (err) {
      if (err.verlopen) throw new Error(`Claude deed er langer dan ${minuten} minuten over.`);
      let tekst = err.stderr || err.stdout || "";
      try { tekst = JSON.parse(err.stdout).result || tekst; } catch { /* dan de ruwe tekst */ }
      throw Object.assign(new Error(`Claude stopte: ${err.message} ${tekst.slice(-300)}`), { limiet: isLimiet(tekst) });
    }
    let res;
    try { res = JSON.parse(uit); } catch { throw new Error(`Onleesbaar antwoord van Claude: ${uit.slice(0, 300)}`); }
    if (res.is_error) throw Object.assign(new Error(`Claude gaf een fout: ${String(res.result).slice(0, 300)}`), { limiet: isLimiet(String(res.result)) });
    const u = res.usage || {};
    log(`Claude: ${Math.round(res.duration_ms / 1000)} s, ${res.num_turns} stappen, ${Math.round(((u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.output_tokens || 0)) / 1000)}k tokens.`);
    return { tekst: String(res.result), sessie: res.session_id };
  }
}
