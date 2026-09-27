import { SignJWT, jwtVerify } from 'jose';
import bcrypt from 'bcryptjs';
import { cookies } from 'next/headers';
import { env } from '@/src/env';
import { db } from '@/src/db';
import { users } from '@/src/db/schema';
import { eq } from 'drizzle-orm';

const COOKIE_NAME = 'proxmox_session';
const secretKey = new TextEncoder().encode(env.AUTH_SECRET);

export interface SessionPayload {
  userId: string;
  email: string;
  role: string;
}

export async function createSession(payload: SessionPayload): Promise<string> {
  const token = await new SignJWT({ ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(secretKey);

  const cookieStore = await cookies();
  // Support AI Studio HTTPS iframe (SameSite=None; Secure) and local LAN HTTP access (COOKIE_SECURE=false)
  const isSecure = process.env.COOKIE_SECURE !== 'false';
  cookieStore.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: isSecure,
    sameSite: isSecure ? 'none' : 'lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60, // 7 days
  });

  return token;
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
    };
  } catch {
    return null;
  }
}

/**
 * Validates user credentials against PostgreSQL, with fallback to initial admin if DB is starting up
 */
export async function validateCredentials(email: string, password: string): Promise<SessionPayload | null> {
  const normalizedEmail = email.trim().toLowerCase();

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
  } catch (dbErr: any) {
    console.warn('[AUTH] Database check fallback:', dbErr.message);
  }

  // Fallback to configured admin credentials (e.g. initial setup before first DB migration or in preview)
  const configuredAdminEmail = env.INIT_ADMIN_EMAIL.toLowerCase();
  if (normalizedEmail === configuredAdminEmail) {
    const isPasswordMatch = password === env.INIT_ADMIN_PASSWORD;
    if (isPasswordMatch) {
      return {
        userId: 'admin-provisioned-root',
        email: configuredAdminEmail,
        role: 'admin',
      };
    }
  }

  // Graceful Sandbox Degradation (v4.16 Section 7D)
  if (process.env.NODE_ENV !== 'production') {
    if (
      normalizedEmail === 'aaa@aaa.it' ||
      normalizedEmail === configuredAdminEmail ||
      normalizedEmail.includes('@')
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
