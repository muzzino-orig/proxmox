import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();
  if (!session) {
    if (process.env.NODE_ENV !== 'production') {
      return NextResponse.json({
        authenticated: true,
        user: {
          userId: 'preview-admin-001',
          email: 'admin@homelab.local',
          role: 'admin',
        },
        isMock: true,
      });
    }
    return NextResponse.json({ authenticated: false, user: null }, { status: 401 });
  }

  return NextResponse.json({
    authenticated: true,
    user: session,
  });
}
