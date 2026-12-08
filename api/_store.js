// Shared storage + ownership helpers for the /api functions.
//
// Storage (Vercel Blob):
//   index.json        every Max in one file. This is what GET reads.
//   maxes/<id>.json   one file per Max, written alongside the index as a
//                     per-person backup, and used to rebuild the index.
//
// Who may edit a pin:
//   - the browser whose token hashes to the pin's id (how every pin started),
//     unless that browser logged out (`originOut`), or
//   - any browser whose token hash is in the pin's `keys` list. Keys are added
//     when someone confirms a login link sent to the pin's email.
// `email` and `keys` are private: publicMax() strips them before anything is
// sent to a browser. Only `hasLogin` (true/false) is public.
//
// Keep storage calls cheap: Vercel's Hobby plan suspends the store after
// 10,000 simple / 2,000 advanced Blob operations a month. A page view costs at
// most one read of index.json, and the CDN caches GET responses.
//
// Without BLOB_READ_WRITE_TOKEN (local dev, PR previews) everything runs in
// demo mode: made-up Maxes, kept in memory, never the real sign-ups.

import { put, list, get, del } from '@vercel/blob';
import { createHash } from 'node:crypto';
import { demo } from './_demo.js';

export const ACCESS = process.env.BLOB_ACCESS === 'public' ? 'public' : 'private';
export const DEMO = !process.env.BLOB_READ_WRITE_TOKEN;
const PREFIX = 'maxes/';
const INDEX = 'index.json';
// Devices a pin can be logged in on at once; each opened login link uses one, the oldest drops out.
const MAX_KEYS = 20;

export const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const sortMaxes = (arr) => arr.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
const sha = (s) => createHash('sha256').update(s).digest('hex');

// The pin id a brand-new browser token gets (same as the browser computes).
export const idFor = (token) => sha(token).slice(0, 20);
// What gets stored in `keys` for a token.
export const keyFor = (token) => sha('key:' + token);

export function cleanToken(t) {
  const token = clean(t, 80);
  return token.length >= 20 ? token : null;
}

export function owns(max, token) {
  if (!max || !token) return false;
  return (max.id === idFor(token) && !max.originOut) || (Array.isArray(max.keys) && max.keys.includes(keyFor(token)));
}

// "Log out on this device": this token stops working for the pin. Other devices stay logged in.
export function withoutToken(max, token) {
  const out = { ...max, keys: (max.keys || []).filter((k) => k !== keyFor(token)) };
  if (max.id === idFor(token)) out.originOut = true; // the browser that first made the pin
  return out;
}

export function addKey(max, token) {
  const k = keyFor(token);
  const keys = (max.keys || []).filter((x) => x !== k);
  keys.push(k);
  return keys.slice(-MAX_KEYS);
}

export const normEmail = (e) => clean(e, 120).toLowerCase();
export const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

// "This is me" claims for pins that have no email yet. Set CLAIMS_CLOSED=1 to switch them off;
// they also stop by themselves once every pin has an email.
export const CLAIMS_OPEN = !/^(1|true|yes)$/i.test(process.env.CLAIMS_CLOSED || '');

// Checks the pin fields from the form. Returns { error } or { pin }.
export function readPin(b) {
  const name = clean(b.name, 60);
  const city = clean(b.city, 80);
  const country = clean(b.country, 60);
  const lat = Number(b.lat), lng = Number(b.lng);
  const skills = (Array.isArray(b.skills) ? b.skills : String(b.skills || '').split(','))
    .map((s) => clean(s, 32)).filter(Boolean).slice(0, 6);
  const bald = b.bald === 'yes' ? 'yes' : b.bald === 'no' ? 'no' : '';
  if (!name) return { error: 'Add your name.' };
  if (!city || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)
    return { error: 'Pick your city from the suggestions so we can place your pin.' };
  if (b.consent !== true) return { error: 'Tick the box to appear on the public map.' };
  const link = cleanLink(b.link);
  if (link === null) return { error: 'That link doesn\'t look right. Paste a web address like linkedin.com/in/you.' };
  return { pin: { name, city, country, skills, bald, link, lat, lng } };
}

// Optional public link (website, LinkedIn, Instagram, ...). Returns '' for none, null if invalid.
// Only http(s), so nobody can put a javascript: link on the map.
export function cleanLink(v) {
  let s = String(v ?? '').trim();
  if (!s) return '';
  if (s.length > 200 || /[\s<>"]/.test(s)) return null;
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  try {
    const u = new URL(s);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.') || u.username || u.password) return null;
    return u.href.length <= 220 ? u.href : null;
  } catch { return null; }
}

// Small random offset (~2 km) so Maxes in the same city don't stack, and nobody's exact spot is shown.
// Keeps the old position when the city didn't change.
export function placePin(pin, prev) {
  const same = prev && prev.city === pin.city;
  const lat = same ? prev.lat : pin.lat + (Math.random() - 0.5) * 0.04;
  const lng = same ? prev.lng : pin.lng + (Math.random() - 0.5) * 0.06;
  return { ...pin, lat: Math.round(lat * 1e4) / 1e4, lng: Math.round(lng * 1e4) / 1e4 };
}

export function publicMax(m) {
  const { email, keys, originOut, ...rest } = m;
  return { ...rest, hasLogin: !!email };
}

async function readJson(pathname) {
  const res = await get(pathname, { access: ACCESS, useCache: false });
  if (!res) return null;
  return JSON.parse(await new Response(res.stream).text());
}

async function writeJson(pathname, data) {
  await put(pathname, JSON.stringify(data), {
    access: ACCESS,
    contentType: 'application/json',
    addRandomSuffix: false,
    allowOverwrite: true,
  });
}

// Expensive (one list + one read per Max). Only runs when index.json is missing.
async function rebuildIndex() {
  const out = [];
  let cursor;
  do {
    const page = await list({ prefix: PREFIX, cursor, limit: 1000 });
    cursor = page.hasMore ? page.cursor : undefined;
    for (const b of page.blobs) out.push(await readJson(b.pathname));
  } while (cursor);
  const maxes = sortMaxes(out.filter(Boolean));
  await writeJson(INDEX, maxes);
  return maxes;
}

export async function readAll() {
  if (DEMO) return demo.readAll();
  const idx = await readJson(INDEX);
  return Array.isArray(idx) ? idx : rebuildIndex();
}

// Writes the given pins and removes the given ids, then rewrites the index once.
export async function commit(all, { save = [], remove = [] }) {
  if (DEMO) {
    for (const id of remove) await demo.remove(id);
    for (const m of save) await demo.save(m);
    return;
  }
  const drop = new Set([...remove, ...save.map((m) => m.id)]);
  for (const id of remove) await del(`${PREFIX}${id}.json`);
  for (const m of save) await writeJson(`${PREFIX}${m.id}.json`, m);
  await writeJson(INDEX, sortMaxes([...all.filter((m) => !drop.has(m.id)), ...save]));
}

export async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = [];
  for await (const c of req) chunks.push(c);
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return {}; }
}

export function json(res, status, data) {
  return res.status(status).end(JSON.stringify(data));
}

export function serverError(res, err) {
  console.error(err);
  const m = String(err && err.message);
  const msg = /suspend|blocked|limit/i.test(m)
    ? 'The map is taking a short break (storage limit reached). Max is on it.'
    : /token/i.test(m)
      ? 'Storage is not connected yet.'
      : 'Something went wrong on the server. Try again in a moment.';
  return json(res, 500, { error: msg });
}
