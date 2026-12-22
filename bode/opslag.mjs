// Ruimte in Supabase: het gratis abonnement heeft 1 GB. Eén keer per dag opruimen.
// - Oude bekijkversies waar geen video meer naar wijst (ouder dan een dag): weg.
// - Audio-uploads die zijn blijven liggen (ouder dan een dag): weg.
// - Toch te vol? Dan verdwijnt de bekijkversie van de oudste video's die al online staan. De omslag blijft,
//   en het echte bestand staat op de laptop. Staat dat er niet, dan blijft de bekijkversie staan.
import { zoekMaster } from "./posten.mjs";

const DAG = 24 * 60 * 60 * 1000;
const MB = 1024 * 1024;
export const VOL = 850 * MB; // vanaf hier ruimt hij ook bekijkversies op
export const DOEL = 750 * MB;

export function maakOpruimer({ cfg, api, rest, log, droog, nu = Date.now, master = (nr) => zoekMaster(cfg.out, nr) }) {
  // Alle bestanden onder een map, met pad, grootte en leeftijd. Mappen hebben in dit antwoord geen id.
  async function lijst(bak, map = "") {
    const uit = [];
    for (let offset = 0; ; offset += 100) {
      const deel = await api(`/storage/v1/object/list/${bak}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefix: map, limit: 100, offset, sortBy: { column: "name", order: "asc" } }) });
      for (const x of deel) {
        const pad = map ? `${map}/${x.name}` : x.name;
        if (x.id) uit.push({ pad, grootte: Number(x.metadata?.size) || 0, tijd: Date.parse(x.created_at) || nu() });
        else uit.push(...await lijst(bak, pad));
      }
      if (deel.length < 100) return uit;
    }
  }
  const verwijder = (bak, paden) => (paden.length && !droog
    ? api(`/storage/v1/object/${bak}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: paden }) }) : null);

  return async function ruimOp() {
    const videos = await rest("videos?select=nr,status,video_pad,poster_pad,bijgewerkt&order=bijgewerkt");
    const alles = await lijst("videos");
    const nodig = new Set(videos.flatMap((v) => [v.video_pad, v.poster_pad]).filter(Boolean));
    const los = alles.filter((b) => !nodig.has(b.pad) && !b.pad.startsWith("rapport/") && nu() - b.tijd > DAG);
    await verwijder("videos", los.map((b) => b.pad));
    const audio = (await lijst("audio")).filter((b) => nu() - b.tijd > DAG);
    await verwijder("audio", audio.map((b) => b.pad));

    let totaal = alles.filter((b) => !los.includes(b)).reduce((s, b) => s + b.grootte, 0);
    const weg = [];
    if (totaal > VOL) {
      for (const v of videos.filter((x) => x.status === "online" && x.video_pad)) {
        if (totaal <= DOEL) break;
        const b = alles.find((x) => x.pad === v.video_pad);
        if (!b || !master(v.nr)) continue;
        if (!droog) await rest(`videos?nr=eq.${v.nr}`, { method: "PATCH", body: JSON.stringify({ video_pad: null }) });
        await verwijder("videos", [b.pad]);
        totaal -= b.grootte;
        weg.push(v.nr);
      }
    }
    if (los.length || audio.length || weg.length) log(`${droog ? "(droog) " : ""}Opslag opgeruimd: ${los.length} oude bekijkversies, ${audio.length} audiobestanden${weg.length ? `, bekijkversie van video ${weg.join(", ")}` : ""}. Nu in gebruik: ${Math.round(totaal / MB)} MB.`);
    return { los: los.length, audio: audio.length, weg, mb: Math.round(totaal / MB), vol: totaal > VOL };
  };
}
