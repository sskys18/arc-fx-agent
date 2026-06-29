import { NextResponse } from 'next/server';
import { runCheck } from '@/lib/agent';

export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    const result = await runCheck();
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
