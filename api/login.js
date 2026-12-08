// Everything that sends or opens an email link. All POST.
//
//   { action: 'signup', email, name, city, ... }   join the map: the pin is only
//       created when the link is opened, so every new pin has a confirmed email.
//   { action: 'send', email, id, token }   "This is me": claim pin `id`, which has no
//       email yet (or add an email to your own pin).
//   { action: 'send', email }       log in to the pin already linked to that email.
//   { action: 'check', email }      is this email linked to a pin yet? (no email is sent)
//   { action: 'logout', token }     this browser stops being able to edit its pin
//   { action: 'verify', link, token }   the page calls this when someone opens a
//       link. Creates or claims the pin, and lets this browser's token edit it.
//
// Trust model: this is a private WhatsApp group, so anyone may claim a pin that
// has no email yet. Once a pin has an email, only links sent to that email work,
// so the number of unclaimed pins can only go down. Claims switch off with
// CLAIMS_CLOSED=1. Max can undo a wrong claim with /api/admin.
//
// Settings (production only, see .env.example):
//   RESEND_API_KEY, MAIL_FROM   send the emails through Resend
//   LOGIN_SECRET                signs links (falls back to the Blob token)
//   SITE_URL                    where links point (default https://www.max-network-map.com)
// In demo mode no email is sent: the link is logged and returned as `devLink`.

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  DEMO, ACCESS, CLAIMS_OPEN, cleanToken, owns, addKey, withoutToken, normEmail, validEmail,
  publicMax, readPin, placePin, readAll, commit, readBody, json, serverError,
} from './_store.js';

const LINK_TTL_MS = 60 * 60 * 1000;
const SECRET = process.env.LOGIN_SECRET || process.env.BLOB_READ_WRITE_TOKEN || 'demo-only-secret';

const sign = (payload) => createHmac('sha256', SECRET).update(payload).digest('base64url');

// The link carries what to do, signed so nobody can change it:
// i = pin id, e = email, x = expiry, p = the new pin's fields (sign-ups only).
function makeLink(base, data) {
  const payload = Buffer.from(JSON.stringify({ ...data, x: Date.now() + LINK_TTL_MS })).toString('base64url');
  return `${base}/#login=${payload}.${sign(payload)}`;
}

function readLink(link) {
  const [payload, sig] = String(link || '').split('.');
  if (!payload || !sig) return null;
  const want = Buffer.from(sign(payload)), got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return d && d.i && d.e && d.x ? d : null;
  } catch { return null; }
}

function baseUrl(req) {
  if (!DEMO) return (process.env.SITE_URL || 'https://www.max-network-map.com').replace(/\/$/, '');
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0];
  return `${proto}://${req.headers.host}`;
}

// One email per address per minute, per server instance. Stops accidental double taps.
const recent = new Map();
function tooSoon(email) {
  const now = Date.now(), last = recent.get(email);
  if (last && now - last < 60_000) return true;
  recent.set(email, now);
  return false;
}

const WHAT = {
  signup: ['Confirm your pin on the Max Network Map', 'put your pin on the map'],
  claim: ['Confirm your pin on the Max Network Map', 'confirm that this pin is yours'],
  login: ['Your Max Network Map login link', 'log in and edit your pin'],
};

async function sendMail(to, name, link, kind) {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw Object.assign(new Error('RESEND_API_KEY is not set'), { mail: true });
  const [subject, verb] = WHAT[kind];
  const text = `Hi ${name},\n\nOpen this link to ${verb}:\n\n${link}\n\nIt works for one hour. If you didn't ask for this, ignore this email.\n\nMax Network Map\n`;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: process.env.MAIL_FROM || 'Max Network Map <login@max-network-map.com>', to: [to], subject, text }),
  });
  if (!r.ok) throw Object.assign(new Error('Resend ' + r.status + ': ' + (await r.text())), { mail: true });
}

async function deliver(req, res, email, name, data, kind) {
  if (tooSoon(email)) return json(res, 429, { error: 'We just sent you a link. Check your inbox (and spam) and give it a minute.' });
  const link = makeLink(baseUrl(req), data);
  if (DEMO) {
    console.log(`[demo] ${kind} link for ${email}: ${link}`);
    return json(res, 200, { ok: true, devLink: link });
  }
  await sendMail(email, name, link, kind);
  return json(res, 200, { ok: true });
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return json(res, 405, { error: 'Method not allowed' });
  }
  // Emails live in the same file as the public pins, so they must never sit in a public Blob store.
  if (!DEMO && ACCESS === 'public') return json(res, 503, { error: 'Email login is not available on this deployment.' });

  try {
    const b = await readBody(req);

    if (b.action === 'signup') {
      if (b.website) return json(res, 200, { ok: true }); // honeypot
      const email = normEmail(b.email);
      if (!validEmail(email)) return json(res, 400, { error: 'Add a valid email. We only use it to send you a login link.' });
      const { pin, error } = readPin(b);
      if (error) return json(res, 400, { error });
      const all = await readAll();
      const linked = all.find((m) => m.email === email);
      if (linked) return json(res, 409, { error: `That email already has a pin (${linked.name}). Use "Log in" instead.` });
      const id = randomBytes(10).toString('hex');
      return deliver(req, res, email, pin.name, { i: id, e: email, p: placePin(pin) }, 'signup');
    }

    // Lets the Log in panel show "Which one is you?" while the email is typed, before anything is sent.
    if (b.action === 'check') {
      const email = normEmail(b.email);
      if (!validEmail(email)) return json(res, 400, { error: 'That doesn\'t look like an email address.' });
      const linked = (await readAll()).some((m) => m.email === email);
      return json(res, 200, { linked, claimsOpen: CLAIMS_OPEN });
    }

    if (b.action === 'send') {
      const email = normEmail(b.email);
      if (!validEmail(email)) return json(res, 400, { error: 'That doesn\'t look like an email address.' });
      const all = await readAll();
      const linked = all.find((m) => m.email === email);

      if (!b.id) {
        if (!linked) return json(res, 404, { code: 'no_pin', claimsOpen: CLAIMS_OPEN, error: CLAIMS_OPEN
          ? 'No pin is linked to that email yet. Find your pin on the map and tap "This is me".'
          : 'No pin is linked to that email. Check for typos, or join the map.' });
        return deliver(req, res, email, linked.name, { i: linked.id, e: email }, 'login');
      }

      const max = all.find((m) => m.id === b.id);
      if (!max) return json(res, 404, { error: 'That pin no longer exists. Reload the page.' });
      if (max.email === email) return deliver(req, res, email, max.name, { i: max.id, e: email }, 'login');
      if (max.email) return json(res, 409, { error: 'This pin already has a login email. Use "Log in" with that email, or ask Max (the original one) to reset it.' });
      // Adding an email to your own pin always works, even after claims are closed.
      if (!CLAIMS_OPEN && !owns(max, cleanToken(b.token))) return json(res, 403, { error: 'Claiming pins is closed. Ask Max (the original one) for help.' });
      if (linked) return json(res, 409, { error: `That email is already linked to ${linked.name}'s pin.` });
      return deliver(req, res, email, max.name, { i: max.id, e: email }, 'claim');
    }

    if (b.action === 'logout') {
      const token = cleanToken(b.token);
      if (!token) return json(res, 200, { ok: true });
      const all = await readAll();
      const mine = all.filter((m) => owns(m, token));
      if (mine.length) await commit(all, { save: mine.map((m) => withoutToken(m, token)) });
      return json(res, 200, { ok: true });
    }

    if (b.action === 'verify') {
      const token = cleanToken(b.token);
      if (!token) return json(res, 400, { error: 'Missing browser token. Reload the page and try again.' });
      const d = readLink(b.link);
      if (!d) return json(res, 400, { error: 'This link is broken. Request a new one.' });
      if (Date.now() > d.x) return json(res, 400, { error: 'This link has expired. Request a new one.' });

      const all = await readAll();
      let max = all.find((m) => m.id === d.i);
      const linked = all.find((m) => m.email === d.e && m.id !== d.i);
      if (linked) return json(res, 409, { error: `That email is already linked to ${linked.name}'s pin.` });

      if (!max) {
        if (!d.p) return json(res, 404, { error: 'That pin no longer exists.' });
        const now = new Date().toISOString();
        max = { id: d.i, ...d.p, createdAt: now }; // a sign-up link, opened for the first time
      } else if (max.email && max.email !== d.e) {
        return json(res, 409, { error: 'This pin is linked to a different email. Ask Max (the original one) if that\'s wrong.' });
      } else if (!max.email && !d.p && !CLAIMS_OPEN && !owns(max, token)) {
        return json(res, 403, { error: 'Claiming pins is closed. Ask Max (the original one) for help.' });
      }

      // If this browser made another pin for the same person (e.g. signed up again on a new phone), drop it.
      const others = all.filter((m) => m.id !== max.id && owns(m, token));
      const blocked = others.find((m) => m.email);
      if (blocked) return json(res, 409, { error: `This browser is logged in to ${blocked.name}'s pin. Use another browser, or remove that pin first.` });

      const updated = { ...max, email: d.e, keys: addKey(max, token), updatedAt: new Date().toISOString() };
      await commit(all, { save: [updated], remove: others.map((m) => m.id) });
      return json(res, 200, { max: publicMax(updated), removed: others.map((m) => m.id), created: !all.some((m) => m.id === max.id) });
    }

    return json(res, 400, { error: 'Unknown action.' });
  } catch (err) {
    if (err && err.mail) {
      console.error(err);
      return json(res, 502, { error: 'Could not send the email right now. Try again in a bit.' });
    }
    return serverError(res, err);
  }
}
