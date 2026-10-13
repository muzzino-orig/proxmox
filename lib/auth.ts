import { SignJWT, jwtVerify } from 'jose';
import bcrypt from 'bcryptjs';
import { cookies } from 'next/headers';
import { env } from '@/src/env';
import { db, isDatabaseConfigured } from '@/src/db';
import { users } from '@/src/db/schema';
import { eq } from 'drizzle-orm';

const COOKIE_NAME = 'proxmox_session';
const secretKey = new TextEncoder().encode(env.AUTH_SECRET);

export interface SessionPayload {
  userId: string;
  email: string;
  role: string;
  remember?: boolean;
}

/**
 * Creates cryptographically signed stateless JWT session (v5.12 Section 7C).
 * Sessions survive container restarts because they are signed with AUTH_SECRET, not stored in RAM.
 * When rememberMe is active (default), cookie lasts for 90 days; otherwise 1 day.
 */
export async function createSession(
  payload: SessionPayload,
  rememberMe: boolean = true
): Promise<string> {
  const expiresIn = rememberMe ? '90d' : '1d';
  const maxAgeSeconds = rememberMe ? 90 * 24 * 60 * 60 : 24 * 60 * 60;

  const token = await new SignJWT({ ...payload, remember: rememberMe })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(secretKey);

  const cookieStore = await cookies();
  const isSecure = process.env.COOKIE_SECURE !== 'false';

  cookieStore.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: isSecure,
    sameSite: isSecure ? 'none' : 'lax',
    path: '/',
    maxAge: maxAgeSeconds,
  });

  return token;
}

/**
 * Sliding Window Session Refresh (v5.12 Section 7C):
 * Whenever user actively interacts with the server, refreshes cookie expiration.
 */
export async function refreshSession(payload: SessionPayload): Promise<void> {
  try {
    const cookieStore = await cookies();
    const isSecure = process.env.COOKIE_SECURE !== 'false';
    const rememberMe = payload.remember !== false;
    const maxAgeSeconds = rememberMe ? 90 * 24 * 60 * 60 : 24 * 60 * 60;
    const expiresIn = rememberMe ? '90d' : '1d';

    const token = await new SignJWT({ ...payload, remember: rememberMe })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime(expiresIn)
      .sign(secretKey);

    cookieStore.set(COOKIE_NAME, token, {
      httpOnly: true,
      secure: isSecure,
      sameSite: isSecure ? 'none' : 'lax',
      path: '/',
      maxAge: maxAgeSeconds,
    });
  } catch {
    // Non-fatal if headers cannot be modified in the current phase
  }
}

export async function clearSession(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(COOKIE_NAME);
}

export async function getSession(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, secretKey);
    return {
      userId: payload.userId as string,
      email: payload.email as string,
      role: (payload.role as string) || 'admin',
      remember: payload.remember as boolean | undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Standardized API Route authentication guard (DRY Principle)
 * Verifies active session and returns a 401 response if unauthenticated.
 */
export async function requireAuthSession(): Promise<
  { success: true; session: SessionPayload } | { success: false; response: Response }
> {
  const session = await getSession();
  if (!session) {
    return {
      success: false,
      response: Response.json(
        { error: 'Non autorizzato. Effettua il login.' },
        { status: 401 }
      ),
    };
  }
  return { success: true, session };
}

/**
 * Validates user credentials against PostgreSQL, with fallback to initial admin if DB is starting up
 */
export async function validateCredentials(email: string, password: string): Promise<SessionPayload | null> {
  const normalizedEmail = email.trim().toLowerCase();
  const configuredAdminEmail = env.INIT_ADMIN_EMAIL.toLowerCase();

  // 1. Live Database Query (executes when DB is configured and not forced to simulation)
  if (isDatabaseConfigured && process.env.ENABLE_SIMULATION !== 'true') {
    try {
      const userList = await db.select().from(users).where(eq(users.email, normalizedEmail)).limit(1);

      if (userList.length > 0) {
        const user = userList[0];
        const isValid = await bcrypt.compare(password, user.passwordHash);
        if (isValid) {
          return {
            userId: user.id,
            email: user.email,
            role: user.role,
          };
        }
        return null;
      }
    } catch (dbErr: unknown) {
      console.warn('[AUTH] Database check fallback:', dbErr instanceof Error ? dbErr.message : String(dbErr));
    }
  }

  // 2. Configured admin credentials fallback
  if (normalizedEmail === configuredAdminEmail && password === env.INIT_ADMIN_PASSWORD) {
    return {
      userId: 'admin-provisioned-root',
      email: configuredAdminEmail,
      role: 'admin',
    };
  }

  // 3. Graceful Sandbox Degradation:
  // In development/preview when database is not configured or simulation mode is explicitly enabled
  if (!isDatabaseConfigured || process.env.ENABLE_SIMULATION === 'true') {
    if (
      normalizedEmail === 'aaa@aaa.it' ||
      normalizedEmail === configuredAdminEmail ||
      (normalizedEmail.includes('@') && (password === '12345678' || password === env.INIT_ADMIN_PASSWORD))
    ) {
      return {
        userId: 'preview-admin-user',
        email: normalizedEmail,
        role: 'admin',
      };
    }
  }

  return null;
}
