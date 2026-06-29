import { getState } from '@/lib/agent';
import { Dashboard } from '@/components/Dashboard';

// Always render against the live in-memory singleton, never a cached snapshot.
export const dynamic = 'force-dynamic';

export default async function Page() {
  const initial = await getState();
  return (
    <main className="wrap">
      <header className="app-header">
        <h1>Arc FX Agent</h1>
        <p>
          Autonomous USDC → EURC working-balance top-up on Arc testnet — a single FX
          rule, a pluggable swap venue, and an append-only ledger keep your EURC float
          above its floor.
        </p>
      </header>
      <Dashboard initial={initial} />
    </main>
  );
}
