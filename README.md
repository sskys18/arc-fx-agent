# arc-fx-agent

An autonomous USDC to EURC working-balance top-up agent on Arc testnet, with a Next.js
operator dashboard. You declare a rule, "keep at least N EURC", and the agent watches
the EURC float. When a bill drains it below the floor, the agent swaps USDC to EURC to
refill back to the target, and records every swap in an append-only ledger with an
Arcscan link.

Shared primitives (amounts, idempotency, append-only ledger, tx engine, arcscan
helpers) come from `@arc/core`, vendored into this repo at `packages/core`. The FX
domain (rules, the venue ladder, the swap runner, and the FX-specific `swapKey`) lives
in the local `@arc/fx` package. The `app` workspace is the dashboard UI.

The dashboard runs locally with no secrets. With no StableFX, public-route, or Circle
credentials it picks a mock swap venue (a simulated ~1.08 USDC/EUR swap with
valid-looking, instantly-confirmed tx hashes), so the full bill -> check -> auto-swap
-> Arcscan flow works without any live endpoint.

## What it does

- Working balances: a USDC reserve and the EURC float the rule keeps topped up, with a
  `MOCK VENUE` badge, the venue name and trust rung, the quote rate, and the Arc
  network label (chainId 5042002).
- FX rule: keep at least N EURC, refilling back up to a target in a single swap. Edit N
  and the refill target live; amounts are validated (bad input returns 400).
- Simulated bill: debit EURC to mimic a real outflow, dropping the float below the floor.
- Run agent check: the single-owner runner evaluates the rule and, if EURC is below the
  floor, sizes and executes exactly one USDC to EURC swap to refill. It can auto-run
  right after a bill for a one-click demo.
- Action log: every swap rebuilt from the ledger with from-USDC, to-EURC, rate, status,
  tx hash, and an Arcscan link (`https://testnet.arcscan.app/tx/<hash>`).

## How the autonomous flow works

```
trigger simulated bill  ->  EURC drops below N
        ->  run agent check  ->  rule.evaluate sees a deficit
        ->  agent swaps USDC -> EURC (sized to refill to the target)
        ->  EURC back >= N  ->  swap row appears in the action log with an Arcscan link
```

The swap goes through a pluggable venue (`packages/fx/src/venue.ts`), a three-rung
trust ladder: `MockSwapVenue` (RED, the simulated local default), `PublicRouteVenue`
(AMBER, a public on-chain pool), and `StableFxVenue` (GREEN, an enterprise desk).
Locally the agent uses the mock venue. The swap runner (`packages/fx/src/agent.ts`)
provides write-ahead submit markers, terminal markers, and pending reconciliation, so a
top-up is never executed twice.

## Local setup

Requirements: Node 22, npm 10.

Clone and install:

```bash
git clone https://github.com/sskys18/arc-fx-agent.git
```

Then:

```bash
npm install          # installs all workspaces (core + fx + dashboard)
npm run dev          # starts the Next.js dashboard (the `app` workspace)
```

Open the printed URL (default http://localhost:3000). For a different port:

```bash
npm run dev -w app -- -p 4321      # http://localhost:4321
```

Production build and serve:

```bash
npm run build        # next build
npm run start        # next start
```

Unit tests:

```bash
npm test             # 52 tests: 33 @arc/core + 19 @arc/fx (17 fx + 2 swapKey), via node --test
```

## Environment variables

Copy `.env.example` to `.env` only if you want to run for real. With no variables set
the app uses the mock venue and makes no network calls.

| Variable              | Purpose                                                                 |
| --------------------- | ----------------------------------------------------------------------- |
| `CIRCLE_API_KEY`      | Circle custody / balances; presence flips mode to `live`.               |
| `STABLEFX_API_KEY`    | Enterprise StableFX desk (GREEN rung).                                   |
| `STABLEFX_ACCOUNT_ID` | StableFX account id.                                                     |
| `PUBLIC_ROUTE_ROUTER` | Router address for a public USDC/EURC pool on Arc (AMBER rung).         |
| `ARC_RPC_URL`         | Arc testnet JSON-RPC (default `https://rpc.testnet.arc.network`).        |
| `USDC_ADDRESS`        | USDC token contract on Arc testnet.                                      |
| `EURC_ADDRESS`        | EURC token contract on Arc testnet.                                      |
| `DATABASE_URL`        | Durable storage if you replace the in-memory balances/ledger.           |
| `ADMIN_SECRET`        | Shared secret to gate mutation routes in a real deployment.             |

Venue selection: `STABLEFX_API_KEY` picks StableFX; otherwise `PUBLIC_ROUTE_ROUTER`
picks the public route; otherwise the mock venue. Mode reads as `live` when any of
StableFX, public-route, or Circle env is present, otherwise `mock`.

## Funding via faucet

For a real run, fund the working wallet with testnet USDC and EURC from the
[Circle faucet](https://faucet.circle.com), then set the venue env above plus
`USDC_ADDRESS` and `EURC_ADDRESS`. In mock mode the balances are seeded demo numbers and
no funding is needed.

## Deploy to Vercel

1. Push the repo to GitHub so the deploy can fetch it.
2. In Vercel, New Project, import the repo.
3. Set the Root Directory to `app`.
4. Build command `next build`; output is handled automatically.
5. Add env vars from `.env.example` as needed (omit them to keep mock mode).
6. Deploy.

The demo uses in-memory balances and ledger, so state resets on each cold start. That
is fine for a demo; see the production path below.

## 3-minute demo flow

1. Working balances shows USDC and EURC, the rule "keep at least 100 EURC", the
   `MOCK VENUE` badge, Arc testnet (5042002), and the quote rate.
2. Trigger simulated bill (default 40 EURC). The EURC tile turns red (below the 100
   floor). With auto-run on, the agent fires immediately.
3. The agent swaps USDC to EURC sized to refill back to 100; the banner shows the
   amounts and rate.
4. Action log lists the swap: from-USDC, to-EURC, rate, `confirmed`, tx hash, and an
   Arcscan link to `https://testnet.arcscan.app/tx/<hash>`.
5. Repeat the bill and the agent refills again. Set a different threshold N in the FX
   rule card to change the floor live.

See [`docs/demo-script.md`](docs/demo-script.md) for the narrated version.

## Circle and Arc tools used, and honest limits

- Arc testnet: chainId `5042002`, RPC `https://rpc.testnet.arc.network`, explorer
  `https://testnet.arcscan.app`.
- USDC and EURC: 6-decimal ERC-20 stablecoins; amount math via `@arc/core`.
- Swap venue ladder: `MockSwapVenue` (local default), `PublicRouteVenue` (public pool),
  `StableFxVenue` (enterprise desk).
- Circle Programmable Wallets and faucet: the intended production custody and funding.

Honest note: StableFX is enterprise-gated. The GREEN-rung `StableFxVenue` throws
`StableFX is enterprise-gated (human-blocked)` until a human provisions credentials. The
local demo therefore uses a clearly-labeled mock venue (RED rung). The honest
permissionless production path is the public on-chain route (AMBER rung), stubbed until a
router or pool is wired. No swap shown here is a real on-chain trade.

## Accepted MVP limits

- In-memory balances and ledger (reset on restart); swap for `JsonFileLedger` or
  `DATABASE_URL` for durability.
- In-process lock (single Node process); a multi-instance deployment needs a distributed
  lock.
- The mock venue produces deterministic fake tx hashes, so Arcscan links are well-formed
  but resolve to nothing on mock data. Wire a real venue for on-chain swaps.
- The demo mints a fresh runId per check and disables the 24h cross-run backstop so the
  flow is repeatable; production keeps a stable per-window runId (see below).
- No auth on mutation routes in the demo; gate with `ADMIN_SECRET` before real use.

## Layout

```
arc-fx-agent/
  packages/core/      @arc/core, vendored shared primitives (33 tests)
  packages/fx/        @arc/fx, the FX domain: rules, venue ladder, swap runner, swapKey (19 tests)
  app/                Next.js (App Router, TS) dashboard
  docs/               demo script and production path
  .env.example        env template (placeholders only)
```

See [`docs/production-path.md`](docs/production-path.md) for the path from this MVP to a
production FX top-up service.

## Acceptance criteria status

Snapshot of the hackathon acceptance criteria. Step numbers refer to the human-gated
steps in [`docs/handoff.md`](docs/handoff.md) (Resume Here).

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

## Honest note on "gasless"

On Arc, USDC is the gas token, so "gasless" here means USDC-as-gas plus no per-swap
manual signing (the agent runs autonomously via a dev-controlled wallet). It is not an
ERC-4337 Paymaster claim. Do not overclaim a Paymaster in the video unless you actually
wire one (step 5 in [`docs/handoff.md`](docs/handoff.md)).
