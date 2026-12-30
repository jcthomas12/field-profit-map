// Farm Dashboard server: serves the app, connects it to John Deere Operations Center, and fetches weather.
// Node 18+. The only dependency is pg, used when DATABASE_URL turns on syncing between devices.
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

// ---------- season summaries for the Work progress and History tabs ----------
const ACRES = { ac: 1, acre: 1, acres: 1, ha: 2.4710538, m2: 0.000247105 };
const acresOf = m => {
  const v = m?.value ?? m?.valueAsDouble, f = ACRES[String(m?.unitId ?? m?.unit ?? "").toLowerCase()];
  return isFinite(v) && f ? v * f : null;
};
// Boils one Deere operation down to what the dashboard keeps: crop, dates, acres covered and bushels.
function summarize(o) {
  const ms = o.measurementTypes || [];
  const areas = ms.map(m => acresOf(m.area)).filter(a => a > 0);
  const y = ms.find(m => m.measurementName === "HarvestYieldResult") || ms.find(m => m.averageYield || m.yield);
  const acres = (y && acresOf(y.area)) || (areas.length ? Math.max(...areas) : null);
  let bu = null;
  if (y?.yield?.unitId === "bu") bu = y.yield.value;
  else if (y?.averageYield?.unitId === "bu1ac-1" && acres) bu = y.averageYield.value * acres;
  return {
    id: o.id, type: /harvest/i.test(o.fieldOperationType) ? "harvest" : "seeding",
    season: +o.cropSeason || new Date(o.startDate).getFullYear() || null,
    crop: o.cropName || "", start: o.startDate || "", end: o.endDate || o.startDate || "", acres, bu,
  };
}

Object.assign(routes, {
  "GET /api/deere/farm-fields": async (req, res, s, url) => {
    const p = `/organizations/${encodeURIComponent(url.searchParams.get("org"))}/fields`;
    let fields;
    // Acres and clients are a bonus; names are enough to go on.
    for (const extra of ["?embed=activeBoundary,clients", "?embed=activeBoundary", ""]) {
      try { fields = await deereAll(s, p + extra, 100); break; } catch (e) { if (e.code || !extra) throw e; }
    }
    send(res, 200, fields.filter(f => !f.archived).map(f => {
      const b = f.activeBoundary || (f.boundaries || []).find(b => b.active);
      return { id: f.id, name: f.name, acres: acresOf(b?.workableArea) || acresOf(b?.area), farmer: [f.clients].flat()[0]?.clients?.[0]?.name || [f.clients].flat()[0]?.name || "" };
    }));
  },

  // Planting and harvest for one field, for one season or (without a season) every season on record.
  "GET /api/deere/summary": async (req, res, s, url) => {
    const q = k => encodeURIComponent(url.searchParams.get(k) || "");
    const base = `/organizations/${q("org")}/fields/${q("field")}/fieldOperations?embed=measurementTypes${q("season") ? "&cropSeason=" + q("season") : ""}`;
    const ops = [];
    for (const type of ["SEEDING", "HARVEST"]) ops.push(...await deereAll(s, `${base}&fieldOperationType=${type}`, 50));
    send(res, 200, ops.filter(o => /seed|harvest/i.test(o.fieldOperationType || "")).map(summarize));
  },
});

// ---------- weather (National Weather Service forecast, RCC ACIS daily rain and temperature) ----------
const cache = new Map(); // key -> { at, body }
async function cached(key, minutes, load) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < minutes * 60000) return hit.body;
  const body = await load();
  if (cache.size > 200) cache.clear();
  cache.set(key, { at: Date.now(), body });
  return body;
}
async function getJson(url, opts = {}) {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000), ...opts, headers: { "User-Agent": "farm-dashboard", Accept: "application/geo+json, application/json", ...(opts.headers || {}) } });
  if (!r.ok) throw Object.assign(new Error(`${new URL(url).hostname} answered ${r.status}`), { status: r.status });
  return r.json();
}
// Reads lat/lon from the query, rounded to the 4 decimals the Weather Service accepts.
function point(url) {
  const [lat, lon] = ["lat", "lon"].map(k => parseFloat(url.searchParams.get(k)));
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return null;
  return { lat: +lat.toFixed(4), lon: +lon.toFixed(4) };
}

const { yearly } = require("./climate.js");
// One entry per day for the location's grid cell; null where there's no reading.
async function dailyRecords(p, start, end, wait = 20000) {
  const j = await getJson("https://data.rcc-acis.org/GridData", {
    signal: AbortSignal.timeout(wait), method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ loc: `${p.lon},${p.lat}`, grid: "21", sdate: start, edate: end, output: "json",
      elems: [{ name: "pcpn", interval: "dly", units: "inch" }, { name: "maxt", interval: "dly", units: "degreeF" }, { name: "mint", interval: "dly", units: "degreeF" }] }),
  });
  if (j.error) throw new Error("ACIS: " + j.error);
  const num = v => { const n = parseFloat(v); return isFinite(n) && n > -99 ? n : null; };
  return j.data.map(d => ({ date: d[0], rain: num(d[1]), hi: num(d[2]), lo: num(d[3]) }));
}

Object.assign(routes, {
  "GET /api/zip/:zip": async (req, res, s, url, zip) => {
    if (!/^\d{5}$/.test(zip)) return send(res, 400, "Enter a 5-digit ZIP code.", "text/plain");
    try {
      const j = await cached("zip" + zip, 1440, () => getJson("https://api.zippopotam.us/us/" + zip));
      const p = j.places[0];
      send(res, 200, { name: `${p["place name"]}, ${p["state abbreviation"]}`, lat: +p.latitude, lon: +p.longitude });
    } catch (e) {
      send(res, e.status === 404 ? 404 : 502, e.status === 404 ? "That ZIP code wasn't found." : "The ZIP code lookup isn't answering. Enter latitude and longitude instead.", "text/plain");
    }
  },

  "GET /api/weather": async (req, res, s, url) => {
    const p = point(url);
    if (!p) return send(res, 400, "Bad location", "text/plain");
    try {
      send(res, 200, await cached(`wx${p.lat},${p.lon}`, 20, async () => {
        const at = await getJson(`https://api.weather.gov/points/${p.lat},${p.lon}`);
        const [fc, al, hr] = await Promise.allSettled([
          getJson(at.properties.forecast),
          getJson(`https://api.weather.gov/alerts/active?point=${p.lat},${p.lon}`),
          getJson(at.properties.forecastHourly),
        ]);
        if (fc.status === "rejected") throw fc.reason;
        // This hour's forecast is the closest thing to "right now". Without it, the page goes by today's.
        const h = hr.status === "fulfilled" ? hr.value.properties?.periods?.find(d => new Date(d.endTime) > Date.now()) : null;
        return {
          now: h ? { temp: h.temperature, short: h.shortForecast, rain: h.probabilityOfPrecipitation?.value ?? null, wind: h.windSpeed, dir: h.windDirection } : null,
          periods: fc.value.properties.periods.map(d => ({
            name: d.name, day: d.isDaytime, start: d.startTime, temp: d.temperature, rain: d.probabilityOfPrecipitation?.value ?? null,
            wind: d.windSpeed, dir: d.windDirection, short: d.shortForecast, detail: d.detailedForecast,
          })),
          alertsOk: al.status === "fulfilled",
          alerts: al.status === "fulfilled" ? al.value.features.map(f => ({ event: f.properties.event, headline: f.properties.headline, expires: f.properties.ends || f.properties.expires })) : [],
        };
      }));
    } catch (e) {
      console.error("weather:", e.message);
      send(res, 502, e.status === 404 ? "The National Weather Service has no forecast for that location. It covers the U.S. only." : "The National Weather Service isn't answering right now. Try again in a few minutes.", "text/plain");
    }
  },

  // Rain and growing degree units by year, for the last 30 full years and this one.
  "GET /api/climate": async (req, res, s, url) => {
    const p = point(url); if (!p) return send(res, 400, "Bad request", "text/plain");
    const end = new Date(Date.now() - 86400000).toISOString().slice(0, 10), last = +end.slice(0, 4);
    try {
      send(res, 200, await cached(`climate${p.lat},${p.lon},${end}`, 1440, async () => {
        // Asked for in pieces at the same time, since 30 years in one go is slow. Each piece gets a second try,
        // and pieces that arrive are kept, so trying again only asks for what's missing.
        const piece = (a, b) => cached(`days${p.lat},${p.lon},${a},${b}`, 1440, () => dailyRecords(p, a, b, 30000).catch(() => dailyRecords(p, a, b, 30000)));
        const from = [30, 24, 18, 12, 6, 0].map(n => last - n), parts = await Promise.all(from.map((y, i) => piece(`${y}-01-01`, i < from.length - 1 ? `${from[i + 1] - 1}-12-31` : end)));
        return yearly(parts.flat());
      }));
    } catch (e) {
      console.error("climate:", e.message);
      send(res, 502, "Past weather records aren't available right now. Try again later.", "text/plain");
    }
  },

  // Daily rain (in) and high/low (F) for the location's grid cell, from `start` through yesterday.
  "GET /api/rain": async (req, res, s, url) => {
    const p = point(url), start = url.searchParams.get("start") || "";
    if (!p || !/^\d{4}-\d{2}-\d{2}$/.test(start)) return send(res, 400, "Bad request", "text/plain");
    const end = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    try {
      send(res, 200, await cached(`rain${p.lat},${p.lon},${start},${end}`, 180, () => dailyRecords(p, start, end)));
    } catch (e) {
      console.error("rain:", e.message);
      send(res, 502, "Rainfall records aren't available right now. Try again later.", "text/plain");
    }
  },
});

// ---------- syncing the farm's data between devices ----------
// One shared document, opened with FARM_PASSCODE and stored in Postgres. Devices merge changes themselves and save
// against the version they last read, so a save based on old data is refused (409) instead of overwriting newer data.
const PASSCODE = process.env.FARM_PASSCODE || "";
const SYNC_READY = !!process.env.DATABASE_URL && PASSCODE.length >= 8;
if ((process.env.DATABASE_URL || PASSCODE) && !SYNC_READY) console.warn("Syncing is off: it needs DATABASE_URL and a FARM_PASSCODE of at least 8 characters.");
const FARM_COOKIE = "farm_auth", FARM_DAYS = 180;
let pool = null, tables = null, latest = null; // latest: { version, data, at }, so checks for changes rarely wake the database

async function db(sql, params) {
  if (!pool) {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3, idleTimeoutMillis: 10000, connectionTimeoutMillis: 15000 });
    pool.on("error", e => console.error("database:", e.message));
  }
  tables ||= pool.query(`CREATE TABLE IF NOT EXISTS farm_data (id text PRIMARY KEY, version integer NOT NULL, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS farm_daily (day date PRIMARY KEY, version integer NOT NULL, data jsonb NOT NULL)`).catch(e => { tables = null; throw e; });
  await tables;
  return pool.query(sql, params);
}
async function readFarm() {
  if (!latest || Date.now() - latest.at > 600000) {
    const row = (await db("SELECT version, data FROM farm_data WHERE id = 'farm'")).rows[0];
    latest = { version: row?.version || 0, data: row?.data || null, at: Date.now() };
  }
  return latest;
}
// Saves over the version it was based on. False means someone else saved first.
async function saveFarm(version, data) {
  // Keep each day's starting copy for 30 days, in case something needs to be brought back.
  if (version) await db("INSERT INTO farm_daily SELECT current_date, version, data FROM farm_data WHERE id = 'farm' ON CONFLICT DO NOTHING");
  const saved = version
    ? await db("UPDATE farm_data SET version = version + 1, data = $2, updated_at = now() WHERE id = 'farm' AND version = $1 RETURNING version", [version, JSON.stringify(data)])
    : await db("INSERT INTO farm_data (id, version, data) VALUES ('farm', 1, $1) ON CONFLICT DO NOTHING RETURNING version", [JSON.stringify(data)]);
  if (!saved.rows.length) { latest = null; return false; }
  latest = { version: saved.rows[0].version, data, at: Date.now() };
  db("DELETE FROM farm_daily WHERE day < current_date - 30").catch(e => console.error("database:", e.message));
  return true;
}
// The cookie is an expiry date signed with the passcode, so changing the passcode signs every device out.
const sign = exp => crypto.createHmac("sha256", crypto.createHash("sha256").update("farm:" + PASSCODE).digest()).update(String(exp)).digest("hex");
const same = (a, b) => crypto.timingSafeEqual(crypto.createHash("sha256").update(a).digest(), crypto.createHash("sha256").update(b).digest());
function farmUser(req) {
  const [exp, sig] = (cookies(req)[FARM_COOKIE] || "").split(".");
  return SYNC_READY && +exp > Date.now() && !!sig && same(sig, sign(exp));
}
const farmCookie = (value, age) => `${FARM_COOKIE}=${value}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${age}${SECURE ? "; Secure" : ""}`;
async function readBody(req, limit) {
  const parts = []; let size = 0;
  for await (const c of req) { if ((size += c.length) > limit) throw Object.assign(new Error("Too much data"), { code: 413 }); parts.push(c); }
  try { return JSON.parse(Buffer.concat(parts).toString("utf8")); } catch (e) { throw Object.assign(new Error("Bad request"), { code: 400 }); }
}
let wrong = []; // times of recent wrong passcodes, from anyone

Object.assign(routes, {
  "GET /api/farm/status": async (req, res) => send(res, 200, { ready: SYNC_READY, signedIn: farmUser(req) }),

  "POST /api/farm/login": async (req, res) => {
    if (!SYNC_READY) return send(res, 404, "Syncing isn't set up on this server.", "text/plain");
    const { passcode } = await readBody(req, 2000);
    wrong = wrong.filter(t => Date.now() - t < 900000);
    if (wrong.length >= 15) return send(res, 429, "Too many wrong tries. Wait 15 minutes and try again.", "text/plain");
    if (!same(String(passcode || ""), PASSCODE)) { wrong.push(Date.now()); return send(res, 403, "That passcode isn't right.", "text/plain"); }
    const exp = Date.now() + FARM_DAYS * 86400000;
    res.appendHeader("Set-Cookie", farmCookie(`${exp}.${sign(exp)}`, FARM_DAYS * 86400));
    send(res, 200, { ok: true });
  },
  "POST /api/farm/logout": async (req, res) => { res.appendHeader("Set-Cookie", farmCookie("", 0)); send(res, 200, { ok: true }); },

  "GET /api/farm/data": async (req, res, s, url) => {
    if (!farmUser(req)) return send(res, 401, "Not signed in", "text/plain");
    const cur = await readFarm();
    send(res, 200, +url.searchParams.get("have") === cur.version && cur.version ? { version: cur.version, same: true } : { version: cur.version, data: cur.data });
  },

  "PUT /api/farm/data": async (req, res) => {
    if (!farmUser(req)) return send(res, 401, "Not signed in", "text/plain");
    const { version, data } = await readBody(req, 8e6);
    if (!Number.isInteger(version) || !data?.farm || !["fields", "recs", "bins", "pols", "dates", "water", "pivots"].every(k => Array.isArray(data.farm[k]))) return send(res, 400, "Bad request", "text/plain");
    if (!await saveFarm(version, data)) return send(res, 409, "Changed on another device", "text/plain");
    send(res, 200, { version: latest.version });
  },
});

// ---------- documents kept with the farm's data, such as insurance reports ----------
const FILE_LIMIT = 25e6, FILES_LIMIT = 300e6; // bytes for one file, and for all of them (Render's free database holds 1 GB)
let filesTable = null;
async function filesDb(sql, params) {
  await db("SELECT 1"); // opens the connection
  filesTable ||= pool.query(`CREATE TABLE IF NOT EXISTS farm_files (id text PRIMARY KEY, tab text NOT NULL, name text NOT NULL, type text NOT NULL,
    size integer NOT NULL, data bytea NOT NULL, added_at timestamptz NOT NULL DEFAULT now())`).catch(e => { filesTable = null; throw e; });
  await filesTable;
  return pool.query(sql, params);
}
// Goes by what the file holds, not by its name.
const fileType = b => b.subarray(0, 5).toString("latin1") === "%PDF-" ? "application/pdf" : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? "image/jpeg"
  : b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? "image/png" : "";

Object.assign(routes, {
  "GET /api/farm/files": async (req, res, s, url) => {
    if (!farmUser(req)) return send(res, 401, "Not signed in", "text/plain");
    const rows = (await filesDb("SELECT id, name, size, added_at FROM farm_files WHERE tab = $1 ORDER BY added_at DESC", [url.searchParams.get("tab") || ""])).rows;
    send(res, 200, rows.map(r => ({ id: r.id, name: r.name, size: r.size, added: r.added_at })));
  },
  "POST /api/farm/files": async (req, res, s, url) => {
    if (!farmUser(req)) return send(res, 401, "Not signed in", "text/plain");
    const parts = []; let size = 0;
    for await (const c of req) { size += c.length; if (size <= FILE_LIMIT) parts.push(c); }
    if (size > FILE_LIMIT) return send(res, 413, "That file is over 25 MB.", "text/plain");
    const data = Buffer.concat(parts), type = fileType(data);
    if (!type) return send(res, 400, "Choose a PDF, or a JPG or PNG photo.", "text/plain");
    const name = (url.searchParams.get("name") || "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 150) || "Document";
    const used = +(await filesDb("SELECT coalesce(sum(size), 0) AS used FROM farm_files")).rows[0].used;
    if (used + size > FILES_LIMIT) return send(res, 413, "There's no room left for documents. Delete one first.", "text/plain");
    const id = crypto.randomBytes(12).toString("hex");
    await filesDb("INSERT INTO farm_files (id, tab, name, type, size, data) VALUES ($1, $2, $3, $4, $5, $6)", [id, (url.searchParams.get("tab") || "").slice(0, 30), name, type, size, data]);
    send(res, 200, { id });
  },
  "GET /api/farm/files/:id": async (req, res, s, url, id) => {
    if (!farmUser(req)) return send(res, 401, "Sign in to sync on the Home page first.", "text/plain");
    const f = (await filesDb("SELECT name, type, data FROM farm_files WHERE id = $1", [id])).rows[0];
    if (!f) return send(res, 404, "That document isn't here anymore.", "text/plain");
    res.writeHead(200, { "Content-Type": f.type, "Content-Length": f.data.length, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(f.name).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16))}` });
    res.end(f.data);
  },
  "DELETE /api/farm/files/:id": async (req, res, s, url, id) => {
    if (!farmUser(req)) return send(res, 401, "Not signed in", "text/plain");
    await filesDb("DELETE FROM farm_files WHERE id = $1", [id]);
    send(res, 200, { ok: true });
  },
});

// ---------- bins for the Grain contracts app ----------
// Grain contracts runs inside Claude and reaches this server as a Claude connector (MCP over HTTP, answered statelessly).
// BINS_KEY opens only these two tools: it can't read or change anything else, and the passcode doesn't work here.
const BINS_KEY = (process.env.BINS_KEY || "").trim();
const BINS_READY = !!process.env.DATABASE_URL && BINS_KEY.length >= 20;
if (BINS_KEY && !BINS_READY) console.warn("The bins connector is off: it needs DATABASE_URL and a BINS_KEY of at least 20 characters.");
const { binLevel } = require("./public/sync.js");
const refuse = m => Object.assign(new Error(m), { tool: true }); // a reason to show the person
const binInfo = b => ({ id: b.id, name: b.name, crop: b.crop || "", bu: binLevel(b.moves) });

const BIN_TOOLS = {
  list_bins: {
    about: { title: "List bins", description: "Lists the farm's grain bins with the crop and bushels in each.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true } },
    run: async () => ({ bins: ((await readFarm()).data?.farm.bins || []).map(binInfo) }),
  },
  // Sets where one load came from, rather than adding a subtraction, so sending the same load twice counts once,
  // and moving it to another bin or removing it puts the bushels back.
  set_load: {
    about: { title: "Record a load out of a bin", description: "Records which bin a hauled load came out of. Used by the Grain contracts app each time a load is saved, changed or deleted. Calling it again for the same load replaces what was recorded; bin null takes the load back out of every bin.",
      inputSchema: { type: "object", required: ["load", "bin"], additionalProperties: false, properties: {
        load: { type: "string", description: "The load's id in Grain contracts" },
        bin: { type: ["string", "null"], description: "A bin id from list_bins, or null for none" },
        bu: { type: "number", description: "Bushels hauled" },
        date: { type: "string", description: "YYYY-MM-DD" },
        at: { type: "string", description: "When the load was logged, as an ISO time" },
        note: { type: "string", description: "Shown in the bin's log" },
      } }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true } },
    run: async ({ load, bin, bu, date, at, note }) => {
      if (typeof load !== "string" || !/^[\w-]{1,64}$/.test(load)) throw refuse("That load has no usable id.");
      if (bin !== null && typeof bin !== "string") throw refuse("Choose a bin.");
      const when = Date.parse(at);
      if (bin !== null && !(bu > 0 && bu < 1e6 && /^\d{4}-\d{2}-\d{2}$/.test(date) && when <= Date.now() + 86400000)) throw refuse("That load is missing its bushels or date.");
      const id = "gc_" + load;
      for (let tries = 0; tries < 6; tries++) {
        const cur = await readFarm();
        if (!cur.data) throw refuse("The dashboard has no synced bins yet. Sign in to sync on its Home page.");
        const data = structuredClone(cur.data), bins = data.farm.bins, to = bins.find(b => b.id === bin);
        if (bin !== null && !to) throw refuse("That bin isn't on the dashboard anymore. Choose another.");
        for (const b of bins) if (b !== to) b.moves = b.moves.filter(m => m.id !== id);
        if (to) {
          const move = { id, date, at: when, bu: -Math.round(bu), note: String(note || "Hauled out").slice(0, 200) }, i = to.moves.findIndex(m => m.id === id);
          if (i < 0) to.moves.push(move); else to.moves[i] = move;
        }
        if (JSON.stringify(data) === JSON.stringify(cur.data) || await saveFarm(cur.version, data)) return { ok: true, bins: bins.map(binInfo) };
      }
      throw new Error("busy");
    },
  },
};
const MCP_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];

Object.assign(routes, {
  "POST /mcp": async (req, res) => {
    if (!BINS_READY) return send(res, 404, "The bins connector isn't set up on this server.", "text/plain");
    const key = (req.headers.authorization || "").replace(/^Bearer\s+/i, "") || String(req.headers["x-api-key"] || "");
    if (!same(key.trim(), BINS_KEY)) return send(res, 401, { error: "Wrong or missing key" });
    const { id, method, params = {} } = await readBody(req, 20000) || {};
    if (id === undefined) { res.writeHead(202); return res.end(); } // a notification, which gets no answer
    const answer = result => send(res, 200, { jsonrpc: "2.0", id, result }), fail = (code, message) => send(res, 200, { jsonrpc: "2.0", id, error: { code, message } });
    if (method === "initialize") return answer({ protocolVersion: MCP_VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : MCP_VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: "farm-bins", title: "Farm bins", version: "1.0.0" } });
    if (method === "ping") return answer({});
    if (method === "tools/list") return answer({ tools: Object.entries(BIN_TOOLS).map(([name, t]) => ({ name, ...t.about })) });
    if (method !== "tools/call") return fail(-32601, "Method not found");
    if (!Object.hasOwn(BIN_TOOLS, params.name)) return fail(-32602, "Unknown tool");
    try {
      const out = await BIN_TOOLS[params.name].run(params.arguments || {});
      answer({ content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out });
    } catch (e) {
      if (!e.tool) console.error("bins connector:", e.message);
      answer({ content: [{ type: "text", text: e.tool ? e.message : "The farm database isn't answering. Try again." }], isError: true });
    }
  },
});

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml" };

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
    const known = [400, 401, 403, 413].includes(e.code);
    send(res, known ? e.code : 500, url.pathname.startsWith("/api/farm/") && !known ? "The farm database isn't answering." : e.message || "Server error", "text/plain");
  }
}).listen(PORT, "0.0.0.0", () => console.log(`Farm Dashboard on ${BASE_URL} (Deere API: ${API}, configured: ${!!(CLIENT_ID && CLIENT_SECRET)})`));
