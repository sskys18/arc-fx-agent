import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryLedger } from '../src/ledger.ts';
import type { LedgerEvent } from '../src/ledger.ts';
import { parseUnits } from '../src/amounts.ts';
import { swapKey } from '../src/idempotency.ts';
import { txUrl } from '../src/arcscan.ts';
import { evaluate, makeFxRule } from '../src/fx/rules.ts';
import type { FxRule } from '../src/fx/rules.ts';
import { MockSwapVenue, PublicRouteVenue, StableFxVenue, makeVenue } from '../src/fx/venue.ts';
import type { SwapVenue } from '../src/fx/venue.ts';
import { runFxCheck } from '../src/fx/agent.ts';
import type { FxTxStatus } from '../src/fx/agent.ts';

const EURC = (d: string) => parseUnits(d); // EURC is 6-decimal like USDC

/** Poll that walks a status sequence (last value sticks). */
function seqPoll(...statuses: FxTxStatus[]): (txHash: string) => Promise<FxTxStatus> {
  let i = 0;
  return async () => statuses[Math.min(i++, statuses.length - 1)] as FxTxStatus;
}

/** Simple boolean single-owner lock. */
function makeLock() {
  let held = false;
  return {
    acquire(): boolean {
      if (held) return false;
      held = true;
      return true;
    },
    release(): void {
      held = false;
    },
    get held(): boolean {
      return held;
    },
  };
}

const eventsOfType = (ledger: InMemoryLedger, type: string): LedgerEvent[] =>
  ledger.all().filter((e) => e.type === type);

/** Standard rule: refill EURC back to 100 whenever it drops below 100. */
function rule100(): FxRule {
  return makeFxRule({ id: 'eur-float', threshold: '100', topUpTo: '100' });
}

// --- rules.evaluate ---------------------------------------------------------

test('rules.evaluate: EURC below threshold -> needsTopUp with correct deficit', () => {
  const rule = rule100();
  const out = evaluate(rule, { usdc: EURC('1000'), eurc: EURC('60') });
  assert.equal(out.needsTopUp, true);
  assert.equal(out.deficitEurcUnits, EURC('40')); // topUpTo(100) - eurc(60)
});

test('rules.evaluate: EURC at or above threshold -> no top-up', () => {
  const rule = rule100();
  assert.deepEqual(evaluate(rule, { usdc: EURC('1000'), eurc: EURC('100') }), {
    needsTopUp: false,
    deficitEurcUnits: 0n,
  });
  assert.deepEqual(evaluate(rule, { usdc: EURC('1000'), eurc: EURC('250') }), {
    needsTopUp: false,
    deficitEurcUnits: 0n,
  });
});

test('rules.evaluate: inactive rule never tops up', () => {
  const rule = makeFxRule({ id: 'eur-float', threshold: '100', topUpTo: '100', active: false });
  assert.deepEqual(evaluate(rule, { usdc: EURC('1000'), eurc: EURC('0') }), {
    needsTopUp: false,
    deficitEurcUnits: 0n,
  });
});

test('makeFxRule: validates amounts via the amounts module', () => {
  assert.throws(() => makeFxRule({ id: 'x', threshold: '-1', topUpTo: '100' }), /negative/);
  assert.throws(() => makeFxRule({ id: 'x', threshold: '0', topUpTo: '100' }), /threshold must be > 0/);
  assert.throws(() => makeFxRule({ id: 'x', threshold: '100', topUpTo: '50' }), /topUpTo.*>= threshold/);
  assert.throws(() => makeFxRule({ id: '  ', threshold: '100', topUpTo: '100' }), /id must be non-empty/);
  assert.throws(() => makeFxRule({ id: 'x', threshold: '1.0000001', topUpTo: '100' }), /too many fractional/);
});

// --- amount conversion for EURC deficit ------------------------------------

test('MockSwapVenue.quote: USDC -> EURC conversion at ~1.08 USDC/EUR', async () => {
  const venue = new MockSwapVenue();
  const q = await venue.quote({ fromUsdc: parseUnits('43.2') });
  assert.equal(q.rate, '1.08');
  assert.equal(q.toEurcUnits, EURC('40')); // 43.2 USDC / 1.08 = 40 EURC
});

test('agent sizes the USDC input to cover the EURC deficit (40 EURC -> 43.2 USDC)', async () => {
  const ledger = new InMemoryLedger();
  const venue = new MockSwapVenue();
  const res = await runFxCheck({
    rule: rule100(),
    balances: { usdc: EURC('1000'), eurc: EURC('60') },
    venue,
    ledger,
    lock: makeLock(),
    now: new Date('2026-06-29T00:00:00Z'),
    runId: 'fx-1',
    poll: seqPoll('confirmed'),
  });
  assert.ok(res.receipt);
  assert.equal(res.receipt.fromUsdcUnits, parseUnits('43.2').toString());
  assert.equal(res.receipt.fromUsdc, '43.2');
  assert.equal(res.receipt.toEurcUnits, EURC('40').toString());
  assert.equal(res.receipt.toEurc, '40');
  assert.equal(res.receipt.rate, '1.08');
  // The on-chain swap was floored by the EURC deficit as its slippage minimum.
  assert.equal(venue.lastSwapArgs?.minEurcUnits, EURC('40'));
});

// --- happy path -------------------------------------------------------------

test('runFxCheck: EUR debit drops EURC below floor -> swaps USDC->EURC, confirmed receipt + ledger', async () => {
  const ledger = new InMemoryLedger();
  const venue = new MockSwapVenue();
  const now = new Date('2026-06-29T00:00:00Z');

  // Simulated EUR debit left only 60 EURC against a 100 floor.
  const res = await runFxCheck({
    rule: rule100(),
    balances: { usdc: EURC('1000'), eurc: EURC('60') },
    venue,
    ledger,
    lock: makeLock(),
    now,
    runId: 'fx-1',
    poll: seqPoll('confirmed'),
  });

  assert.equal(res.swapped, true);
  assert.ok(res.receipt);
  const r = res.receipt;
  assert.equal(r.status, 'confirmed');
  assert.equal(r.ruleId, 'eur-float');
  assert.equal(r.swapId, 'fx-1:eur-float');
  assert.ok(r.txHash && r.txHash.startsWith('0x'));
  assert.equal(r.arcscanUrl, txUrl(r.txHash!));
  assert.ok(r.confirmedAt);
  assert.equal(venue.swapCalls, 1);

  const key = swapKey('fx-1', 'eur-float');
  assert.equal(ledger.hasTerminal(key), true);
  assert.equal(eventsOfType(ledger, 'swap_submitted').length, 1);
  assert.equal(eventsOfType(ledger, 'swap_broadcast').length, 1);
  assert.equal(eventsOfType(ledger, 'swap_confirmed').length, 1);
  assert.equal(eventsOfType(ledger, 'fx_run_succeeded').length, 1);
  // write-ahead ordering: submit marker precedes the broadcast event.
  const types = ledger.all().map((e) => e.type);
  assert.ok(types.indexOf('swap_submitted') < types.indexOf('swap_broadcast'));
  // ordering: confirmed event is appended before the run-succeeded marker.
  assert.ok(types.indexOf('swap_confirmed') < types.lastIndexOf('fx_run_succeeded'));
});

test('runFxCheck: no top-up needed -> swapped:false, no swap, no submit marker', async () => {
  const ledger = new InMemoryLedger();
  const venue = new MockSwapVenue();
  const res = await runFxCheck({
    rule: rule100(),
    balances: { usdc: EURC('1000'), eurc: EURC('150') },
    venue,
    ledger,
    lock: makeLock(),
    now: new Date('2026-06-29T00:00:00Z'),
    runId: 'fx-1',
    poll: seqPoll('confirmed'),
  });
  assert.equal(res.swapped, false);
  assert.equal(res.receipt, undefined);
  assert.equal(venue.swapCalls, 0);
  assert.equal(eventsOfType(ledger, 'swap_submitted').length, 0);
  assert.equal(eventsOfType(ledger, 'fx_no_topup').length, 1);
});

test('runFxCheck: returns early when the lock is held', async () => {
  const ledger = new InMemoryLedger();
  const venue = new MockSwapVenue();
  const lock = makeLock();
  assert.equal(lock.acquire(), true); // pre-hold
  const res = await runFxCheck({
    rule: rule100(),
    balances: { usdc: EURC('1000'), eurc: EURC('60') },
    venue,
    ledger,
    lock,
    now: new Date('2026-06-29T00:00:00Z'),
    poll: seqPoll('confirmed'),
  });
  assert.equal(res.reason, 'locked');
  assert.equal(res.swapped, false);
  assert.equal(venue.swapCalls, 0);
});

// --- idempotent rerun after confirmed --------------------------------------

test('runFxCheck: idempotent rerun after confirmed does not re-swap (hasTerminal)', async () => {
  const ledger = new InMemoryLedger();
  const venue = new MockSwapVenue();
  const now = new Date('2026-06-29T00:00:00Z');
  const balances = { usdc: EURC('1000'), eurc: EURC('60') };

  const run1 = await runFxCheck({
    rule: rule100(), balances, venue, ledger, lock: makeLock(), now, runId: 'fx-1',
    poll: seqPoll('confirmed'),
  });
  assert.equal(run1.swapped, true);
  assert.equal(venue.swapCalls, 1);

  // Rerun with the SAME run id and EURC still below floor: the terminal marker for
  // the identical swap key short-circuits — no second swap.
  const run2 = await runFxCheck({
    rule: rule100(), balances, venue, ledger, lock: makeLock(), now, runId: 'fx-1',
    poll: seqPoll('confirmed'),
  });
  assert.equal(run2.swapped, false);
  assert.equal(run2.reason, 'already-confirmed');
  assert.equal(venue.swapCalls, 1); // no second broadcast
  assert.equal(eventsOfType(ledger, 'swap_submitted').length, 1);
  assert.equal(eventsOfType(ledger, 'swap_confirmed').length, 1);
});

// --- cross-run backstop (durable double-top-up guard) ----------------------

test('runFxCheck: confirmed top-up + DIFFERENT runId in same window + stale balance -> no second swap (backstop)', async () => {
  const ledger = new InMemoryLedger();
  const venue = new MockSwapVenue();
  // EUR debit left only 60 EURC against a 100 floor.
  const balances = { usdc: EURC('1000'), eurc: EURC('60') };

  // Run 1: a real top-up confirms.
  const run1 = await runFxCheck({
    rule: rule100(), balances, venue, ledger, lock: makeLock(),
    now: new Date('2026-06-29T00:00:00Z'), runId: 'fx-a',
    poll: seqPoll('confirmed'),
  });
  assert.equal(run1.swapped, true);
  assert.equal(venue.swapCalls, 1);

  // Run 2: a DIFFERENT runId one hour later (same 24h window). Balances are still
  // stale-low because the confirmed top-up has not yet settled into the read. The
  // per-key terminal guard cannot help (new runId -> new key), so the cross-run
  // backstop must catch it and refuse to broadcast a second swap.
  const run2 = await runFxCheck({
    rule: rule100(), balances, venue, ledger, lock: makeLock(),
    now: new Date('2026-06-29T01:00:00Z'), runId: 'fx-b',
    poll: seqPoll('confirmed'),
  });
  assert.equal(run2.swapped, false);
  assert.equal(run2.reason, 'already-topped-up-this-period');
  assert.equal(venue.swapCalls, 1); // no second broadcast
  assert.equal(eventsOfType(ledger, 'swap_submitted').length, 1);
  assert.equal(eventsOfType(ledger, 'swap_broadcast').length, 1);
  assert.equal(eventsOfType(ledger, 'swap_confirmed').length, 1);
});

test('runFxCheck: a run in a LATER window tops up again', async () => {
  const ledger = new InMemoryLedger();
  const venue = new MockSwapVenue();
  const balances = { usdc: EURC('1000'), eurc: EURC('60') };

  const run1 = await runFxCheck({
    rule: rule100(), balances, venue, ledger, lock: makeLock(),
    now: new Date('2026-06-29T00:00:00Z'), runId: 'fx-a',
    poll: seqPoll('confirmed'),
  });
  assert.equal(run1.swapped, true);
  assert.equal(venue.swapCalls, 1);

  // 25h later: beyond the 24h backstop window -> a new logical top-up is allowed
  // even though the runId differs and balances still read low.
  const run2 = await runFxCheck({
    rule: rule100(), balances, venue, ledger, lock: makeLock(),
    now: new Date('2026-06-30T01:00:00Z'), runId: 'fx-c',
    poll: seqPoll('confirmed'),
  });
  assert.equal(run2.swapped, true);
  assert.equal(run2.reason, undefined);
  assert.equal(venue.swapCalls, 2); // a genuine second top-up
  assert.equal(eventsOfType(ledger, 'swap_confirmed').length, 2);
});

// --- rerun while pending ----------------------------------------------------

test('runFxCheck: rerun while pending reconciles, never broadcasts a second swap', async () => {
  const ledger = new InMemoryLedger();
  const venue = new MockSwapVenue();
  const now = new Date('2026-06-29T00:00:00Z');
  const balances = { usdc: EURC('1000'), eurc: EURC('60') };

  // Run 1: broadcast but stays pending -> no terminal.
  const run1 = await runFxCheck({
    rule: rule100(), balances, venue, ledger, lock: makeLock(), now, runId: 'fx-1',
    poll: seqPoll('pending'),
  });
  assert.equal(run1.swapped, false);
  assert.equal(run1.receipt?.status, 'submitted');
  assert.ok(run1.receipt?.txHash);
  assert.equal(venue.swapCalls, 1);
  assert.equal(ledger.hasTerminal(swapKey('fx-1', 'eur-float')), false);

  // Run 2 before confirmation: reconcile the recorded broadcast hash, NOT a second swap.
  const run2 = await runFxCheck({
    rule: rule100(), balances, venue, ledger, lock: makeLock(), now, runId: 'fx-1',
    poll: seqPoll('pending'),
  });
  assert.equal(venue.swapCalls, 1); // exactly one swap total
  assert.equal(eventsOfType(ledger, 'swap_submitted').length, 1);
  assert.equal(eventsOfType(ledger, 'swap_broadcast').length, 1);
  assert.equal(run2.receipt?.status, 'submitted');
  assert.equal(run2.receipt?.txHash, run1.receipt?.txHash);

  // Run 3: it finally confirms -> reconcile to terminal, still one swap.
  const run3 = await runFxCheck({
    rule: rule100(), balances, venue, ledger, lock: makeLock(), now, runId: 'fx-1',
    poll: seqPoll('confirmed'),
  });
  assert.equal(venue.swapCalls, 1);
  assert.equal(run3.swapped, true);
  assert.equal(run3.receipt?.status, 'confirmed');
  assert.equal(ledger.hasTerminal(swapKey('fx-1', 'eur-float')), true);
});

// --- venue throw -> retry-eligible -----------------------------------------

/** Venue that throws on its first swap attempt, then succeeds. */
class FlakyOnceVenue implements SwapVenue {
  private readonly inner = new MockSwapVenue();
  swapCalls = 0;
  name(): string {
    return 'flaky-once-venue';
  }
  quote(args: { fromUsdc: bigint }) {
    return this.inner.quote(args);
  }
  async swap(args: { fromUsdcUnits: bigint; minEurcUnits: bigint; idempotencyKey: string }) {
    this.swapCalls += 1;
    if (this.swapCalls === 1) {
      throw new Error('venue RPC down: pre-broadcast failure');
    }
    return this.inner.swap(args);
  }
}

test('runFxCheck: venue throw records swap_broadcast_failed (no terminal), next run swaps once', async () => {
  const ledger = new InMemoryLedger();
  const venue = new FlakyOnceVenue();
  const now = new Date('2026-06-29T00:00:00Z');
  const balances = { usdc: EURC('1000'), eurc: EURC('60') };
  const key = swapKey('fx-1', 'eur-float');

  // Run 1: swap throws pre-broadcast. Run does not throw, no terminal, retry-eligible.
  const run1 = await runFxCheck({
    rule: rule100(), balances, venue, ledger, lock: makeLock(), now, runId: 'fx-1',
    poll: seqPoll('confirmed'),
  });
  assert.equal(run1.swapped, false);
  assert.equal(run1.reason, 'broadcast-failed');
  assert.equal(run1.receipt?.status, 'failed');
  assert.equal(run1.receipt?.txHash, null);
  assert.equal(venue.swapCalls, 1);
  assert.equal(ledger.hasTerminal(key), false);
  assert.equal(eventsOfType(ledger, 'swap_broadcast_failed').length, 1);
  assert.equal(eventsOfType(ledger, 'swap_broadcast').length, 0); // nothing broadcast
  assert.equal(eventsOfType(ledger, 'swap_submitted').length, 1); // single write-ahead marker

  // Run 2 (same run id): prior throw broadcast nothing, so this key re-broadcasts. Confirms.
  const run2 = await runFxCheck({
    rule: rule100(), balances, venue, ledger, lock: makeLock(), now, runId: 'fx-1',
    poll: seqPoll('confirmed'),
  });
  assert.equal(run2.swapped, true);
  assert.equal(run2.receipt?.status, 'confirmed');
  assert.equal(venue.swapCalls, 2); // one failed + one successful
  assert.equal(ledger.hasTerminal(key), true);
  assert.equal(eventsOfType(ledger, 'swap_broadcast').length, 1); // exactly one broadcast total
  assert.equal(eventsOfType(ledger, 'swap_confirmed').length, 1);
  assert.equal(eventsOfType(ledger, 'swap_submitted').length, 1); // still a single submit marker
});

// --- venue selection / stub rungs ------------------------------------------

test('makeVenue: selects StableFX > PublicRoute > Mock, defaults to Mock locally', () => {
  assert.ok(makeVenue({}) instanceof MockSwapVenue);
  assert.ok(makeVenue({ PUBLIC_ROUTE_ROUTER: '0xrouter' }) instanceof PublicRouteVenue);
  assert.ok(makeVenue({ STABLEFX_API_KEY: 'k' }) instanceof StableFxVenue);
  // StableFX wins even when a public route is also configured.
  assert.ok(
    makeVenue({ STABLEFX_API_KEY: 'k', PUBLIC_ROUTE_ROUTER: '0xrouter' }) instanceof StableFxVenue,
  );
});

test('PublicRouteVenue (AMBER) stub throws until wired', async () => {
  const v = new PublicRouteVenue();
  await assert.rejects(v.quote({ fromUsdc: 1n }), /public route not configured/);
  await assert.rejects(
    v.swap({ fromUsdcUnits: 1n, minEurcUnits: 1n, idempotencyKey: 'k' }),
    /public route not configured/,
  );
});

test('StableFxVenue (GREEN) stub is enterprise-gated / human-blocked', async () => {
  const v = new StableFxVenue({ apiKey: 'k' });
  await assert.rejects(v.quote({ fromUsdc: 1n }), /enterprise-gated \(human-blocked\)/);
  await assert.rejects(
    v.swap({ fromUsdcUnits: 1n, minEurcUnits: 1n, idempotencyKey: 'k' }),
    /enterprise-gated \(human-blocked\)/,
  );
});
