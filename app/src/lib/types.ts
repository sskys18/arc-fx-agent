// Plain, serializable DTOs shared between the server (route handlers / server
// components) and client components. These intentionally do NOT import from
// `@arc/core` so they can be bundled into the browser without pulling in node-only
// modules (node:fs, node:crypto, ethers). The server maps core types onto these.

export type FxMode = 'mock' | 'live';

export type SwapStatus = 'submitted' | 'confirmed' | 'failed';

export type BalancesDTO = {
  /** Working USDC reserve (the source funding the swaps), 6-dp decimal string. */
  usdc: string;
  /** Live EURC working balance the rule keeps topped up, 6-dp decimal string. */
  eurc: string;
};

export type RuleDTO = {
  id: string;
  currency: 'EURC';
  /** Refill when EURC drops strictly below this (the "keep >= N" floor). */
  threshold: string;
  /** Target EURC balance a single top-up restores. */
  topUpTo: string;
  active: boolean;
};

export type VenueInfo = {
  /** Human-readable venue name including its trust-rung label. */
  name: string;
  mode: FxMode;
  chainId: number;
  chainLabel: string;
  rate: string;
  faucetUrl: string;
  faucetNote: string;
};

/** One USDC -> EURC top-up swap, reconstructed from the append-only ledger. */
export type SwapDTO = {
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
};

/** Lightweight recent-activity entry derived from raw ledger events. */
export type ActivityDTO = {
  ts: string;
  type: string;
  runId: string;
};

export type RunResultDTO = {
  runId: string;
  swapped: boolean;
  reason?: string;
  receipt?: SwapDTO;
};

export type BillResultDTO = {
  debited: string;
  balances: BalancesDTO;
  belowThreshold: boolean;
};

export type DashboardState = {
  venue: VenueInfo;
  balances: BalancesDTO;
  rule: RuleDTO;
  history: SwapDTO[];
  actions: ActivityDTO[];
};
