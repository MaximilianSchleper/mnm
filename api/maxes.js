// GET  /api/maxes  -> { maxes: [...], claimsOpen }   every Max on the map (public fields only)
// POST /api/maxes  -> { max }            update your own pin
// DELETE /api/maxes -> { ok }             remove your own pin
//
// New pins are NOT created here: joining goes through /api/login (action
// 'signup') so every new pin has a confirmed email from the start. A browser may
// edit a pin if its token created the pin or was added through an email login
// link (see _store.js and login.js).

import {
  DEMO, CLAIMS_OPEN, cleanToken, owns, publicMax, readPin, placePin,
  readAll, commit, readBody, json, serverError,
} from './_store.js';

// CDN caching for GET. The browser always revalidates; Vercel's CDN serves a
// cached copy for 5 minutes and a stale one while it refreshes in the background.
// After a write, the page patches the writer's own pin in locally (see index.html).
const CDN_CACHE = 'max-age=300, stale-while-revalidate=86400';

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') {
      const maxes = (await readAll()).map(publicMax);
      if (!DEMO) res.setHeader('Vercel-CDN-Cache-Control', CDN_CACHE);
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
      return json(res, 200, { maxes, claimsOpen: CLAIMS_OPEN, ...(DEMO ? { demo: true } : {}) });
    }

    if (req.method === 'POST') {
      const b = await readBody(req);

      // Honeypot: bots fill every field, people never see this one.
      if (b.website) return json(res, 200, { ok: true });

      const token = cleanToken(b.token);
      if (!token) return json(res, 400, { error: 'Missing browser token. Reload the page and try again.' });
      const { pin, error } = readPin(b);
      if (error) return json(res, 400, { error });

      const all = await readAll();
      const prev = all.find((m) => owns(m, token));
      if (!prev) return json(res, 403, { error: 'This browser isn\'t logged in to a pin. Log in with your email first.' });

      const max = { ...prev, ...placePin(pin, prev), updatedAt: new Date().toISOString() };
      await commit(all, { save: [max] });
      return json(res, 200, { max: publicMax(max) });
    }

    if (req.method === 'DELETE') {
      const b = await readBody(req);
      const token = cleanToken(b.token);
      if (!token) return json(res, 400, { error: 'This device has no pin to remove.' });
      const all = await readAll();
      const mine = all.find((m) => owns(m, token));
      if (!mine) return json(res, 404, { error: 'This device has no pin to remove.' });
      await commit(all, { remove: [mine.id] });
      return json(res, 200, { ok: true, id: mine.id });
    }

    res.setHeader('Allow', 'GET, POST, DELETE');
    return json(res, 405, { error: 'Method not allowed' });
  } catch (err) {
    return serverError(res, err);
  }
}
