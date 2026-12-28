"use strict";
// Visualizer studio: inloggen met mailadres en wachtwoord, concepten en video's bekijken en goedkeuren,
// feedback geven, nieuwe video's aanvragen, liedjes toevoegen, inplannen en statistieken.
// Geen bibliotheken behalve supabase-js.

const cfg = window.STUDIO || {};
const lokaal = ["localhost", "127.0.0.1"].includes(location.hostname);
const ingesteld = cfg.supabaseUrl && !cfg.supabaseUrl.includes("JOUW-");
// Voorbeeldweergave: alleen lokaal, met ?demo of zonder instellingen. Raakt Supabase nooit.
const demo = lokaal && (new URLSearchParams(location.search).has("demo") || !ingesteld);
const sb = ingesteld && !demo
  ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    })
  : null;

const scherm = document.getElementById("scherm");
const STATUS = {
  wacht: "Wacht op jou",
  aangepast: "Nieuwe versie",
  goedgekeurd: "Goedgekeurd",
  online: "Online",
};
const FEEDBACK_STATUS = {
  nieuw: ["Verstuurd", "feedback"],
  ontvangen: ["Ontvangen door de server", "feedback"],
  bezig: ["Claude past aan", "feedback"],
  klaar: ["Aangepast", "goedgekeurd"],
  niet_gedaan: ["Niet aangepast", "online"],
};
const AANVRAAG_STATUS = {
  nieuw: ["Verstuurd", "wacht"],
  ontvangen: ["Claude bedenkt een concept", "bezig"],
  concept_klaar: ["Concept wacht op jou", "script"],
  afgewezen: ["Afgewezen", "online"],
  goedgekeurd: ["Video wordt gemaakt", "bezig"],
  gemaakt: ["Video gemaakt", "goedgekeurd"],
};
const UPLOAD_STATUS = { nieuw: ["De server zet hem klaar", "bezig"], klaar: ["Toegevoegd", "goedgekeurd"], mislukt: ["Niet toegevoegd", "feedback"] };
const SOORTEN = [
  ["verhaal", "Verhaal", "Een klein verhaal of gevoel, met tekst in beeld die je aan iemand wilt doorsturen."],
  ["sfeer", "Sfeer", "Vooral beeld en muziek, met weinig tekst."],
  ["aankondiging", "Aankondiging", "Iets nieuws laten weten, bijvoorbeeld een nieuw nummer."],
  ["anders", "Anders", "Vrij. Leg hieronder uit wat je wilt."],
];
const SNEL_VIDEO = ["Te donker", "Camera rustiger", "Tekst groter", "Andere eerste tekst"];
const SNEL_CAPTION = ["Korter", "Andere hashtags", "Vraag toevoegen"];
const MAX_UPLOAD = 100 * 1024 * 1024;
const DEEL = 45 * 1024 * 1024; // de opslag neemt 50 MB per keer: groter gaat in stukken
const LINK_GELDIG = 3600; // seconden dat een video- of stilllink werkt

let videos = [];
let concepten = [];
let nummers = [];
let uploads = [];
let kanPosten = []; // platforms waar de laptop naartoe kan posten
let accountNaam = {}; // en op welk account dat is
let uploadBezig = false;
let aanvragen = [];
let feedback = [];
let inplanningen = [];
let geplaatstePosts = []; // alles wat echt online staat, ook handmatig geplaatst
let posters = {}; // nr -> tijdelijke link
let postersVoor = ""; // bij welke plaatjes die links horen
let postersVerloopt = 0;

// ---------- kleine hulpjes ----------
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "class") n.className = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid);
  return n;
}
function toon(...kids) {
  scherm.replaceChildren(...kids.filter((k) => k != null && k !== false));
}
function melding(tekst) {
  const m = document.getElementById("melding");
  m.textContent = tekst;
  m.hidden = false;
  clearTimeout(melding.t);
  melding.t = setTimeout(() => (m.hidden = true), 3500);
}
function duur(s) {
  if (Number(s) >= 90) return tijd(s); // een heel nummer: 2:36 in plaats van 156,6 s
  return s ? `${Number(s).toFixed(1).replace(".", ",")} s` : "";
}
function tijd(s) {
  const t = Math.max(0, Math.floor(Number(s) || 0));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}
function datum(iso) {
  return new Date(iso).toLocaleString("nl-NL", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
function dag(d) {
  return new Date(d).toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "long" });
}
function chip(tekst, soort) {
  return el("span", { class: `chip ${soort}` }, tekst);
}
const metKomma = (n) => String(n).replace(".", ",");
const nummerNaam = (id) => (nummers.find((n) => n.id === id) || {}).titel || "";
// Bij welk liedje een video hoort: alleen noemen als er iets te kiezen valt.
const bijNummer = (id) => (nummers.length > 1 && nummerNaam(id) ? ` · ${nummerNaam(id)}` : "");
// Tijdens typen of kijken niet het scherm vervangen.
function bezigMetIets() {
  if (uploadBezig) return true;
  const a = document.activeElement;
  if (a && ["TEXTAREA", "INPUT", "SELECT"].includes(a.tagName)) return true;
  if ([...document.querySelectorAll("textarea, input[type=text]")].some((t) => t.value.trim() && t.value !== t.defaultValue)) return true;
  if ([...document.querySelectorAll("input[type=file]")].some((f) => f.files.length)) return true;
  const speler = document.querySelector("video");
  return !!(speler && !speler.paused);
}

// ---------- thema: volgt de telefoon, met schakelaar ----------
function zetThema(t) {
  document.documentElement.classList.remove("licht", "donker");
  if (t) document.documentElement.classList.add(t);
}
zetThema(localStorage.getItem("thema"));
document.getElementById("thema").addEventListener("click", () => {
  const nuDonker = getComputedStyle(document.documentElement).colorScheme === "dark";
  const nieuw = nuDonker ? "licht" : "donker";
  const systeem = matchMedia("(prefers-color-scheme: dark)").matches ? "donker" : "licht";
  if (nieuw === systeem) localStorage.removeItem("thema");
  else localStorage.setItem("thema", nieuw);
  zetThema(nieuw === systeem ? null : nieuw);
});

// ---------- gegevens ----------
async function laadAlles() {
  if (demo) {
    if (!videos.length) Object.assign(window, demoGegevens());
    ({ videos, concepten, nummers, nummer_uploads: uploads, aanvragen, feedback, inplanningen } = window);
    geplaatstePosts = demoStatistieken().posts;
    return;
  }
  const lijst = (tabel, orde, oplopend, max) => sb.from(tabel).select("*").order(orde, { ascending: oplopend }).limit(max);
  const r = await Promise.all([
    lijst("videos", "nr", false, 500), lijst("concepten", "gemaakt", false, 50), lijst("nummers", "volgorde", true, 200), lijst("nummer_uploads", "gemaakt", false, 10),
    lijst("aanvragen", "gemaakt", false, 50), lijst("feedback", "gemaakt", false, 300), lijst("inplanningen", "gemaakt", false, 200),
  ]);
  const mis = r.find((x) => x.error);
  if (mis) throw mis.error;
  [videos, concepten, nummers, uploads, aanvragen, feedback, inplanningen] = r.map((x) => x.data);
  const posts = await sb.from("stat_posts").select("post_id,video_nr,platform,geplaatst,tekst,url").order("geplaatst", { ascending: false }).limit(500);
  geplaatstePosts = posts.error ? [] : posts.data; // zonder cijfers-tabel blijft de planning werken
  await laadPosters();
}

async function laadPosters() {
  const paden = videos.map((v) => v.poster_pad).filter(Boolean);
  if (demo || !paden.length || (Date.now() < postersVerloopt && postersVoor === paden.join())) return;
  const { data, error } = await sb.storage.from("videos").createSignedUrls(paden, LINK_GELDIG);
  if (error) return;
  posters = {};
  for (const v of videos) {
    const hit = data.find((d) => d.path === v.poster_pad);
    if (hit && hit.signedUrl) posters[v.nr] = hit.signedUrl;
  }
  postersVoor = paden.join();
  postersVerloopt = Date.now() + (LINK_GELDIG - 120) * 1000;
}

async function laadLaptop() {
  const p = document.getElementById("laptop");
  const t = document.getElementById("laptop-tekst");
  let gezien = demo ? new Date().toISOString() : null;
  if (demo) kanPosten = PLATFORMS.map(([w]) => w);
  else {
    const { data } = await sb.from("bode_status").select("laatst_gezien,platforms").maybeSingle();
    gezien = data && data.laatst_gezien;
    // De bode geeft ze door als "tiktok:naam".
    const delen = ((data && data.platforms) || []).map((x) => x.split(/:(.*)/s));
    kanPosten = delen.map(([w]) => w);
    accountNaam = Object.fromEntries(delen);
  }
  if (!gezien) {
    p.hidden = true;
    return;
  }
  const online = Date.now() - new Date(gezien).getTime() < 15 * 60 * 1000;
  p.hidden = false;
  p.classList.toggle("uit", !online);
  t.textContent = online ? "Server online" : `Server offline sinds ${datum(gezien)}`;
}

// Schrijven: in de voorbeeldweergave alleen in het geheugen.
async function bewaar(tabel, actie, waarden, nr) {
  if (demo) {
    const lijst = window[tabel];
    if (actie === "insert") {
      const rij = { id: Date.now(), status: "nieuw", gemaakt: new Date().toISOString(), ...waarden };
      lijst.unshift(rij);
      return rij;
    }
    Object.assign(lijst.find((r) => (r.id ?? r.nr) === nr), waarden);
    return null;
  }
  if (actie === "insert") {
    const { error } = await sb.from(tabel).insert(waarden);
    if (error) throw error;
    return null;
  }
  const sleutel = tabel === "videos" ? "nr" : "id";
  const { error } = await sb.from(tabel).update(waarden).eq(sleutel, nr);
  if (error) throw error;
  return null;
}

async function zetStatus(v, status) {
  const goedgekeurd_op = status === "goedgekeurd" ? new Date().toISOString() : null;
  if (demo) await bewaar("videos", "update", { status, goedgekeurd_op }, v.nr);
  else {
    // Alleen de versie die op het scherm staat: nooit per ongeluk een nieuwe goedkeuren die je nog niet zag.
    const { data, error } = await sb.from("videos").update({ status, goedgekeurd_op }).eq("nr", v.nr).eq("versie", v.versie).select("nr");
    if (error) throw error;
    if (!data.length) throw Object.assign(new Error("andere versie"), { nieuweVersie: true });
  }
  Object.assign(v, { status, goedgekeurd_op });
}

// Voorrang: de klusjesman pakt de feedback van deze video als eerste op.
async function zetVoorrang(v, aan) {
  const voorrang = aan ? new Date().toISOString() : null;
  if (!demo) {
    const { error } = await sb.rpc("zet_voorrang", { p_nr: v.nr, p_aan: aan });
    if (error) throw error;
  }
  v.voorrang = voorrang;
}

// Video die al ergens anders is geplaatst: zo blijft hij verder met rust gelaten.
async function zetOnline(v) {
  if (!demo) {
    const { error } = await sb.rpc("markeer_online", { p_nr: v.nr });
    if (error) throw error;
  }
  v.status = "online";
}
async function probeerOpnieuw(a) {
  if (!demo) {
    const { error } = await sb.rpc("probeer_opnieuw", { p_id: a.id });
    if (error) throw error;
  }
  Object.assign(a, { fout: null, voortgang: null });
}

// Video verwijderen: eerst een knop, dan pas na een tweede tik echt weg.
function verwijderBlok(v) {
  const vak = el("div", { class: "verwijder" });
  const dicht = () => vak.replaceChildren(el("button", { class: "knop rand gevaar", type: "button", onclick: open }, "Video verwijderen"));
  function open() {
    const reden = lopend(v.nr) ? "Deze video is ingepland. Annuleer eerst het inplannen."
      : openFeedback(v.nr).some((f) => f.status === "bezig") ? "Claude past deze video nu aan. Wacht tot dat klaar is." : null;
    const weg = el("button", { class: "knop rood", type: "button", onclick: async () => {
      weg.disabled = true;
      try {
        await verwijderVideo(v);
        melding("Video verwijderd.");
        location.hash = "#/";
      } catch (err) {
        console.error(err);
        melding("Verwijderen lukte niet. Probeer het opnieuw.");
        weg.disabled = false;
      }
    } }, "Ja, definitief verwijderen");
    vak.replaceChildren(el("div", { class: "blok" },
      el("b", {}, reden || "Deze video definitief verwijderen?"),
      reden ? null : el("p", { class: "uitleg" }, "Hij verdwijnt uit de studio, met je feedback. De server wist ook het videobestand. Dit kun je niet terugdraaien."),
      reden || v.status !== "online" ? null : el("p", { class: "uitleg" }, "Wat al op TikTok, Instagram of YouTube staat, blijft daar staan."),
      reden ? null : weg,
      el("button", { class: "knop rand", type: "button", onclick: dicht }, "Annuleren")));
  }
  dicht();
  return vak;
}
async function verwijderVideo(v) {
  if (!demo) {
    const { error } = await sb.rpc("verwijder_video", { p_nr: v.nr });
    if (error) throw error;
  }
  const i = videos.indexOf(v);
  if (i >= 0) videos.splice(i, 1);
}

// ---------- schermen ----------
// ---------- inplannen ----------
const PLATFORMS = [["tiktok", "TikTok"], ["instagram", "Instagram"], ["youtube", "YouTube"]];
const PLAN_STATUS = {
  nieuw: "Wordt ingepland", bezig: "Wordt ingepland", ingepland: "Ingepland", annuleren: "Wordt geannuleerd",
  geannuleerd: "Geannuleerd", geplaatst: "Geplaatst", mislukt: "Niet gelukt",
};
const LOPEND = ["nieuw", "bezig", "ingepland", "annuleren"];
const lopend = (nr) => inplanningen.find((i) => i.video_nr === nr && LOPEND.includes(i.status));
const laatste = (nr) => inplanningen.filter((i) => i.video_nr === nr).sort((a, b) => b.id - a.id)[0];
const kort = (iso) => new Date(iso).toLocaleString("nl-NL", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const soortNaam = (w) => (SOORTEN.find(([x]) => x === w) || [w, w || "Video"])[1];
const platformNamen = (lijst) => lijst.map((p) => (PLATFORMS.find(([w]) => w === p) || [p, p])[1]).join(", ").replace(/, ([^,]*)$/, " en $1");

async function kopieer(tekst) {
  try {
    await navigator.clipboard.writeText(tekst);
    melding("Caption gekopieerd");
  } catch {
    melding("Kopiëren lukte niet. Houd de tekst ingedrukt om te kopiëren.");
  }
}

// Voorstel: morgen om 18:00 (of overmorgen als het al laat is), in lokale tijd.
function voorstelTijd() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(18, 0, 0, 0);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function planFormulier(v, klaar) {
  // Een liggende video past alleen op YouTube.
  const mogelijk = PLATFORMS.filter(([w]) => kanPosten.includes(w) && (v.formaat !== "liggend" || w === "youtube"));
  if (!mogelijk.length) {
    return el("div", { class: "blok vast plan" }, el("strong", {}, "Inplannen kan nog niet"),
      el("p", { class: "uitleg" }, kanPosten.length ? "Een liggende video past alleen op YouTube, en dat account is nog niet gekoppeld." : "Je muziekaccounts zijn nog niet gekoppeld. Dat doe je op je laptop: dubbelklik op Muziekaccounts koppelen, in de map Apps\\visualizer-studio. Tot die tijd plaats je de video zelf. Neem dan het echte bestand van je laptop, uit de map visualizer\\out\\videos, en niet de verkleinde versie hierboven. Tik daarna op \"Ik heb hem zelf al geplaatst\"."));
  }
  const tijdVeld = el("input", { id: "plantijd", type: "datetime-local", value: voorstelTijd(), required: true });
  const vinkjes = mogelijk.map(([w, t]) => {
    const vak = el("input", { type: "checkbox", value: w, checked: true, onchange: () => werkBij() });
    const naam = accountNaam[w];
    return { w, vak, label: el("label", { class: "vink" }, vak, el("span", {}, t, naam ? el("span", { class: "uitleg" }, w === "youtube" ? naam : `@${naam}`) : null)) };
  });
  const aan = (w) => vinkjes.some((x) => x.w === w && x.vak.checked);
  let modus = "direct";
  const keuze = (w, t, uitleg) => el("label", { class: "vink" },
    el("input", { type: "radio", name: "ttmodus", value: w, checked: w === modus, onchange: () => (modus = w) }),
    el("span", {}, t, el("span", { class: "uitleg" }, uitleg)));
  const tikTok = el("fieldset", { class: "ttmodus" },
    el("legend", {}, "TikTok"),
    keuze("direct", "Direct openbaar", "op het gekozen moment, met caption"),
    keuze("inbox", "Zelf plaatsen", "je krijgt op dat moment een melding van de Buffer-app, bijvoorbeeld om er in TikTok een geluid bij te kiezen"));
  const ytTitel = el("input", { id: "yttitel", type: "text", maxlength: "100", value: v.youtube_titel || `${v.titel}${nummerNaam(v.nummer) ? ` | ${nummerNaam(v.nummer)}` : ""}`.slice(0, 100) });
  const youTube = el("div", { class: "plan-deel" }, el("label", { for: "yttitel", class: "label" }, "Titel op YouTube"), ytTitel);
  const werkBij = () => { tikTok.hidden = !aan("tiktok"); youTube.hidden = !aan("youtube"); };
  werkBij();
  const caption = el("textarea", { id: "plancaption", rows: "6", maxlength: "2200" });
  caption.value = v.caption || "";
  const fout = el("p", { class: "fout", role: "alert" });
  const knop = el("button", { class: "knop", type: "submit" }, "Inplannen");
  return el("form", { class: "blok plan", onsubmit: async (e) => {
    e.preventDefault();
    fout.textContent = "";
    const platforms = vinkjes.filter((x) => x.vak.checked).map((x) => x.w);
    const tijd = new Date(tijdVeld.value);
    if (!platforms.length) return (fout.textContent = "Kies minstens één platform.");
    if (!(tijd > new Date(Date.now() + 15 * 60000))) return (fout.textContent = "Kies een tijd die minstens een kwartier in de toekomst ligt.");
    if (!caption.value.trim()) return (fout.textContent = "De caption is leeg.");
    if (aan("youtube") && !ytTitel.value.trim()) return (fout.textContent = "Vul een titel voor YouTube in.");
    if ((aan("tiktok") || aan("instagram")) && (caption.value.match(/#[^\s#]+/g) || []).length > 5) return (fout.textContent = "TikTok en Instagram staan hooguit 5 hashtags toe.");
    knop.disabled = true;
    try {
      await bewaar("inplanningen", "insert", {
        video_nr: v.nr, versie: v.versie, tijd: tijd.toISOString(), platforms,
        tiktok_modus: modus, caption: caption.value.trim(), youtube_titel: aan("youtube") ? ytTitel.value.trim() : null,
      });
      if (!demo) await laadAlles();
      else inplanningen = window.inplanningen;
      melding(`Ingepland voor ${kort(tijd)}`);
      klaar();
    } catch (err) {
      console.error(err);
      fout.textContent = err?.code === "23505" ? "Deze video is al ingepland." : "Inplannen lukte niet. Is de video nog goedgekeurd?";
      knop.disabled = false;
    }
  } },
    el("strong", {}, "Inplannen"),
    el("label", { for: "plantijd", class: "label" }, "Wanneer"), tijdVeld,
    el("div", { class: "label" }, "Waar"), el("div", { class: "rij vinken" }, vinkjes.map((x) => x.label)),
    tikTok,
    el("label", { for: "plancaption", class: "label" }, "Caption"), caption,
    youTube,
    el("button", { class: "knop rand smal", type: "button", onclick: () => kopieer(caption.value) }, "Kopieer caption"),
    fout, knop);
}

function planBlok(v, i, klaar) {
  const kanAnnuleren = ["nieuw", "ingepland"].includes(i.status) && !demo;
  const linkjes = Object.entries(i.links || {}).filter(([, u]) => u && u.startsWith("https://"))
    .map(([p, u]) => el("a", { href: u, target: "_blank", rel: "noopener noreferrer" }, `Bekijk op ${platformNamen([p])}`));
  return el("div", { class: "blok vast plan" },
    el("strong", {}, `${PLAN_STATUS[i.status] || i.status}`),
    el("span", {}, `${platformNamen(i.platforms)} · ${kort(i.tijd)}${i.platforms.includes("tiktok") ? ` · TikTok ${i.tiktok_modus === "inbox" ? "plaats je zelf" : "direct"}` : ""}`),
    i.fout ? el("p", { class: "fout" }, i.fout) : null,
    i.links?.tiktok === "inbox" ? el("p", { class: "uitleg" }, "TikTok: tik op de melding van de Buffer-app, plak de caption en plaats hem.") : null,
    linkjes.length ? el("div", { class: "rij" }, linkjes) : null,
    el("button", { class: "knop rand smal", type: "button", onclick: () => kopieer(i.caption) }, "Kopieer caption"),
    kanAnnuleren ? el("button", { class: "knop rand rood smal", type: "button", onclick: async (e) => {
      e.currentTarget.disabled = true;
      try {
        await bewaar("inplanningen", "update", { status: "annuleren" }, i.id);
        await laadAlles();
        melding("Wordt uit de planning gehaald");
        klaar();
      } catch (err) {
        console.error(err);
        melding("Annuleren lukte niet. Misschien wordt hij al geplaatst.");
      }
    } }, "Annuleren") : null);
}

const OPEN_FB = ["nieuw", "ontvangen", "bezig"];
const openFeedback = (nr) => feedback.filter((f) => f.video_nr === nr && OPEN_FB.includes(f.status));

function kaartVideo(v) {
  const poster = posters[v.nr];
  const open = openFeedback(v.nr).length;
  return el("a", { class: "kaart", href: `#/video/${v.nr}` },
    poster ? el("img", { src: poster, alt: "" }) : el("div", { class: "geen" }),
    el("div", { class: "tekst" },
      el("span", { class: "soort" }, `Video ${v.nr}${v.versie > 1 ? ` · versie ${v.versie}` : ""} · ${duur(v.duur_s)}${bijNummer(v.nummer)}`),
      el("span", { class: "titel" }, v.titel),
      el("div", { class: "chips" },
        open ? null : lopend(v.nr) ? chip(`Ingepland · ${kort(lopend(v.nr).tijd)}`, "script") : chip(STATUS[v.status] || v.status, v.status),
        open ? chip(openFeedback(v.nr).some((f) => f.status === "bezig") ? "Claude past aan" : `Feedback gegeven: ${open}`, "feedback") : null,
        open && v.voorrang ? chip("Voorrang", "wacht") : null)));
}

function kaartConcept(c) {
  return el("a", { class: "kaart", href: `#/concept/${c.id}` },
    el("div", { class: "geen icoon", "aria-hidden": "true" }, "💡"),
    el("div", { class: "tekst" },
      el("span", { class: "soort" }, `${c.nr ? `Video ${c.nr} · ` : ""}${soortNaam(c.soort)}${c.versie > 1 ? ` · versie ${c.versie}` : ""}${bijNummer(c.nummer)}`),
      el("span", { class: "titel" }, c.titel),
      chip("Concept ter goedkeuring", "script")));
}

// Tussen jouw akkoord en het moment dat de laptop begint staat de aanvraag nog op "concept klaar".
function standVan(a) {
  const c = a.status === "concept_klaar" && concepten.find((x) => x.aanvraag_id === a.id && x.status !== "vervangen");
  if (c && c.status === "goedgekeurd") return AANVRAAG_STATUS.goedgekeurd;
  if (c && c.status === "afgewezen") return ["Claude maakt een nieuw concept", "bezig"];
  return AANVRAAG_STATUS[a.status] || [a.status, "online"];
}
const loopt = (a) => !!a.fout || a.status === "nieuw" || standVan(a)[1] === "bezig";

function kaartAanvraag(a) {
  const [tekst, soort] = standVan(a);
  const knop = a.fout ? el("button", { class: "knop rand smal klein", type: "button", onclick: async () => {
    knop.disabled = true;
    try {
      await probeerOpnieuw(a);
      melding("Claude begint opnieuw. Dat kan een minuut duren.");
      route();
    } catch (err) {
      console.error(err);
      melding("Dat lukte niet. Probeer het zo nog eens.");
      knop.disabled = false;
    }
  } }, "Probeer opnieuw") : null;
  return el("div", { class: "kaart" },
    el("div", { class: "geen icoon", "aria-hidden": "true" }, a.fout ? "⚠️" : "✉️"),
    el("div", { class: "tekst" },
      el("span", { class: "soort" }, `Aanvraag · ${soortNaam(a.soort)}${bijNummer(a.nummer)}${a.postdatum ? ` · posten ${dag(a.postdatum)}` : ""}`),
      el("span", { class: "titel" }, a.onderwerp),
      a.fout ? chip("Gestopt: het lukte niet", "feedback") : chip(tekst, soort),
      a.voortgang && !a.fout ? el("span", { class: "voortgang" }, a.voortgang) : null,
      a.fout ? el("span", { class: "voortgang" }, a.fout) : null,
      knop));
}

function sectie(titel, kaarten, leeg) {
  return el("section", { class: "sectie" },
    el("h2", {}, titel, " ", el("span", { class: "tel" }, String(kaarten.length))),
    kaarten.length ? kaarten : el("p", { class: "leeg" }, leeg));
}

// ---------- meldingen in de app (Web Push) ----------
// Op de iPhone werkt dit alleen als de studio op het beginscherm staat.
const pushKan = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && !!cfg.pushSleutel;
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
const losseApp = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
let pushAan = false;

function sleutelBytes(b64) {
  const s = (b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}
async function controleerPush() {
  if (!pushKan || demo || Notification.permission !== "granted") return (pushAan = false);
  const reg = await navigator.serviceWorker.getRegistration();
  pushAan = !!(reg && (await reg.pushManager.getSubscription()));
  return pushAan;
}
async function zetPushAan(knop) {
  knop.disabled = true;
  try {
    if ((await Notification.requestPermission()) !== "granted") {
      melding("Meldingen staan uit. Zet ze aan bij Instellingen > Meldingen.");
      return;
    }
    const reg = await navigator.serviceWorker.ready;
    const abo = (await reg.pushManager.getSubscription())
      || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: sleutelBytes(cfg.pushSleutel) }));
    const j = abo.toJSON();
    const apparaat = ios ? "iPhone" : /Android/.test(navigator.userAgent) ? "Android" : "Computer";
    const { error } = await sb.from("push_abonnementen").insert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, apparaat });
    if (error && error.code !== "23505") throw error; // 23505: dit toestel stond er al
    pushAan = true;
    melding("Meldingen staan aan op dit toestel.");
    route();
  } catch (err) {
    console.error(err);
    melding("Meldingen aanzetten lukte niet. Probeer het opnieuw.");
  } finally {
    knop.disabled = false;
  }
}
async function zetPushUit() {
  const reg = await navigator.serviceWorker.getRegistration();
  const abo = reg && (await reg.pushManager.getSubscription());
  if (abo) {
    await sb.from("push_abonnementen").delete().eq("endpoint", abo.endpoint);
    await abo.unsubscribe();
  }
  pushAan = false;
  melding("Meldingen staan uit op dit toestel.");
  route();
}
function meldingenBlok() {
  if (demo) return null;
  if (ios && !losseApp) {
    return el("div", { class: "blok vast push" },
      el("strong", {}, "Meldingen krijgen?"),
      el("p", { class: "uitleg" }, "Zet de studio eerst op je beginscherm: tik op de deelknop en kies Zet op beginscherm. Open hem daarna vanaf je beginscherm."));
  }
  if (!pushKan || pushAan) return null;
  const knop = el("button", { class: "knop", type: "button", onclick: () => zetPushAan(knop) }, "Meldingen aanzetten");
  return el("div", { class: "blok vast push" },
    el("strong", {}, "Krijg een melding als er iets klaarstaat"),
    el("p", { class: "uitleg" }, "Een concept, een video of een aanpassing. Tikken opent meteen de studio."),
    knop);
}

const openLijsten = new Set(); // welke lijsten jij hebt opengeklapt, zodat verversen ze niet dichtklapt
function inklapbaar(naam, lijst, leeg) {
  const breed = matchMedia("(min-width: 900px)").matches;
  return el("details", { class: "dicht", open: breed || openLijsten.has(naam), ontoggle: (e) => openLijsten[e.target.open ? "add" : "delete"](naam) },
    el("summary", {}, `${naam} (${lijst.length})`), sectie(naam, lijst.map(kaartVideo), leeg));
}

// ---------- avondrapport: kort op het startscherm, alles op #/rapport ----------
let rapport = null;
async function laadRapport() {
  if (demo) { rapport = DEMO_RAPPORT; return; }
  const { data, error } = await sb.storage.from("videos").download(`rapport/laatste.json?t=${Date.now()}`).catch((err) => ({ error: err }));
  if (error || !data) return;
  try { rapport = JSON.parse(await data.text()); } catch { /* dan blijft het vorige staan */ }
}
const DEMO_RAPPORT = { datum: "di 22 dec", totaal: 522, platforms: [{ platform: "tiktok", nieuw: 241, volgers: 612 }, { platform: "instagram", nieuw: 281, volgers: 453 }, { platform: "youtube", nieuw: 0, volgers: 3, later: true }],
  goed: "Eén hele zin meteen in beeld hield mensen vast.", beter: "76% klikt op Instagram binnen 3 seconden weg.", volgende: "Laat binnen 4 seconden iets gebeuren.", concept: "Oma's koekjes op kerstavond. Komt zo in de app, jij keurt.", samenvatting: "Voorbeeld met verzonnen cijfers.",
  videos: [{ nr: "07", titel: "Snow globe", weergaven: 431, likes: 15, kijk: [{ platform: "instagram", seconden: 3.8, bekeken: 27, weg: 76 }] }], lessen: [{ les: "Zet de hele zin meteen in beeld.", zeker: "matig" }, { les: "Begin met een figuurtje dat iets doet.", zeker: "laag" }] };
function rapportKern(r) {
  const regel = (icoon, kop, tekst) => (tekst ? el("p", { class: "rap-regel" }, el("span", { "aria-hidden": "true" }, icoon), el("span", {}, el("b", {}, `${kop} `), tekst)) : null);
  return [
    el("p", { class: "groot-getal" }, `+${getal(r.totaal)}`, el("span", {}, " weergaven")),
    el("div", { class: "rap-platforms" }, (r.platforms || []).map((p) => el("div", {}, el("span", { class: "tegel-kop" }, platformStip(p.platform), pfNaam(p.platform)),
      el("b", {}, p.later ? "telt later" : `+${getal(p.nieuw)}`), p.volgers == null ? null : el("span", { class: "tegel-sub" }, `${getal(p.volgers)} volgers`)))),
    ...(r.mislukt ? [regel("😴", "Analyse", "lukte niet. De vorige lessen blijven gelden.")] : [regel("✅", "Goed:", r.goed), regel("⚠️", "Kan beter:", r.beter), regel("🧪", "Volgende video:", r.volgende)])];
}
// Eén smalle regel, standaard dicht. Een stip betekent: nog niet bekeken. Het nieuwe rapport vervangt elke avond het vorige.
let rapportOpen = false;
const rapportId = () => rapport.gemaakt || rapport.datum;
const rapportGezien = () => { try { localStorage.setItem("rapport-gezien", rapportId()); } catch { /* dan blijft de stip staan */ } };
function rapportBlok() {
  if (!rapport) return null;
  const stip = localStorage.getItem("rapport-gezien") === rapportId() ? null : el("span", { class: "rap-nieuw", role: "img", "aria-label": "Nieuw" });
  const blok = el("details", { class: "rap-balk", open: rapportOpen },
    el("summary", {}, el("span", { class: "rap-titel" }, el("span", { "aria-hidden": "true" }, "📊 "), "Avondrapport", stip), el("span", { class: "rap-kort" }, `+${getal(rapport.totaal)} weergaven`)),
    el("div", { class: "rap-in" }, rapportKern(rapport).slice(1), el("a", { class: "link", href: "#/rapport" }, `Alles van ${rapport.datum} ›`)));
  blok.addEventListener("toggle", () => { rapportOpen = blok.open; if (blok.open) { rapportGezien(); stip?.remove(); } });
  return blok;
}
function rapportScherm() {
  const terug = el("a", { class: "terug", href: "#/" }, "‹ Start"), r = rapport;
  if (!r) return toon(terug, el("h1", {}, "Avondrapport"), el("p", { class: "leeg" }, "Er is nog geen rapport. Het komt elke avond om 22:00, als je laptop aanstaat (de rapporten draaien daar nog)."));
  rapportGezien();
  toon(terug, el("h1", { class: "rap-kop" }, `📊 Avondrapport · ${r.datum}`),
    el("div", { class: "rapport" }, rapportKern(r), r.concept ? el("p", { class: "rap-regel" }, el("span", { "aria-hidden": "true" }, "💡"), el("span", {}, el("b", {}, "Nieuw concept: "), r.concept)) : null),
    r.samenvatting ? el("p", {}, r.samenvatting) : null,
    el("h2", {}, "🎬 Nieuwste video's"),
    el("div", { class: "weergaven" }, (r.videos || []).map((v) => el("div", { class: "blok" }, el("strong", {}, v.titel), el("div", {}, `${getal(v.weergaven)} weergaven · ${getal(v.likes)} likes`),
      (v.kijk || []).map((k) => el("div", { class: "uitleg" }, platformStip(k.platform), `${pfNaam(k.platform)}: ${getal(k.seconden)} s gekeken${k.bekeken ? ` (${k.bekeken}%)` : ""}${k.weg == null ? "" : ` · ${k.weg}% klikt snel weg`}`))))),
    r.lessen?.length ? el("h2", {}, "🧠 Dit neemt Claude mee") : null,
    r.lessen?.length ? el("ul", { class: "lessen" }, r.lessen.map((l) => el("li", {}, l.les, l.zeker === "laag" ? el("span", { class: "uitleg" }, " (nog onzeker)") : null))) : null);
}

// ---------- uploaddagen ----------
// Eén regel per video per dag, uit de planning en uit wat echt geplaatst is.
function uploadLijst() {
  const regels = new Map();
  const gehad = new Set(); // video + platform die al online staan of nog komen
  const zet = (moment, sleutel, nr, titel, platform, soort) => {
    const d = dagNL(moment);
    const k = `${d}|${sleutel}|${soort}`;
    if (!regels.has(k)) regels.set(k, { dag: d, moment, nr, titel, soort, platforms: new Set() });
    regels.get(k).platforms.add(platform);
    if (soort !== "mislukt") gehad.add(`${sleutel}|${platform}`);
  };
  // Niet elke geplaatste post weet bij welke video hij hoort: dan via de inplanning, anders via de tijd.
  const nrVan = (p) => p.video_nr
    || inplanningen.find((i) => `plan-${i.id}` === p.post_id)?.video_nr
    || inplanningen.find((i) => i.status === "geplaatst" && i.platforms.includes(p.platform) && Math.abs(Date.parse(i.tijd) - Date.parse(p.geplaatst)) < 15 * 60000)?.video_nr;
  const titelBij = (nr) => videos.find((v) => v.nr === nr)?.titel;
  for (const p of geplaatstePosts) {
    const nr = nrVan(p);
    const titel = titelBij(nr) || (/\/stories\//.test(p.url || "") ? "Instagram Story" : videoNaam({ ...p, video_nr: nr }));
    zet(p.geplaatst, nr ? `v${nr}` : p.post_id, nr, titel, p.platform, "geplaatst");
  }
  const online = new Set(gehad); // tot hier alleen wat echt geplaatst is
  const rij = (i, pf, soort) => zet(i.tijd, `v${i.video_nr}`, i.video_nr, titelBij(i.video_nr) || eersteRegel(i.caption) || `Video ${i.video_nr}`, pf, soort);
  for (const i of inplanningen) {
    for (const pf of i.platforms) {
      if (LOPEND.includes(i.status) && i.status !== "annuleren") rij(i, pf, "gepland");
      else if (i.status === "geplaatst" && !online.has(`v${i.video_nr}|${pf}`)) rij(i, pf, pf === "tiktok" && i.links?.tiktok === "inbox" ? "concept" : "geplaatst");
    }
  }
  // Mislukt alleen tonen als het daarna niet alsnog gelukt of opnieuw ingepland is.
  for (const i of inplanningen.filter((x) => x.status === "mislukt")) {
    for (const pf of i.platforms) if (!gehad.has(`v${i.video_nr}|${pf}`)) rij(i, pf, "mislukt");
  }
  return [...regels.values()].sort((a, b) => Date.parse(a.moment) - Date.parse(b.moment));
}

const UPLOAD_SOORT = { gepland: ["Ingepland", "wacht"], geplaatst: ["Geplaatst", "goedgekeurd"], concept: ["Zelf plaatsen in TikTok", "script"], mislukt: ["Niet gelukt", "feedback"] };
const uur = (iso) => new Date(iso).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" });
const langeDag = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const weekdag = (d) => (new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7; // maandag = 0
const WEEKDAGEN = ["ma", "di", "wo", "do", "vr", "za", "zo"];
let planMaand = null; // "2026-12"
let planDag = null; // gekozen dag, of null voor de hele maand

function uploadKaart(u) {
  const [tekst, soort] = UPLOAD_SOORT[u.soort];
  const bekend = u.nr && videos.some((v) => v.nr === u.nr);
  return el(bekend ? "a" : "div", { class: `kaart upload ${u.soort}`, href: bekend ? `#/video/${u.nr}` : null },
    el("div", { class: "uur" }, uur(u.moment)),
    el("div", { class: "tekst" },
      el("span", { class: "titel" }, u.titel),
      el("div", { class: "chips" }, chip(tekst, soort), [...u.platforms].map((pf) => chip(pfNaam(pf), "online")))));
}

// Een vakje voor één dag, in de weekstrook en in de maandkalender.
function dagVak(d, lijst, { kies, gekozen = false, naam = false }) {
  const soorten = ["gepland", "geplaatst", "concept", "mislukt"].filter((s) => lijst.some((u) => u.soort === s));
  const hoofd = ["mislukt", "concept"].find((s) => soorten.includes(s)) || soorten[0];
  const uitleg = lijst.length ? soorten.map((s) => `${lijst.filter((u) => u.soort === s).length} ${UPLOAD_SOORT[s][0].toLowerCase()}`).join(", ") : "niets";
  return el("button", {
    type: "button", onclick: kies, "aria-pressed": String(gekozen), "aria-label": `${langeDag(d)}: ${uitleg}`,
    class: `dagvak${hoofd ? ` ${hoofd}` : ""}${d === dagNL() ? " vandaag" : ""}${gekozen ? " gekozen" : ""}`,
  },
    naam ? el("span", { class: "dagnaam" }, WEEKDAGEN[weekdag(d)]) : null,
    el("span", { class: "dagnr" }, String(Number(d.slice(8)))),
    el("span", { class: "dagtel" }, lijst.length ? `${lijst.length}×` : ""));
}

const legenda = () => el("div", { class: "legenda" },
  ["gepland", "geplaatst", "concept", "mislukt"].map((s) => el("span", {}, el("span", { class: `blokje ${s}`, "aria-hidden": "true" }), UPLOAD_SOORT[s][0])));

function planningScherm() {
  const alle = uploadLijst();
  planMaand ||= dagNL().slice(0, 7);
  const eerste = `${planMaand}-01`;
  const naarMaand = (n) => {
    planMaand = plusDagen(eerste, n > 0 ? 32 : -1).slice(0, 7);
    planDag = null;
    planningScherm();
  };
  const dagen = [];
  for (let d = eerste; d.startsWith(planMaand); d = plusDagen(d, 1)) dagen.push(d);
  const van = (d) => alle.filter((u) => u.dag === d);
  const uploadDagen = [...new Set(alle.filter((u) => u.dag.startsWith(planMaand)).map((u) => u.dag))];
  const toonDagen = planDag ? [planDag] : uploadDagen;
  toon(
    el("div", { class: "maand-kop" },
      el("button", { type: "button", class: "rond", "aria-label": "Vorige maand", onclick: () => naarMaand(-1) }, "‹"),
      el("h1", {}, new Date(`${eerste}T12:00:00Z`).toLocaleDateString("nl-NL", { month: "long", year: "numeric", timeZone: "UTC" })),
      el("button", { type: "button", class: "rond", "aria-label": "Volgende maand", onclick: () => naarMaand(1) }, "›")),
    el("p", { class: "samen" }, uploadDagen.length === 1 ? "1 uploaddag deze maand" : `${uploadDagen.length} uploaddagen deze maand`),
    el("div", { class: "plan-raster" },
      el("div", { class: "paneel" },
        el("div", { class: "maand" },
          WEEKDAGEN.map((w) => el("span", { class: "weekkop" }, w)),
          Array.from({ length: weekdag(eerste) }, () => el("span", {})),
          dagen.map((d) => dagVak(d, van(d), { gekozen: planDag === d, kies: () => { planDag = planDag === d ? null : d; planningScherm(); } }))),
        legenda()),
      el("div", {},
        planDag ? el("button", { type: "button", class: "uitlog", onclick: () => { planDag = null; planningScherm(); } }, "Toon de hele maand") : null,
        toonDagen.length
          ? toonDagen.map((d) => sectie(langeDag(d), van(d).map(uploadKaart), "Op deze dag wordt niets geüpload."))
          : el("p", { class: "leeg" }, "Deze maand staat er nog niets."))),
    demo ? el("p", { class: "uitleg" }, "Voorbeeldweergave met verzonnen gegevens.") : null);
}

function tegel(kop, getalTekst, onder, href, klasse = "", onclick = null) {
  return el("a", { class: `tegel ${klasse}`, href, onclick },
    el("span", { class: "tegel-kop" }, kop),
    el("span", { class: "tegel-getal" }, getalTekst),
    el("span", { class: "tegel-sub" }, onder));
}

function overzicht(aantalWacht) {
  const alle = uploadLijst();
  const vandaag = dagNL();
  const maandag = plusDagen(vandaag, -weekdag(vandaag));
  const week = Array.from({ length: 7 }, (_, n) => plusDagen(maandag, n));
  const gepland = alle.filter((u) => u.soort === "gepland");
  const volgende = gepland.find((u) => Date.parse(u.moment) > Date.now());
  const dezeWeek = alle.filter((u) => u.soort === "geplaatst" && week.includes(u.dag)).length;
  return el("div", { class: "overzicht" },
    el("div", { class: "tegels dash" },
      tegel("Wacht op jou", String(aantalWacht), aantalWacht ? "om te bekijken" : "alles is bekeken", "#/", "merk-vlak",
        (e) => { e.preventDefault(); document.querySelector(".kolommen")?.scrollIntoView({ behavior: "smooth" }); }),
      tegel("Volgende upload", volgende ? korteDag(volgende.dag) : "–", volgende ? `om ${uur(volgende.moment)}` : "niets ingepland", "#/planning", "blauw-vlak"),
      tegel("Ingepland", String(gepland.length), "uploads klaar", "#/planning", "paars-vlak"),
      tegel("Deze week", String(dezeWeek), "geplaatst · bekijk weergaven", "#/weergaven", "groen-vlak")),
    el("section", { class: "paneel" },
      el("h2", {}, "Deze week"),
      el("div", { class: "week" }, week.map((d) => dagVak(d, alle.filter((u) => u.dag === d), {
        naam: true, kies: () => { planDag = d; planMaand = d.slice(0, 7); location.hash = "#/planning"; },
      }))),
      legenda()));
}

function startScherm() {
  const wachtConcepten = concepten.filter((c) => c.status === "wacht");
  // Video's met open feedback staan apart: daar is Claude mee bezig, niet jij.
  const metFeedback = videos.filter((v) => v.status !== "online" && openFeedback(v.nr).length)
    .sort((a, b) => (b.voorrang ? Date.parse(b.voorrang) : 0) - (a.voorrang ? Date.parse(a.voorrang) : 0));
  const zonderFb = videos.filter((v) => !metFeedback.includes(v));
  const wachtVideos = zonderFb.filter((v) => v.status === "wacht" || v.status === "aangepast");
  const aangevraagd = aanvragen.filter(loopt);
  const ingepland = zonderFb.filter((v) => v.status === "goedgekeurd" && lopend(v.nr));
  const goed = zonderFb.filter((v) => v.status === "goedgekeurd" && !lopend(v.nr));
  const online = videos.filter((v) => v.status === "online");
  toon(
    meldingenBlok(),
    overzicht(wachtConcepten.length + wachtVideos.length),
    rapportBlok(),
    el("div", { class: "kolommen" },
      el("div", {},
        sectie("Wacht op jou", [...wachtConcepten.map(kaartConcept), ...wachtVideos.map(kaartVideo)], "Niets te doen. Alles is bekeken."),
        metFeedback.length ? sectie("Feedback gegeven", metFeedback.map(kaartVideo), "") : null,
        aangevraagd.length ? sectie("Aangevraagd", aangevraagd.map(kaartAanvraag), "") : null,
        ingepland.length ? sectie("Ingepland", ingepland.map(kaartVideo), "") : null),
      inklapbaar("Goedgekeurd", goed, "Nog niets goedgekeurd."),
      inklapbaar("Online", online, "Nog niets gemarkeerd als online.")),
    demo ? el("p", { class: "uitleg" }, "Voorbeeldweergave: niets wordt echt opgeslagen.") : null,
    !demo && pushAan ? el("button", { class: "uitlog", type: "button", onclick: zetPushUit }, "Meldingen uitzetten op dit toestel") : null,
    !demo ? el("button", { class: "uitlog", type: "button", onclick: uitloggen }, "Uitloggen") : null,
  );
}

// Tekstvak met snelknoppen. Inspreken kan met de microfoon van het toetsenbord.
function tekstvak(id, placeholder, snel = []) {
  const vak = el("textarea", { id, rows: "4", placeholder, maxlength: "2000" });
  const knoppen = snel.map((label) => el("button", { type: "button", class: "snel", onclick: () => {
    vak.value = (vak.value.trim() ? vak.value.trim() + " " : "") + label + ".";
    vak.focus();
  } }, `+ ${label}`));
  return { vak, knoppen: knoppen.length ? el("div", { class: "snelknoppen" }, knoppen) : null };
}

function feedbackLijst(v, speler) {
  const lijst = feedback.filter((f) => f.video_nr === v.nr);
  if (!lijst.length) return null;
  return el("section", { class: "sectie" },
    el("h2", {}, "Feedback ", el("span", { class: "tel" }, String(lijst.length))),
    lijst.map((f) => {
      const [tekst, soort] = FEEDBACK_STATUS[f.status] || [f.status, "online"];
      const waar = f.over === "caption" ? "Caption" : el("button", { type: "button", class: "tijdlink", onclick: () => {
        speler.currentTime = Number(f.tijdstip_s) || 0;
        speler.scrollIntoView({ behavior: "smooth", block: "center" });
      } }, `Bij ${tijd(f.tijdstip_s)}`);
      return el("div", { class: "blok fb" },
        el("span", { class: "label" }, waar, ` · versie ${f.versie} · ${datum(f.gemaakt)}`),
        f.tekst,
        el("div", { class: "chips" }, chip(tekst, soort)),
        f.voortgang ? el("span", { class: "voortgang" }, f.voortgang) : null,
        f.antwoord ? el("p", { class: "antwoord" }, f.antwoord) : null);
    }));
}

// Onder een geplaatste video: de cijfers per platform, en hoeveel weergaven er per dag bij kwamen.
async function videoCijfers(nr, lijst = null) {
  let posts, metingen;
  if (demo) {
    posts = lijst || demoStatistieken().posts.filter((p) => p.video_nr === nr);
    metingen = posts.filter((p) => p.gemeten).flatMap((p) => [3, 2, 1, 0].map((t) => ({ id: p.id, dag: plusDagen(dagNL(), -t), weergaven: Math.round(p.weergaven * (1 - t * 0.2)) })));
  } else {
    const p = lijst ? { data: lijst } : await sb.from("stat_posts").select("*").eq("video_nr", nr).order("geplaatst");
    if (p.error || !p.data.length) return null;
    posts = p.data;
    const d = await sb.from("stat_posts_dag").select("id,dag,weergaven").in("id", posts.map((x) => x.id)).order("dag");
    metingen = d.data || [];
  }
  if (!posts.length) return null;
  const pfs = Object.keys(STAT_PLATFORM).filter((pf) => posts.some((p) => p.platform === pf));
  const som = (pf, k) => { const w = posts.filter((p) => (!pf || p.platform === pf) && p[k] != null); return w.length ? w.reduce((s, p) => s + p[k], 0) : null; };
  // Groei per dag: het verschil met de vorige meting. Wat er bij de eerste meting stond, telt op de dag van plaatsen.
  const groei = {}, vorige = {};
  for (const m of metingen) {
    const p = posts.find((x) => x.id === m.id), dag = m.id in vorige ? m.dag : dagNL(p.geplaatst);
    const g = (groei[dag] ||= {});
    g[p.platform] = (g[p.platform] || 0) + Math.max(0, (m.weergaven || 0) - (vorige[m.id] || 0));
    vorige[m.id] = m.weergaven || 0;
  }
  const kop = (eerste, totaal) => el("thead", {}, el("tr", {}, el("th", {}, eerste), pfs.map((pf) => el("th", {}, platformStip(pf), pfNaam(pf))), totaal && pfs.length > 1 ? el("th", {}, "Totaal") : null));
  const rij = (naam, f) => el("tr", {}, el("th", { scope: "row" }, naam), pfs.map((pf) => el("td", {}, getal(f(pf)))), pfs.length > 1 ? el("td", {}, getal(f(null))) : null);
  const gemeten = posts.map((p) => p.gemeten).filter(Boolean).sort().at(-1);
  const dagen = Object.keys(groei).sort().reverse().slice(0, 30);
  return el("section", { class: "sectie" },
    el("h2", {}, "Cijfers"),
    el("table", { class: "vergelijk" }, kop("", true), el("tbody", {}, [["Weergaven", "weergaven"], ["Likes", "likes"], ["Reacties", "reacties"], ["Shares", "shares"], ["Opgeslagen", "saves"]].map(([n, k]) => rij(n, (pf) => som(pf, k))))),
    dagen.length ? el("h2", {}, "Nieuwe weergaven per dag") : null,
    dagen.length ? el("table", { class: "vergelijk" }, kop("Dag", true), el("tbody", {}, dagen.map((d) => rij(korteDag(d), (pf) => (pf ? groei[d][pf] ?? null : Object.values(groei[d]).reduce((a, b) => a + b, 0)))))) : null,
    el("p", { class: "uitleg" }, gemeten ? `Laatst gemeten ${datum(gemeten)}. Een nieuwe video begint soms op 0: de eerste cijfers komen later.` : "Nog geen cijfers. Die komen kort na het plaatsen."));
}

// ---------- weergaven: elke geplaatste video, nieuwste eerst; tik erop voor het aantal ----------
const somVan = (lijst, k) => { const w = lijst.filter((p) => p[k] != null); return w.length ? w.reduce((s, p) => s + p[k], 0) : null; };
async function geplaatsteVideos() {
  const st = await laadStatistieken().catch(() => null);
  if (!st) return null;
  const groepen = {};
  for (const p of st.posts) (groepen[p.video_nr || eersteRegel(p.tekst).slice(0, 60) || p.id] ||= []).push(p);
  for (const v of videos) if (v.status === "online") groepen[v.nr] ||= []; // staat online, maar er zijn nog geen cijfers
  return Object.entries(groepen).map(([sleutel, posts]) => ({ sleutel, posts, video: videos.find((v) => v.nr === sleutel) || null, op: posts.map((p) => p.geplaatst).sort()[0] || "" }))
    .map((g) => ({ ...g, titel: g.video?.titel || (g.posts.some((p) => /\/stories\//.test(p.url || "")) ? "Instagram Story" : g.posts[0] ? videoNaam(g.posts[0]) : g.sleutel), weergaven: somVan(g.posts, "weergaven") }))
    .sort((a, b) => b.op.localeCompare(a.op));
}
async function weergavenScherm(sleutel, actueel) {
  const lijst = await geplaatsteVideos();
  if (!actueel()) return;
  if (!lijst) return toon(el("a", { class: "terug", href: "#/" }, "‹ Start"), el("p", { class: "leeg" }, "De weergaven laden niet. Probeer het zo nog een keer."));
  if (!sleutel) return toon(el("a", { class: "terug", href: "#/" }, "‹ Start"), el("h1", {}, "Weergaven"),
    el("p", { class: "uitleg" }, "Al je geplaatste video's, de nieuwste eerst. Tik op een video voor de aantallen."),
    lijst.length ? el("div", { class: "weergaven" }, lijst.map((g) => el("a", { class: "kaart", href: `#/weergaven/${encodeURIComponent(g.sleutel)}` },
      posters[g.sleutel] ? el("img", { src: posters[g.sleutel], alt: "" }) : el("div", { class: "geen" }),
      el("div", { class: "tekst" },
        el("span", { class: "soort" }, g.op ? `Geplaatst ${datum(g.op)}` : "Online"),
        el("span", { class: "titel" }, g.titel),
        el("span", { class: "aantal" }, g.weergaven == null ? "Nog geen cijfers" : `${getal(g.weergaven)} weergaven`))))) : el("p", { class: "leeg" }, "Er is nog niets geplaatst."));
  const g = lijst.find((x) => x.sleutel === sleutel);
  const terug = el("a", { class: "terug", href: "#/weergaven" }, "‹ Weergaven");
  if (!g) return toon(terug, el("p", { class: "leeg" }, "Deze video is niet gevonden."));
  const cijfers = g.posts.length ? await videoCijfers(null, g.posts).catch(() => null) : null;
  if (!actueel()) return;
  toon(terug, el("h1", {}, g.titel),
    el("p", { class: "groot-getal" }, getal(g.weergaven), el("span", {}, " weergaven")),
    g.posts.length ? el("div", { class: "tegels" }, Object.keys(STAT_PLATFORM).map((pf) => {
      const p = g.posts.filter((x) => x.platform === pf);
      return el("div", { class: "tegel" }, el("span", { class: "tegel-kop" }, platformStip(pf), pfNaam(pf)),
        el("span", { class: "tegel-getal" }, p.length ? getal(somVan(p, "weergaven")) : "–"),
        el("span", { class: "tegel-label" }, p.length ? "weergaven" : "niet geplaatst"));
    })) : el("p", { class: "leeg" }, "Van deze video zijn nog geen cijfers."),
    cijfers, g.video ? el("a", { class: "link", href: `#/video/${g.video.nr}` }, "Bekijk de video") : null);
}

// Video naar een vriend sturen of op de telefoon bewaren. Delen opent het deelmenu van de telefoon (WhatsApp, op iPhone ook Bewaar video).
function deelKnoppen(v) {
  if (demo || !v.video_pad) return null;
  const naam = `${v.nr}-${v.titel.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "video"}.mp4`;
  const kanDelen = !!navigator.canShare?.({ files: [new File([""], naam, { type: "video/mp4" })] });
  const label = ios ? "📤 Delen of bewaren" : "📤 Delen";
  let bestand = null;
  const deel = kanDelen && el("button", { class: "knop rand", type: "button", onclick: async () => {
    deel.disabled = true;
    try {
      if (!bestand) {
        deel.textContent = "Video ophalen…";
        const { data, error } = await sb.storage.from("videos").download(v.video_pad);
        if (error) throw error;
        bestand = new File([data], naam, { type: "video/mp4" });
      }
      await navigator.share({ files: [bestand] });
      deel.textContent = label;
    } catch (err) {
      // Duurde het ophalen lang, dan wil de telefoon een nieuwe tik. De video is dan al binnen.
      if (err.name === "NotAllowedError" && bestand) deel.textContent = "Klaar! Tik om te delen";
      else {
        deel.textContent = label;
        if (err.name !== "AbortError") { console.error(err); melding("Dat lukte niet. Probeer het opnieuw."); }
      }
    }
    deel.disabled = false;
  } }, label);
  const bewaar = !(ios && kanDelen) && el("button", { class: "knop rand", type: "button", onclick: async () => {
    const { data, error } = await sb.storage.from("videos").createSignedUrl(v.video_pad, LINK_GELDIG, { download: naam });
    if (error) return melding("Downloaden lukte niet. Probeer het opnieuw.");
    location.href = data.signedUrl;
  } }, "⬇️ Downloaden");
  return el("div", { class: "rij" }, deel || null, bewaar || null);
}

async function videoScherm(nr, actueel = () => true) {
  const v = videos.find((x) => x.nr === nr);
  if (!v) return toon(el("a", { class: "terug", href: "#/" }, "‹ Start"), el("p", { class: "leeg" }, "Deze video bestaat niet (meer)."));

  const liggend = v.formaat === "liggend";
  const versie = `${v.nr}-v${v.versie}`;
  const speler = el("video", { class: liggend ? "liggend" : null, "data-versie": versie, controls: true, playsinline: true, preload: "metadata", poster: posters[v.nr] || null });
  if (!demo && v.video_pad) {
    const { data } = await sb.storage.from("videos").createSignedUrl(v.video_pad, LINK_GELDIG);
    if (data) speler.src = data.signedUrl;
  }
  if (!actueel()) return;
  // Wordt het scherm ververst terwijl je op pauze staat, dan blijf je op dezelfde plek in de video.
  const plek = document.querySelector(`video[data-versie="${versie}"]`)?.currentTime;
  if (plek) speler.addEventListener("loadedmetadata", () => (speler.currentTime = plek), { once: true });

  const acties = el("div", { class: "rechts" });
  let modus = "rust"; // rust | feedback
  let over = "video";

  const fbKnop = el("button", { class: "knop rand", type: "button", onclick: () => {
    speler.pause();
    modus = "feedback";
    teken();
  } });
  const zetFbKnop = () => (fbKnop.textContent = `Feedback bij ${tijd(speler.currentTime)}`);
  speler.addEventListener("timeupdate", zetFbKnop);
  speler.addEventListener("seeked", zetFbKnop);
  zetFbKnop();

  function feedbackFormulier() {
    const t = speler.currentTime;
    const opVideo = over === "video";
    const { vak, knoppen } = tekstvak("fb", opVideo ? `Wat moet er anders bij ${tijd(t)}? Typ of spreek in.` : "Wat moet er anders aan de caption?", opVideo ? SNEL_VIDEO : SNEL_CAPTION);
    const tab = (naam, tekst) => el("button", { type: "button", class: `tab${over === naam ? " actief" : ""}`, "aria-pressed": String(over === naam), onclick: () => {
      over = naam;
      teken();
    } }, tekst);
    const fout = el("p", { class: "fout", role: "alert" });
    const stuur = el("button", { class: "knop", type: "submit" }, "Stuur naar Claude");
    const form = el("form", { class: "fbform", onsubmit: async (e) => {
      e.preventDefault();
      const tekst = vak.value.trim();
      if (!tekst) return (fout.textContent = "Schrijf eerst wat er anders moet.");
      stuur.disabled = true;
      try {
        const rij = { video_nr: v.nr, versie: v.versie, over, tijdstip_s: opVideo ? Math.round(t * 10) / 10 : null, tekst };
        const demoRij = await bewaar("feedback", "insert", rij);
        if (!demo) await laadAlles();
        else if (demoRij) feedback = window.feedback;
        melding("Verstuurd naar de server");
        modus = "rust";
        teken();
      } catch (err) {
        console.error(err);
        fout.textContent = "Versturen lukte niet. Probeer het opnieuw.";
        stuur.disabled = false;
      }
    } },
      el("div", { class: "tabs", role: "group", "aria-label": "Feedback over" }, tab("video", `Video bij ${tijd(t)}`), tab("caption", "Caption")),
      el("label", { for: "fb", class: "verborgen" }, "Wat moet er anders?"),
      vak, knoppen,
      el("p", { class: "uitleg" }, "Inspreken: tik op de microfoon van je toetsenbord."),
      fout,
      el("div", { class: "rij" },
        el("button", { class: "knop rand smal", type: "button", onclick: () => {
          modus = "rust";
          teken();
        } }, "Annuleren"),
        stuur));
    setTimeout(() => vak.focus(), 0);
    return form;
  }

  // Twee keer tikken: terugzetten kan niet in de app.
  function onlineKnop() {
    let zeker = false;
    const knop = el("button", { class: "uitlog", type: "button", onclick: async () => {
      if (!zeker) {
        zeker = true;
        knop.textContent = "Zeker weten? Tik nog een keer. De video gaat dan naar Online en wordt niet meer aangepast.";
        return;
      }
      knop.disabled = true;
      try {
        await zetOnline(v);
        melding("Staat bij Online");
        teken();
      } catch (err) {
        console.error(err);
        melding("Dat lukte niet. Probeer het opnieuw.");
        knop.disabled = false;
      }
    } }, "Ik heb hem zelf al geplaatst");
    return knop;
  }

  const delen = deelKnoppen(v);
  const teken = () => {
    const knoppen = [];
    const plan = lopend(v.nr);
    const vorige = laatste(v.nr);
    if (v.status === "online") {
      knoppen.push(el("p", { class: "uitleg" }, "Deze video staat online en blijft zoals hij is."));
      if (vorige && ["geplaatst", "mislukt"].includes(vorige.status)) knoppen.push(planBlok(v, vorige, teken));
    } else if (modus === "feedback") {
      knoppen.push(feedbackFormulier());
    } else {
      if (v.status === "wacht" || v.status === "aangepast") {
        knoppen.push(el("button", { class: "knop", type: "button", onclick: (e) => wijzig(e, "goedgekeurd", "Goedgekeurd") }, "Goedkeuren"));
      } else if (v.status === "goedgekeurd") {
        knoppen.push(el("div", { class: "goed" }, el("b", {}, "Goedgekeurd"), el("br"), v.goedgekeurd_op ? `Op ${datum(v.goedgekeurd_op)}.` : ""));
        if (plan) knoppen.push(planBlok(v, plan, teken));
        else {
          if (vorige && ["mislukt", "geannuleerd"].includes(vorige.status)) knoppen.push(planBlok(v, vorige, teken));
          knoppen.push(planFormulier(v, teken));
        }
      }
      knoppen.push(fbKnop);
      if (!plan) knoppen.push(onlineKnop());
      if (openFeedback(v.nr).some((f) => f.status !== "bezig")) {
        knoppen.push(el("button", { class: `knop rand${v.voorrang ? "" : " voorrang"}`, type: "button", onclick: async (e) => {
          e.currentTarget.disabled = true;
          try {
            await zetVoorrang(v, !v.voorrang);
            melding(v.voorrang ? "Voorrang: deze feedback is als eerste aan de beurt." : "Voorrang weggehaald.");
          } catch (err) {
            melding("Dat lukte niet. Probeer het opnieuw.");
            console.error(err);
          }
          teken();
        } }, v.voorrang ? "Voorrang weghalen" : "⚡ Voorrang geven"));
      }
      if (v.status === "goedgekeurd" && !plan) {
        knoppen.push(el("button", { class: "knop rand", type: "button", onclick: (e) => wijzig(e, "wacht", "Terug naar wachten") }, "Toch niet, terug naar wachten"));
      }
    }
    acties.replaceChildren(...[
      el("span", { class: "soort" }, `Video ${v.nr}${v.versie > 1 ? ` · versie ${v.versie}` : ""} · ${duur(v.duur_s)}${nummerNaam(v.nummer) ? ` · ${nummerNaam(v.nummer)}` : ""}`),
      el("h1", {}, v.titel),
      chip(STATUS[v.status] || v.status, v.status),
      el("p", { class: "uitleg" }, v.video_pad || demo ? `Dit is een verkleinde bekijkversie. ${kanPosten.length ? "Gepost wordt het echte bestand, in volle kwaliteit." : "Het echte bestand, in volle kwaliteit, staat op je laptop."}` : "De bekijkversie is opgeruimd om ruimte te maken. Het echte bestand staat op je laptop."),
      delen,
      v.caption ? el("div", { class: "blok" }, el("span", { class: "label" }, "Caption"), v.caption) : null,
      v.youtube_titel ? el("div", { class: "blok" }, el("span", { class: "label" }, "Titel op YouTube"), v.youtube_titel) : null,
      ...knoppen,
      feedbackLijst(v, speler),
      verwijderBlok(v)].filter((k) => k != null && k !== false));
  };
  async function wijzig(e, status, tekst) {
    e.currentTarget.disabled = true;
    try {
      await zetStatus(v, status);
      melding(tekst);
    } catch (err) {
      console.error(err);
      melding(err.nieuweVersie ? "Er is net een nieuwe versie. Bekijk die eerst." : "Dat lukte niet. Probeer het opnieuw.");
      if (err.nieuweVersie) { await laadAlles().catch(() => {}); return route(); }
    }
    teken();
  }
  const cijfers = v.status === "online" ? await videoCijfers(v.nr).catch(() => null) : null;
  if (!actueel()) return;
  teken();
  toon(el("a", { class: "terug", href: "#/" }, "‹ Start"), el("div", { class: `video-scherm${liggend ? " liggend" : ""}` }, speler, acties), cijfers);
}

// Een rij knoppen waarvan er precies één gekozen is.
function keuzerij(naam, opties, begin, bijKeuze = () => {}) {
  let gekozen = begin;
  const rij = el("div", { class: "snelknoppen", role: "radiogroup", "aria-label": naam });
  const teken = () => rij.replaceChildren(...opties.map(([w, t]) => el("button", {
    type: "button", role: "radio", "aria-checked": String(gekozen === w), class: `snel${gekozen === w ? " actief" : ""}`,
    onclick: () => { gekozen = w; teken(); bijKeuze(w); },
  }, t)));
  teken();
  return { rij, waarde: () => gekozen };
}

function aanvraagScherm() {
  const onderwerp = el("input", { id: "onderwerp", type: "text", maxlength: "300", required: true, placeholder: "Bijvoorbeeld: een vuurtoren in de sneeuw" });
  const uitleg = el("p", { class: "uitleg" }, SOORTEN[0][2]);
  const soort = keuzerij("Soort video", SOORTEN, SOORTEN[0][0], (w) => (uitleg.textContent = SOORTEN.find(([x]) => x === w)[2]));
  const liedje = nummers.length ? keuzerij("Liedje", nummers.map((n) => [n.id, n.titel]), nummers[0].id) : null;
  const morgen = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  const postdatum = el("input", { id: "postdatum", type: "date", min: morgen });
  const { vak } = tekstvak("toelichting", "Welk gevoel, welke plek, welk stuk van het nummer? Typ of spreek in.");
  const fout = el("p", { class: "fout", role: "alert" });
  const stuur = el("button", { class: "knop", type: "submit" }, "Vraag aan bij Claude");
  const form = el("form", { class: "inlog breed", onsubmit: async (e) => {
    e.preventDefault();
    if (onderwerp.value.trim().length < 2) return (fout.textContent = "Vul een idee of onderwerp in.");
    stuur.disabled = true;
    try {
      await bewaar("aanvragen", "insert", {
        onderwerp: onderwerp.value.trim(), soort: soort.waarde(), nummer: liedje ? liedje.waarde() : null,
        postdatum: postdatum.value || null, toelichting: vak.value.trim() || null,
      });
      if (!demo) await laadAlles();
      else aanvragen = window.aanvragen;
      melding("Aangevraagd. Je krijgt bericht als het concept klaar is.");
      location.hash = "#/";
    } catch (err) {
      console.error(err);
      fout.textContent = "Aanvragen lukte niet. Probeer het opnieuw.";
      stuur.disabled = false;
    }
  } },
    el("h1", {}, "Nieuwe video aanvragen"),
    el("label", { for: "onderwerp" }, "Idee of onderwerp"), onderwerp,
    el("span", { class: "labeltekst" }, "Bij welk liedje?"),
    liedje ? liedje.rij : el("p", { class: "uitleg" }, "Er staat nog geen liedje in de lijst."),
    el("a", { class: "link", href: "#/nummers" }, "+ Ander liedje toevoegen"),
    el("span", { class: "labeltekst" }, "Soort video"), soort.rij, uitleg,
    el("label", { for: "postdatum" }, "Gewenste postdatum (mag leeg)"), postdatum,
    el("label", { for: "toelichting" }, "Toelichting (mag leeg)"), vak,
    el("p", { class: "uitleg" }, "Claude bedenkt eerst een concept: wat je ziet, welk stuk van het nummer en de tekst in beeld. Pas als jij dat goedkeurt, wordt de video gemaakt. Je laptop moet daarvoor aan staan."),
    stuur, fout);
  const eerder = aanvragen.slice(0, 10);
  toon(el("a", { class: "terug", href: "#/" }, "‹ Start"), form,
    eerder.length ? sectie("Eerder aangevraagd", eerder.map(kaartAanvraag), "") : null);
  onderwerp.focus();
}

// ---------- liedjes: de lijst, en een nieuw liedje of een nieuwe versie uploaden ----------
// Met een voortgangsbalk, want een wav is al gauw 40 MB. Dat kan alleen met XMLHttpRequest.
// Een groot bestand gaat in stukken (pad.deel0van3, ...); de server plakt ze weer aan elkaar.
async function stuurAudio(bestand, pad, voortgang) {
  if (!demo && bestand.size > DEEL) {
    const n = Math.ceil(bestand.size / DEEL);
    for (let i = 0; i < n; i++) {
      const stuk = bestand.slice(i * DEEL, (i + 1) * DEEL, "application/octet-stream");
      await stuurAudio(stuk, `${pad}.deel${i}van${n}`, (deel) => voortgang((i + deel) / n));
    }
    return;
  }
  if (demo) {
    for (let i = 1; i <= 10; i++) { await new Promise((ok) => setTimeout(ok, 60)); voortgang(i / 10); }
    return;
  }
  const { data } = await sb.auth.getSession();
  if (!data.session) throw new Error("niet ingelogd");
  await new Promise((ok, fout) => {
    const x = new XMLHttpRequest();
    x.open("POST", `${cfg.supabaseUrl}/storage/v1/object/audio/${pad}`);
    x.setRequestHeader("apikey", cfg.supabaseKey);
    x.setRequestHeader("Authorization", `Bearer ${data.session.access_token}`);
    x.setRequestHeader("Content-Type", bestand.type.startsWith("audio/") ? bestand.type : "application/octet-stream");
    x.upload.onprogress = (e) => e.lengthComputable && voortgang(e.loaded / e.total);
    x.onload = () => (x.status >= 200 && x.status < 300 ? ok() : fout(new Error(`${x.status} ${x.responseText.slice(0, 200)}`)));
    x.onerror = () => fout(new Error("de verbinding viel weg"));
    x.send(bestand);
  });
}

function nummersScherm() {
  const mb = (n) => `${metKomma((n / 1048576).toFixed(1))} MB`;
  const kies = el("input", { id: "liedje", type: "file", accept: "audio/*,.wav,.flac,.mp3,.m4a,.aif,.aiff", onchange: () => gekozen() });
  const bestandTekst = el("p", { class: "uitleg" }, "Een wav of flac klinkt het best in je video's. Een mp3 mag ook.");
  const titel = el("input", { id: "liedtitel", type: "text", maxlength: "80", placeholder: "Naam van het liedje" });
  const lijst = nummers.length ? keuzerij("Van welk liedje?", nummers.map((n) => [n.id, n.titel]), nummers[0].id) : null;
  const deelNieuw = el("div", { class: "plan-deel" }, el("label", { for: "liedtitel" }, "Hoe heet het?"), titel);
  const deelVersie = lijst ? el("div", { class: "plan-deel" }, el("span", { class: "labeltekst" }, "Van welk liedje?"), lijst.rij,
    el("p", { class: "uitleg" }, "Nieuwe video's gebruiken daarna deze versie. Video's die al klaar zijn houden de oude.")) : null;
  const soort = lijst ? keuzerij("Nieuw liedje of nieuwe versie", [["nieuw", "Nieuw liedje"], ["versie", "Nieuwe versie van een bestaand liedje"]], "", () => werkBij()) : null;
  const wat = () => (soort ? soort.waarde() : "nieuw");
  const vraag = el("div", { class: "plan-deel" }, soort ? [el("span", { class: "labeltekst" }, "Is dit een nieuw liedje of een nieuwe versie van een bestaand liedje?"), soort.rij] : null, deelNieuw, deelVersie);
  const balkje = el("progress", { max: "1", value: "0", "aria-label": "Voortgang van het uploaden" });
  const stand = el("p", { class: "uitleg", role: "status" });
  const bezig = el("div", { class: "plan-deel" }, balkje, stand);
  const fout = el("p", { class: "fout", role: "alert" });
  const knop = el("button", { class: "knop", type: "submit" }, "Toevoegen");
  const bestand = () => kies.files[0] || null;
  function werkBij() {
    const b = bestand(), past = !!b && b.size <= MAX_UPLOAD && b.size > 0;
    vraag.hidden = !past;
    deelNieuw.hidden = wat() !== "nieuw";
    if (deelVersie) deelVersie.hidden = wat() !== "versie";
    knop.hidden = !past || !wat();
  }
  function gekozen() {
    const b = bestand();
    fout.textContent = "";
    if (b) {
      bestandTekst.textContent = `${b.name} (${mb(b.size)})`;
      if (!titel.value) titel.value = b.name.replace(/\.[^.]+$/, "").slice(0, 80);
      if (b.size > MAX_UPLOAD) fout.textContent = `Dit bestand is ${mb(b.size)}; in de app past tot 100 MB. Maak er een flac van: die klinkt precies hetzelfde en is ongeveer de helft kleiner.`;
      if (!b.size) fout.textContent = "Dit bestand is leeg. Kies een ander bestand.";
    }
    werkBij();
  }
  bezig.hidden = true;
  werkBij();
  const form = el("form", { class: "inlog breed", onsubmit: async (e) => {
    e.preventDefault();
    const b = bestand();
    if (!b || !wat()) return;
    if (wat() === "nieuw" && !titel.value.trim()) return (fout.textContent = "Vul de naam van het liedje in.");
    if (wat() === "nieuw" && nummers.some((n) => n.titel.toLowerCase() === titel.value.trim().toLowerCase())) return (fout.textContent = "Er is al een liedje met deze naam. Is dit een andere versie daarvan, kies dan \"Nieuwe versie\".");
    fout.textContent = "";
    uploadBezig = knop.disabled = kies.disabled = true;
    bezig.hidden = false;
    // Gaat het scherm op slot, dan stopt de iPhone met uploaden: dus even wakker houden.
    const wakker = await navigator.wakeLock?.request("screen").catch(() => null);
    try {
      const ext = (b.name.match(/\.([a-z0-9]{2,5})$/i) || [0, "bin"])[1].toLowerCase();
      const pad = `nieuw/${crypto.randomUUID()}.${ext}`;
      await stuurAudio(b, pad, (deel) => {
        balkje.value = deel;
        stand.textContent = deel < 1 ? `Uploaden: ${Math.round(deel * 100)}%. Laat de app open.` : "Bijna klaar…";
      });
      await bewaar("nummer_uploads", "insert", { soort: wat(), nummer: wat() === "versie" ? lijst.waarde() : null, titel: wat() === "nieuw" ? titel.value.trim() : null, bestandsnaam: b.name.slice(-200), pad });
      uploadBezig = false;
      melding("Verstuurd. De server zet het liedje klaar.");
      await laadAlles();
      await route(); // je kunt intussen op een ander scherm zijn
    } catch (err) {
      console.error(err);
      fout.textContent = /^413|too large|exceeded/i.test(err.message) ? "Dit bestand is te groot voor de app." : "Uploaden lukte niet. Kijk of je internet werkt en probeer het opnieuw.";
      knop.disabled = kies.disabled = false;
      bezig.hidden = true;
    } finally {
      uploadBezig = false;
      wakker?.release().catch(() => {});
    }
  } },
    el("h2", {}, "Liedje toevoegen"),
    el("label", { for: "liedje" }, "Kies het bestand"), kies, bestandTekst, vraag, bezig, fout, knop);
  const regel = (n) => el("div", { class: "kaart" }, el("div", { class: "geen icoon plat", "aria-hidden": "true" }, "🎵"),
    el("div", { class: "tekst" },
      el("span", { class: "titel" }, n.titel),
      el("span", { class: "soort" }, [n.duur_s ? tijd(n.duur_s) : null, n.versies > 1 ? `${n.versies} versies, de nieuwste wordt gebruikt` : null, `${videos.filter((v) => v.nummer === n.id).length || "nog geen"} video's`].filter(Boolean).join(" · "))));
  const upload = (u) => {
    const [tekst, soortChip] = UPLOAD_STATUS[u.status] || [u.status, "online"];
    return el("div", { class: "blok fb" },
      el("span", { class: "label" }, `${u.soort === "versie" ? `Nieuwe versie van ${nummerNaam(u.nummer) || u.nummer}` : u.titel} · ${datum(u.gemaakt)}`),
      u.bestandsnaam, el("div", { class: "chips" }, chip(tekst, soortChip)),
      u.antwoord ? el("p", { class: "antwoord" }, u.antwoord) : null);
  };
  toon(el("a", { class: "terug", href: "#/" }, "‹ Start"),
    el("div", { class: "twee" },
      el("div", {}, el("h1", { class: "kopje" }, "Liedjes"), sectie("In de lijst", nummers.map(regel), "Nog geen liedjes. Voeg er hieronder een toe."), form),
      uploads.length ? sectie("Laatst geüpload", uploads.map(upload), "") : null));
}

// Een concept bestaat uit stukjes met een kop: "Idee", "Muziek", "Wat je ziet", "Tekst in beeld".
function conceptBlokken(tekst) {
  return tekst.split(/\n\s*\n/).filter((x) => x.trim()).map((stuk) => {
    const [kop, ...rest] = stuk.trim().split("\n");
    return rest.length ? el("div", { class: "blok" }, el("span", { class: "label" }, kop), rest.join("\n")) : el("div", { class: "blok" }, kop);
  });
}

function conceptScherm(id) {
  const c = concepten.find((x) => String(x.id) === id);
  if (!c) return toon(el("a", { class: "terug", href: "#/" }, "‹ Start"), el("p", { class: "leeg" }, "Dit concept bestaat niet (meer)."));
  let modus = "lezen"; // lezen | aanpassen | afwijzen
  const vak = el("textarea", { id: "concepttekst", rows: "16", maxlength: "8000" });
  vak.value = c.aangepaste_tekst || c.tekst;
  const reden = el("textarea", { id: "reden", rows: "3", placeholder: "Wat moet er anders? Typ of spreek in.", maxlength: "2000" });
  const fout = el("p", { class: "fout", role: "alert" });
  const inhoud = el("div", { class: "rechts concept" });

  async function beoordeel(status) {
    fout.textContent = "";
    const waarden = { status, beoordeeld: new Date().toISOString() };
    if (status === "afgewezen") {
      if (!reden.value.trim()) return (fout.textContent = "Schrijf kort wat er anders moet.");
      waarden.reden = reden.value.trim();
    }
    const nieuweTekst = vak.value.trim();
    if (status === "goedgekeurd" && nieuweTekst && nieuweTekst !== c.tekst.trim()) waarden.aangepaste_tekst = nieuweTekst;
    try {
      await bewaar("concepten", "update", waarden, c.id);
      Object.assign(c, waarden);
      vak.value = reden.value = "";
      melding(status === "goedgekeurd" ? "Goedgekeurd. Claude gaat de video maken." : "Afgewezen. Claude maakt een nieuw concept met jouw reden.");
      location.hash = "#/";
    } catch (err) {
      console.error(err);
      fout.textContent = "Dat lukte niet. Probeer het opnieuw.";
    }
  }

  const STAND = { wacht: ["Concept ter goedkeuring", "script"], goedgekeurd: ["Goedgekeurd", "goedgekeurd"], afgewezen: ["Afgewezen", "online"], vervangen: ["Vervangen door een nieuwe versie", "online"] };
  const teken = () => {
    const tekst = c.aangepaste_tekst || c.tekst;
    const kop = [
      el("span", { class: "soort" }, `${c.nr ? `Video ${c.nr} · ` : ""}${soortNaam(c.soort)}${c.versie > 1 ? ` · versie ${c.versie}` : ""}${c.duur_s ? ` · ${duur(c.duur_s)}` : ""}${nummerNaam(c.nummer) ? ` · ${nummerNaam(c.nummer)}` : ""}`),
      el("h1", {}, c.titel),
      chip(...(STAND[c.status] || [c.status, "online"])),
    ];
    const extra = [
      c.caption ? el("div", { class: "blok" }, el("span", { class: "label" }, "Caption"), c.caption) : null,
      c.youtube_titel ? el("div", { class: "blok" }, el("span", { class: "label" }, "Titel op YouTube"), c.youtube_titel) : null,
    ];
    const annuleer = () => el("button", { class: "knop rand", type: "button", onclick: () => { vak.value = tekst; reden.value = ""; fout.textContent = ""; modus = "lezen"; teken(); } }, "Annuleren");
    let midden;
    if (c.status !== "wacht") {
      midden = [...conceptBlokken(tekst), ...extra, c.reden ? el("div", { class: "blok" }, el("span", { class: "label" }, "Jouw reden"), c.reden) : null];
    } else if (modus === "aanpassen") {
      midden = [
        el("label", { for: "concepttekst", class: "labeltekst" }, "Pas aan wat je wilt"), vak,
        el("p", { class: "uitleg" }, "De tekst in beeld, de tijden en het stuk van het nummer komen precies zo in de video. Een / is een nieuwe regel."),
        el("button", { class: "knop", type: "button", onclick: () => beoordeel("goedgekeurd") }, "Goedkeuren met mijn aanpassing"),
        annuleer(),
      ];
    } else if (modus === "afwijzen") {
      midden = [
        ...conceptBlokken(tekst),
        el("label", { for: "reden", class: "labeltekst" }, "Wat moet er anders?"), reden,
        el("button", { class: "knop rood", type: "button", onclick: () => beoordeel("afgewezen") }, "Afwijzen"),
        annuleer(),
      ];
      setTimeout(() => reden.focus(), 0);
    } else {
      midden = [
        ...conceptBlokken(tekst), ...extra,
        el("p", { class: "uitleg" }, "Na akkoord bouwt Claude de scène en rendert de server de video op een videokaart. Dat duurt meestal een paar minuten."),
        el("button", { class: "knop", type: "button", onclick: () => beoordeel("goedgekeurd") }, "Goedkeuren"),
        el("div", { class: "rij" },
          el("button", { class: "knop rand", type: "button", onclick: () => { modus = "aanpassen"; teken(); } }, "Aanpassen"),
          el("button", { class: "knop rand", type: "button", onclick: () => { modus = "afwijzen"; teken(); } }, "Afwijzen")),
      ];
    }
    inhoud.replaceChildren(...kop, ...midden.filter(Boolean), fout);
  };
  teken();
  toon(el("a", { class: "terug", href: "#/" }, "‹ Start"), inhoud);
}

function inlogScherm() {
  const fout = el("p", { class: "fout", role: "alert" });
  const mail = el("input", { id: "mail", name: "email", type: "email", autocomplete: "username", inputmode: "email", required: true });
  const ww = el("input", { id: "ww", name: "password", type: "password", autocomplete: "current-password", required: true });
  const knop = el("button", { class: "knop", type: "submit" }, "Inloggen");
  const form = el("form", { class: "inlog", onsubmit: async (e) => {
    e.preventDefault();
    knop.disabled = true;
    fout.textContent = "";
    const { error } = await sb.auth.signInWithPassword({ email: mail.value.trim(), password: ww.value });
    if (error) {
      // Zelfde tekst bij elk probleem: zo verraadt de app niet welke adressen bestaan.
      fout.textContent = error.status === 429 ? "Te vaak geprobeerd. Wacht even." : "Mailadres of wachtwoord klopt niet.";
      knop.disabled = false;
      return;
    }
    ww.value = "";
    start();
  } },
    el("h1", {}, "Inloggen"),
    el("label", { for: "mail" }, "Je mailadres"), mail,
    el("label", { for: "ww" }, "Wachtwoord"), ww,
    knop, fout);
  toon(form);
  document.getElementById("menu").hidden = true;
  mail.focus();
}

async function uitloggen() {
  await sb.auth.signOut();
  start.klaar = false;
  videos = [];
  posters = {};
  inlogScherm();
}

// ---------- statistieken (TikTok, Instagram en YouTube, via Buffer) ----------
// De bode haalt de cijfers vier keer per dag op; Buffer telt één keer per dag. De volgers komen via Composio.
const STAT_PLATFORM = { tiktok: "TikTok", instagram: "Instagram", youtube: "YouTube" };
const STAT_PERIODES = [[7, "7 dagen"], [30, "30 dagen"], [0, "Alles"]];
let statPeriode = 7;
let statAlles = false;
const SVG = "http://www.w3.org/2000/svg";

function svgEl(tag, attrs = {}, ...kids) {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
  for (const kid of kids.flat()) if (kid != null) n.append(kid);
  return n;
}
const getal = (n) => (n == null ? "–" : Number(n).toLocaleString("nl-NL"));
const dagNL = (d = new Date()) => new Date(d).toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
function plusDagen(dag, n) {
  const d = new Date(`${dag}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const korteDag = (dag) => new Date(`${dag}T12:00:00Z`).toLocaleDateString("nl-NL", { day: "numeric", month: "short", timeZone: "UTC" });
const eersteRegel = (t) => String(t || "").split(/\r?\n/)[0].trim();
// Breedte via CSSOM: de Content Security Policy staat geen style-attributen toe.
function balk(klasse, pct) {
  const b = el("span", { class: `balk ${klasse}` });
  b.style.width = `${Math.max(1, Math.min(100, pct))}%`;
  return b;
}
const platformStip = (pf) => el("span", { class: `pf-stip ${pf}`, "aria-hidden": "true" });

async function laadStatistieken() {
  if (demo) return demoStatistieken();
  const [a, p, s] = await Promise.all([
    sb.from("stat_accounts").select("*").order("dag"),
    sb.from("stat_posts").select("*").order("geplaatst", { ascending: false }),
    sb.from("stat_status").select("*").maybeSingle(),
  ]);
  if (a.error || p.error) return null;
  return { acc: a.data, posts: p.data, status: s.data };
}

// Welke dagen horen bij de gekozen periode (en de periode ervoor, om te vergelijken).
function statBereik(st) {
  const tot = dagNL();
  if (statPeriode) return { van: plusDagen(tot, -(statPeriode - 1)), tot, dagen: statPeriode };
  const eerste = [...st.acc.filter((r) => r.weergaven).map((r) => r.dag), ...st.posts.map((p) => dagNL(p.geplaatst))].sort()[0] || tot;
  const dagen = Math.round((Date.parse(tot) - Date.parse(eerste)) / 864e5) + 1;
  return { van: eerste, tot, dagen };
}
const statPlatforms = (st) => [...new Set([...st.acc.map((a) => a.platform), ...st.posts.map((p) => p.platform)])]
  .sort((a, b) => Object.keys(STAT_PLATFORM).indexOf(a) - Object.keys(STAT_PLATFORM).indexOf(b));
const pfNaam = (pf) => STAT_PLATFORM[pf] || pf;

function perVideo(posts) {
  const g = {};
  for (const p of posts) (g[p.video_nr ? `v${p.video_nr}` : p.post_id] ||= []).push(p);
  return Object.values(g).map((lijst) => {
    const per = Object.fromEntries(lijst.map((p) => [p.platform, p]));
    return { lijst, per, eerste: lijst[0], weergaven: lijst.reduce((s, p) => s + (p.weergaven || 0), 0), likes: lijst.reduce((s, p) => s + (p.likes || 0), 0) };
  });
}
function videoNaam(p) {
  const v = p.video_nr && videos.find((x) => x.nr === p.video_nr);
  return v ? v.titel : eersteRegel(p.tekst).slice(0, 80) || "(zonder tekst)";
}

// Sinds deze dag meten we elke dag. Van ervoor is alleen het totaal per post bekend, dus daarmee vergelijken zou niet eerlijk zijn.
const METEN_VANAF = "2026-12-22";
// Bovenaan: per platform volgers en weergaven, met het verschil met de periode ervoor.
function statTegels(st, { van, tot, dagen }) {
  return el("div", { class: "tegels" }, statPlatforms(st).map((pf) => {
    const rijen = st.acc.filter((r) => r.platform === pf);
    const som = (a, b) => rijen.filter((r) => r.dag >= a && r.dag <= b).reduce((s, r) => s + (r.weergaven || 0), 0);
    const nu = som(van, tot);
    const ervoor = statPeriode && plusDagen(van, -dagen) >= METEN_VANAF ? som(plusDagen(van, -dagen), plusDagen(van, -1)) : 0;
    const volgers = rijen.filter((r) => r.volgers != null);
    const volgersNu = volgers.at(-1)?.volgers ?? null;
    const volgersToen = volgers.filter((r) => r.dag < van).at(-1)?.volgers ?? volgers[0]?.volgers ?? null;
    const groei = volgersNu != null && volgersToen != null ? volgersNu - volgersToen : null;
    const pct = ervoor ? Math.round(((nu - ervoor) / ervoor) * 100) : null;
    const laatste = rijen.filter((r) => r.weergaven != null).at(-1)?.dag;
    return el("div", { class: "tegel" },
      el("span", { class: "tegel-kop" }, platformStip(pf), pfNaam(pf)),
      el("span", { class: "tegel-getal" }, getal(nu)),
      el("span", { class: "tegel-label" }, `weergaven${pct != null ? ` · ${pct >= 0 ? "+" : ""}${pct}% t.o.v. ervoor` : ""}`),
      volgersNu == null ? null : el("span", { class: "tegel-sub" }, `${getal(volgersNu)} ${volgersNu === 1 ? "volger" : "volgers"}${groei ? ` (${groei > 0 ? "+" : ""}${groei})` : ""}`),
      laatste && laatste < plusDagen(tot, -2) ? el("span", { class: "tegel-sub" }, `Accountcijfers t/m ${korteDag(laatste)}`) : null);
  }));
}

// Lijngrafiek: weergaven per dag, per platform. Ontbrekende dagen zijn een gat, geen nul.
function statLijn(st, { van, tot }) {
  const pfs = statPlatforms(st);
  const dagen = [];
  for (let d = van; d <= tot; d = plusDagen(d, 1)) dagen.push(d);
  const waarde = (pf, d) => st.acc.find((r) => r.platform === pf && r.dag === d)?.weergaven ?? null;
  const reeks = Object.fromEntries(pfs.map((pf) => [pf, dagen.map((d) => waarde(pf, d))]));
  const max = Math.max(10, ...Object.values(reeks).flat().filter((v) => v != null));
  const stap = 10 ** Math.floor(Math.log10(max / 4));
  const top = Math.ceil(max / 4 / stap) * stap * 4;
  // Op de telefoon een smallere tekening, zodat de letters niet mee verkleinen.
  const smal = scherm.clientWidth < 600;
  const B = smal ? 360 : 640, H = smal ? 200 : 220, L = 38, R = 76, T = 12, O = 26;
  const x = (i) => L + (dagen.length === 1 ? (B - L - R) / 2 : (i / (dagen.length - 1)) * (B - L - R));
  const y = (v) => T + (1 - v / top) * (H - T - O);
  const kids = [];
  for (let k = 0; k <= 4; k++) {
    const v = (top / 4) * k;
    kids.push(svgEl("line", { x1: L, x2: B - R, y1: y(v), y2: y(v), class: "raster" }),
      svgEl("text", { x: L - 6, y: y(v) + 4, class: "as", "text-anchor": "end" }, getal(v)));
  }
  const labels = dagen.length <= (smal ? 4 : 8) ? dagen.map((_, i) => i) : [0, Math.round((dagen.length - 1) / 2), dagen.length - 1];
  for (const i of labels) kids.push(svgEl("text", { x: x(i), y: H - 6, class: "as", "text-anchor": "middle" }, korteDag(dagen[i])));
  const eindes = [];
  for (const pf of pfs) {
    let pad = "";
    reeks[pf].forEach((v, i) => { if (v != null) pad += `${pad && reeks[pf][i - 1] != null ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; });
    kids.push(svgEl("path", { d: pad, class: `lijn ${pf}` }));
    const li = reeks[pf].findLastIndex((v) => v != null);
    if (li >= 0) {
      kids.push(svgEl("circle", { cx: x(li), cy: y(reeks[pf][li]), r: 4, class: `punt ${pf}` }));
      eindes.push({ pf, x: x(li), y: y(reeks[pf][li]) });
    }
  }
  // Namen aan het eind van de lijnen, uit elkaar als ze botsen.
  eindes.sort((a, b) => a.y - b.y);
  for (let i = 1; i < eindes.length; i++) if (eindes[i].y - eindes[i - 1].y < 14) eindes[i].y = eindes[i - 1].y + 14;
  for (const e of eindes) kids.push(svgEl("text", { x: e.x + 8, y: e.y + 4, class: "eindlabel" }, pfNaam(e.pf)));
  const kruis = svgEl("line", { y1: T, y2: H - O, class: "kruis", visibility: "hidden" });
  kids.push(kruis);
  const svg = svgEl("svg", { viewBox: `0 0 ${B} ${H}`, class: "grafiek", role: "img", "aria-label": "Weergaven per dag per platform" }, kids);
  const tip = el("div", { class: "tip", hidden: true });
  const vak = el("div", { class: "grafiek-vak" }, svg, tip);
  const wijs = (e) => {
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * B;
    const i = Math.max(0, Math.min(dagen.length - 1, Math.round(((px - L) / (B - L - R)) * (dagen.length - 1))));
    kruis.setAttribute("x1", x(i)); kruis.setAttribute("x2", x(i)); kruis.setAttribute("visibility", "visible");
    tip.replaceChildren(el("strong", {}, korteDag(dagen[i])),
      ...pfs.map((pf) => el("span", {}, platformStip(pf), `${pfNaam(pf)}: ${getal(reeks[pf][i])}`)));
    tip.hidden = false;
    const links = (x(i) / B) * r.width;
    tip.style.left = `${Math.min(Math.max(links, 70), r.width - 70)}px`;
  };
  svg.addEventListener("pointermove", wijs);
  svg.addEventListener("pointerdown", wijs);
  svg.addEventListener("pointerleave", () => { tip.hidden = true; kruis.setAttribute("visibility", "hidden"); });
  const tabel = el("details", { class: "tabel-vak" }, el("summary", {}, "Toon als tabel"),
    el("table", {}, el("thead", {}, el("tr", {}, el("th", {}, "Dag"), pfs.map((pf) => el("th", {}, pfNaam(pf))))),
      el("tbody", {}, dagen.slice().reverse().map((d) => el("tr", {}, el("td", {}, korteDag(d)), pfs.map((pf) => el("td", {}, getal(waarde(pf, d)))))))));
  return el("section", { class: "sectie" },
    el("h2", {}, "Weergaven per dag"),
    el("div", { class: "legenda" }, pfs.map((pf) => el("span", {}, platformStip(pf), pfNaam(pf)))),
    vak, tabel);
}

// Top video's: totaal en per platform naast elkaar.
function statTop(st, { van, tot }) {
  const pfs = statPlatforms(st);
  const lijst = perVideo(st.posts.filter((p) => dagNL(p.geplaatst) >= van && dagNL(p.geplaatst) <= tot)).sort((a, b) => b.weergaven - a.weergaven);
  const max = Math.max(1, ...lijst.flatMap((v) => v.lijst.map((p) => p.weergaven || 0)));
  const zichtbaar = statAlles ? lijst : lijst.slice(0, 5);
  const rij = (v, i) => {
    const nr = v.eerste.video_nr;
    const kop = el("span", { class: "top-titel" }, `${i + 1}. ${videoNaam(v.eerste)}`);
    return el("li", { class: "top-rij" },
      nr && videos.some((x) => x.nr === nr) ? el("a", { href: `#/video/${nr}`, class: "top-link" }, kop) : kop,
      el("span", { class: "soort" }, [nr ? `Video ${nr}` : null, v.eerste.soort ? soortNaam(v.eerste.soort) : null, ...(v.lijst.some((p) => p.gemeten) ? [`${getal(v.weergaven)} weergaven`, `${getal(v.likes)} likes`] : [])].filter(Boolean).join(" · ")),
      pfs.map((pf) => {
        const p = v.per[pf];
        return el("div", { class: "balk-rij" },
          el("span", { class: "balk-naam" }, pfNaam(pf)),
          el("span", { class: "balk-baan" }, p?.gemeten ? balk(pf, ((p.weergaven || 0) / max) * 100) : null),
          el("span", { class: "balk-getal" }, p ? (p.gemeten ? getal(p.weergaven) : "nog geen cijfers") : "niet geplaatst"));
      }));
  };
  return el("section", { class: "sectie" },
    el("h2", {}, "Top video's ", el("span", { class: "tel" }, String(lijst.length))),
    lijst.length ? el("ol", { class: "top" }, zichtbaar.map(rij)) : el("p", { class: "leeg" }, "In deze periode is niets geplaatst."),
    lijst.length > 5 ? el("button", { class: "uitlog", type: "button", onclick: () => { statAlles = !statAlles; route(); } }, statAlles ? "Toon top 5" : `Toon alle ${lijst.length}`) : null);
}

// Welke soort video werkt het best: gemiddelde weergaven per video.
function statSoort(st, { van, tot }) {
  const s = {};
  // Video's zonder cijfers (net geplaatst) tellen nog niet mee.
  for (const v of perVideo(st.posts.filter((p) => p.gemeten && dagNL(p.geplaatst) >= van && dagNL(p.geplaatst) <= tot))) {
    const k = v.eerste.soort || "onbekend";
    (s[k] ||= { n: 0, w: 0 }).n++;
    s[k].w += v.weergaven;
  }
  const lijst = Object.entries(s).map(([soort, x]) => ({ soort, n: x.n, gem: Math.round(x.w / x.n) })).sort((a, b) => b.gem - a.gem);
  const max = Math.max(1, ...lijst.map((x) => x.gem));
  return el("section", { class: "sectie" },
    el("h2", {}, "Per soort video"),
    lijst.length ? el("div", { class: "soorten" }, lijst.map((x) => el("div", { class: "balk-rij" },
      el("span", { class: "balk-naam" }, x.soort === "onbekend" ? "Onbekend" : soortNaam(x.soort)),
      el("span", { class: "balk-baan" }, balk("soortbalk", (x.gem / max) * 100)),
      el("span", { class: "balk-getal" }, `${getal(x.gem)} gem. · ${x.n}×`)))) : el("p", { class: "leeg" }, "Nog geen video's in deze periode."),
    el("p", { class: "uitleg" }, "Gemiddelde weergaven per video, alle platforms samen. Video's zonder cijfers tellen nog niet mee."));
}

// De platforms naast elkaar: dezelfde video's, per platform opgeteld.
function statVergelijk(st, { van, tot }) {
  const posts = st.posts.filter((p) => p.gemeten && dagNL(p.geplaatst) >= van && dagNL(p.geplaatst) <= tot);
  const pfs = statPlatforms(st);
  const som = (pf, k) => posts.filter((p) => p.platform === pf).reduce((s, p) => s + (p[k] || 0), 0);
  const n = (pf) => posts.filter((p) => p.platform === pf).length;
  const regels = [
    ["Video's", (pf) => getal(n(pf))],
    ["Weergaven", (pf) => getal(som(pf, "weergaven"))],
    ["Gem. per video", (pf) => (n(pf) ? getal(Math.round(som(pf, "weergaven") / n(pf))) : "–")],
    ["Likes", (pf) => getal(som(pf, "likes"))],
    ["Reacties", (pf) => getal(som(pf, "reacties"))],
    ["Shares", (pf) => getal(som(pf, "shares"))],
    ["Likes per 100 weergaven", (pf) => (som(pf, "weergaven") ? (som(pf, "likes") / som(pf, "weergaven") * 100).toFixed(1).replace(".", ",") : "–")],
  ];
  return el("section", { class: "sectie" },
    el("h2", {}, "Platforms vergeleken"),
    el("table", { class: "vergelijk" },
      el("thead", {}, el("tr", {}, el("th", {}, ""), pfs.map((pf) => el("th", {}, platformStip(pf), pfNaam(pf))))),
      el("tbody", {}, regels.map(([naam, f]) => el("tr", {}, el("th", { scope: "row" }, naam), pfs.map((pf) => el("td", {}, f(pf))))))));
}

async function statistiekScherm(actueel) {
  const st = await laadStatistieken().catch(() => null);
  if (!actueel()) return;
  const terug = el("a", { class: "terug", href: "#/" }, "‹ Start");
  if (!st || (!st.acc.length && !st.posts.length)) {
    return toon(terug, el("h1", {}, "Statistieken"),
      el("p", { class: "leeg" }, st?.status?.fout ? `Ophalen lukte niet: ${st.status.fout}` : kanPosten.length ? "Nog geen cijfers. Ze komen ongeveer een dag nadat er iets geplaatst is." : "Nog geen cijfers. Je muziekaccounts zijn nog niet gekoppeld."));
  }
  const bereik = statBereik(st);
  const tabs = el("div", { class: "tabs", role: "group", "aria-label": "Periode" }, STAT_PERIODES.map(([d, t]) =>
    el("button", { class: `tab${statPeriode === d ? " actief" : ""}`, type: "button", "aria-pressed": String(statPeriode === d), onclick: () => { statPeriode = d; statAlles = false; route(); } }, t)));
  const s = st.status;
  toon(terug,
    el("div", { class: "stat-kop" }, el("h1", {}, "Statistieken"), tabs),
    statTegels(st, bereik),
    el("div", { class: "stat-raster" },
      statLijn(st, bereik),
      statTop(st, bereik),
      statSoort(st, bereik),
      statVergelijk(st, bereik)),
    el("p", { class: "uitleg" }, s ? `Opgehaald ${datum(s.opgehaald)}. Tik op een video voor de cijfers per dag.` : "Nog niet opgehaald."),
    s?.fout ? el("p", { class: "fout" }, `Laatste keer ophalen lukte niet: ${s.fout}`) : null,
    demo ? el("p", { class: "uitleg" }, "Voorbeeldweergave met verzonnen cijfers.") : null);
}

function demoStatistieken() {
  const vandaag = dagNL();
  const acc = [];
  for (let i = 20; i >= 0; i--) {
    const d = plusDagen(vandaag, -i), golf = (k) => Math.max(0, Math.round(k * (1 + Math.sin(i * 1.3)) * (i > 9 ? 0.3 : 1)));
    if (i >= 1) acc.push({ platform: "tiktok", dag: d, weergaven: golf(620), volgers: 180 - i * 3 });
    acc.push({ platform: "instagram", dag: d, weergaven: golf(240), volgers: 95 - i });
    if (i >= 2) acc.push({ platform: "youtube", dag: d, weergaven: golf(130), volgers: 41 });
  }
  const nu = new Date().toISOString();
  const p = (id, nr, soort, dagenTerug, per) => Object.entries(per).map(([platform, w]) => (
    { id: `${id}-${platform}`, post_id: id, platform, video_nr: nr, soort, tekst: "", geplaatst: new Date(Date.now() - dagenTerug * 864e5).toISOString(), weergaven: w, likes: w == null ? null : Math.round(w / 18), reacties: 2, shares: 4, saves: 1, gemeten: w == null ? null : nu }));
  return {
    acc,
    posts: [...p("a", "07", "sfeer", 4, { tiktok: 2310, instagram: 640, youtube: 410 }), ...p("b", "06", "verhaal", 9, { tiktok: 1480, instagram: 890 }), ...p("c", "02", "sfeer", 11, { tiktok: 720, instagram: 260, youtube: 95 }), ...p("d", "10", "verhaal", 0, { tiktok: null, instagram: null })],
    status: { opgehaald: nu, fout: null },
  };
}

// ---------- route ----------
// Alleen de laatste navigatie telt: een trager, ouder scherm (bijv. een video
// die nog laadt) mag een nieuwer scherm niet meer overschrijven.
let routeNr = 0;
async function route({ blijf = false } = {}) {
  const mijn = ++routeNr;
  const actueel = () => mijn === routeNr;
  await Promise.all([laadPosters(), ["", "#", "#/", "#/rapport"].includes(location.hash) ? laadRapport() : null]);
  if (!actueel()) return;
  const h = location.hash;
  let m;
  if ((m = h.match(/^#\/video\/(\d{2,3})$/))) await videoScherm(m[1], actueel);
  else if ((m = h.match(/^#\/concept\/(\d+)$/))) conceptScherm(m[1]);
  else if (h === "#/nummers") nummersScherm();
  else if (h === "#/aanvragen") aanvraagScherm();
  else if ((m = h.match(/^#\/weergaven(?:\/(.+))?$/))) await weergavenScherm(m[1] ? decodeURIComponent(m[1]) : null, actueel);
  else if (h === "#/rapport") rapportScherm();
  else if (h === "#/statistieken") await statistiekScherm(actueel);
  else if (h === "#/planning") planningScherm();
  else startScherm();
  const menu = document.getElementById("menu");
  menu.hidden = false;
  const tab = h.startsWith("#/weergaven") ? "#/statistieken" : h || "#/";
  for (const a of menu.querySelectorAll("a")) {
    if (a.getAttribute("href") === tab) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  if (blijf) return; // zelfde scherm, alleen ververst: niet naar boven springen
  scherm.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

async function verversStil() {
  await laadAlles().catch(() => {});
  if (bezigMetIets()) return;
  const y = window.scrollY;
  await route({ blijf: true });
  window.scrollTo(0, y);
}
// Tijdens het renderen komt er steeds iets binnen: een paar wijzigingen vlak na elkaar tellen als één keer.
function verversStraks() {
  clearTimeout(verversStraks.t);
  verversStraks.t = setTimeout(verversStil, 400);
}

async function start() {
  if (!ingesteld && !demo) {
    return toon(el("p", { class: "leeg" }, "De studio is nog niet ingesteld (config.js)."));
  }
  if (!demo) {
    const { data } = await sb.auth.getSession();
    if (!data.session) return inlogScherm();
  }
  try {
    await Promise.all([laadAlles(), laadLaptop().catch(() => {})]);
  } catch (err) {
    console.error(err);
    return toon(el("p", { class: "leeg" }, navigator.onLine ? "Kon de video's niet laden. Heeft dit account toegang?" : "Je hebt nu geen internet."),
      el("button", { class: "knop rand smal", type: "button", onclick: start }, "Probeer opnieuw"),
      el("button", { class: "uitlog", type: "button", onclick: uitloggen }, "Uitloggen"));
  }
  start.klaar = true;
  await controleerPush().catch(() => {});
  await route();
  if (!demo && !start.live) {
    start.live = true;
    const kanaal = sb.channel("studio");
    for (const table of ["videos", "concepten", "aanvragen", "feedback", "inplanningen", "nummers", "nummer_uploads", "stat_status"]) {
      kanaal.on("postgres_changes", { event: "*", schema: "public", table }, verversStraks);
    }
    kanaal.subscribe();
  }
}

window.addEventListener("hashchange", () => start.klaar && route());
// Tik op het logo terwijl je al op start staat: geen hashchange, dus zelf verversen.
document.querySelector(".merk").addEventListener("click", () => {
  if ((location.hash === "#/" || location.hash === "") && start.klaar) route();
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !start.klaar) return;
  laadLaptop().catch(() => {});
  verversStil();
});
if ("serviceWorker" in navigator && isSecureContext) navigator.serviceWorker.register("sw.js");
// Tik op een melding terwijl de studio al open is: de service worker zegt waarheen.
navigator.serviceWorker?.addEventListener("message", (e) => {
  if (e.data?.type === "open" && typeof e.data.pad === "string" && e.data.pad.startsWith("#/")) location.hash = e.data.pad;
});
start();

// ---------- voorbeeldgegevens (alleen lokaal) ----------
function demoGegevens() {
  const nu = Date.now(), geleden = (min) => new Date(nu - min * 60000).toISOString();
  const r = (nr, titel, status, duur_s, meer = {}) => ({ nr, titel, status, duur_s, caption: "", youtube_titel: "", nummer: "forever", soort: "verhaal", formaat: "staand", versie: 1, voorrang: null, goedgekeurd_op: status === "goedgekeurd" ? geleden(90) : null, ...meer });
  return {
    nummers: [{ id: "forever", titel: "A Forever Christmas", bestand: "Forever - Master3-mastered.wav", duur_s: 151.2, versies: 4 }, { id: "zomernacht", titel: "Zomernacht", bestand: "Zomernacht.wav", duur_s: 187.6, versies: 1 }],
    nummer_uploads: [{ id: 31, soort: "nieuw", nummer: null, titel: "Zomernacht", bestandsnaam: "Zomernacht final.wav", status: "klaar", antwoord: "\"Zomernacht\" staat in de lijst (3:07). Je kunt er meteen een video bij aanvragen.", gemaakt: geleden(200) }],
    videos: [
      r("13", "Lighthouse keeper", "wacht", 18.4, { caption: "Some lights stay on for you.\n#christmas #cozy", youtube_titel: "Lighthouse keeper | A Forever Christmas" }),
      r("12", "Last skater", "aangepast", 16.0, { versie: 2, soort: "sfeer" }),
      r("11", "Paper stars", "wacht", 21.0),
      r("10", "The window across the street", "goedgekeurd", 19.6, { caption: "Send this to the one you'd walk through the snow for.\n#christmas", youtube_titel: "The window across the street | A Forever Christmas" }),
      r("09", "Music box", "goedgekeurd", 156.0, { formaat: "liggend", soort: "sfeer" }),
      r("07", "Snow globe", "online", 24.0, { soort: "sfeer" }), r("06", "Last train home", "online", 20.4), r("02", "Cozy night", "online", 15.0, { soort: "sfeer" }),
    ],
    concepten: [{
      id: 1, aanvraag_id: 2, nr: "14", soort: "verhaal", nummer: "forever", formaat: "staand", titel: "Letters that never got sent", status: "wacht", versie: 1, duur_s: 20.3,
      tekst: "Idee\nEen oude brievenbus op een stille straat in de sneeuw. In de gleuf gloeit warm licht, alsof alle brieven die nooit verstuurd zijn daar nog liggen.\n\nAnders dan eerdere video's\nVoor het eerst op straathoogte, met de camera heel dicht op één voorwerp.\n\nMuziek\nA Forever Christmas, van 0:51,1 tot 1:11,4 (20,3 seconden). Dit stuk is nog niet gebruikt.\n\nWat je ziet\n0,0 - 6,0 s: De brievenbus van dichtbij, sneeuw valt rustig.\n6,0 - 14,0 s: Het licht in de gleuf wordt sterker op de aanslag.\n14,0 - einde: De camera zakt terug; de straat blijft leeg en warm verlicht.\n\nTekst in beeld\n0,0 - 3,8 s: there's a letter / I never sent you\n3,8 - 8,0 s: it just says / come home\nEindkaart (laatste 3 s): A Forever Christmas",
      caption: "Send this to the one you never wrote back.\n#christmas #letters", youtube_titel: "Letters that never got sent | A Forever Christmas", gemaakt: geleden(60),
    }],
    aanvragen: [{ id: 2, onderwerp: "Iets met een brief", soort: "verhaal", nummer: "forever", status: "concept_klaar", postdatum: "2026-12-28", gemaakt: geleden(120) },
      { id: 5, onderwerp: "Zonsondergang op een dakterras", soort: "sfeer", nummer: "zomernacht", status: "goedgekeurd", voortgang: "Renderen 42%", postdatum: null, gemaakt: geleden(80) },
      { id: 3, onderwerp: "Kermis in de regen", soort: "sfeer", nummer: "zomernacht", status: "ontvangen", fout: "Claude deed er langer dan 45 minuten over.", postdatum: null, gemaakt: geleden(300) }],
    feedback: [{ id: 4, video_nr: "12", versie: 1, over: "video", tijdstip_s: 7.2, tekst: "De camera draait te snel.", status: "klaar", antwoord: "De camera draait nu half zo snel (versie 2).", gemaakt: geleden(1440) },
      { id: 6, video_nr: "11", versie: 1, over: "video", tijdstip_s: 3.1, tekst: "Mag het licht warmer?", status: "bezig", voortgang: "Losse beelden maken", antwoord: null, gemaakt: geleden(9) }],
    inplanningen: [[4, "10", 1, "ingepland"], [3, "09", 3, "ingepland"], [2, "02", -6, "geplaatst", { tiktok: "inbox" }], [1, "12", -2, "mislukt"]].map(([id, video_nr, dagen, status, links = {}]) => {
      const d = new Date(nu + dagen * 864e5); d.setHours(18, 0, 0, 0);
      return { id, video_nr, tijd: d.toISOString(), status, links, fout: status === "mislukt" ? "Uploaden lukte niet." : null, platforms: video_nr === "09" ? ["youtube"] : ["tiktok", "instagram"], tiktok_modus: links.tiktok ? "inbox" : "direct", caption: "" };
    }),
  };
}
