// Field Profit Map server: serves the app and connects it to John Deere Operations Center.
// No dependencies. Node 18+.
// Credentials come only from environment variables and never reach the browser.
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = +process.env.PORT || 3000;
const CLIENT_ID = process.env.DEERE_CLIENT_ID || "";
const CLIENT_SECRET = process.env.DEERE_CLIENT_SECRET || "";
const BASE_URL = (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/$/, "");
const API = (process.env.DEERE_API_BASE || "https://sandboxapi.deere.com/platform").replace(/\/$/, "");
const ISSUER = process.env.DEERE_ISSUER || "https://signin.johndeere.com/oauth2/aus78tnlaysMraFhC1t7";
const SCOPES = process.env.DEERE_SCOPES || "openid profile offline_access ag1 ag2 ag3 files";
const REDIRECT = BASE_URL + "/auth/callback";
const ACCEPT = "application/vnd.deere.axiom.v3+json";
const PUBLIC = path.join(__dirname, "public");
const SECURE = BASE_URL.startsWith("https://");

const sessions = new Map(); // sid -> { access, refresh, exp, state }
let oidc = null;

async function discover() {
  if (oidc) return oidc;
  try {
    const r = await fetch(ISSUER + "/.well-known/oauth-authorization-server");
    if (r.ok) oidc = await r.json();
  } catch (e) { /* fall back below */ }
  if (!oidc) oidc = { authorization_endpoint: ISSUER + "/v1/authorize", token_endpoint: ISSUER + "/v1/token" };
  return oidc;
}

function cookies(req) {
  return Object.fromEntries((req.headers.cookie || "").split(/;\s*/).filter(Boolean).map(c => {
    const i = c.indexOf("="); return [c.slice(0, i), decodeURIComponent(c.slice(i + 1))];
  }));
}
function session(req, res) {
  let sid = cookies(req).fpm_sid;
  if (!sid || !sessions.has(sid)) {
    sid = crypto.randomBytes(24).toString("hex");
    sessions.set(sid, {});
    res.setHeader("Set-Cookie", `fpm_sid=${sid}; HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000${SECURE ? "; Secure" : ""}`);
  }
  return sessions.get(sid);
}
const send = (res, code, body, type = "application/json") => {
  res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const redirect = (res, to) => { res.writeHead(302, { Location: to }); res.end(); };

async function tokenRequest(params) {
  const { token_endpoint } = await discover();
  const r = await fetch(token_endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json",
      Authorization: "Basic " + Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64"),
    },
    body: new URLSearchParams(params),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("Token request failed: " + (j.error_description || j.error || r.status));
  return j;
}
function store(s, t) {
  s.access = t.access_token;
  if (t.refresh_token) s.refresh = t.refresh_token;
  s.exp = Date.now() + (t.expires_in || 3600) * 1000 - 60000;
}
async function accessToken(s) {
  if (!s.access) return null;
  if (Date.now() < s.exp) return s.access;
  if (!s.refresh) return null;
  try { store(s, await tokenRequest({ grant_type: "refresh_token", refresh_token: s.refresh, scope: SCOPES, redirect_uri: REDIRECT })); }
  catch (e) { s.access = null; return null; }
  return s.access;
}

async function deere(s, urlOrPath, opts = {}) {
  const tok = await accessToken(s);
  if (!tok) { const e = new Error("Not signed in"); e.code = 401; throw e; }
  const url = urlOrPath.startsWith("http") ? urlOrPath : API + urlOrPath;
  return fetch(url, { redirect: "manual", ...opts, headers: { Accept: ACCEPT, Authorization: "Bearer " + tok, ...(opts.headers || {}) } });
}
async function deereJson(s, p) {
  const r = await deere(s, p);
  if (r.status === 401) { const e = new Error("Not signed in"); e.code = 401; throw e; }
  if (r.status === 403) { const e = new Error("John Deere refused access. The organization may need to grant this app access."); e.code = 403; throw e; }
  if (!r.ok) throw new Error(`John Deere API ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r.json();
}
// Follow nextPage links to collect every value.
async function deereAll(s, p, max = 20) {
  const out = []; let next = p;
  for (let i = 0; next && i < max; i++) {
    const j = await deereJson(s, next);
    out.push(...(j.values || []));
    next = (j.links || []).find(l => l.rel === "nextPage")?.uri;
  }
  return out;
}
const link = (o, rel) => (o.links || []).find(l => l.rel === rel)?.uri;

const routes = {
  "GET /api/deere/status": async (req, res, s) =>
    send(res, 200, { configured: !!(CLIENT_ID && CLIENT_SECRET), connected: !!(await accessToken(s)), env: API.replace(/^https:\/\//, "") }),

  "GET /auth/login": async (req, res, s) => {
    if (!CLIENT_ID) return send(res, 500, "DEERE_CLIENT_ID is not set", "text/plain");
    const { authorization_endpoint } = await discover();
    s.state = crypto.randomBytes(16).toString("hex");
    const q = new URLSearchParams({ response_type: "code", client_id: CLIENT_ID, redirect_uri: REDIRECT, scope: SCOPES, state: s.state });
    redirect(res, `${authorization_endpoint}?${q}`);
  },

  "GET /auth/callback": async (req, res, s, url) => {
    const code = url.searchParams.get("code"), state = url.searchParams.get("state");
    if (url.searchParams.get("error")) return send(res, 400, "John Deere sign-in was cancelled or failed: " + url.searchParams.get("error_description"), "text/plain");
    if (!code || !state || state !== s.state) return send(res, 400, "Sign-in state didn't match. Please try again.", "text/plain");
    s.state = null;
    store(s, await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: REDIRECT }));
    redirect(res, "/");
  },

  "GET /auth/logout": async (req, res, s) => { s.access = s.refresh = null; redirect(res, "/"); },

  "GET /api/deere/orgs": async (req, res, s) => {
    const orgs = await deereAll(s, "/organizations");
    send(res, 200, orgs.map(o => {
      // Orgs that haven't granted this app access carry a "connections" link to Deere's org-selection page.
      console.log(`org ${o.id} links: ${(o.links || []).map(l => l.rel).join(", ")}`);
      const c = link(o, "connections") || link(o, "manage_connection");
      return { id: o.id, name: o.name, connectUrl: c ? `${c}${c.includes("?") ? "&" : "?"}redirect_uri=${encodeURIComponent(BASE_URL + "/")}` : null };
    }));
  },

  "GET /api/deere/fields": async (req, res, s, url) => {
    const org = url.searchParams.get("org");
    const fields = await deereAll(s, `/organizations/${encodeURIComponent(org)}/fields`);
    send(res, 200, fields.map(f => ({ id: f.id, name: f.name })));
  },

  "GET /api/deere/operations": async (req, res, s, url) => {
    const org = url.searchParams.get("org"), field = url.searchParams.get("field"), season = url.searchParams.get("season");
    const ops = await deereAll(s, `/organizations/${encodeURIComponent(org)}/fields/${encodeURIComponent(field)}/fieldOperations?cropSeason=${encodeURIComponent(season)}`);
    const keep = ops.filter(o => /harvest|seed|applic/i.test(o.fieldOperationType || ""));
    const order = t => /harvest/i.test(t) ? 0 : /seed/i.test(t) ? 1 : 2;
    keep.sort((a, b) => order(a.fieldOperationType) - order(b.fieldOperationType) || String(a.startDate).localeCompare(String(b.startDate)));
    send(res, 200, keep.map(o => ({
      id: o.id,
      type: (o.fieldOperationType || "").replace(/^./, c => c.toUpperCase()),
      crop: o.cropName || o.crop?.name || "",
      start: o.startDate || "",
      products: (o.products || []).map(p => p.name).filter(Boolean).join(", "),
    })));
  },

  // Shapefile export. Deere builds the file asynchronously: 202 while processing, then a redirect to the zip.
  // Tries a few export shapes, since not every operation supports every one, and remembers what worked.
  "GET /api/deere/fieldops/:id": async (req, res, s, url, id) => {
    const variants = [
      { shapeType: "Polygon", resolution: "EachSection" },
      { shapeType: "Point", resolution: "EachSensor" },
      {},
    ];
    s.exportPick = s.exportPick || {};
    const order = s.exportPick[id] != null ? [s.exportPick[id]] : variants.map((_, i) => i);
    const errors = [];
    for (const i of order) {
      const q = new URLSearchParams(variants[i]).toString();
      const r = await deere(s, `/fieldOps/${encodeURIComponent(id)}${q ? "?" + q : ""}`);
      console.log(`fieldOps ${id} [${q || "default"}] -> ${r.status} ${r.headers.get("content-type") || ""}`);
      if (r.status === 401) return send(res, 401, "Not signed in", "text/plain");
      if (r.status === 202) { s.exportPick[id] = i; return send(res, 202, { status: "processing" }); }
      let file = r;
      if (r.status >= 300 && r.status < 400) {
        const loc = new URL(r.headers.get("location"), API);
        // Deere-hosted links need the sign-in token; pre-signed storage links must not get it.
        file = /(^|\.)deere\.com$/.test(loc.hostname) ? await deere(s, loc.href, { headers: { Accept: "application/zip, application/octet-stream, */*" }, redirect: "follow" }) : await fetch(loc);
        console.log(`  download ${loc.hostname} -> ${file.status} ${file.headers.get("content-type") || ""}`);
        if (file.status === 202) { s.exportPick[id] = i; return send(res, 202, { status: "processing" }); }
      }
      const buf = Buffer.from(await file.arrayBuffer());
      if (file.ok && buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b) {
        s.exportPick[id] = i;
        const dl = url.searchParams.get("download");
        res.writeHead(200, { "Content-Type": "application/zip", "Cache-Control": "no-store", ...(dl ? { "Content-Disposition": `attachment; filename="harvest-${id}.zip"` } : {}) });
        return res.end(buf);
      }
      errors.push(`${q || "default"}: ${file.status} ${buf.toString("utf8", 0, 300).replace(/\s+/g, " ")}`);
    }
    delete s.exportPick[id];
    console.log("fieldOps export failed:", errors.join(" | "));
    send(res, 502, "John Deere didn't return a shapefile for this operation. Details: " + errors.join(" | "), "text/plain");
  },
};

Object.assign(routes, {
  // Files stored in the organization (prescriptions uploaded or created in Ops Center). Needs the "files" scope.
  "GET /api/deere/files": async (req, res, s, url) => {
    const org = url.searchParams.get("org");
    const files = await deereAll(s, `/organizations/${encodeURIComponent(org)}/files`);
    send(res, 200, files.map(f => ({ id: f.id, name: f.name, type: f.type || f.fileType || "", modified: f.modifiedTime || f.createdTime || "" })));
  },
  "GET /api/deere/file/:id": async (req, res, s, url, id) => {
    const errors = [];
    for (const accept of ["application/zip", "application/octet-stream", ACCEPT]) {
      let r = await deere(s, `/files/${encodeURIComponent(id)}`, { headers: { Accept: accept } });
      console.log(`file ${id} [${accept}] -> ${r.status} ${r.headers.get("content-type") || ""}`);
      if (r.status === 401) return send(res, 401, "Not signed in", "text/plain");
      if (r.status >= 300 && r.status < 400) {
        const loc = new URL(r.headers.get("location"), API);
        r = /(^|\.)deere\.com$/.test(loc.hostname) ? await deere(s, loc.href, { headers: { Accept: "*/*" }, redirect: "follow" }) : await fetch(loc);
      }
      const buf = Buffer.from(await r.arrayBuffer());
      if (r.ok && buf[0] === 0x50 && buf[1] === 0x4b) { res.writeHead(200, { "Content-Type": "application/zip", "Cache-Control": "no-store" }); return res.end(buf); }
      errors.push(`${accept}: ${r.status} ${buf.toString("utf8", 0, 200).replace(/\s+/g, " ")}`);
      if (r.status === 403) break;
    }
    send(res, 502, "Couldn't download that file from John Deere. Details: " + errors.join(" | "), "text/plain");
  },
});

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };

http.createServer(async (req, res) => {
  const url = new URL(req.url, BASE_URL);
  const s = session(req, res);
  try {
    for (const [k, fn] of Object.entries(routes)) {
      const [m, p] = k.split(" ");
      if (m !== req.method) continue;
      const rx = new RegExp("^" + p.replace(/:\w+/g, "([^/]+)") + "$");
      const hit = url.pathname.match(rx);
      if (hit) return await fn(req, res, s, url, ...hit.slice(1).map(decodeURIComponent));
    }
    if (req.method !== "GET") return send(res, 405, "Method not allowed", "text/plain");
    const fp = path.join(PUBLIC, url.pathname === "/" ? "index.html" : path.normalize(url.pathname));
    if (!fp.startsWith(PUBLIC) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) return send(res, 404, "Not found", "text/plain");
    send(res, 200, fs.readFileSync(fp), MIME[path.extname(fp)] || "application/octet-stream");
  } catch (e) {
    console.error(e);
    send(res, e.code === 401 ? 401 : e.code === 403 ? 403 : 500, e.message || "Server error", "text/plain");
  }
}).listen(PORT, "0.0.0.0", () => console.log(`Field Profit Map on ${BASE_URL} (Deere API: ${API}, configured: ${!!(CLIENT_ID && CLIENT_SECRET)})`));
