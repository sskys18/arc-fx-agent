# 3-minute demo script — Arc FX Agent

A tight, narrated walkthrough. Run `npm run dev` and open the dashboard first.

---

## 0:00 — Problem (20s)

> "Any business holding a EURC working balance to pay euro-denominated bills has a
> treasury chore: every outflow drains the float, and someone has to notice, top it
> back up by converting USDC → EURC, and not fat-finger the rate or do it twice.
> Today that's manual, and it breaks at 2am."

## 0:20 — Solution (25s)

> "arc-fx-agent automates that float. You declare one rule — *keep at least N EURC* —
> and an autonomous agent watches the balance. When a bill pushes EURC below the
> floor, it sizes and executes a single USDC → EURC swap to refill back to target,
> on Arc, recorded in an append-only ledger and verifiable on Arcscan."

Point at the **Working balances** card: USDC reserve, EURC float, the rule
*keep ≥ 100 EURC*, **Arc Testnet (chainId 5042002)**, the quote rate, and the
`MOCK VENUE` badge — "this runs with zero secrets against a labeled mock swap venue,
so you see the whole loop instantly."

## 0:45 — Live: the threshold (25s)

- In the **FX rule** card, show *keep ≥ 100 EURC, refill to 100*.
- Change N to a different value and **Save rule** to prove it's live — then set it
  back to 100 for the demo.
- Note the EURC tile reads **healthy ✓** while EURC ≥ N.

## 1:10 — Live: trigger a bill (30s)

- In **Demo controls**, the bill amount is `40` EURC. Click
  **Trigger simulated bill (debit EURC)**.
- The EURC tile drops and turns **red — below floor ⚠**.
- "That's a real outflow — a vendor invoice paid in EURC."

## 1:40 — Live: the autonomous swap (40s)

- With **Auto-run agent after bill** on (default), the agent fires immediately; the
  banner shows `swapped X USDC → Y EURC @ 1.08`.
- (Or click **Run agent check** manually to show the same thing.)
- The EURC tile returns to **healthy ✓** at the refill target; the USDC reserve drops
  by the swap cost.
- "No human in the loop — the rule decided, sized the swap, and executed it once."

## 2:20 — Receipts + Arcscan (25s)

- Scroll to the **Action log**: a row with from-USDC, to-EURC, rate, status
  `confirmed`, the tx hash, and an **Arcscan ↗** link
  (`https://testnet.arcscan.app/tx/<hash>`).
- "On a real venue this is a live USDC → EURC swap you open on Arcscan; here the hash
  is deterministic mock data, so the link is well-formed but empty."
- Trigger another bill → the agent refills again, idempotent and single-owner.

## 2:45 — Why Arc-native + path to production (15s)

> "Arc is purpose-built for stablecoin settlement — fast, cheap USDC/EURC with a clean
> explorer. The honest production path swaps the mock venue for a **public on-chain
> route** or the **enterprise StableFX desk**, adds a Paymaster for gasless ops, CCTP
> for cross-chain refills, and multiple rules per currency."

See [`production-path.md`](production-path.md).
