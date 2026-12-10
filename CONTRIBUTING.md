# Contributing

Thanks for helping out! Here's how it works.

## The flow

1. **Fork** this repo and create a branch (`feat/dark-mode`, `fix/mobile-card`, …).
2. Make your change and try it locally with `npm run dev` (see the README).
3. **Open a pull request** against `staging` (the default branch). Say what you changed and why, and add a screenshot if it's visual.
4. Vercel builds a **preview deployment** for your PR and posts the link on it. For PRs from forks the maintainer approves that build first, so it may take a moment. Previews are public and run on fake demo data.
5. The maintainer reviews, maybe asks for changes, and merges into `staging`.
6. **Try it on staging:** https://max-network-map-staging.vercel.app always shows the latest `staging`, with demo data. That's where we all test new features together before they go live.
7. When staging looks good, the maintainer merges `staging` into `main`, which deploys to the live site.

Only the maintainer merges. Nobody pushes to `staging` or `main` directly.

## Ground rules

- **Never commit real sign-up data**, exports or backups, not even "just for testing". Use demo mode.
- **Never commit secrets** (tokens, `.env` files). If you need a new setting, add it to `.env.example` with an empty value.
- Previews, staging and local dev always run on **fake demo data**. Don't try to point them at production storage.
- Keep the site **out of search engines**: don't remove the `noindex` header in `vercel.json` or the `robots` meta tag, and don't add analytics or trackers beyond the existing Vercel Web Analytics script.
- **Keep storage calls cheap.** Vercel's free plan suspends the store after 10,000 reads a month, and that took the map down once. A page view must cost at most one read of `index.json`; never add `list()` or per-Max reads to the GET path.
- Keep it simple: plain HTML/CSS/JS, no build step, no framework, unless the PR is specifically about introducing one (open an issue first for that).
- Keep the page fast and working on phones; most Maxes will open it from WhatsApp.
- One topic per PR. Small PRs get merged faster.

## Ideas welcome

Open an issue if you're unsure whether something fits. Good first ideas: better mobile layout, more filters, accessibility fixes, a "nearest Max" feature.

## Be nice

We're all Max here. Be kind in reviews and issues.
