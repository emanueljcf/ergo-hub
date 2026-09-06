# Deferred / "do later" list — Ergo Hub

Real ideas, worth doing, but deliberately NOT applied right now — either
because they depend on something that hasn't happened yet (going live, a
real domain existing), or because the tradeoff only makes sense at a
later point. When a good idea comes up mid-conversation that fits this
shape, it gets logged here instead of implemented immediately, so it
isn't lost and isn't done before its time either.

Each entry: **Trigger** (what has to be true before this makes sense),
**Status** (prepared / partly done / not started), background if useful.

Claude: re-read this file whenever the user mentions deploying, going
live, buying a domain, opening this up publicly, or anything else that
sounds like one of the triggers below — and proactively flag whatever's
ready to act on.

---

## 1. Production hosting hardening (HTTPS + HSTS + CSP)

**Trigger:** the moment there's a real domain pointing at a real public
IP for Ergo Hub — i.e. actually going live, not before.

**Status:** fully prepared, not active. `deploy/Caddyfile` in this repo
has a ready-to-use reverse proxy + automatic TLS + full security-header
config — see that file's own comments for what each header does and why.
Nothing needs inventing at launch time, just:
1. Point DNS at the server (needs ports 80/443 actually reachable from
   the internet — won't work from behind a home router without port
   forwarding, or use a VPS/reverse tunnel instead).
2. Fill in the real domain in `deploy/Caddyfile` (currently a
   placeholder, `ergohub.example.com`).
3. `npm ci` + build both `frontend/` and `backend/` for real (see #2).
4. `caddy run --config deploy/Caddyfile`, or wire it into a systemd
   service (ask for one when this is actually happening — a 5-minute
   addition once the real paths/user are settled).

Background: see the swap-transaction security review, 2026-09-06
(project memory) — this closes the "network attacker tampers with the JS
in transit" vector for the real-money swap feature specifically, on top
of being general good practice for any public site.

## 2. `npm ci`-only production builds

**Trigger:** same as #1 — the first real deploy.

**Status:** partly done already, not fully deferred — `@ergolabs/ergo-
dex-sdk` and `@ergolabs/ergo-sdk` are pinned to exact versions in
`frontend/package.json` as of commit `4d09c16`, lockfiles committed.
What's still deferred: actually using `npm ci` (never `npm install`) in
whatever the real deploy script/CI ends up being — there isn't one yet,
since nothing is deployed. Reminder to bake that in when a deploy
pipeline gets built, not left as a manual habit to remember.

## 3. Human-readable "review before signing" step in SwapCard

**Trigger:** none specific — a "nice to have more," not gated on going
live. Worth revisiting if the swap feature sees more real usage, or a
future audit wants an extra layer.

**Status:** not started. The core protection (`assertSafeSwapTx()`,
commit `4d09c16`) already guarantees the order box's recipient, pool, and
amounts are correct before a signature is ever requested — this item
would just make that guarantee visible to the human in plain text (pool,
min-output, recipient re-read from the actual built transaction, not the
pre-build preview) as an extra UI confirmation step. Mentioned in the
original security review as worthwhile-but-not-load-bearing.

---

*(New entries go above this line. Same shape: Trigger, Status,
background link if relevant.)*
