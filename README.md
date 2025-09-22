# cat-cafe-chaos

A tiny React idle + minigame sandbox. Click the biscuit, buy upgrades, play **Laser Chase**, enjoy random events and achievements. Autosaves to `localStorage`.

## Dev

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
npm run preview
```

## Deploy to GitHub Pages (project pages)

This repo is ready for GH Pages.

**Option A — gh-pages npm script**

```bash
npm run build
npm run deploy
```

Then in GitHub → Settings → Pages, set Source to **Deploy from a branch**, branch **gh-pages**.

**Option B — GitHub Actions**

A workflow is included at `.github/workflows/deploy.yml`. Push to `main` and it will build and publish automatically.
