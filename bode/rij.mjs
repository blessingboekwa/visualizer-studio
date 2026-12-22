// Regels voor de wachtrij van de klusjesman.
export const MAX_POGINGEN = 2; // daarna stopt de klusjesman met deze klus en meldt het één keer
export const MAX_STORINGEN = 3; // zoveel storingen per klus zijn gratis; elke nieuwe poging kost Claude-gebruik
export const RUST_NA_STORING = 10 * 60000;
export const RUST_NA_LIMIET = 60 * 60000; // Claude-limiet bereikt: elk uur kijken of het weer mag
export const MAX_LIMIETEN = 48; // na twee dagen wachten is er iets anders aan de hand

// Geen internet is geen fout van de klus.
export const isStoring = (tekst) => /fetch failed|ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|UND_ERR_|Unable to connect|Connection error|aborted due to timeout|overloaded|API Error: 5\d\d/i.test(tekst);
// De limiet van het Claude-abonnement is ook geen fout van de klus: gewoon wachten tot hij weer vrij is.
export const isLimiet = (tekst) => /usage limit|(session|weekly|hourly|5-hour|opus|sonnet) limit|limit reached|out of extra usage|hit your .{0,20}limit/i.test(tekst);

export function magNu(staat, sleutel, nu = Date.now()) {
  if ((staat.mislukt?.[sleutel] || 0) >= MAX_POGINGEN) return false;
  if (staat.limiet && nu - staat.limiet.laatst < RUST_NA_LIMIET) return false; // geldt voor alle klussen: ze gebruiken hetzelfde abonnement
  const s = staat.storing?.[sleutel];
  return !s || nu - s.laatst >= RUST_NA_STORING;
}

// Limiet van Claude bereikt: alles wacht een uur. Geeft true als we dit voor het eerst (of na lang wachten weer) moeten melden.
export function naLimiet(staat, nu = Date.now()) {
  const aantal = (staat.limiet?.aantal || 0) + 1;
  staat.limiet = { laatst: nu, aantal };
  return aantal === 1 || aantal === MAX_LIMIETEN;
}

// Werkt de staat bij na een fout. De storingen worden pas gewist als de klus lukt. Geeft "storing", "opnieuw" of "gestopt".
export function naFout(staat, sleutel, storing, nu = Date.now()) {
  staat.storing ||= {};
  staat.mislukt ||= {};
  if (storing) {
    const aantal = (staat.storing[sleutel]?.aantal || 0) + 1;
    if (aantal <= MAX_STORINGEN) { staat.storing[sleutel] = { aantal, laatst: nu }; return "storing"; }
  }
  staat.mislukt[sleutel] = (staat.mislukt[sleutel] || 0) + 1;
  return staat.mislukt[sleutel] < MAX_POGINGEN ? "opnieuw" : "gestopt";
}

// Doet één klus. Moet die wachten (doe() geeft "wacht"), dan de volgende in de rij.
export async function doeEerste(zoek, begin = () => {}) {
  const overgeslagen = new Set();
  for (;;) {
    begin(null); // een fout bij het zoeken hoort niet bij de vorige klus
    const klus = await zoek(overgeslagen);
    if (!klus || overgeslagen.has(klus.sleutel)) return null;
    begin(klus);
    if ((await klus.doe()) !== "wacht") return klus;
    overgeslagen.add(klus.sleutel);
  }
}
