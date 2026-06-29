// FX top-up agent: a SINGLE-OWNER, idempotent USDC -> EURC refill loop.
//
// This mirrors payout/agent.ts exactly, applied to one FX rule per run:
//   1. terminal markers        -> a confirmed swap is never re-executed (hasTerminal).
//   2. write-ahead submit marker-> swap_submitted is appended BEFORE venue.swap, so a
//      crash between the marker and the broadcast leaves a durable breadcrumb.
//   3. pending reconciliation  -> a swap whose tx was broadcast but not yet confirmed
//      is RE-POLLED (never re-broadcast), so we can never double-swap.
//   4. ordering                -> on confirmation the swap_confirmed event is appended
//      BEFORE markTerminal, so a crash at the terminal write still leaves the durable
//      confirmation behind.
//   5. retry eligibility       -> a thrown venue.swap (nothing broadcast) records
//      swap_broadcast_failed WITHOUT a terminal, so the next run may retry once.
//   6. cross-run backstop      -> even with a fresh runId and stale (still-low)
//      balances, a CONFIRMED swap for the SAME ruleId within the current logical
//      window short-circuits before any (re)broadcast (hasConfirmedThisPeriod),
//      so a per-invocation runId can never double top-up the same rule.
//
// The terminal markers are NOT a lock; true single-owner execution requires the
// caller-held external `lock` for the duration of the run (see ledger.ts).
import { formatUnits, parseUnits } from '@arc/core/amounts';
import { swapKey } from './idempotency.ts';
import { runKey } from '@arc/core/idempotency';
import { txUrl } from '@arc/core/arcscan';
import type { LedgerStore } from '@arc/core/ledger';
import { evaluate } from './rules.ts';
import type { FxRule } from './rules.ts';
import type { SwapVenue } from './venue.ts';

export type FxTxStatus = 'confirmed' | 'failed' | 'pending';

/** Token decimals shared by USDC and EURC on Arc. */
const DECIMALS = 6;
const SCALE = 10n ** BigInt(DECIMALS);

/**
 * Default cross-run backstop window: a CONFIRMED top-up for a rule suppresses any
 * further top-up of the same rule for 24h, regardless of runId. Sized to the FX
 * loop's daily cadence; override via `RunFxCheckDeps.windowMs` for faster cadences.
 */
const DEFAULT_WINDOW_MS = 24 * 60 * 60 * 1000;

/** User-facing record of one FX top-up attempt within a run. */
export type FxReceipt = {
  swapId: string;
  runId: string;
  ruleId: string;
  venue: string;
  fromUsdc: string;
  fromUsdcUnits: string;
  toEurc: string;
  toEurcUnits: string;
  rate: string;
  txHash: string | null;
  status: 'submitted' | 'confirmed' | 'failed';
  arcscanUrl: string | null;
  submittedAt: string | null;
  confirmedAt: string | null;
};

export type RunFxCheckDeps = {
  rule: FxRule;
  balances: { usdc: bigint; eurc: bigint };
  venue: SwapVenue;
  ledger: LedgerStore;
  /** External mutual-exclusion lock; the terminal markers alone are not a lock. */
  lock: { acquire(): boolean; release(): void };
  now?: Date;
  /** Pin the run id (defaults to the date-derived id). */
  runId?: string;
  /** Confirmation poller; defaults to the live Arc provider poll. Injected in tests. */
  poll?: (txHash: string) => Promise<FxTxStatus>;
  /**
   * Cross-run backstop window in ms (defaults to {@link DEFAULT_WINDOW_MS}). A
   * CONFIRMED top-up for this rule within `windowMs` before `now` suppresses any
   * further top-up regardless of runId.
   */
  windowMs?: number;
};

export type RunFxCheckResult = {
  runId: string;
  swapped: boolean;
  receipt?: FxReceipt;
  reason?: string;
};

/** Deterministic default run id derived from the run date (UTC). */
function defaultRunId(now: Date): string {
  return `fx-${now.toISOString().slice(0, 10)}`;
}

/** First ledger event of `type` whose `key` matches, or undefined. */
function findEvent(ledger: LedgerStore, type: string, key: string) {
  return ledger.all().find((e) => e.type === type && e.key === key);
}

/** Most recent CONFIRMED swap timestamp for `ruleId` in the ledger, or null. */
function latestConfirmedSwapAt(ledger: LedgerStore, ruleId: string): Date | null {
  let latest: number | null = null;
  for (const e of ledger.all()) {
    if (e.type !== 'swap_confirmed' || e.ruleId !== ruleId) continue;
    const t = new Date(String(e.ts)).getTime();
    if (Number.isFinite(t) && (latest === null || t > latest)) latest = t;
  }
  return latest === null ? null : new Date(latest);
}

/**
 * Cross-run double-top-up backstop: true when the ledger already records a
 * CONFIRMED swap for `ruleId` within the current logical window ending at `now`
 * (i.e. `now - lastConfirmed < windowMs`). This is the durable guard that makes a
 * fresh runId + stale (not-yet-settled) balances unable to re-trigger a top-up.
 * PURE: derived only from the passed `ledger` and `now`.
 */
function hasConfirmedThisPeriod(
  ledger: LedgerStore,
  ruleId: string,
  now: Date,
  windowMs: number,
): boolean {
  const last = latestConfirmedSwapAt(ledger, ruleId);
  if (last === null) return false;
  return now.getTime() - last.getTime() < windowMs;
}

/** Live Arc confirmation poll, lazily imported so pure-logic callers avoid ethers. */
async function defaultPoll(txHash: string): Promise<FxTxStatus> {
  const { arcProvider, pollTxStatus } = await import('@arc/core/txEngine');
  return pollTxStatus(arcProvider(), txHash);
}

/**
 * Size the USDC input needed to obtain at least `deficitEurcUnits` EURC at the
 * venue's quoted rate (USDC-per-EUR), then confirm the achievable output. Ceil the
 * USDC so rounding never undershoots the EURC target. Reuses the amounts module to
 * parse the decimal rate without losing precision.
 */
async function sizeSwap(
  venue: SwapVenue,
  deficitEurcUnits: bigint,
): Promise<{ fromUsdcUnits: bigint; toEurcUnits: bigint; rate: string }> {
  // Probe the rate at the deficit size; rate is USDC per 1 EUR as a decimal string.
  const probe = await venue.quote({ fromUsdc: deficitEurcUnits });
  const rateUnits = parseUnits(probe.rate); // e.g. "1.08" -> 1_080_000
  // USDC needed = deficitEUR * rate, ceil-divided back to base units.
  const fromUsdcUnits = (deficitEurcUnits * rateUnits + (SCALE - 1n)) / SCALE;
  const quote = await venue.quote({ fromUsdc: fromUsdcUnits });
  return { fromUsdcUnits, toEurcUnits: quote.toEurcUnits, rate: quote.rate };
}

function buildReceipt(args: {
  swapId: string;
  runId: string;
  ruleId: string;
  venue: string;
  fromUsdcUnits: bigint;
  toEurcUnits: bigint;
  rate: string;
  txHash: string | null;
  status: FxReceipt['status'];
  submittedAt: string | null;
  confirmedAt: string | null;
}): FxReceipt {
  return {
    swapId: args.swapId,
    runId: args.runId,
    ruleId: args.ruleId,
    venue: args.venue,
    fromUsdc: formatUnits(args.fromUsdcUnits),
    fromUsdcUnits: args.fromUsdcUnits.toString(),
    toEurc: formatUnits(args.toEurcUnits),
    toEurcUnits: args.toEurcUnits.toString(),
    rate: args.rate,
    txHash: args.txHash,
    status: args.status,
    arcscanUrl: args.txHash ? txUrl(args.txHash) : null,
    submittedAt: args.submittedAt,
    confirmedAt: args.confirmedAt,
  };
}

/**
 * SINGLE-OWNER FX check: acquire the lock, decide if a top-up is needed, and execute
 * (or reconcile) exactly one USDC -> EURC swap. Returns early with `reason: 'locked'`
 * when the lock is held, and `swapped: false` when no top-up is needed.
 *
 * CALLER CONTRACT (REQUIRED for the idempotency + double-swap guarantees):
 *  - `runId` MUST be stable across retries of the SAME logical top-up window. Pass a
 *    deterministic id (e.g. the date-derived default) — NEVER a per-invocation UUID.
 *    A fresh runId mints a new swap key, which bypasses the per-key terminal/pending
 *    guards; only the cross-run window backstop (`hasConfirmedThisPeriod`) would then
 *    stop a double top-up, and only within `windowMs`.
 *  - `balances` MUST be read chain-fresh each run. A confirmed top-up settles
 *    asynchronously, so a run that re-uses stale (pre-settlement) balances will still
 *    see EURC below the floor; the cross-run backstop — not the balance read — is what
 *    prevents that stale view from broadcasting a second swap.
 */
export async function runFxCheck(deps: RunFxCheckDeps): Promise<RunFxCheckResult> {
  const now = deps.now ?? new Date();
  const poll = deps.poll ?? defaultPoll;
  const runId = deps.runId ?? defaultRunId(now);
  const windowMs = deps.windowMs ?? DEFAULT_WINDOW_MS;

  if (!deps.lock.acquire()) {
    return { runId, swapped: false, reason: 'locked' };
  }

  try {
    const { rule, balances, venue, ledger } = deps;
    const swapId = `${runId}:${rule.id}`;
    const key = swapKey(runId, rule.id);

    deps.ledger.append({
      ts: now.toISOString(),
      type: 'fx_run_planned',
      key: runKey(runId),
      runId,
      ruleId: rule.id,
    });

    // Decide via the PURE rule evaluation.
    const decision = evaluate(rule, balances);
    if (!decision.needsTopUp) {
      ledger.append({
        ts: now.toISOString(),
        type: 'fx_no_topup',
        key,
        runId,
        ruleId: rule.id,
        eurc: balances.eurc.toString(),
        thresholdUnits: rule.thresholdUnits.toString(),
      });
      ledger.append({
        ts: now.toISOString(),
        type: 'fx_run_succeeded',
        key: runKey(runId),
        runId,
        swapped: false,
      });
      return { runId, swapped: false, reason: 'no-topup-needed' };
    }

    // Guard 1: a confirmed swap for this key short-circuits — never re-swap.
    if (ledger.hasTerminal(key)) {
      ledger.append({
        ts: now.toISOString(),
        type: 'fx_run_succeeded',
        key: runKey(runId),
        runId,
        swapped: false,
      });
      return { runId, swapped: false, reason: 'already-confirmed' };
    }

    // Guard 6 (cross-run backstop): this runId carries no terminal marker, but a
    // DIFFERENT run may have already CONFIRMED a top-up for this rule within the
    // current window. Balances settle asynchronously, so a fresh runId reading a
    // stale (still-low) EURC balance would otherwise size + broadcast a duplicate.
    // Only fires for a FRESH top-up under this runId — an in-flight swap that THIS
    // runId already submitted is owned by the reconcile path below (Guard 2/3).
    if (
      !findEvent(ledger, 'swap_submitted', key) &&
      hasConfirmedThisPeriod(ledger, rule.id, now, windowMs)
    ) {
      ledger.append({
        ts: now.toISOString(),
        type: 'fx_run_succeeded',
        key: runKey(runId),
        runId,
        swapped: false,
      });
      return { runId, swapped: false, reason: 'already-topped-up-this-period' };
    }

    let txHash: string;
    let submittedAt: string;
    let fromUsdcUnits: bigint;
    let toEurcUnits: bigint;
    let rate: string;

    const existingSubmit = findEvent(ledger, 'swap_submitted', key);
    const broadcast = findEvent(ledger, 'swap_broadcast', key);
    const recordedHash = typeof broadcast?.txHash === 'string' ? broadcast.txHash : undefined;

    if (recordedHash !== undefined) {
      // Guard 2: a swap tx WAS broadcast for this key but never confirmed. RECONCILE
      // by re-polling the recorded hash — never broadcast a second swap.
      submittedAt = existingSubmit ? String(existingSubmit.ts) : now.toISOString();
      txHash = recordedHash;
      fromUsdcUnits = BigInt(String(existingSubmit?.fromUsdcUnits ?? '0'));
      toEurcUnits = BigInt(String(existingSubmit?.toEurcUnits ?? '0'));
      rate = String(existingSubmit?.rate ?? '');
    } else {
      const failedBroadcast = findEvent(ledger, 'swap_broadcast_failed', key);
      if (existingSubmit && !failedBroadcast) {
        // Submit marker exists but neither a broadcast hash nor a recorded throw: the
        // process died AFTER the write-ahead and we cannot prove nothing was sent.
        // Re-broadcasting risks a double-swap, so stay pending until a later run sees
        // a recorded hash (or recorded failure).
        return {
          runId,
          swapped: false,
          reason: 'pending-unresolved',
          receipt: buildReceipt({
            swapId,
            runId,
            ruleId: rule.id,
            venue: venue.name(),
            fromUsdcUnits: BigInt(String(existingSubmit.fromUsdcUnits ?? '0')),
            toEurcUnits: BigInt(String(existingSubmit.toEurcUnits ?? '0')),
            rate: String(existingSubmit.rate ?? ''),
            txHash: null,
            status: 'submitted',
            submittedAt: String(existingSubmit.ts),
            confirmedAt: null,
          }),
        };
      }

      // Fresh top-up OR a prior PRE-BROADCAST THROW (swap_broadcast_failed proves
      // nothing was broadcast) -> (re)size and (re)broadcast now.
      const sized = await sizeSwap(venue, decision.deficitEurcUnits);
      fromUsdcUnits = sized.fromUsdcUnits;
      toEurcUnits = sized.toEurcUnits;
      rate = sized.rate;
      submittedAt = existingSubmit ? String(existingSubmit.ts) : now.toISOString();

      if (!existingSubmit) {
        // WRITE-AHEAD the submit marker BEFORE broadcasting.
        ledger.append({
          ts: submittedAt,
          type: 'swap_submitted',
          key,
          runId,
          ruleId: rule.id,
          fromUsdcUnits: fromUsdcUnits.toString(),
          toEurcUnits: toEurcUnits.toString(),
          rate,
        });
      }

      let res: { txHash: string };
      try {
        res = await venue.swap({
          fromUsdcUnits,
          minEurcUnits: decision.deficitEurcUnits,
          idempotencyKey: key,
        });
      } catch (err) {
        // A thrown swap guarantees NOTHING was broadcast. Record the failure WITHOUT
        // a terminal so the next run is retry-eligible — a transient throw must not
        // permanently wedge the top-up, and since nothing broadcast, retry is safe.
        ledger.append({
          ts: now.toISOString(),
          type: 'swap_broadcast_failed',
          key,
          runId,
          ruleId: rule.id,
          error: err instanceof Error ? err.message : String(err),
        });
        ledger.append({
          ts: now.toISOString(),
          type: 'fx_run_succeeded',
          key: runKey(runId),
          runId,
          swapped: false,
        });
        return {
          runId,
          swapped: false,
          reason: 'broadcast-failed',
          receipt: buildReceipt({
            swapId,
            runId,
            ruleId: rule.id,
            venue: venue.name(),
            fromUsdcUnits,
            toEurcUnits,
            rate,
            txHash: null,
            status: 'failed',
            submittedAt,
            confirmedAt: null,
          }),
        };
      }
      txHash = res.txHash;
      ledger.append({
        ts: now.toISOString(),
        type: 'swap_broadcast',
        key,
        runId,
        ruleId: rule.id,
        txHash,
      });
    }

    const status = await poll(txHash);
    let receiptStatus: FxReceipt['status'];
    let confirmedAt: string | null = null;
    if (status === 'confirmed') {
      confirmedAt = now.toISOString();
      // Append the durable confirmation BEFORE the terminal marker (ordering guard).
      ledger.append({
        ts: confirmedAt,
        type: 'swap_confirmed',
        key,
        runId,
        ruleId: rule.id,
        txHash,
      });
      ledger.markTerminal(key);
      receiptStatus = 'confirmed';
    } else if (status === 'failed') {
      ledger.append({
        ts: now.toISOString(),
        type: 'swap_failed',
        key,
        runId,
        ruleId: rule.id,
        txHash,
      });
      receiptStatus = 'failed';
    } else {
      receiptStatus = 'submitted';
    }

    ledger.append({
      ts: now.toISOString(),
      type: 'fx_run_succeeded',
      key: runKey(runId),
      runId,
      swapped: receiptStatus === 'confirmed',
    });

    return {
      runId,
      swapped: receiptStatus === 'confirmed',
      receipt: buildReceipt({
        swapId,
        runId,
        ruleId: rule.id,
        venue: venue.name(),
        fromUsdcUnits,
        toEurcUnits,
        rate,
        txHash,
        status: receiptStatus,
        submittedAt,
        confirmedAt,
      }),
    };
  } finally {
    deps.lock.release();
  }
}
