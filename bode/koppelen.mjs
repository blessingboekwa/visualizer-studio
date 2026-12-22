// Muziekaccounts koppelen in één venster: sleutel plakken (je ziet sterretjes), namen controleren en met "ja" vastleggen.
// Blessing start dit zelf met "Muziekaccounts koppelen.cmd". De sleutel gaat alleen naar Buffer en naar bode/.env.
import { NAAM, maakBuffer, opsomming } from "./buffer.mjs";
import { PLATFORMS } from "./studio.mjs";

const KANALEN = "https://publish.buffer.com/settings/channels", SLEUTELS = "https://publish.buffer.com/settings/api";

export function kanaalRegel(k) {
  const letOp = [k.isDisconnected && "moet opnieuw gekoppeld worden", k.isLocked && "staat op slot", k.isQueuePaused && "staat op pauze", k.service === "instagram" && k.type === "profile" && "is een persoonlijk account, daar mag Buffer niet op posten. Zet het in de Instagram-app om naar een professioneel account"].filter(Boolean);
  return `${NAAM[k.service] || k.service}: ${k.name}${k.displayName && k.displayName !== k.name ? ` (${k.displayName})` : ""}${letOp.length ? `. LET OP: ${letOp.join(", ")}` : ""}`;
}

// Wat er vastgelegd wordt: hooguit één account per platform.
export function kiesAccounts(kanalen) {
  const per = PLATFORMS.map((p) => kanalen.filter((k) => k.service === p)).filter((l) => l.length), dubbel = per.find((l) => l.length > 1);
  if (!per.length) throw new Error("Er is nog geen TikTok, Instagram of YouTube gekoppeld in Buffer.");
  if (dubbel) throw new Error(`Er zijn ${dubbel.length} accounts van ${NAAM[dubbel[0].service]} gekoppeld. Haal in Buffer weg wat niet van je muziek is.`);
  return per.map(([k]) => `${k.service}:${k.name.includes(",") ? k.id : k.name}`).join(", ");
}

// Vraagt telkens één regel. Bij een geheim verschijnt er een sterretje per teken, nooit het teken zelf.
export function maakVrager({ stdin, stdout } = process) {
  let binnen = "", regel = "", vraag = null;
  const verwerk = () => {
    while (vraag && binnen) {
      const c = binnen[0]; binnen = binnen.slice(1);
      if (c === "\x03") process.exit(1); // Ctrl+C
      if (c === "\r" || c === "\n") {
        if (c === "\r" && binnen[0] === "\n") binnen = binnen.slice(1);
        const { ok } = vraag, r = regel.trim();
        vraag = null; regel = ""; stdout.write("\n"); ok(r);
      } else if (c === "\b" || c === "\x7f") {
        if (regel) { regel = regel.slice(0, -1); stdout.write("\b \b"); }
      } else if (c >= " ") { regel += c; stdout.write(vraag.geheim ? "*" : c); }
    }
  };
  stdin.setEncoding("utf8");
  if (stdin.isTTY) stdin.setRawMode(true);
  stdin.on("data", (stuk) => { if (stuk[0] !== "\x1b") { binnen += stuk; verwerk(); } }); // pijltjes en dergelijke tellen niet mee
  stdin.on("end", () => { if (vraag) process.exit(1); });
  return {
    vraag: (tekst, geheim = false) => new Promise((ok) => {
      stdout.write(tekst);
      if (stdin.isTTY) binnen = ""; // wat er per ongeluk al getypt was
      vraag = { ok, geheim }; verwerk();
    }),
    sluit: () => { if (stdin.isTTY) stdin.setRawMode(false); stdin.pause(); },
  };
}

export async function koppelAccounts({ sleutel, zetInEnv, zeg = console.log, vrager = maakVrager(), maak = maakBuffer }) {
  const vraagSleutel = async () => {
    for (;;) {
      const s = await vrager.vraag(`Plak je Buffer-sleutel met de rechtermuisknop en druk op Enter.\n${sleutel ? "(Alleen Enter: de sleutel houden die er al in staat.)\n" : ""}Sleutel: `, true) || sleutel;
      if (s) return s;
    }
  };
  const nogEens = (wat) => vrager.vraag(`${wat}\nDruk op Enter als dat gedaan is. `);
  zeg("Muziekaccounts koppelen aan de Visualizer studio\n");
  let s = await vraagSleutel();
  for (;;) {
    zeg("Even kijken bij Buffer...");
    let kanalen, mist;
    try { ({ kanalen, mist } = await maak({ sleutel: s }).controle()); } catch (err) { zeg(`\n${err.message}\n`); s = await vraagSleutel(); continue; }
    if (mist.length) {
      zeg(`\nDeze sleutel mag niet alles:\n- ${mist.join("\n- ")}\nMaak een nieuwe met alle rechten aan: ${SLEUTELS}\n`);
      s = await vraagSleutel(); continue;
    }
    if (s !== sleutel) { zetInEnv("BUFFER_API_KEY", s); sleutel = s; zeg("De sleutel werkt en is opgeslagen."); }
    let keuze;
    zeg(`\n${kanalen.map(kanaalRegel).join("\n")}\n`);
    try { keuze = kiesAccounts(kanalen); } catch (err) { await nogEens(`${err.message}\nDat doe je hier: ${KANALEN}`); continue; }
    const mis = PLATFORMS.filter((p) => !kanalen.some((k) => k.service === p));
    if (mis.length) zeg(`Nog niet gekoppeld: ${opsomming(mis)}. Dat kan later ook nog.\n`);
    const antwoord = await vrager.vraag("Zijn dit de accounts van je MUZIEK, en niet die van Jij regelt 't? Typ ja of nee: ");
    if (/^ja$/i.test(antwoord)) {
      zetInEnv("BUFFER_ACCOUNTS", keuze);
      zeg("\nKlaar. Binnen vijf minuten kun je in de app op deze accounts inplannen.");
      return vrager.sluit();
    }
    if (/^nee$/i.test(antwoord)) await nogEens(`\nHaal het verkeerde account weg: ${KANALEN}\nLog dan in dezelfde browser in op je muziekaccount en koppel het opnieuw.`);
  }
}
