// Voor tests: vervangt alleen de verbinding met Buffer. Gebruik: node --import ./bode/test/nep-buffer.mjs bode/bode.mjs ...
// De stand staat in het bestand NEP_BUFFER, want elke ronde van de bode is een nieuw proces.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const pad = process.env.NEP_BUFFER, echt = globalThis.fetch;
const J = (d, s = 200, h = {}) => new Response(d === undefined ? null : JSON.stringify(d), { status: s, headers: h });
globalThis.fetch = async (url, o = {}) => {
  if (!/^https:\/\/(api|uploads)\.buffer\.com/.test(String(url))) return echt(url, o);
  const s = existsSync(pad) ? JSON.parse(readFileSync(pad, "utf8")) : { posts: {}, uploads: [], vragen: 0 };
  try {
    if (o.headers?.Authorization !== "Bearer proef") return J({ errors: [{ message: "Unauthorized", extensions: { code: "UNAUTHENTICATED" } }] }, 401);
    if (String(url).includes("uploads.")) {
      if (o.method === "POST") { s.uploads.push({ lengte: Number(o.headers["Upload-Length"]), binnen: 0 }); return J(undefined, 201, { location: `/uploads/${s.uploads.length}` }); }
      if (o.method === "DELETE") { s.uploads.pop(); return new Response(null, { status: 204 }); }
      const u = s.uploads.at(-1); u.binnen += o.body.length; return u.binnen < u.lengte ? new Response(null, { status: 204 }) : J({ id: `asset${s.uploads.length}`, status: "ready" });
    }
    s.vragen++;
    const { query: q, variables: w } = JSON.parse(o.body), D = (data) => J({ data });
    if (/organizations/.test(q)) return D({ account: { organizations: [{ id: "org" }] } });
    if (/channels\(/.test(q)) return D({ channels: [["tt", "tiktok", "MijnMuziek"], ["ig", "instagram", "mijnmuziek"], ["yt", "youtube", "Mijn Muziek"]].map(([id, service, name]) => ({ id, service, name, type: "business", hasActiveMemberDevice: true })) });
    if (/createPost\(/.test(q)) { const i = w.invoer, id = `p${Object.keys(s.posts).length + 1}${i.channelId}`; s.posts[id] = { id, status: "scheduled", channelId: i.channelId, channelService: { tt: "tiktok", ig: "instagram", yt: "youtube" }[i.channelId], text: i.text, dueAt: i.dueAt, invoer: i }; return D({ createPost: { __typename: "PostActionSuccess", post: { id } } }); }
    if (/deletePost\(/.test(q)) { if (!s.posts[w.id]) return D({ deletePost: { __typename: "VoidMutationError", message: "Post not found" } }); delete s.posts[w.id]; return D({ deletePost: { __typename: "DeletePostSuccess" } }); }
    if (/posts\(/.test(q)) return D({ posts: { edges: Object.values(s.posts).filter((p) => !w.invoer.filter.status || w.invoer.filter.status.includes(p.status)).map((node) => ({ node })), pageInfo: { hasNextPage: false } } });
    return s.posts[w.id] ? D({ post: s.posts[w.id] }) : J({ data: null, errors: [{ message: "weg", extensions: { code: "NOT_FOUND" } }] });
  } finally { writeFileSync(pad, JSON.stringify(s)); }
};
