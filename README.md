# arc-fx-agent

An **autonomous USDC → EURC working-balance top-up agent on Arc testnet**, wrapped in
a Next.js operator dashboard. You declare a rule — *"keep at least N EURC"* — and the
agent watches the EURC float; when a bill drains it below the floor, the agent
**autonomously swaps USDC → EURC** to refill back to the target, recording every swap
in an append-only ledger with an Arcscan link.

The reusable `@arc/core` package provides the proven primitives (amounts,
idempotency, append-only ledger, tx engine, arcscan helpers) plus the FX modules
(`fx/rules`, `fx/venue`, `fx/agent`). The `app` workspace is the dashboard UI.

The dashboard runs **locally with zero secrets**: with no StableFX / public-route /
Circle credentials it selects a deterministic **mock swap venue** (a simulated
~1.08 USDC/EUR swap with fake-but-valid tx hashes, instantly "confirmed"), so the full
bill → check → auto-swap → Arcscan flow works without any live endpoint.

---

## What it does

- **Working balances** — a USDC reserve and the EURC float the rule keeps topped up,
  with a `MOCK VENUE` badge, the venue name + trust rung, the quote rate, and the
  Arc network label (**chainId 5042002**).
- **FX rule** — *keep ≥ N EURC*, refilling back up to a target in a single swap. Edit
  N (and the refill target) live; amounts are strictly validated (bad input → 400).
- **Simulated bill** — debit EURC to mimic a real outflow, dropping the float below
  the floor.
- **Run agent check** — the single-owner runner evaluates the rule and, if EURC is
  below the floor, sizes and executes exactly one USDC → EURC swap to refill.
  (Optionally auto-runs right after a bill for a one-click demo.)
- **Action log** — every swap reconstructed from the ledger: from-USDC, to-EURC,
  rate, status, tx hash, and an **Arcscan explorer link**
  (`https://testnet.arcscan.app/tx/<hash>`).

## How the autonomous flow works

```
trigger simulated bill  →  EURC drops below N
        →  run agent check  →  rule.evaluate sees a deficit
        →  agent swaps USDC → EURC (sized to refill to the target)
        →  EURC back ≥ N  →  swap row appears in the action log w/ Arcscan link
```

The swap is executed through a **pluggable venue** (`fx/venue.ts`): a three-rung
"trust ladder" — `MockSwapVenue` (RED, simulated local default), `PublicRouteVenue`
(AMBER, public on-chain pool), `StableFxVenue` (GREEN, enterprise desk). Locally the
agent uses the Mock venue; the core's single-owner runner (`fx/agent.ts`) provides
write-ahead submit markers, terminal markers, and pending reconciliation so a top-up
is never double-executed.

## Local setup

Requirements: Node 22, npm 10.

```bash
npm install          # installs all workspaces (core + dashboard)
npm run dev          # starts the Next.js dashboard (delegates to the `app` workspace)
```

Open the printed URL (default **http://localhost:3000**). To use a different port:

```bash
npm run dev -w app -- -p 4321      # http://localhost:4321
```

Production build / serve:

```bash
npm run build        # next build
npm run start        # next start  (serves the production build)
```

Core unit tests (unchanged by the dashboard):

```bash
npm test             # 60 @arc/core tests via node --test
```

## Environment variables

Copy `.env.example` to `.env` only if you want to run for real.
**With no variables set, the app uses the mock venue and makes no network calls.**

| Variable              | Purpose                                                                 |
| --------------------- | ----------------------------------------------------------------------- |
| `CIRCLE_API_KEY`      | Circle custody / balances; presence flips mode to `live`.               |
| `STABLEFX_API_KEY`    | Enterprise StableFX desk (GREEN rung).                                   |
| `STABLEFX_ACCOUNT_ID` | StableFX account id.                                                     |
| `PUBLIC_ROUTE_ROUTER` | Router address for a public USDC↔EURC pool on Arc (AMBER rung).         |
| `ARC_RPC_URL`         | Arc testnet JSON-RPC (default `https://rpc.testnet.arc.network`).        |
| `USDC_ADDRESS`        | USDC token contract on Arc testnet.                                      |
| `EURC_ADDRESS`        | EURC token contract on Arc testnet.                                      |
| `DATABASE_URL`        | Durable storage if you replace the in-memory balances/ledger.           |
| `ADMIN_SECRET`        | Shared secret to gate mutation routes in a real deployment.             |

Venue selection: `STABLEFX_API_KEY` → StableFX; else `PUBLIC_ROUTE_ROUTER` → public
route; else → **mock**. Mode reads as `live` when any of StableFX / public-route /
Circle env is present, otherwise `mock`.

## Funding via faucet

For a real run, fund the working wallet with **testnet USDC and EURC** from the
[Circle faucet](https://faucet.circle.com), then set the venue env above plus
`USDC_ADDRESS` / `EURC_ADDRESS`. In mock mode the balances are seeded demo numbers
and no funding is needed.

## Deploy to Vercel

1. Push this repo to GitHub.
2. In Vercel, **New Project** → import the repo.
3. Set the **Root Directory** to `app` (the Next.js project).
4. Build command `next build`, output handled automatically.
5. Add env vars from `.env.example` as needed (omit them to keep mock mode).
6. Deploy.

> The demo uses in-memory balances + ledger, so state resets on each cold start /
> serverless instance — fine for a demo, see *Path to production* below.

## 3-minute demo flow

1. **Working balances** shows USDC + EURC, the rule *keep ≥ 100 EURC*, the
   `MOCK VENUE` badge, Arc Testnet (5042002), and the quote rate.
2. **Trigger simulated bill** (default 40 EURC) → the EURC tile turns red (below the
   100 floor). With *auto-run* on, the agent fires immediately.
3. The agent **swaps USDC → EURC** sized to refill back to 100; the banner shows the
   amounts and rate.
4. **Action log** lists the swap: from-USDC, to-EURC, rate, `confirmed`, tx hash, and
   an **Arcscan ↗** link to `https://testnet.arcscan.app/tx/<hash>`.
5. Repeat the bill → the agent refills again. Set a different threshold N in the **FX
   rule** card to change the floor live.

See [`docs/demo-script.md`](docs/demo-script.md) for the narrated beat sheet.

## Circle / Arc tools used (and honest limits)

- **Arc testnet** — chainId `5042002`, RPC `https://rpc.testnet.arc.network`,
  explorer `https://testnet.arcscan.app`.
- **USDC + EURC** — 6-decimal ERC-20 stablecoins; amount math via `@arc/core`.
- **Swap venue ladder** — `MockSwapVenue` (local default) → `PublicRouteVenue`
  (public pool) → `StableFxVenue` (enterprise desk).
- **Circle Programmable Wallets / faucet** — intended production custody + funding.

> **Honest note:** **StableFX is enterprise-gated** — the GREEN-rung `StableFxVenue`
> throws `StableFX is enterprise-gated (human-blocked)` until a human provisions
> credentials. The local demo therefore uses a **clearly-labeled mock venue** (RED
> rung); the honest permissionless production path is the **public on-chain route**
> (AMBER rung), stubbed until a router/pool is wired. No swap shown here is a real
> on-chain trade.

## Accepted MVP limits

- In-memory balances + ledger (reset on restart); swap for `JsonFileLedger` /
  `DATABASE_URL` for durability.
- In-process lock (single Node process); a real multi-instance deployment needs a
  distributed lock.
- Mock venue produces deterministic fake tx hashes — Arcscan links are well-formed
  but resolve to nothing on mock data; wire a real venue for on-chain swaps.
- The demo mints a fresh runId per check and disables the 24h cross-run backstop so
  the flow is repeatable; production keeps a stable per-window runId (see below).
- No auth on mutation routes (demo); gate with `ADMIN_SECRET` before real use.

## Layout

```
arc-fx-agent/
  packages/core/      @arc/core — FX engine + reused primitives (60 tests)
  app/                Next.js (App Router, TS) dashboard
  docs/               demo script + production path
  .env.example        env template (placeholders only)
```

See [`docs/production-path.md`](docs/production-path.md) for the path from this MVP to
a production FX top-up service.
