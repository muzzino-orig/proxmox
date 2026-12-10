import { NextResponse } from 'next/server';
import { getSession, refreshSession } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();

  if (!session) {
    return NextResponse.json({ authenticated: false, user: null }, { status: 401 });
  }

  // Sliding window session: refresh the expiration on every active interaction.
  await refreshSession(session);

  return NextResponse.json({
    authenticated: true,
    user: session,
  });
}
