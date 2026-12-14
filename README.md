# arc-fx-agent

An Arc testnet demo of an autonomous USDC-to-EURC working-balance top-up agent, with a Next.js operator dashboard. Set a minimum EURC balance and a refill target. The rule is designed to refill when the balance it receives falls below the minimum; in the local demo, an operator represents an outflow by simulating a bill.

This repository is a demo and integration scaffold, not a production FX service. The default venue is a local mock. Mock swaps do not touch a blockchain, and their transaction hashes do not resolve on Arcscan.

## What it does

- Shows USDC and EURC working balances, the current floor and target, venue status, quote, and network.
- Lets an operator edit the minimum balance and refill target.
- Simulates a bill by debiting EURC, then runs the rule check.
- When the EURC balance is below its floor, calculates the amount needed to reach the target and submits one USDC-to-EURC swap through the selected venue.
- Shows swap status, amounts, rate, transaction hash, and an Arcscan link in the action history.

The local demo uses Arc testnet network ID `5042002`. The simulated-bill action makes it easy to demonstrate the complete rule and ledger flow without funding a wallet.

## Architecture

```text
Dashboard
  -> Next.js API routes (state, rule, simulated bill, run check, history)
  -> @arc/fx rule evaluation and single-owner swap runner
  -> @arc/core amount, idempotency, transaction, and ledger primitives
  -> selected SwapVenue
```

- `packages/core` (`@arc/core`) provides shared primitives for integer token amounts, idempotency, the transaction engine, append-only ledger, Circle-related helpers, and Arcscan links.
- `packages/fx` (`@arc/fx`) contains the FX rule, venue interface and venue selection, swap sizing, and the run-check workflow. The rule only triggers when EURC is below the configured floor and targets the configured refill balance. The runner records submission and terminal states and reconciles pending swaps instead of blindly submitting a possible duplicate.
- `app` is the Next.js App Router dashboard and API layer. Its API routes expose state, rule updates, bill simulation, run checks, and history.

The flow is: debit EURC, evaluate the rule, quote and size the deficit, submit through a venue, then update the ledger and displayed balance. The runner is designed for one owner and one process; its idempotency protections do not replace a distributed lock for multi-instance production deployments.

## Run the local demo

Requirements: Node.js 22 and npm 10.

```bash
git clone https://github.com/sskys18/arc-fx-agent.git
cd arc-fx-agent
npm install
npm run dev
```

Open the local URL printed by Next.js, normally `http://localhost:3000`. To use another port:

```bash
npm run dev -w app -- -p 4321
```

With no venue or Circle environment configured, the app uses the clearly labeled mock venue and makes no network calls for a swap. A typical demo is:

1. Confirm the displayed floor and refill target.
2. Trigger a simulated bill to reduce the EURC balance below the floor.
3. Run the agent check, or enable the dashboard's immediate check after the simulated bill.
4. Inspect the refill amount and the ledger entry. In mock mode the confirmation and Arcscan URL are simulated.
5. Change the rule and repeat the flow.

Run the package tests with:

```bash
npm test
```

This runs the `@arc/core` and `@arc/fx` test suites. Build the dashboard with `npm run build`.

## Swap venues and limits

Venue selection follows this order:

1. `STABLEFX_API_KEY` selects the enterprise StableFX venue. The current adapter is human-gated and throws until the enterprise service and credentials are provisioned.
2. `PUBLIC_ROUTE_ROUTER` selects the public on-chain route. The route still needs a real router or pool integration before it can perform a real swap.
3. With neither configured, the agent selects `MockSwapVenue`, the local default.

Do not infer that a live-mode label means a real swap occurred. Verify the selected venue and transaction on the chain. The mock venue uses deterministic fake hashes, and its Arcscan links will not resolve.

The local dashboard stores balances and history in memory. State is lost on restart or a cold start. Mutating routes have no authentication in the demo. The single-process lock is not a distributed lock. Do not expose this configuration as a production service. The `DATABASE_URL` and `ADMIN_SECRET` variables are listed as integration points for replacing in-memory storage and protecting mutations; they do not make the demo durable or secure without the corresponding implementation and deployment configuration.

## Environment variables

Copy `.env.example` only when configuring an integration. Do not commit populated credentials.

| Variable | Purpose |
| --- | --- |
| `STABLEFX_API_KEY` | Selects the enterprise StableFX venue. |
| `STABLEFX_ACCOUNT_ID` | StableFX account identifier. |
| `PUBLIC_ROUTE_ROUTER` | Router address for a public USDC/EURC route on Arc. |
| `ARC_RPC_URL` | Arc JSON-RPC endpoint; the documented default is `https://rpc.testnet.arc.network`. |
| `USDC_ADDRESS` / `EURC_ADDRESS` | Token contract addresses on Arc testnet. |
| `CIRCLE_API_KEY` | Circle custody or balance integration setting; its presence affects the app's live-mode detection but does not itself provide a swap venue. |
| `DATABASE_URL` | Intended durable-storage integration point; the demo currently uses in-memory state. |
| `ADMIN_SECRET` | Intended mutation-route protection setting; the demo routes are not authenticated. |

Fund a testnet wallet with USDC and EURC from the [Circle faucet](https://faucet.circle.com) only when exercising a real, correctly configured integration. Never use the mock transaction hash as evidence of a chain transaction.

## Deployment and production path

The project can be deployed as a Next.js demo, including on Vercel with the app directory as its root. Because balances and history are in memory, they reset on cold starts. Do not expose unauthenticated mutation routes to untrusted users. The production path requires a real swap venue, durable storage, mutation authentication, and a coordination strategy for multiple instances.

See [`docs/production-path.md`](docs/production-path.md) for the production checklist, [`docs/demo-script.md`](docs/demo-script.md) for a narrated walkthrough, and [`docs/handoff.md`](docs/handoff.md) for the remaining human-gated acceptance steps.

## Arc and Circle terminology

The project targets Arc testnet (`5042002`) and links transactions to [Arcscan](https://testnet.arcscan.app). It uses six-decimal USDC and EURC token amounts. The repository's honest local demonstration uses a mock venue. StableFX is enterprise-gated, and the public on-chain route must be wired to a real pool or router before it can execute swaps. The term "gasless" in the demo means no per-swap manual signing in the intended flow and USDC as Arc's gas token; it is not an ERC-4337 Paymaster implementation.

