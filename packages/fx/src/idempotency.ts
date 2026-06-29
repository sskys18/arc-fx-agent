// FX-domain idempotency key. swapKey is specific to the FX top-up agent, so it lives
// here rather than in @arc/core. It reuses the shared `esc` segment escaper from core
// so a confirmed swap's ledger terminal marker shares the same collision guarantees as
// payoutKey / runKey.
import { esc } from '@arc/core/idempotency';

/**
 * Key for a single FX top-up swap within a run. Pure function of (runId, ruleId);
 * the ledger's terminal marker for a confirmed swap is keyed by this string.
 */
export function swapKey(runId: string, ruleId: string): string {
  return `swap:${esc(runId)}:${esc(ruleId)}`;
}
