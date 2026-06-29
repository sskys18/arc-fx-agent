// FX top-up rules: when an EURC working balance drops below a threshold, refill it
// back up to a target by swapping USDC -> EURC.
//
// `evaluate` is PURE — given a rule and a balance snapshot it returns the same
// decision every time, with no time, randomness, or I/O. Amount parsing/validation
// goes through the shared `amounts` module so units never silently lose precision.
import { parseUnits } from '@arc/core/amounts';

/**
 * A single FX top-up rule. Amounts are stored as 6-decimal base units (bigint) so
 * downstream math is exact; build one from human decimal strings via `makeFxRule`.
 *
 *  - thresholdUnits: refill when the EURC balance falls strictly below this.
 *  - topUpToUnits:   target EURC balance to restore (must be >= thresholdUnits).
 */
export type FxRule = {
  id: string;
  currency: 'EURC';
  thresholdUnits: bigint;
  topUpToUnits: bigint;
  active: boolean;
};

/** Build and validate an FxRule from human decimal strings (EURC, 6 decimals). */
export function makeFxRule(input: {
  id: string;
  threshold: string;
  topUpTo: string;
  active?: boolean;
}): FxRule {
  if (typeof input.id !== 'string' || input.id.trim() === '') {
    throw new Error('makeFxRule: id must be non-empty');
  }
  // parseUnits rejects negative / NaN / over-precision amounts.
  const thresholdUnits = parseUnits(input.threshold);
  const topUpToUnits = parseUnits(input.topUpTo);
  if (thresholdUnits <= 0n) {
    throw new Error(`makeFxRule: threshold must be > 0: ${input.threshold}`);
  }
  if (topUpToUnits < thresholdUnits) {
    throw new Error(
      `makeFxRule: topUpTo (${input.topUpTo}) must be >= threshold (${input.threshold})`,
    );
  }
  return {
    id: input.id.trim(),
    currency: 'EURC',
    thresholdUnits,
    topUpToUnits,
    active: input.active ?? true,
  };
}

/** Result of evaluating a rule against a balance snapshot. */
export type FxEvaluation = { needsTopUp: boolean; deficitEurcUnits: bigint };

/**
 * PURE decision: does the EURC balance need a top-up, and by how much?
 *
 * needsTopUp is true only when the rule is active AND the EURC balance is strictly
 * below the threshold AND the resulting deficit is positive. The deficit refills
 * back up to `topUpToUnits` (deficit = topUpTo - eurc), so a single swap restores
 * the target rather than just nudging past the threshold.
 */
export function evaluate(
  rule: FxRule,
  balances: { usdc: bigint; eurc: bigint },
): FxEvaluation {
  if (balances.eurc < 0n || balances.usdc < 0n) {
    throw new Error('evaluate: balances must be non-negative');
  }
  if (!rule.active || balances.eurc >= rule.thresholdUnits) {
    return { needsTopUp: false, deficitEurcUnits: 0n };
  }
  const deficitEurcUnits = rule.topUpToUnits - balances.eurc;
  if (deficitEurcUnits <= 0n) {
    return { needsTopUp: false, deficitEurcUnits: 0n };
  }
  return { needsTopUp: true, deficitEurcUnits };
}
