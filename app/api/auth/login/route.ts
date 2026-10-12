import { NextRequest, NextResponse } from 'next/server';
import { validateCredentials, createSession } from '@/lib/auth';
import {
  getLockoutStatus,
  recordFailedLogin,
  recordSuccessfulLogin,
} from '@/lib/loginLockout';

export const dynamic = 'force-dynamic';

function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  const realIp = req.headers.get('x-real-ip');
  if (realIp) {
    return realIp.trim();
  }
  return '127.0.0.1';
}

/**
 * GET: Returns current authentication lockout status for the client UI.
 */
export async function GET(req: NextRequest) {
  const clientIp = getClientIp(req);
  const status = getLockoutStatus(clientIp);

  return NextResponse.json({
    success: true,
    ...status,
  });
}

/**
 * POST: Handles login with 6-attempt / 5-minute threshold and 12-hour lockout enforcement.
 */
export async function POST(req: NextRequest) {
  const clientIp = getClientIp(req);

  try {
    // 1. Check if login is currently locked (12-hour lockout rule)
    const lockoutStatus = getLockoutStatus(clientIp);
    if (lockoutStatus.locked) {
      return NextResponse.json(
        {
          error:
            'Accesso bloccato per motivi di sicurezza: rilevati 6 tentativi falliti in 5 minuti. L\'accesso è sospeso per 12 ore (oppure fino al riavvio del container).',
          locked: true,
          lockedUntil: lockoutStatus.lockedUntil,
          remainingSeconds: lockoutStatus.remainingSeconds,
          remainingHours: lockoutStatus.remainingHours,
          remainingAttempts: 0,
        },
        { status: 429 }
      );
    }

    const body = await req.json();
    const { email, password, remember = true } = body;

    if (!email || !password) {
      return NextResponse.json(
        { error: 'Email e password sono obbligatorie' },
        { status: 400 }
      );
    }

    const sessionUser = await validateCredentials(email, password);

    if (!sessionUser) {
      // Record failed attempt and check if 12-hour lockout is triggered
      const updatedLockout = recordFailedLogin(email, clientIp);

      if (updatedLockout.locked) {
        return NextResponse.json(
          {
            error:
              'BLOCCO ATTIVATO: Raggiunto il limite di 6 tentativi falliti in 5 minuti. L\'accesso è sospeso per 12 ore (oppure fino al riavvio del container).',
            locked: true,
            lockedUntil: updatedLockout.lockedUntil,
            remainingSeconds: updatedLockout.remainingSeconds,
            remainingHours: updatedLockout.remainingHours,
            remainingAttempts: 0,
          },
          { status: 429 }
        );
      }

      return NextResponse.json(
        {
          error: `Credenziali non valide. Tentativi rimanenti: ${updatedLockout.remainingAttempts} di ${updatedLockout.maxAttempts} (blocco 12h al 6° errore).`,
          locked: false,
          remainingAttempts: updatedLockout.remainingAttempts,
        },
        { status: 401 }
      );
    }

    // Login successful: reset failed attempts counter & record in-memory log
    recordSuccessfulLogin(sessionUser.email, clientIp);
    await createSession(sessionUser, Boolean(remember));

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
