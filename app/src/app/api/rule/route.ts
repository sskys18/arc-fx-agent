import { NextResponse } from 'next/server';
import { getRule, setRule } from '@/lib/agent';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({ rule: getRule() });
}

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'invalid JSON body' }, { status: 400 });
  }

  try {
    const rule = setRule({
      threshold: body.threshold == null ? undefined : String(body.threshold),
      topUpTo: body.topUpTo == null ? undefined : String(body.topUpTo),
    });
    return NextResponse.json({ rule });
  } catch (err) {
    // makeFxRule / parseUnits throw on invalid amounts -> 400.
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    );
  }
}
