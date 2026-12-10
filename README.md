# Max Network Map 🌍

Every Max, one map. A spinning globe of all the Maxes in our WhatsApp group: where they are, what they're good at, and (crucially) whether they're bald.

**Live:** https://www.max-network-map.com
**Staging (demo data, newest features):** https://max-network-map-staging.vercel.app

## How it works

- `index.html`: the whole frontend in one file (globe, hover cards, filters, sign-up sheet). No build step.
- `api/maxes.js`: `GET` lists every Max, `POST` updates your own pin, `DELETE` removes it.
- `api/login.js`: everything with an email link. Joining, "This is me" (claiming a pin from before email logins) and logging in all send a link; opening it lets that browser edit the pin. New pins only appear once the link is opened, so every new pin has a confirmed email.
- `api/admin.js`: Max-only (needs `ADMIN_SECRET`): list pins, undo a wrong claim.
- `api/_store.js`: storage and who-may-edit rules, shared by the functions above.
- Storage: [Vercel Blob](https://vercel.com/docs/storage/vercel-blob). `index.json` holds every pin; `maxes/<id>.json` is a per-pin backup.

In demo mode no emails go out: the page shows the link instead ("open the link"), and the server logs it. Max Demo (`max.demo@example.com`) and Max Example (`max.example@example.com`) already have emails, so you can try "Log in"; the other demo pins can be claimed.
- Pins are shifted by ~2 km so nobody's exact location is shown.

## Run it locally

You need Node 20+. No accounts, no keys.

```bash
git clone https://github.com/MaximilianSchleper/mnm.git
cd mnm
npm install
npm run dev
```

Open http://localhost:3000. Without a storage token the app runs in **demo mode**: a handful of made-up Maxes kept in memory. Sign up, edit and delete as much as you like; it resets when you restart.

## Contributing

Yes please, especially if your name is Max. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Privacy

This is a page for a private group, so it is kept out of search engines on purpose: every response carries `X-Robots-Tag: noindex` (see `vercel.json`) and the page has a `robots` meta tag. Please don't remove either. The only analytics is [Vercel Web Analytics](https://vercel.com/docs/analytics) (cookieless, no personal data, just page-view counts); don't add any other analytics or trackers.

Emails are private: they're stored next to the pins in a private Blob store, never sent to the page (it only learns whether a pin has an email), and only used to send login links. Email login refuses to run on a public Blob store.

The real sign-ups are never in this repo and never reach preview deployments or staging. They live only in the production storage. If you find a way to break that, tell Max (the original one) before opening a public issue.

## License

[MIT](LICENSE)

Map borders in `geo/` come from [world-atlas](https://github.com/topojson/world-atlas) (ISC, see `geo/LICENSE-world-atlas.txt`), built from Natural Earth (public domain).
