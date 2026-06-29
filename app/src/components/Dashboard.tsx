'use client';

import { useCallback, useState } from 'react';
import type {
  BalancesDTO,
  BillResultDTO,
  DashboardState,
  RuleDTO,
  RunResultDTO,
  SwapDTO,
  VenueInfo,
} from '@/lib/types';

type Banner = { kind: 'ok' | 'info' | 'err'; text: string } | null;

function shortHash(hash: string | null): string {
  if (!hash) return '—';
  if (hash.length < 14) return hash;
  return `${hash.slice(0, 10)}…${hash.slice(-6)}`;
}

async function readError(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    return data.error ?? `request failed (${res.status})`;
  } catch {
    return `request failed (${res.status})`;
  }
}

export function Dashboard({ initial }: { initial: DashboardState }) {
  const [state, setState] = useState<DashboardState>(initial);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<Banner>(null);
  const [autoRun, setAutoRun] = useState(true);
  const [billAmount, setBillAmount] = useState('40');

  const refresh = useCallback(async () => {
    const res = await fetch('/api/state', { cache: 'no-store' });
    if (res.ok) setState((await res.json()) as DashboardState);
  }, []);

  const runCheck = useCallback(
    async (silent = false): Promise<RunResultDTO | null> => {
      const res = await fetch('/api/run-check', { method: 'POST' });
      if (!res.ok) {
        setBanner({ kind: 'err', text: await readError(res) });
        return null;
      }
      const result = (await res.json()) as RunResultDTO;
      await refresh();
      if (!silent) {
        if (result.swapped && result.receipt) {
          setBanner({
            kind: 'ok',
            text: `Agent topped up: swapped ${result.receipt.fromUsdc} USDC → ${result.receipt.toEurc} EURC @ ${result.receipt.rate}. New swap is in the action log with an Arcscan link.`,
          });
        } else if (result.reason === 'locked') {
          setBanner({ kind: 'info', text: 'A run is already in progress (lock held).' });
        } else {
          setBanner({
            kind: 'info',
            text: `Run ${result.runId}: EURC is at or above the floor — no top-up needed.`,
          });
        }
      }
      return result;
    },
    [refresh],
  );

  const onRunCheck = useCallback(async () => {
    setBusy(true);
    setBanner(null);
    try {
      await runCheck(false);
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }, [runCheck]);

  const onSimulateBill = useCallback(async () => {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch('/api/simulate-bill', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: billAmount }),
      });
      if (!res.ok) {
        setBanner({ kind: 'err', text: await readError(res) });
        return;
      }
      const bill = (await res.json()) as BillResultDTO;
      await refresh();

      if (autoRun && bill.belowThreshold) {
        const result = await runCheck(true);
        if (result?.swapped && result.receipt) {
          setBanner({
            kind: 'ok',
            text: `Bill of ${bill.debited} EURC dropped the float below the floor → agent auto-swapped ${result.receipt.fromUsdc} USDC → ${result.receipt.toEurc} EURC. See the action log.`,
          });
        } else {
          setBanner({
            kind: 'info',
            text: `Bill of ${bill.debited} EURC applied. EURC now ${bill.balances.eurc}.`,
          });
        }
      } else {
        setBanner({
          kind: bill.belowThreshold ? 'info' : 'ok',
          text: bill.belowThreshold
            ? `Bill of ${bill.debited} EURC applied — EURC now ${bill.balances.eurc}, below the floor. Click "Run agent check" to refill.`
            : `Bill of ${bill.debited} EURC applied — EURC now ${bill.balances.eurc}, still above the floor.`,
        });
      }
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }, [autoRun, billAmount, refresh, runCheck]);

  const setThreshold = useCallback(
    async (input: { threshold: string; topUpTo: string }) => {
      setBusy(true);
      setBanner(null);
      try {
        const res = await fetch('/api/rule', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(input),
        });
        if (!res.ok) {
          setBanner({ kind: 'err', text: await readError(res) });
          return false;
        }
        await refresh();
        setBanner({ kind: 'ok', text: `Rule updated: keep ≥ ${input.threshold} EURC (refill to ${input.topUpTo}).` });
        return true;
      } finally {
        setBusy(false);
      }
    },
    [refresh],
  );

  return (
    <div className="grid">
      <BalancesCard balances={state.balances} rule={state.rule} venue={state.venue} />
      <ControlsCard
        busy={busy}
        billAmount={billAmount}
        setBillAmount={setBillAmount}
        autoRun={autoRun}
        setAutoRun={setAutoRun}
        onSimulateBill={onSimulateBill}
        onRunCheck={onRunCheck}
        banner={banner}
      />
      <RuleCard rule={state.rule} busy={busy} onSubmit={setThreshold} />
      <HistoryCard history={state.history} />
    </div>
  );
}

function BalancesCard({
  balances,
  rule,
  venue,
}: {
  balances: BalancesDTO;
  rule: RuleDTO;
  venue: VenueInfo;
}) {
  const eurcLow = Number(balances.eurc) < Number(rule.threshold);
  return (
    <section className="card">
      <h2>
        Working balances
        <span className={`pill ${venue.mode}`}>{venue.mode === 'mock' ? 'MOCK VENUE' : 'LIVE VENUE'}</span>
      </h2>
      <div className="balance-grid">
        <div className="balance-tile usdc">
          <div className="token">USDC</div>
          <div className="amount">{balances.usdc}</div>
          <div className="sub">Reserve funding the swaps</div>
        </div>
        <div className={`balance-tile eurc ${eurcLow ? 'low' : 'healthy'}`}>
          <div className="token">EURC</div>
          <div className="amount">{balances.eurc}</div>
          <div className="sub">
            Rule: keep ≥ {rule.threshold} EURC{eurcLow ? ' · below floor ⚠' : ' · healthy ✓'}
          </div>
        </div>
      </div>
      <div className="meta-row">
        <div>
          <div className="k">Network</div>
          <div className="v">{venue.chainLabel}</div>
        </div>
        <div>
          <div className="k">Venue</div>
          <div className="v mono">{venue.name}</div>
        </div>
        <div>
          <div className="k">Quote rate</div>
          <div className="v">{venue.rate} USDC / EUR</div>
        </div>
        <div>
          <div className="k">Refill target</div>
          <div className="v">{rule.topUpTo} EURC</div>
        </div>
      </div>
      <p className="note">
        {venue.faucetNote}{' '}
        <a href={venue.faucetUrl} target="_blank" rel="noreferrer">
          Open faucet ↗
        </a>
      </p>
    </section>
  );
}

function ControlsCard({
  busy,
  billAmount,
  setBillAmount,
  autoRun,
  setAutoRun,
  onSimulateBill,
  onRunCheck,
  banner,
}: {
  busy: boolean;
  billAmount: string;
  setBillAmount: (v: string) => void;
  autoRun: boolean;
  setAutoRun: (v: boolean) => void;
  onSimulateBill: () => void;
  onRunCheck: () => void;
  banner: Banner;
}) {
  return (
    <section className="card">
      <h2>Demo controls</h2>
      <div className="controls">
        <div className="control-group">
          <input
            className="amt"
            value={billAmount}
            onChange={(e) => setBillAmount(e.target.value)}
            inputMode="decimal"
            aria-label="Bill amount in EURC"
          />
          <button className="warn" onClick={onSimulateBill} disabled={busy}>
            {busy ? 'Working…' : 'Trigger simulated bill (debit EURC)'}
          </button>
        </div>
        <button className="primary" onClick={onRunCheck} disabled={busy}>
          {busy ? 'Working…' : 'Run agent check'}
        </button>
        <label className="toggle">
          <input type="checkbox" checked={autoRun} onChange={(e) => setAutoRun(e.target.checked)} />
          Auto-run agent after bill
        </label>
      </div>
      {banner && <div className={`banner ${banner.kind}`}>{banner.text}</div>}
      <p className="note">
        A simulated bill debits EURC. When it falls below the floor, the agent
        autonomously swaps USDC → EURC to refill back to the target — every confirmed
        swap appears in the action log with an Arcscan link.
      </p>
    </section>
  );
}

function RuleCard({
  rule,
  busy,
  onSubmit,
}: {
  rule: RuleDTO;
  busy: boolean;
  onSubmit: (input: { threshold: string; topUpTo: string }) => Promise<boolean>;
}) {
  const [threshold, setThreshold] = useState(rule.threshold);
  const [topUpTo, setTopUpTo] = useState(rule.topUpTo);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSubmit({ threshold, topUpTo });
  };

  return (
    <section className="card">
      <h2>FX rule — keep ≥ N EURC</h2>
      <form className="rule-form" onSubmit={submit}>
        <div className="field">
          <label>Threshold N (EURC)</label>
          <input
            value={threshold}
            onChange={(e) => setThreshold(e.target.value)}
            inputMode="decimal"
            required
          />
        </div>
        <div className="field">
          <label>Refill to (EURC)</label>
          <input
            value={topUpTo}
            onChange={(e) => setTopUpTo(e.target.value)}
            inputMode="decimal"
            required
          />
        </div>
        <button className="primary" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save rule'}
        </button>
      </form>
      <p className="note">
        Currently keeping at least <strong>{rule.threshold} EURC</strong>, refilling back up to{' '}
        <strong>{rule.topUpTo} EURC</strong> in a single swap. Refill target must be ≥ threshold.
      </p>
    </section>
  );
}

function HistoryCard({ history }: { history: SwapDTO[] }) {
  return (
    <section className="card">
      <h2>Action log — autonomous swaps</h2>
      {history.length === 0 ? (
        <p className="empty">No swaps yet. Trigger a simulated bill, then run the agent check.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>From (USDC)</th>
              <th>To (EURC)</th>
              <th>Rate</th>
              <th>Status</th>
              <th>Tx hash</th>
              <th>Explorer</th>
            </tr>
          </thead>
          <tbody>
            {history.map((s) => (
              <tr key={s.swapId}>
                <td>{s.fromUsdc}</td>
                <td>{s.toEurc}</td>
                <td>{s.rate}</td>
                <td>
                  <span className={`pill ${s.status}`}>{s.status}</span>
                </td>
                <td className="mono">{shortHash(s.txHash)}</td>
                <td>
                  {s.arcscanUrl ? (
                    <a href={s.arcscanUrl} target="_blank" rel="noreferrer">
                      Arcscan ↗
                    </a>
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
