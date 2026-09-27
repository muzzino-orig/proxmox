import { NextRequest, NextResponse } from 'next/server';
import { validateCredentials, createSession } from '@/lib/auth';
import { db } from '@/src/db';
import { activityLogs } from '@/src/db/schema';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { email, password } = body;

    if (!email || !password) {
      return NextResponse.json(
        { error: 'Email e password sono obbligatorie' },
        { status: 400 }
      );
    }

    const sessionUser = await validateCredentials(email, password);

    if (!sessionUser) {
      return NextResponse.json(
        { error: 'Credenziali non valide. Verifica email e password.' },
        { status: 401 }
      );
    }

    await createSession(sessionUser);

    // Asynchronously log login event
    try {
      await db.insert(activityLogs).values({
        action: 'LOGIN',
        details: `Accesso autorizzato per ${sessionUser.email}`,
        triggeredBy: sessionUser.email,
      });
    } catch {
      // ignore db logging errors if table not ready
    }

    return NextResponse.json({
      success: true,
      user: {
        userId: sessionUser.userId,
        email: sessionUser.email,
        role: sessionUser.role,
      },
    });
  } catch (error: any) {
    console.error('[API LOGIN] Error:', error);
    return NextResponse.json(
      { error: 'Errore interno del server durante il login' },
      { status: 500 }
    );
  }
}
