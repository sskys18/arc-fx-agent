# Session Handoff

> Generated: 2026-07-06

## Task

Arc FX treasury agent: an autonomous USDC-to-EURC working-balance top-up agent on
Arc testnet with a Next.js operator dashboard. You declare one rule, "keep at least
N EURC", and the agent swaps USDC to EURC to refill the float whenever a bill drains
it below the floor, recording every swap in an append-only ledger with an Arcscan
link.

## Status

Local build verified, 52 tests pass, pushed private to sskys18/arc-fx-agent.
Breakdown: 33 @arc/core shared primitives plus 19 @arc/fx (17 FX plus 2 swapKey);
next build succeeds; the dashboard runs locally against a labeled mock swap venue
with no secrets. The steps below still need you, because they need credentials,
accounts, or a genuine submission decision.

## Resume Here

1. Decide repo visibility for submission. The tree is already pushed private to
   sskys18/arc-fx-agent; flip it to public if the submission link must be public (AC6).
2. Swap-venue spike, the GREEN/AMBER/RED decision: confirm whether StableFX is
   accessible, otherwise wire the public USDC/EURC route (a Curve pool on Arc testnet)
   and label it honestly. Lock the venue by about week 2 (AC3, AC4).
3. Get Circle Wallets API access, create an Arc-testnet wallet, and set CIRCLE_API_KEY
   and friends (AC1, AC3).
4. Fund the wallet with testnet USDC and EURC via https://faucet.circle.com (AC1).
5. Optional stretch: ERC-4337 Paymaster. Not required, since USDC is already the gas
   token; add it only if you want sponsored gas (AC3 framing).
6. Deploy to Vercel (root app) plus Postgres; keep a production stable runId and the
   24h backstop (the demo uses windowMs:0 for repeatability) (AC6).
7. Record the 3-minute demo video (AC7).
8. Register on Encode and submit (build window Jul 13 to Aug 20).

## Decisions

- Venue trust ladder: StableFxVenue is GREEN (enterprise desk, throws enterprise-gated
  until credentials), PublicRouteVenue is AMBER (public on-chain route, throws until
  configured), MockSwapVenue is RED (labeled local default). makeVenue picks the
  highest available rung.
- Honest "gasless" framing: on Arc, USDC is the gas token, so "gasless" means
  USDC-as-gas plus no per-swap manual signing (an autonomous dev-controlled wallet).
  It is NOT an ERC-4337 Paymaster claim; no paymaster overclaim.
- No double-swap: the single-owner runFxCheck loop uses write-ahead submit markers,
  pending reconciliation, confirmed-before-terminal, retry-on-throw, and a cross-run
  backstop, so a top-up is never executed twice.

## Gotchas

Do not overclaim a Paymaster in the video: the demo has no ERC-4337 Paymaster wired.
"Gasless" here is only USDC-as-gas plus autonomous signing; claim a real Paymaster
only if you actually wire one (step 5). The mock venue produces deterministic fake tx
hashes, so Arcscan links are well-formed but resolve to nothing on mock data.

## Context

Branch main, clean tree; 52 tests pass (33 @arc/core plus 17 FX plus 2 swapKey). The
earlier 60-test number came from a vendored payout suite the FX agent never used; the
dead payout code and tests were removed, so 52 is the real FX count, not a coverage
loss. The full narrated demo lives in docs/demo-script.md, and the MVP-to-production
path (real venue, Circle custody, Paymaster, CCTP, multiple rules, durable ops) lives
in docs/production-path.md. The original root handoff is archived verbatim at
docs/archive/root-HANDOFF-2026-07-06.md.
