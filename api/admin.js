// Max-only tools. Needs the ADMIN_SECRET setting; without it this endpoint is off.
//
//   curl -X POST https://www.max-network-map.com/api/admin \
//     -H "Authorization: Bearer $ADMIN_SECRET" -H 'Content-Type: application/json' \
//     -d '{"action":"list"}'
//
//   {"action":"list"}             every pin with its id and whether it has an email
//   {"action":"reset","id":"..."} removes a pin's email and logins, so the right
//                                  Max can claim it again ("This is me")

import { createHash, timingSafeEqual } from 'node:crypto';
import { readAll, commit, readBody, json, serverError } from './_store.js';

const digest = (s) => createHash('sha256').update(String(s)).digest();

function authorized(req) {
  const secret = process.env.ADMIN_SECRET;
  if (!secret || secret.length < 16) return false;
  const got = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  return timingSafeEqual(digest(got), digest(secret));
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST' || !authorized(req)) return json(res, 404, { error: 'Not found' });
  try {
    const b = await readBody(req);
    const all = await readAll();

    if (b.action === 'list') {
      return json(res, 200, {
        unclaimed: all.filter((m) => !m.email).length,
        maxes: all.map((m) => ({ id: m.id, name: m.name, city: m.city, email: m.email || null, logins: (m.keys || []).length })),
      });
    }

    if (b.action === 'reset') {
      const max = all.find((m) => m.id === b.id);
      if (!max) return json(res, 404, { error: 'No pin with that id.' });
      const { email, keys, ...rest } = max;
      await commit(all, { save: [{ ...rest, updatedAt: new Date().toISOString() }] });
      return json(res, 200, { ok: true, id: max.id, removedEmail: email || null });
    }

    return json(res, 400, { error: 'Unknown action.' });
  } catch (err) {
    return serverError(res, err);
  }
}
