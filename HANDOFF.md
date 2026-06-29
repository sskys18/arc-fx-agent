# Handoff: Arc FX Treasury Agent (Programmable Money Hackathon, Encode, Agentic Economy)

Status: local build complete and verified. 52 tests pass (33 `@arc/core` + 19
`@arc/fx`, where the 19 is 17 FX tests plus 2 swapKey tests), `next build` succeeds, and
the dashboard runs locally against a labeled mock swap venue. The repo is pushed to a
private GitHub repo under `sskys18`. The steps below still need you, because they need
credentials, accounts, or a genuine submission decision.

Note on the test count: the earlier 60-test number came from a vendored copy of the
payout suite that the FX agent never used. With the restructure, `@arc/core` is a shared
submodule and the dead payout code and tests were removed from this repo, so the real FX
count is 52 (33 shared primitives + 17 FX + 2 swapKey). This is a cleanup, not a coverage
loss: the FX domain is fully covered.

## What's built

- `@arc/core` (git submodule at `packages/core`, from `sskys18/arc-core`): planner
  inputs, amount math, append-only ledger, idempotency keys, arcscan helpers, tx engine,
  and the Circle interface. Shared with the payout agent. 33 tests.
- `@arc/fx` (`packages/fx`): `rules.evaluate` (keep at least N EURC, deficit math), the
  venue ladder (`StableFxVenue` GREEN throws enterprise-gated, `PublicRouteVenue` AMBER
  throws until configured, `MockSwapVenue` RED labeled), the single-owner idempotent
  `runFxCheck` swap loop (write-ahead, pending reconciliation, retry on throw,
  confirmed-before-terminal, cross-run backstop), and the FX-local `swapKey` (reusing
  core's `esc`). No double-swap. 19 tests (17 FX + 2 swapKey).
- `app`: Next.js dashboard with USDC/EURC balances, set threshold N, trigger simulated
  bill, autonomous run-check swap, and an action log with Arcscan links. No secrets via
  the mock venue.
- Docs: `README.md`, `.env.example` (placeholders), `docs/demo-script.md`,
  `docs/production-path.md`.

## Steps that need you

| # | Step | Why it needs a human | Maps to |
|---|------|----------------------|---------|
| 1 | Decide repo visibility for submission. The tree is already pushed private to `sskys18/arc-fx-agent`; flip it to public if the submission link must be public. | your account/decision | AC6 |
| 2 | Swap-venue spike (the GREEN/AMBER/RED decision): confirm whether StableFX is accessible, otherwise wire the public USDC/EURC route (a Curve pool on Arc testnet) and label it honestly. Lock the venue by about week 2. | external access/decision | AC3, AC4 |
| 3 | Get Circle Wallets API access, create an Arc-testnet wallet, set `CIRCLE_API_KEY` and friends. | credentialed | AC1, AC3 |
| 4 | Fund the wallet with testnet USDC and EURC via https://faucet.circle.com | manual | AC1 |
| 5 | (stretch) ERC-4337 Paymaster. Not required, since USDC is already the gas token; add it only if you want sponsored gas. | decision | AC3 framing |
| 6 | Deploy to Vercel (root `app`) plus Postgres; keep a production stable runId and the 24h backstop (the demo uses windowMs:0 for repeatability). | your account | AC6 |
| 7 | Record the 3-minute demo video. | human | AC7 |
| 8 | Register on Encode and submit (build window Jul 13 to Aug 20). | your decision | submission |

## Acceptance criteria status

- AC1 wallet holds USDC and EURC via Circle Wallets: code ready, needs steps 3 and 4.
- AC2 set or change threshold N: done (UI plus validation).
- AC3 EURC below N triggers an autonomous USDC to EURC swap, no per-swap signing,
  USDC-as-gas: done against the mock venue; a real venue needs step 2 (Paymaster is a
  stretch, not required).
- AC4 swap tx and arcscan, EURC back above N: done against the mock; a real tx needs
  step 2.
- AC5 tamper-evident ledger in the UI: done (append-only ledger).
- AC6 deployed and repo link: needs steps 1 and 6.
- AC7 3-minute video names the Circle and Arc tools and the honest venue: needs step 7.

## Note on "gasless" (honest framing)

On Arc, USDC is the gas token, so "gasless" here means USDC-as-gas plus no per-swap
manual signing (the agent runs autonomously via a dev-controlled wallet). It is not an
ERC-4337 Paymaster claim. Do not overclaim a Paymaster in the video unless you actually
wire one (step 5).

## Demo beats (docs/demo-script.md)

problem (paid in USDC, bills in EUR), solution (keep at least N EURC), live set
threshold, trigger simulated bill, EURC drops below N, autonomous USDC to EURC swap,
refilled to the floor plus arcscan, why Arc-native (EURC plus on-chain FX, USDC-as-gas,
sub-second settlement), then the path to production (a real StableFX or public route,
CCTP, multiple rules).

## Run locally now

```
git clone --recursive https://github.com/sskys18/arc-fx-agent.git
cd arc-fx-agent
npm install && npm run dev -w app -- -p 4321
# open http://localhost:4321 ; click "Trigger simulated bill" (auto-run on)
npm test   # 52 tests (33 core + 19 fx)
```
