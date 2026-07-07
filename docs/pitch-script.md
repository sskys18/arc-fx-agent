# Pitch script — arc-fx-agent (3 minutes, works as text pitch or narration)

> Usable as-is for a written submission pitch; timing marks are for an optional
> future recording. Demo target: https://arc-fx-agent.vercel.app

## 0:00–0:20 — Problem

Every business that bills in euros but holds dollars has the same tiny, endless
job: keep the EURC float topped up. A human watches a balance, does an FX swap,
forgets, overpays, or double-swaps. It is exactly the kind of job an autonomous
agent should own - IF the rail makes fees predictable and settlement instant.

## 0:20–0:45 — Why Arc

Arc is the first chain where this agent needs no gas babysitting: USDC IS the
gas token, fees are dollar-denominated and deterministic, settlement is
sub-second. The agent's cost model is knowable in advance - that's what makes
unattended treasury automation safe to run.

## 0:45–1:45 — Live demo (arc-fx-agent.vercel.app)

1. Working balances: USDC reserve, EURC float, one declarative rule -
   "keep at least 100 EURC". Arc Testnet, chainId 5042002. The venue badge is
   honest: MOCK VENUE, RED trust rung, simulated ~1.08 rate.
2. Trigger a simulated 40-EURC bill. The float drops to 80 - below the floor.
   The tile goes red.
3. Run agent check. The rule evaluates, sees a 20-EURC deficit, sizes ONE swap:
   21.6 USDC in, 20 EURC out, back to exactly the floor. Confirmed receipt,
   tx hash, Arcscan link.
4. Run it again. Nothing happens. That's the point: write-ahead submit markers,
   pending reconciliation, and terminal markers make a double-swap impossible -
   even across crashes. 52 unit tests prove it, including the crash-at-marker
   and stale-balance backstop cases.

## 1:45–2:20 — Architecture (30 seconds)

Three layers. `@arc/core`: amounts, idempotency keys, append-only ledger, tx
engine. `@arc/fx`: the rule engine, the single-owner swap runner, and a
three-rung venue trust ladder - GREEN is Circle's StableFX enterprise desk,
AMBER is a public on-chain route, RED is the labeled mock. The venue is
pluggable; the safety machinery doesn't change. On top, a Next.js operator
dashboard.

## 2:20–2:45 — Honesty and the gap

What you saw is a mock venue and we say so on screen. StableFX is
enterprise-gated; there is no canonical public USDC/EURC pool on Arc testnet
yet. The moment either exists, `makeVenue` picks the higher rung automatically -
zero changes to the agent. We do not claim an ERC-4337 Paymaster; "gasless"
here means USDC-as-gas plus no per-swap human signing.

## 2:45–3:00 — Close

Declarative treasury rules, provably-once execution, honest venue labeling,
on a chain where an agent can actually budget its own gas. arc-fx-agent -
repo, tests, and live demo linked in the submission.

---

### One-paragraph text pitch (for forms with a description box)

arc-fx-agent is an autonomous FX treasury agent on Arc testnet: you declare
"keep at least N EURC" and it watches the float, sizes exactly one USDC→EURC
swap when a bill drains it below the floor, and records every action in an
append-only ledger with Arcscan links. Write-ahead submit markers, pending
reconciliation, terminal markers, and a cross-run backstop make double-swaps
impossible (52 tests, including crash cases). Swaps route through a three-rung
venue trust ladder (StableFX enterprise > public on-chain route > labeled mock),
so the same agent upgrades from demo to production custody with zero logic
changes. Arc's USDC-as-gas and deterministic fees are what make unattended
operation safe: the agent can budget its own transaction costs. Live demo:
https://arc-fx-agent.vercel.app · Repo: https://github.com/sskys18/arc-fx-agent
