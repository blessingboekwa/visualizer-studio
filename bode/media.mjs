// Alles met ffmpeg: gegevens van een video, bekijkversie voor de app, omslag, en een lichtere versie om te posten.
// De echte video's (100 tot 200 MB) blijven op de laptop; de studio krijgt een kleinere bekijkversie.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readdirSync, statSync } from "node:fs";
import { homedir, constants, setPriority } from "node:os";
import { join } from "node:path";

// Vaste plek: de Taakplanner kent het PATH van een terminal niet altijd.
function zoekFfmpeg() {
  const basis = join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "Microsoft", "WinGet", "Packages");
  try {
    for (const p of readdirSync(basis).filter((n) => n.startsWith("Gyan.FFmpeg"))) {
      const versies = readdirSync(join(basis, p)).filter((n) => n.startsWith("ffmpeg-")).sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
      const goed = versies.map((v) => join(basis, p, v, "bin")).find((m) => existsSync(join(m, "ffmpeg.exe")));
      if (goed) return goed;
    }
  } catch { /* dan via het PATH */ }
  return "";
}
export const FFMPEG_MAP = zoekFfmpeg();
const programma = (naam) => (FFMPEG_MAP ? join(FFMPEG_MAP, `${naam}.exe`) : naam);

function draai(naam, args, minuten = 2) {
  return new Promise((ok, fout) => {
    const p = execFile(programma(naam), args, { windowsHide: true, timeout: minuten * 60000, maxBuffer: 16e6, encoding: "utf8" }, (err, uit, fouten) =>
      (err ? fout(new Error(`${naam}: ${(fouten || err.message).trim().slice(-300)}`)) : ok(uit)));
    try { setPriority(p.pid, constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* laptop blijft liever vlot, maar het hoeft niet */ }
  });
}
export const ffmpeg = (args, minuten) => draai("ffmpeg", ["-y", "-v", "error", ...args], minuten);

export async function bekijk(pad) {
  const d = JSON.parse(await draai("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height,avg_frame_rate:format=duration,size", "-of", "json", pad]));
  const v = d.streams.find((s) => s.codec_type === "video");
  if (!v) throw new Error("Geen beeld in dit bestand.");
  const [a, b] = v.avg_frame_rate.split("/").map(Number);
  const duur = Number(d.format.duration), grootte = Number(d.format.size);
  return {
    duur: Math.round(duur * 10) / 10, breedte: v.width, hoogte: v.height, fps: Math.round(a / (b || 1)), grootte,
    mbit: (grootte * 8) / 1e6 / duur, geluid: d.streams.some((s) => s.codec_type === "audio"), formaat: v.width > v.height ? "liggend" : "staand",
  };
}

// Een liedje: soort bestand, duur, en of er (ook) een echte video in zit. Een plaatje bij een mp3 telt niet als video.
export async function geluidInfo(pad) {
  const d = JSON.parse(await draai("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type:stream_disposition=attached_pic:format=duration,format_name", "-of", "json", pad]));
  const s = d.streams || [];
  return { soort: d.format.format_name, duur: Number(d.format.duration), geluid: s.some((x) => x.codec_type === "audio"), beeld: s.some((x) => x.codec_type === "video" && !x.disposition?.attached_pic) };
}

// Supabase neemt hooguit 50 MB per bestand aan; we blijven er ruim onder.
export const previewMbit = (duur) => Math.min(10, (44 * 8 * 1.0486) / Math.max(duur, 1) * 0.93);

export async function maakPreview(pad, uit, info, deel = 1) {
  const mbit = previewMbit(info.duur) * deel;
  const filters = [];
  if (info.duur > 90) filters.push(info.formaat === "staand" ? "scale=720:-2" : "scale=-2:720");
  if (info.fps > 30 && info.duur > 30) filters.push("fps=30");
  await ffmpeg(["-i", pad, ...(filters.length ? ["-vf", filters.join(",")] : []), "-c:v", "libx264", "-preset", "medium", "-crf", "20",
    "-maxrate", `${mbit.toFixed(2)}M`, "-bufsize", `${(mbit * 2).toFixed(2)}M`, "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", uit], 15);
  if (statSync(uit).size > 49e6 && deel > 0.5) return maakPreview(pad, uit, info, deel * 0.7);
  return uit;
}

export const maakPoster = (pad, uit, s) => ffmpeg(["-ss", String(Math.max(0, s)), "-i", pad, "-frames:v", "1", "-vf", "scale=540:-2", "-q:v", "3", uit]);

// Buffer perst video's boven ongeveer 15 Mbit/s zelf nog eens samen, en daarna doet het platform dat weer: dan wordt het
// onscherp. Daarom maken we zwaardere video's voor TikTok en Instagram hier zelf in één keer lichter.
// Instagram neemt daarnaast hooguit 300 MB aan, met geluid tot 128 kbit/s.
// Buffer neemt hooguit 1 GB per video aan ("groot"): dat raakt alleen de visualizers van een heel nummer op YouTube.
export const moetLichter = (info, platform) => info.mbit > 14 || (platform === "instagram" && info.grootte > 290e6);
const LICHTER = { instagram: { mb: 285, mbit: 12.5, geluid: 128 }, tiktok: { mb: 950, mbit: 12.5, geluid: 320 }, groot: { mb: 950, mbit: 50, geluid: 320 } };
export const postMbit = (doel, duur) => Math.min(LICHTER[doel].mbit, (LICHTER[doel].mb * 8) / duur - LICHTER[doel].geluid / 1000);
export async function maakLichter(pad, uit, info, doel) {
  const mbit = `${postMbit(doel, info.duur).toFixed(2)}M`;
  await ffmpeg(["-i", pad, "-c:v", "libx264", "-preset", "medium", "-crf", "16", "-maxrate", mbit, "-bufsize", mbit, "-profile:v", "high",
    "-pix_fmt", "yuv420p", "-g", String(info.fps * 2), "-flags", "+cgop", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
    "-c:a", "aac", "-b:a", `${LICHTER[doel].geluid}k`, "-ar", "48000", "-movflags", "+faststart", uit], 20);
  return uit;
}

// Hash van een groot bestand. Onthoudt hem zolang grootte en tijd gelijk blijven; elke minuut alles lezen zou te zwaar zijn.
export async function hashVan(pad, onthouden = {}) {
  const s = statSync(pad);
  const oud = onthouden[pad];
  if (oud && oud.grootte === s.size && oud.tijd === s.mtimeMs) return oud.hash;
  const h = createHash("sha256");
  for await (const deel of createReadStream(pad, { highWaterMark: 4 << 20 })) h.update(deel);
  const hash = h.digest("hex");
  onthouden[pad] = { grootte: s.size, tijd: s.mtimeMs, hash };
  return hash;
}
