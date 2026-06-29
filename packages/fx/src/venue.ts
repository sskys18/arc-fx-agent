// Swap venue abstraction for the FX top-up agent: convert USDC into EURC on Arc.
//
// Three implementations form a "trust rung" ladder, from least to most production-grade:
//   - MockSwapVenue     (RED rung)   — deterministic local simulation, NOT a real swap.
//   - PublicRouteVenue  (AMBER rung) — honestly-labeled public on-chain pool, stub until wired.
//   - StableFxVenue     (GREEN rung) — enterprise FX desk, human-blocked behind credentials.
//
// USDC and EURC are both 6-decimal tokens on Arc testnet. `rate` is quoted as
// USDC-per-EUR (e.g. "1.08" means 1 EUR costs 1.08 USDC).
import { createHash } from 'node:crypto';
import { formatUnits } from '@arc/core/amounts';

/**
 * A pluggable USDC -> EURC swap venue.
 *
 * `quote` is read-only price discovery. `swap` broadcasts a swap transaction and
 * returns its tx hash; `idempotencyKey` lets the venue (and the agent's reconciler)
 * dedupe a retried swap so the same logical top-up is never executed twice.
 */
export interface SwapVenue {
  name(): string;
  quote(args: { fromUsdc: bigint }): Promise<{ toEurcUnits: bigint; rate: string }>;
  swap(args: {
    fromUsdcUnits: bigint;
    minEurcUnits: bigint;
    idempotencyKey: string;
  }): Promise<{ txHash: string }>;
}

/** Token decimals shared by USDC and EURC on Arc. */
const DECIMALS = 6;
const SCALE = 10n ** BigInt(DECIMALS);

/**
 * RED RUNG — MOCK ONLY. Deterministic ~1.08 USDC/EUR simulation for local dev and
 * tests. It does NOT touch any chain: `swap` returns a deterministic fake (but
 * structurally valid 0x-hex, 32-byte) tx hash derived from the idempotency key, so
 * reruns of the same logical swap reproduce the same hash. NEVER use against real funds.
 */
export class MockSwapVenue implements SwapVenue {
  /** Fixed quote: 1.08 USDC per 1 EUR, expressed in 6-decimal base units. */
  static readonly RATE_STR = '1.08';
  static readonly RATE_UNITS = 1_080_000n; // 1.08 * 10^6

  /** Number of times `swap` was invoked — lets tests assert no double-broadcast. */
  swapCalls = 0;
  lastSwapArgs: { fromUsdcUnits: bigint; minEurcUnits: bigint; idempotencyKey: string } | null = null;

  name(): string {
    return 'mock-swap-venue (RED: simulated, not a real swap)';
  }

  async quote(args: { fromUsdc: bigint }): Promise<{ toEurcUnits: bigint; rate: string }> {
    if (args.fromUsdc < 0n) {
      throw new Error('MockSwapVenue.quote: fromUsdc must be non-negative');
    }
    // EUR received = USDC spent / rate. Integer math at 6-decimal scale.
    const toEurcUnits = (args.fromUsdc * SCALE) / MockSwapVenue.RATE_UNITS;
    return { toEurcUnits, rate: MockSwapVenue.RATE_STR };
  }

  async swap(args: {
    fromUsdcUnits: bigint;
    minEurcUnits: bigint;
    idempotencyKey: string;
  }): Promise<{ txHash: string }> {
    if (args.fromUsdcUnits <= 0n) {
      throw new Error('MockSwapVenue.swap: fromUsdcUnits must be > 0');
    }
    const { toEurcUnits } = await this.quote({ fromUsdc: args.fromUsdcUnits });
    if (toEurcUnits < args.minEurcUnits) {
      // Slippage guard: simulated output below the caller's floor.
      throw new Error(
        `MockSwapVenue.swap: quote ${formatUnits(toEurcUnits)} EURC below minEurc ` +
          `${formatUnits(args.minEurcUnits)} EURC`,
      );
    }
    this.swapCalls += 1;
    this.lastSwapArgs = { ...args };
    // Deterministic, structurally-valid fake tx hash keyed by the idempotency key.
    const digest = createHash('sha256').update(args.idempotencyKey).digest('hex');
    return { txHash: `0x${digest}` };
  }
}

/**
 * AMBER RUNG — public on-chain route. The intended honest, permissionless path: a
 * public USDC<->EURC pool / router on Arc testnet, labeled plainly as a public
 * route (no enterprise guarantees, subject to public-pool liquidity and slippage).
 * Stub: every method throws 'public route not configured' until the router address
 * and pool wiring are supplied.
 */
export class PublicRouteVenue implements SwapVenue {
  constructor(_config: { routerAddress?: string; rpcUrl?: string } = {}) {
    // Router/pool config captured for the future real implementation; nothing wired yet.
  }

  name(): string {
    return 'public-route-venue (AMBER: public USDC<->EURC pool on Arc testnet, honestly labeled)';
  }

  async quote(_args: { fromUsdc: bigint }): Promise<{ toEurcUnits: bigint; rate: string }> {
    throw new Error('public route not configured');
  }

  async swap(_args: {
    fromUsdcUnits: bigint;
    minEurcUnits: bigint;
    idempotencyKey: string;
  }): Promise<{ txHash: string }> {
    throw new Error('public route not configured');
  }
}

/**
 * GREEN RUNG — enterprise StableFX desk. The production-grade path with firm pricing
 * and settlement guarantees, gated behind enterprise credentials. Human-blocked:
 * every method throws until a human provisions and wires the StableFX account.
 */
export class StableFxVenue implements SwapVenue {
  constructor(_config: { apiKey: string; accountId?: string }) {
    // Credentials captured for the future real implementation; nothing to do yet.
  }

  name(): string {
    return 'stablefx-venue (GREEN: enterprise-gated)';
  }

  async quote(_args: { fromUsdc: bigint }): Promise<{ toEurcUnits: bigint; rate: string }> {
    throw new Error('StableFX is enterprise-gated (human-blocked)');
  }

  async swap(_args: {
    fromUsdcUnits: bigint;
    minEurcUnits: bigint;
    idempotencyKey: string;
  }): Promise<{ txHash: string }> {
    throw new Error('StableFX is enterprise-gated (human-blocked)');
  }
}

export interface VenueEnv {
  /** Present -> select the enterprise StableFX desk (GREEN rung). */
  STABLEFX_API_KEY?: string;
  STABLEFX_ACCOUNT_ID?: string;
  /** Present -> select the public on-chain route (AMBER rung). */
  PUBLIC_ROUTE_ROUTER?: string;
  RPC_URL?: string;
}

/**
 * Select the highest available trust rung: StableFX (GREEN) > PublicRoute (AMBER) >
 * Mock (RED). Defaults to the Mock venue for local dev when no env is configured.
 *
 * The selected GREEN/AMBER venues are honest stubs — they throw on use until a human
 * wires them — so `makeVenue` always returns *a* venue, but only Mock is usable locally.
 */
export function makeVenue(env: VenueEnv = {}): SwapVenue {
  if (env.STABLEFX_API_KEY) {
    return new StableFxVenue({ apiKey: env.STABLEFX_API_KEY, accountId: env.STABLEFX_ACCOUNT_ID });
  }
  if (env.PUBLIC_ROUTE_ROUTER) {
    return new PublicRouteVenue({ routerAddress: env.PUBLIC_ROUTE_ROUTER, rpcUrl: env.RPC_URL });
  }
  return new MockSwapVenue();
}
