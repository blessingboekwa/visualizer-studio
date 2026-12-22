// node --test bode/koppelen.test.mjs   (het venster waarin Blessing de muziekaccounts koppelt)
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { koppelAccounts, maakVrager } from "./koppelen.mjs";

const k = (service, name, extra = {}) => ({ id: `${service}-1`, service, name, type: "business", ...extra });
const DRIE = [k("tiktok", "muziek"), k("instagram", "muziek"), k("youtube", "Muziek")];

test("venster: een geheim geeft sterretjes; wissen, pijltjes en te vroeg typen gaan goed", async () => {
  const stdin = Object.assign(new EventEmitter(), { isTTY: true, setEncoding() {}, setRawMode() {}, pause() {} });
  let beeld = "";
  const v = maakVrager({ stdin, stdout: { write: (t) => { beeld += t; } } });
  let a = v.vraag("Sleutel: ", true); for (const s of ["abX", "\x7f", "\x1b[A", "c\r\n"]) stdin.emit("data", s);
  assert.equal(await a, "abc"); assert.equal(beeld, "Sleutel: ***\b \b*\n");
  stdin.emit("data", "te vroeg\r"); a = v.vraag("Ja of nee? "); stdin.emit("data", "ja\r"); assert.equal(await a, "ja"); assert.ok(beeld.endsWith("Ja of nee? ja\n"));
});

// Speelt het venster na: per ronde wat Buffer teruggeeft, en wat Blessing invult.
async function speel({ sleutel = null, buffer, antwoorden }) {
  const env = {}, beeld = [], sleutels = [];
  await koppelAccounts({
    sleutel, zetInEnv: (n, w) => { env[n] = w; }, zeg: (t) => beeld.push(t),
    vrager: { vraag: async (t) => { beeld.push(t); assert.ok(antwoorden.length, `onverwachte vraag: ${t}`); return antwoorden.shift(); }, sluit() {} },
    maak: ({ sleutel: s }) => ({ controle: async () => { sleutels.push(s); const r = buffer.shift(); if (r instanceof Error) throw r; return { mist: [], ...r }; } }),
  });
  assert.equal(antwoorden.length, 0); assert.equal(buffer.length, 0);
  return { env, tekst: beeld.join("\n"), sleutels };
}

test("koppelen: nog niets gekoppeld, dan een dubbel account, dan goed", async () => {
  const r = await speel({ buffer: [{ kanalen: [] }, { kanalen: [...DRIE, k("tiktok", "jijregelt")] }, { kanalen: DRIE }], antwoorden: ["s1", "", "", "ja"] });
  assert.match(r.tekst, /nog geen TikTok, Instagram of YouTube gekoppeld/); assert.match(r.tekst, /2 accounts van TikTok/);
  assert.deepEqual(r.env, { BUFFER_API_KEY: "s1", BUFFER_ACCOUNTS: "tiktok:muziek, instagram:muziek, youtube:Muziek" });
});

test("koppelen: te weinig rechten of geen verbinding, dan wordt er niets opgeslagen", async () => {
  const r = await speel({ sleutel: "oud", buffer: [{ kanalen: DRIE, mist: ["posts maken: mag niet"] }, new Error("Buffer: geen verbinding"), { kanalen: DRIE }], antwoorden: ["zwak", "goed", "", "ja"] });
  assert.match(r.tekst, /mag niet alles:\n- posts maken/); assert.match(r.tekst, /geen verbinding/); assert.deepEqual(r.sleutels, ["zwak", "goed", "oud"]);
  assert.equal(r.env.BUFFER_API_KEY, undefined); assert.ok(r.env.BUFFER_ACCOUNTS);
});

test("koppelen: zonder YouTube mag ook; een persoonlijk Instagram wordt gemeld; een naam met een komma gaat op nummer", async () => {
  const r = await speel({ buffer: [{ kanalen: [k("tiktok", "a, b"), k("instagram", "ik", { type: "profile" })] }], antwoorden: ["s", "JA"] });
  assert.match(r.tekst, /Nog niet gekoppeld: YouTube\./); assert.match(r.tekst, /ik\. LET OP: is een persoonlijk account/); assert.equal(r.env.BUFFER_ACCOUNTS, "tiktok:tiktok-1, instagram:ik");
});
