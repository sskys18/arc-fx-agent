# HANDOFF — Arc FX Treasury Agent (Programmable Money Hackathon, Encode — Agentic Economy)

Status: **local build complete & verified** (60 core tests pass, `next build` succeeds, dashboard runs locally against a labeled mock swap venue). The items below need **you** (credentials/accounts/genuine submission) — intentionally NOT done by the AI build.

## What's built (done)
- `packages/core` — vendored standalone core (planner, amounts, ledger, idempotency, arcscan, tx-engine, Circle interface).
- FX engine (`packages/core/src/fx`) — `rules.evaluate` (keep ≥ N EURC, deficit math), venue ladder (`StableFxVenue` GREEN throws enterprise-gated, `PublicRouteVenue` AMBER throws until configured, `MockSwapVenue` RED labeled), single-owner idempotent `runFxCheck` swap loop (write-ahead, pending reconciliation, throw-retry, confirmed-before-terminal, cross-run backstop) → **no double-swap**. 60 unit tests.
- `app` — Next.js dashboard: USDC/EURC balances, set threshold N, trigger simulated bill, autonomous run-check swap, action log with Arcscan links. Zero secrets via mock venue.
- Docs: `README.md`, `.env.example` (placeholders), `docs/demo-script.md`, `docs/production-path.md`.

## Human-blocked steps (YOU do these)
| # | Step | Why human | Maps to |
|---|------|-----------|---------|
| 1 | Create a **public GitHub repo** and push this tree | your account | submission repo link (AC6) |
| 2 | **Swap-venue spike** (decision rule GREEN/AMBER/RED): confirm whether StableFX is accessible, else wire the **public USDC↔EURC route** (Curve pool on Arc testnet) and label it honestly; lock the venue by ~Week 2 | external access/decision | AC3, AC4 |
| 3 | Get **Circle Wallets API access** + create Arc-testnet wallet; set `CIRCLE_API_KEY` etc. | credentialed | AC1, AC3 |
| 4 | **Fund** wallet with testnet USDC + EURC via https://faucet.circle.com | manual | AC1 |
| 5 | (stretch) ERC-4337 Paymaster — NOT required (USDC is already the gas token); only if you want sponsored gas | decision | AC3 (gasless framing) |
| 6 | **Deploy** to Vercel (root = `app`) + Postgres; keep production stable runId + 24h backstop (the demo uses windowMs:0 for repeatability) | your account | AC6 |
| 7 | Record the **3-min demo video** | human | AC7 |
| 8 | **Register on Encode** + **submit** (build window Jul 13 → Aug 20) | your decision | submission |

## Acceptance criteria status
- AC1 wallet holds USDC+EURC via Circle Wallets — **code ready**, needs steps 3-4
- AC2 set/change threshold N — **DONE** (UI + validation)
- AC3 EURC<N triggers autonomous USDC→EURC swap, no per-swap signing, USDC-as-gas — **DONE vs mock venue**; real venue needs step 2 (Paymaster = stretch, not required)
- AC4 swap tx + arcscan, EURC ≥ N after — **DONE vs mock**; real tx needs step 2
- AC5 tamper-evident ledger in UI — **DONE** (append-only ledger)
- AC6 deployed + public repo — needs steps 1, 6
- AC7 3-min video names Circle/Arc tools + honest venue — needs step 7

## "Gasless" note (important, honest framing)
On Arc, **USDC IS the gas token** — so "gasless" here means *USDC-as-gas + no per-swap manual signing* (autonomous via a dev-controlled wallet), NOT an ERC-4337 Paymaster claim. Do not overclaim Paymaster in the video unless you actually wire it (step 5).

## Demo beats (docs/demo-script.md)
problem (paid USDC, EUR bills) → solution (keep ≥ N EURC) → LIVE set threshold → trigger simulated bill → EURC drops below N → autonomous USDC→EURC swap → refilled to floor + arcscan → why Arc-native (EURC + on-chain FX, USDC-as-gas, sub-second settlement) → path to production (real StableFX/public route, CCTP, multi-rule).

## Run locally now
```
npm install && npm run dev -w app -- -p 4321
# open http://localhost:4321 ; click "Trigger simulated bill" (auto-run on)
npm test   # 60 core tests
```
