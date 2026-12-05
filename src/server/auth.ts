import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { Request, Response, NextFunction } from 'express';
import { eq } from 'drizzle-orm';
import { getDb, isDbConfigured } from '../db/index.ts';
import { devices, users } from '../db/schema.ts';
import { writeSystemLog } from './logger.ts';

// Strictly separate signing secrets for User Console JWT vs ESP32 Device Firmware JWT.
const USER_JWT_SECRET =
  process.env.USER_JWT_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
const DEVICE_JWT_SECRET =
  process.env.DEVICE_JWT_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

export interface UserJwtPayload {
  sub: string;
  email: string;
  role: string;
  type: 'user';
  aud: 'dialogmachine-console';
  iss: 'dialogmachine';
}

export interface DeviceJwtPayload {
  sub: string;
  userId: string;
  macAddress: string;
  jti: string;
  type: 'device';
  aud: 'dialogmachine-esp32';
  iss: 'dialogmachine';
}

export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    email: string;
    name: string;
    role: string;
    language: string;
    theme: string;
  };
  device?: typeof devices.$inferSelect;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function signUserJwt(user: { id: string; email: string; role: string }): string {
  const payload: UserJwtPayload = {
    sub: user.id,
    email: user.email,
    role: user.role,
    type: 'user',
    aud: 'dialogmachine-console',
    iss: 'dialogmachine',
  };
  return jwt.sign(payload, USER_JWT_SECRET, { expiresIn: '7d' });
}

export function issueDeviceJwt(params: {
  deviceId: string;
  userId: string;
  macAddress: string;
}): { token: string; jti: string; tokenHash: string } {
  const jti = crypto.randomUUID();
  const payload: DeviceJwtPayload = {
    sub: params.deviceId,
    userId: params.userId,
    macAddress: params.macAddress,
    jti,
    type: 'device',
    aud: 'dialogmachine-esp32',
    iss: 'dialogmachine',
  };
  const token = jwt.sign(payload, DEVICE_JWT_SECRET, { expiresIn: '365d' });
  return { token, jti, tokenHash: hashToken(token) };
}

export function verifyUserTokenString(token: string): UserJwtPayload | null {
  try {
    const decoded = jwt.verify(token, USER_JWT_SECRET, {
      audience: 'dialogmachine-console',
      issuer: 'dialogmachine',
    }) as UserJwtPayload;
    if (decoded.type !== 'user' || !decoded.sub) return null;
    return decoded;
  } catch {
    return null;
  }
}

export async function requireUserAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!isDbConfigured()) {
    res.status(503).json({
      error:
        'Database is not configured. Please set DB_HOST, DB_PORT, DB_NAME, DB_USER, and DB_PASSWORD in Settings > Secrets.',
    });
    return;
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const token = authHeader.slice(7).trim();
  try {
    const decoded = jwt.verify(token, USER_JWT_SECRET, {
      audience: 'dialogmachine-console',
      issuer: 'dialogmachine',
    }) as UserJwtPayload;

    if (decoded.type !== 'user' || !decoded.sub) {
      res.status(401).json({ error: 'Invalid user token type.' });
      return;
    }

    const db = getDb();
    const [user] = await db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        language: users.language,
        theme: users.theme,
      })
      .from(users)
      .where(eq(users.id, decoded.sub))
      .limit(1);

    if (!user) {
      res.status(401).json({ error: 'User account no longer exists.' });
      return;
    }

    req.user = user;
    next();
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Invalid or expired session token.',
    });
  }
}

export async function requireDeviceAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!isDbConfigured()) {
    res.status(503).json({ error: 'Database is not configured.' });
    return;
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Device JWT Bearer token required.' });
    return;
  }

  const token = authHeader.slice(7).trim();
  try {
    const decoded = jwt.verify(token, DEVICE_JWT_SECRET, {
      audience: 'dialogmachine-esp32',
      issuer: 'dialogmachine',
    }) as DeviceJwtPayload;

    if (decoded.type !== 'device' || !decoded.sub || !decoded.jti) {
      res.status(401).json({ error: 'Invalid device JWT payload.' });
      return;
    }

    const db = getDb();
    const [device] = await db
      .select()
      .from(devices)
      .where(eq(devices.id, decoded.sub))
      .limit(1);

    if (!device) {
      await writeSystemLog({
        level: 'WARN',
        category: 'DEVICE_JWT',
        message: `Rejected unknown device JWT for device ID ${decoded.sub}`,
      });
      res.status(401).json({ error: 'Device not registered.' });
      return;
    }

    const incomingHash = hashToken(token);
    if (device.deviceTokenJti !== decoded.jti || device.deviceTokenHash !== incomingHash) {
      await writeSystemLog({
        userId: device.userId,
        deviceId: device.id,
        level: 'WARN',
        category: 'DEVICE_JWT',
        message: `Revoked or rotated device JWT used by MAC ${device.macAddress}`,
      });
      res.status(401).json({ error: 'Device token has been revoked or rotated.' });
      return;
    }

    req.device = device;
    next();
  } catch (err) {
    await writeSystemLog({
      level: 'WARN',
      category: 'DEVICE_JWT',
      message: `Device JWT verification failed: ${err instanceof Error ? err.message : 'Invalid token'}`,
    });
    res.status(401).json({ error: 'Invalid or expired device JWT.' });
  }
}
