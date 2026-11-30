# OpenGame Stage 1: Static Playable Domain & 274-Template R2 Runbook

This runbook covers the deterministic, idempotent pipelines for OpenGame Stage 1 (`OPEND-5936`):

1. **Packaging the 27 in-repo templates into immutable R2/CDN zips** so all **274/274** listed official templates are downloadable uniformly from CDN.
2. **Pure-static unpacking & deployment of all 274 official templates** to an **independent cookieless static playable domain** (separate host from `APP_PUBLIC_ORIGIN`, zero main-site cookies/auth) supporting both desktop iframe embeds and direct mobile browser touch play.
3. **Automated verification** of all 274 official templates (including 243 `TOP赚钱` templates) and community links.

---

## 1. Stage 1 Catalog Audit & 3 Historical 503 Root Causes

| Category | Count | Details |
| --- | ---: | --- |
| Total dirs in `opengame/templates/games/` | 277 | 274 listed + 3 withdrawn |
| Withdrawn / blacklisted official templates | 3 | `school-tycoon-3d`, `arrow-pop-clear`, `shaman-block-pop` (excluded from catalog, R2 unified cloud manifest, and static playable routes) |
| Listed official templates | **274** | 27 in-repo + 247 R2-hosted (`243` tagged `TOP赚钱`; `223` portrait, `51` landscape) |
| In-repo official templates | **27** | Local `index.html` (`castle-crush`, `comet-guard`, `drift-dash`, `fruit-gym`, `gate-legion`, `glyph-garden`, `harbor-skirmish`, `jingyang-ridge`, `lane-turret`, `lantern-hop`, `last-light`, `lighthouse-log`, `merge-bakery`, `neon-drift`, `night-train`, `periscope-depth`, `pin-rescue`, `rooftop-roast`, `sky-runner`, `skyline-courier`, `slacking-evo`, `slime-swell`, `sort-stack`, `stack-the-moon`, `starlight-bastion`, `tidebreaker`, `tilt-temple`) |
| R2-hosted official templates | **247** | Listed entries in `templates/game-downloads.json` (plus 3 withdrawn = 250 total objects, ~2.0 GB, all verified HTTP 200 on `open-game/games/objects/<sha256>.zip`) |
| Community external games | **23** | 17 in `studio/src/motion/game/community/more-games.json` + 6 in `gameCatalog.ts` (all verified HTTP 200) |
| **Total playable catalog** | **297** | **288+ playable games** |

### Root Cause & Fix of the 3 Historical 503 Games

All 3 historical 503 games were external community Vercel deployments authored by `@kevin_t_ngo` that were listed in `studio/src/motion/game/community/more-games.json`:

1. `what-the-water-keeps` (`https://what-the-water-keeps.vercel.app/`) — HTTP **503** (`x-vercel-error: DEPLOYMENT_PAUSED`)
2. `evensong` (`https://evensong-phi.vercel.app/`) — HTTP **503** (`x-vercel-error: DEPLOYMENT_PAUSED`)
3. `gilt-and-gutter` (`https://gilt-and-gutter.vercel.app/`) — HTTP **503** (`x-vercel-error: DEPLOYMENT_PAUSED`)

**Resolution**: Removed from `studio/src/motion/game/community/more-games.json` (matching `opengame` PR #182) and enforced by `HISTORICAL_503_COMMUNITY_GAME_IDS` in `shared/game-static-play.ts` and `scripts/verify-static-game-templates.ts`.

---

## 2. Environment Variable & URL Contract (Zero Hardcoded Production Domains)

All origins are injected dynamically via environment variables:

| Env Var | Purpose | Example |
| --- | --- | --- |
| `APP_PUBLIC_ORIGIN` | Canonical main authenticated app origin | `https://apps.open-design.ai` |
| `GAME_PLAY_PUBLIC_ORIGIN` | Independent **cookieless** static playable domain (MUST be a distinct host, never the same host or a subdomain of `APP_PUBLIC_ORIGIN`) | `https://<static-play-domain>` |
| `GAME_BUNDLE_PUBLIC_ORIGIN` | Optional override for R2 zip CDN origin (defaults to `mediaOrigin` in `shared/repository-media.ts`) | `https://<releases-cdn-domain>` |
| `MOTION_R2_ENDPOINT` / `MOTION_R2_BUCKET` | R2 S3 endpoint & bucket for immutable template zips (`open-game/games/objects/<sha256>.zip`) | `https://<account>.r2.cloudflarestorage.com` |
| `GAME_PLAY_R2_ENDPOINT` / `GAME_PLAY_R2_BUCKET` | Dedicated R2 S3 endpoint & bucket backing `GAME_PLAY_PUBLIC_ORIGIN` | `https://<account>.r2.cloudflarestorage.com` |

**Canonical static playable URL pattern**:

```text
${GAME_PLAY_PUBLIC_ORIGIN}/games/${encodeURIComponent(id)}/index.html
```

- Using explicit `/index.html` works across R2 custom domains, S3/CloudFront, Cloudflare Pages, and Nginx without requiring directory-index rewriting, while keeping relative paths (`style.css`, `./assets/...`, `./src/...`) scoped cleanly under `/games/<id>/`.
- `shared/game-static-play.ts` enforces cookieless host isolation (`assertDistinctCookielessPlayOrigin`) and rejects withdrawn template IDs.

---

## 3. One-Command Runbooks

### Prerequisites

- Node.js 22+ (`node --experimental-strip-types`)
- For remote R2 uploads only (`--publish` / `--upload`): `aws` CLI v2 + scoped R2 access key (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`). Dry-run and local staging require **zero** cloud credentials.

### Step 1 — Package the 27 In-Repo Templates into R2 Zips (274/274 Uniform CDN)

**Dry-run & local staging (safe default, zero remote writes):**

```bash
node --experimental-strip-types scripts/package-in-repo-game-templates.ts \
  --dry-run \
  --output /tmp/opengame-inrepo-stage
```

- Produces deterministic deflate zips under `/tmp/opengame-inrepo-stage/objects/<sha256>.zip`, a unified 274-template manifest at `/tmp/opengame-inrepo-stage/game-downloads.unified.json`, and an audit report.
- If a checkout contains unhydrated Git LFS pointers, run `git lfs pull` first or pass `--fallback-source-dir <hydrated-templates-games-dir>`.

**Production R2 publish (idempotent — skips existing immutable 200 objects, uses `--if-none-match '*'`):**

```bash
MOTION_R2_ENDPOINT="https://<account>.r2.cloudflarestorage.com" \
MOTION_R2_BUCKET="<releases-bucket>" \
node --experimental-strip-types scripts/package-in-repo-game-templates.ts \
  --publish \
  --output /tmp/opengame-inrepo-stage
```

### Step 2 — Unpack & Deploy All 274 Official Templates to the Cookieless Static Playable Domain

During unpack, `scripts/deploy-static-game-play.ts` automatically:
- Excludes the 3 withdrawn templates (`school-tycoon-3d`, `arrow-pop-clear`, `shaman-block-pop`).
- Verifies SHA-256 + byte length of every R2 zip (cached in `--cache-dir` for instant idempotent re-runs).
- Runs `prepareStaticPlayHtml` (idempotent mobile `<meta name="viewport">`, non-intrusive mobile touch guard, and Cocos Creator `system.bundle.js` chunk-order guard).
- Runs `auditStaticGameFiles` on every unpacked game before writing `games/<id>/...`, `manifest.json`, and `_headers`.

**Plan-only dry-run (zero downloads, zero writes):**

```bash
GAME_PLAY_PUBLIC_ORIGIN="https://<static-play-domain>" \
APP_PUBLIC_ORIGIN="https://<app-domain>" \
node --experimental-strip-types scripts/deploy-static-game-play.ts --dry-run
```

**Local staging (prioritize 243 `TOP赚钱` first, or omit `--top-only` for all 274):**

```bash
GAME_PLAY_PUBLIC_ORIGIN="https://<static-play-domain>" \
APP_PUBLIC_ORIGIN="https://<app-domain>" \
node --experimental-strip-types scripts/deploy-static-game-play.ts \
  --dry-run \
  --cache-dir /tmp/opengame-zip-cache \
  --output /tmp/opengame-static-site
```

**Production upload to the dedicated cookieless static bucket (1-command):**

```bash
GAME_PLAY_PUBLIC_ORIGIN="https://<static-play-domain>" \
APP_PUBLIC_ORIGIN="https://<app-domain>" \
GAME_PLAY_R2_ENDPOINT="https://<account>.r2.cloudflarestorage.com" \
GAME_PLAY_R2_BUCKET="<static-play-bucket>" \
node --experimental-strip-types scripts/deploy-static-game-play.ts \
  --upload \
  --cache-dir /tmp/opengame-zip-cache \
  --output /tmp/opengame-static-site
```

### Step 3 — Verify All 274 Official Templates, R2 Bundles & Live Cookieless Domain

**Pre-deploy local & R2 verification (checks 274 listed, 243 `TOP赚钱`, 3 withdrawn excluded, 3 historical 503 community IDs excluded, in-repo audit, staged audit, and R2 HEAD checks):**

```bash
node --experimental-strip-types scripts/verify-static-game-templates.ts \
  --expect-listed 274 \
  --expect-top-earning 243 \
  --staged-dir /tmp/opengame-static-site \
  --check-r2
```

**Post-deploy live verification (verifies HTTP 200, zero `Set-Cookie`, no `X-Frame-Options: DENY/SAMEORIGIN` iframe blockers, valid mobile `<meta name="viewport">`, and live community URLs):**

```bash
GAME_PLAY_PUBLIC_ORIGIN="https://<static-play-domain>" \
APP_PUBLIC_ORIGIN="https://<app-domain>" \
node --experimental-strip-types scripts/verify-static-game-templates.ts \
  --expect-listed 274 \
  --expect-top-earning 243 \
  --check-live \
  --check-community
```

---

## 4. Independent Cookieless Domain Edge Checklist

Before enabling `GAME_PLAY_PUBLIC_ORIGIN` in production:

1. **Separate origin / zero cookies**: Bind the static bucket to a domain that is **not** `APP_PUBLIC_ORIGIN` and **not** a subdomain of `APP_PUBLIC_ORIGIN` (so auth session cookies are never sent to game frames). Ensure the CDN/edge emits **no `Set-Cookie`** headers.
2. **Iframe & mobile compatibility**: Do **not** set `X-Frame-Options: DENY` or `SAMEORIGIN` on `/games/*`. Apply `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `Cross-Origin-Resource-Policy: cross-origin` (see generated `_headers`).
3. **Cache policy**: `games/*/index.html` and `manifest.json` use `public, max-age=300, must-revalidate`; hashed/static assets use long-lived `public, max-age=31536000, immutable` or `public, max-age=86400`.
4. **Rollback**: Because R2 zip objects (`open-game/games/objects/<sha256>.zip`) are immutable and content-addressed, reverting any template is simply re-running `deploy-static-game-play.ts --ids <id> --upload` against the previous `templates/game-downloads.json`.
