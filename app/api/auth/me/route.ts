import { NextResponse } from 'next/server';
import { getSession, refreshSession } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();

  if (!session) {
    return NextResponse.json({ authenticated: false, user: null }, { status: 401 });
  }

  // Sliding Window Session (v5.12 Section 7C): refresh expiration on active interaction
  await refreshSession(session);

  return NextResponse.json({
    authenticated: true,
    user: session,
  });
}
