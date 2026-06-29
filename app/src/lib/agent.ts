// Server-side singleton wiring for the FX top-up dashboard.
//
// Holds the whole demo world in memory and shares it across every route handler
// and the server-rendered page within one Node process (cached on `globalThis` so
// it survives Next.js dev hot-reloads):
//   - balances  : a working { usdc, eurc } reserve the agent rebalances.
//   - rule      : a single FX rule ("keep EURC >= N", refill back up to topUpTo).
//   - ledger    : an InMemoryLedger (append-only source of truth for swaps).
//   - venue     : the swap venue selected by `makeVenue` from the env.
//   - lock      : an in-process single-owner lock (the core runner requires one).
//
// ZERO-SECRETS PATH: with no StableFX / public-route / Circle env vars set,
// `makeVenue` returns the deterministic MockSwapVenue (a simulated ~1.08 USDC/EUR
// swap that never touches a chain) and `mode` is 'mock'. The autonomous
// USDC -> EURC top-up flow then works end-to-end with no credentials.
import { InMemoryLedger } from '@arc/core/ledger';
import { makeFxRule, type FxRule } from '@arc/core/fx/rules';
import { makeVenue, MockSwapVenue, type SwapVenue } from '@arc/core/fx/venue';
import { runFxCheck } from '@arc/core/fx/agent';
import { txUrl } from '@arc/core/arcscan';
import { formatUnits, parseUnits } from '@arc/core/amounts';
import { ARC_CHAIN_ID } from '@arc/core/txEngine';

import type {
  ActivityDTO,
  BalancesDTO,
  BillResultDTO,
  DashboardState,
  FxMode,
  RuleDTO,
  RunResultDTO,
  SwapDTO,
  SwapStatus,
  VenueInfo,
} from './types.ts';

// Demo starting balances: a deep USDC reserve and an EURC float sitting just above
// the default floor so the very first "simulated bill" can push it below.
const INITIAL_USDC = '10000';
const INITIAL_EURC = '120';

// Default rule: keep at least 100 EURC, refilling back up to 100 in one swap.
const DEFAULT_THRESHOLD = '100';
const DEFAULT_TOPUPTO = '100';

// Default debit applied by /api/simulate-bill when the caller sends no amount —
// large enough to drop the seeded EURC float below the default floor.
const DEFAULT_BILL_EURC = '40';

const RULE_ID = 'eur-float';

type Lock = { acquire(): boolean; release(): void };

type Singleton = {
  balances: { usdc: bigint; eurc: bigint };
  rule: FxRule;
  ledger: InMemoryLedger;
  venue: SwapVenue;
  lock: Lock;
  mode: FxMode;
  /** Monotonic counter so each run-check mints a fresh, unique runId. */
  runSeq: number;
};

const globalRef = globalThis as unknown as { __arcFxSingleton?: Singleton };

/** mode is 'live' only when a real venue env (StableFX / public route / Circle) is set. */
function detectMode(): FxMode {
  if (
    process.env.STABLEFX_API_KEY ||
    process.env.PUBLIC_ROUTE_ROUTER ||
    process.env.CIRCLE_API_KEY
  ) {
    return 'live';
  }
  return 'mock';
}

function buildSingleton(): Singleton {
  const ledger = new InMemoryLedger();

  // Simple in-process mutual-exclusion lock (single Node process). The core runner
  // requires an external lock; the ledger's terminal markers are not one.
  let held = false;
  const lock: Lock = {
    acquire() {
      if (held) return false;
      held = true;
      return true;
    },
    release() {
      held = false;
    },
  };

  const venue = makeVenue({
    STABLEFX_API_KEY: process.env.STABLEFX_API_KEY,
    STABLEFX_ACCOUNT_ID: process.env.STABLEFX_ACCOUNT_ID,
    PUBLIC_ROUTE_ROUTER: process.env.PUBLIC_ROUTE_ROUTER,
    RPC_URL: process.env.ARC_RPC_URL,
  });

  const rule = makeFxRule({
    id: RULE_ID,
    threshold: DEFAULT_THRESHOLD,
    topUpTo: DEFAULT_TOPUPTO,
  });

  return {
    balances: { usdc: parseUnits(INITIAL_USDC), eurc: parseUnits(INITIAL_EURC) },
    rule,
    ledger,
    venue,
    lock,
    mode: detectMode(),
    runSeq: 0,
  };
}

export function agent(): Singleton {
  if (!globalRef.__arcFxSingleton) {
    globalRef.__arcFxSingleton = buildSingleton();
  }
  return globalRef.__arcFxSingleton;
}

function toRuleDTO(rule: FxRule): RuleDTO {
  return {
    id: rule.id,
    currency: rule.currency,
    threshold: formatUnits(rule.thresholdUnits),
    topUpTo: formatUnits(rule.topUpToUnits),
    active: rule.active,
  };
}

export function getBalances(): BalancesDTO {
  const s = agent();
  return { usdc: formatUnits(s.balances.usdc), eurc: formatUnits(s.balances.eurc) };
}

export function getRule(): RuleDTO {
  return toRuleDTO(agent().rule);
}

export function getVenue(): VenueInfo {
  const s = agent();
  return {
    name: s.venue.name(),
    mode: s.mode,
    chainId: ARC_CHAIN_ID,
    chainLabel: `Arc Testnet (chainId ${ARC_CHAIN_ID})`,
    rate: MockSwapVenue.RATE_STR,
    faucetUrl: 'https://faucet.circle.com',
    faucetNote:
      s.mode === 'mock'
        ? 'Running with zero secrets against the labeled MOCK swap venue — no chain or FX desk is contacted. To run for real, fund a wallet with testnet USDC/EURC via the Circle faucet and set STABLEFX_* (enterprise desk) or PUBLIC_ROUTE_ROUTER (public on-chain pool).'
        : 'Live venue selected from env. Fund the working wallet with testnet USDC/EURC via the Circle faucet before running.',
  };
}

const asStr = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

/** Reconstruct user-facing swap rows from the append-only ledger. */
export function getHistory(): SwapDTO[] {
  const s = agent();
  type Acc = {
    runId: string;
    ruleId: string;
    fromUsdcUnits: string;
    toEurcUnits: string;
    rate: string;
    txHash: string | null;
    status: SwapStatus;
    submittedAt: string | null;
    confirmedAt: string | null;
  };
  const byKey = new Map<string, Acc>();

  const ensure = (key: string): Acc => {
    let acc = byKey.get(key);
    if (!acc) {
      acc = {
        runId: '',
        ruleId: '',
        fromUsdcUnits: '0',
        toEurcUnits: '0',
        rate: '',
        txHash: null,
        status: 'submitted',
        submittedAt: null,
        confirmedAt: null,
      };
      byKey.set(key, acc);
    }
    return acc;
  };

  for (const e of s.ledger.all()) {
    const key = asStr(e.key);
    // Only real swap lifecycle events establish a history row. (fx_no_topup also
    // carries a `swap:` key but never a swap_submitted, so it is skipped here.)
    switch (e.type) {
      case 'swap_submitted': {
        const acc = ensure(key);
        acc.runId = asStr(e.runId);
        acc.ruleId = asStr(e.ruleId);
        acc.fromUsdcUnits = asStr(e.fromUsdcUnits) || '0';
        acc.toEurcUnits = asStr(e.toEurcUnits) || '0';
        acc.rate = asStr(e.rate);
        acc.submittedAt = asStr(e.ts);
        break;
      }
      case 'swap_broadcast': {
        const acc = byKey.get(key);
        if (acc) acc.txHash = asStr(e.txHash) || acc.txHash;
        break;
      }
      case 'swap_confirmed': {
        const acc = byKey.get(key);
        if (acc) {
          acc.status = 'confirmed';
          acc.txHash = asStr(e.txHash) || acc.txHash;
          acc.confirmedAt = asStr(e.ts);
        }
        break;
      }
      case 'swap_failed':
      case 'swap_broadcast_failed': {
        const acc = byKey.get(key);
        if (acc) acc.status = 'failed';
        break;
      }
      default:
        break;
    }
  }

  const out: SwapDTO[] = [];
  for (const [key, acc] of byKey.entries()) {
    out.push({
      swapId: `${acc.runId}:${acc.ruleId}`,
      runId: acc.runId,
      ruleId: acc.ruleId,
      fromUsdc: formatUnits(BigInt(acc.fromUsdcUnits || '0')),
      toEurc: formatUnits(BigInt(acc.toEurcUnits || '0')),
      rate: acc.rate,
      txHash: acc.txHash,
      status: acc.status,
      arcscanUrl: acc.txHash ? txUrl(acc.txHash) : null,
      submittedAt: acc.submittedAt,
      confirmedAt: acc.confirmedAt,
    });
    void key;
  }
  // Newest first.
  out.sort((a, b) => (b.submittedAt ?? '').localeCompare(a.submittedAt ?? ''));
  return out;
}

/** Recent raw ledger events (newest first) for a lightweight agent activity feed. */
export function getActions(limit = 12): ActivityDTO[] {
  const s = agent();
  const all = s.ledger.all();
  return all
    .slice(-limit)
    .reverse()
    .map((e) => ({ ts: asStr(e.ts), type: asStr(e.type), runId: asStr(e.runId) }));
}

/** Set a new threshold N and/or top-up target. Throws on invalid amounts (-> 400). */
export function setRule(input: { threshold?: string; topUpTo?: string }): RuleDTO {
  const s = agent();
  const current = s.rule;
  const threshold = input.threshold ?? formatUnits(current.thresholdUnits);
  const thresholdUnits = parseUnits(threshold);
  // Default topUpTo to whichever of (current target, new threshold) is larger so a
  // threshold raise never produces an invalid topUpTo < threshold.
  const fallbackTopUp =
    current.topUpToUnits >= thresholdUnits ? current.topUpToUnits : thresholdUnits;
  const topUpTo = input.topUpTo ?? formatUnits(fallbackTopUp);
  s.rule = makeFxRule({ id: current.id, threshold, topUpTo, active: current.active });
  return toRuleDTO(s.rule);
}

/** Debit EURC by `amount` (simulated bill). Throws on bad / insufficient amount. */
export function simulateBill(amountInput?: string): BillResultDTO {
  const s = agent();
  const amount = amountInput && amountInput.trim() !== '' ? amountInput : DEFAULT_BILL_EURC;
  const units = parseUnits(amount);
  if (units <= 0n) {
    throw new Error('simulate-bill: amount must be > 0');
  }
  if (units > s.balances.eurc) {
    throw new Error(
      `simulate-bill: amount ${formatUnits(units)} EURC exceeds balance ${formatUnits(s.balances.eurc)} EURC`,
    );
  }
  s.balances.eurc -= units;
  return {
    debited: formatUnits(units),
    balances: getBalances(),
    belowThreshold: s.balances.eurc < s.rule.thresholdUnits,
  };
}

function toSwapDTO(receipt: {
  swapId: string;
  runId: string;
  ruleId: string;
  fromUsdc: string;
  toEurc: string;
  rate: string;
  txHash: string | null;
  status: SwapStatus;
  arcscanUrl: string | null;
  submittedAt: string | null;
  confirmedAt: string | null;
}): SwapDTO {
  return {
    swapId: receipt.swapId,
    runId: receipt.runId,
    ruleId: receipt.ruleId,
    fromUsdc: receipt.fromUsdc,
    toEurc: receipt.toEurc,
    rate: receipt.rate,
    txHash: receipt.txHash,
    status: receipt.status,
    arcscanUrl: receipt.arcscanUrl,
    submittedAt: receipt.submittedAt,
    confirmedAt: receipt.confirmedAt,
  };
}

/**
 * Run one autonomous FX check. If EURC sits below the floor, the agent sizes and
 * executes a USDC -> EURC swap to refill back to the target, then we apply the
 * settled amounts to the in-memory balances so the dashboard reflects the refill.
 *
 * Each invocation mints a fresh runId and disables the cross-run backstop
 * (`windowMs: 0`) so the demo is repeatable: every time EURC drops below the floor,
 * a new top-up confirms. (Production would keep a stable per-window runId and the
 * default 24h backstop — see docs/production-path.md.)
 */
export async function runCheck(): Promise<RunResultDTO> {
  const s = agent();
  const now = new Date();
  const runId = `fx-${now.getTime()}-${++s.runSeq}`;

  const res = await runFxCheck({
    rule: s.rule,
    balances: { ...s.balances },
    venue: s.venue,
    ledger: s.ledger,
    lock: s.lock,
    now,
    runId,
    windowMs: 0,
    // Mock mode has no chain to poll — treat the broadcast as instantly confirmed.
    // Live mode falls back to the core's real Arc provider poll.
    poll: s.mode === 'mock' ? async () => 'confirmed' as const : undefined,
  });

  // Apply a confirmed top-up to the working balances: spend USDC, receive EURC.
  if (res.swapped && res.receipt) {
    s.balances.usdc -= BigInt(res.receipt.fromUsdcUnits);
    s.balances.eurc += BigInt(res.receipt.toEurcUnits);
  }

  return {
    runId: res.runId,
    swapped: res.swapped,
    reason: res.reason,
    receipt: res.receipt
      ? toSwapDTO({
          swapId: res.receipt.swapId,
          runId: res.receipt.runId,
          ruleId: res.receipt.ruleId,
          fromUsdc: res.receipt.fromUsdc,
          toEurc: res.receipt.toEurc,
          rate: res.receipt.rate,
          txHash: res.receipt.txHash,
          status: res.receipt.status,
          arcscanUrl: res.receipt.arcscanUrl,
          submittedAt: res.receipt.submittedAt,
          confirmedAt: res.receipt.confirmedAt,
        })
      : undefined,
  };
}

export async function getState(): Promise<DashboardState> {
  return {
    venue: getVenue(),
    balances: getBalances(),
    rule: getRule(),
    history: getHistory(),
    actions: getActions(),
  };
}
