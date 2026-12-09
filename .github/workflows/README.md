# Workflows

## `deploy.yml` — GitHub Pages

Triggers on every push to `main` (and manually via **Actions → Deploy to GitHub
Pages → Run workflow**). It installs dependencies with `npm ci`, runs the meshing
and DOM checks, builds with Vite, then publishes `dist/` through GitHub's Pages
artifact flow — no build output is ever committed to the repo.

### One-time setup

The repository needs Pages switched to the Actions source once:

```bash
gh api -X POST repos/Fierylemming/Engineer-some-traffic/pages -f build_type=workflow
```

or in the browser: **Settings → Pages → Build and deployment → Source → GitHub Actions**.

Until that is done, the workflow's deploy job fails at `configure-pages` with
`Get Pages site failed` — that is the missing switch, not a broken build.

### Notes

- `.nojekyll` is written so GitHub serves the hashed asset filenames verbatim.
- `404.html` is a copy of `index.html` so unknown paths land on the page rather
  than GitHub's default error screen.
- `vite.config.js` uses `base: './'`, so the site works at
  `https://<user>.github.io/Engineer-some-traffic/` without hardcoding the
  repository name.
