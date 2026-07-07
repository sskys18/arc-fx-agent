# Hackathon submission pack — arc-fx-agent

> Prepared 2026-07-07. Everything below is copy-paste-ready; human-gated steps are marked.

## Targets

| Hackathon | Track | Deadline | Fit |
|---|---|---|---|
| **Encode — Programmable Money on Arc** (primary, per docs/handoff.md step 8) | Agentic Economy | build Jul 13 → Aug 23, demo day Aug 20 | Existing projects explicitly encouraged. "Agents that hold wallets, make payments, manage risk, and settle in USDC without human intervention" — exact match. |
| **Ignyte — Stablecoins Commerce Stack** (stretch) | Track 4: Best Agentic Economy Experience on Arc (1st 4000 / 2nd 2000 USDC) | **2026-07-13** | Fits, but requires deployed URL + video + architecture diagram by Jul 13 — tight. |

## Submission copy

**Title:** Arc FX Agent — autonomous EURC working-balance top-up on Arc

**Short description:** An autonomous treasury agent on Arc testnet that enforces one
declarative rule — "keep at least N EURC" — over a USDC/EURC working balance. When a
bill drains the EURC float below the floor, the agent sizes and executes exactly one
USDC→EURC swap to refill to target, with write-ahead submit markers, pending
reconciliation, and an append-only ledger making a double-swap impossible. Operator
dashboard in Next.js; every swap links to Arcscan.

**Circle products used on Arc:** USDC, EURC, Arc testnet (chainId 5042002),
Circle faucet; Circle Wallets (production custody path, `makeSigner`);
StableFX (GREEN-rung venue, enterprise-gated — conceptual/architecture-level
integration per the hackathon's gated-tooling allowance).

**Repo:** https://github.com/sskys18/arc-fx-agent (public)

**Live demo (mock mode, deployed 2026-07-07):** https://arc-fx-agent.vercel.app — smoke-tested end-to-end after deploy.

**Tests:** 52 passing (33 @arc/core + 19 @arc/fx), `npm test`, node --test.

## Architecture diagram

```
                        ┌────────────────────────────────────────────┐
                        │            Next.js dashboard (app/)        │
                        │  balances · FX rule editor · bill trigger  │
                        │  run-check button · action log (ledger)    │
                        └──────────────┬─────────────────────────────┘
                                       │ API routes (validated, 400 on bad input)
                        ┌──────────────▼─────────────────────────────┐
                        │        @arc/fx  — FX domain                │
                        │  rules.evaluate (floor N → deficit)        │
                        │  runFxCheck: single-owner runner           │
                        │   · write-ahead submit marker              │
                        │   · pending reconciliation                 │
                        │   · terminal marker (idempotent)           │
                        │   · cross-run 24h backstop                 │
                        │  venue ladder:                             │
                        │   GREEN  StableFxVenue   (enterprise desk) │
                        │   AMBER  PublicRouteVenue (on-chain pool)  │
                        │   RED    MockSwapVenue    (labeled demo)   │
                        └──────────────┬─────────────────────────────┘
                                       │
                        ┌──────────────▼─────────────────────────────┐
                        │        @arc/core — shared primitives       │
                        │  amounts (6-dec USDC/EURC) · idempotency   │
                        │  keys · append-only ledger (memory/json)   │
                        │  tx engine · arcscan URLs · signer abstr.  │
                        └──────────────┬─────────────────────────────┘
                                       │ ethers / JSON-RPC
                        ┌──────────────▼─────────────────────────────┐
                        │  Arc testnet (5042002) — USDC is gas       │
                        │  rpc.testnet.arc.network · testnet.arcscan │
                        │  USDC + EURC ERC-20 · faucet.circle.com    │
                        └────────────────────────────────────────────┘
```

## Circle Product Feedback (required section for Ignyte)

**Why these products:** USDC/EURC on Arc give dollar/euro-denominated working
balances with USDC-as-gas, so an autonomous agent needs no volatile gas asset —
the single biggest enabler for unattended treasury automation. Circle Wallets is
the natural production custody for a dev-controlled agent wallet; StableFX is the
right venue rung for institutional FX.

**What worked well:** Arc's EVM equivalence meant standard ethers tooling worked
unchanged; deterministic USDC fees made swap sizing predictable; the faucet plus
Arcscan made the test loop fast.

**What could be improved:** StableFX is enterprise-gated with a manual approval
loop, so permissionless builders cannot demo a GREEN-rung venue during a
hackathon window; there is no public canonical USDC/EURC pool on Arc testnet to
use as the AMBER rung, forcing a labeled mock for local demos. A public testnet
FX route (or sandbox StableFX keys issued on signup) would remove the biggest
honesty gap in agentic FX demos.

**Recommendation:** publish a canonical testnet USDC/EURC pool address in the Arc
docs and offer sandbox StableFX credentials with automatic low-limit approval.

## Remaining steps (human-gated, from docs/handoff.md)

1. Register on Encode (encodeclub.com account, jcs25822@gmail.com) — opens now, build window starts Jul 13.
2. (Ignyte only) Create Ignyte account + Circle Developer Account (console.circle.com/signup) — submission form asks for that email.
3. Venue decision: request StableFX/USYC access via the Circle form, else wire the public route, else submit with the labeled mock (allowed conceptually for gated tools on Ignyte).
4. Circle Wallets API key + Arc testnet wallet; fund USDC/EURC via faucet.circle.com (manual faucet policy).
5. ~~Deploy to Vercel~~ DONE 2026-07-07: https://arc-fx-agent.vercel.app (mock mode).
6. ~~Flip repo public~~ DONE 2026-07-07.
7. Record the 3-minute video — name the tools, do NOT claim a Paymaster (see README "Honest note").
