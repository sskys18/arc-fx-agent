# Path to production

The MVP is deliberately single-chain, single-process, and mock-friendly. Here is the
concrete path from that demo to a production FX top-up service.

## 1. A real swap venue: public route, then StableFX

The venue is already pluggable via the trust-rung ladder in `packages/fx/src/venue.ts`:

- AMBER, `PublicRouteVenue` (the honest permissionless path): wire `quote` and `swap` to
  a public USDC/EURC router or pool on Arc (set `PUBLIC_ROUTE_ROUTER` and `ARC_RPC_URL`).
  This is real on-chain settlement subject to public-pool liquidity and slippage, so
  surface the live quote and a real `minEurcUnits` slippage floor.
- GREEN, `StableFxVenue` (enterprise): firm pricing and settlement guarantees, but
  enterprise-gated. Every method throws until a human provisions `STABLEFX_API_KEY` and
  `STABLEFX_ACCOUNT_ID`. Use the idempotency key the agent already passes as the desk's
  native idempotency key.

`makeVenue` selects the highest available rung automatically, so production is a config
change, not a code change.

## 2. Real balances and custody: Circle Programmable Wallets

- Replace the seeded in-memory `{ usdc, eurc }` with live on-chain or Circle balance
  reads for the working wallet.
- Execute swaps from a Circle developer-controlled wallet; keep `CIRCLE_API_KEY` in a
  secrets manager, never the repo.
- Fund via the Circle faucet (testnet) or treasury (mainnet).

## 3. Gasless operations: Paymaster (stretch)

- Sponsor the swap and approval transactions through an Arc Paymaster so the agent never
  needs a native-gas balance; the treasury only ever holds stablecoins.
- This separates who pays gas from who holds the float.

## 4. Cross-chain refills: CCTP

- When the USDC reserve runs low on Arc, use CCTP (Cross-Chain Transfer Protocol) to burn
  USDC on another chain and mint native USDC on Arc, 1:1 with no wrapped assets, before
  the swap leg, so the top-up never stalls for lack of local USDC.
- The burn, attestation, and mint status maps onto the existing ledger event model.

## 5. Multiple rules and currencies

- Today the agent runs one EURC rule per check. Generalize to N rules across currencies
  (EURC, GBPC, and so on), each with its own threshold, target, and venue, evaluated and
  topped up independently within a single locked run.
- Add per-rule cadence and quiet hours; reuse the deterministic planner pattern from the
  sibling payout agent.

## 6. Durable, multi-instance operations

- Storage: replace `InMemoryLedger` and the in-memory balances with a database
  (`DATABASE_URL`) or `JsonFileLedger`. The ledger is already append-only and
  reconstructable.
- Idempotency: production keeps a stable per-window runId and the default 24h cross-run
  backstop (the demo mints a fresh runId and sets `windowMs: 0` purely so the flow is
  repeatable by hand). With a stable runId, terminal markers plus the backstop make a
  double top-up impossible even across restarts and retries.
- Locking: replace the in-process lock with a distributed lock (a Postgres advisory lock
  or Redis) so only one runner owns a run across instances. The core runner already takes
  an external `lock` dependency.
- Scheduling: trigger `runFxCheck` from a cron or queue (such as Vercel Cron) on the
  desired cadence instead of a manual button.
- Auth: gate all mutation routes behind `ADMIN_SECRET` or SSO.
- Confirmation: in live mode the runner polls the Arc provider for receipt status; tune
  the timeout and interval and alert on `failed` and `pending`.

## 7. Observability

- Emit metrics per run (checked, topped-up, skipped, failed) and per-swap latency plus
  realized rate versus quote.
- Persist receipts and expose an audit export. The Arcscan link per swap is already the
  human-verifiable anchor.
