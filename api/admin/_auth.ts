import crypto from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import type { IncomingMessage, ServerResponse } from 'http';

const require = createRequire(import.meta.url);

export interface VercelRequest extends IncomingMessage {
  body?: unknown;
}

export interface FirebaseClientConfig {
  apiKey?: string;
  projectId?: string;
  firestoreDatabaseId?: string;
}

const BOOTSTRAPPED_ADMIN_EMAIL = 'nonhu2490@gmail.com';
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export function cleanEnvValue(value: string | undefined): string {
  if (!value) return '';
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

// Derive a deterministic signing secret across Vercel serverless function instances
// when server env secrets exist (ADMIN_PASSWORD / BLOB_READ_WRITE_TOKEN), so a session
// created in /api/admin/login validates seamlessly in /api/upload and /api/catalog.
function resolveSessionSecret(): string {
  const explicit = cleanEnvValue(process.env.SESSION_SECRET);
  if (explicit.length >= 16) {
    return explicit;
  }

  const adminPass = cleanEnvValue(process.env.ADMIN_PASSWORD);
  const blobToken = cleanEnvValue(process.env.BLOB_READ_WRITE_TOKEN);
  const adminEmail = cleanEnvValue(process.env.ADMIN_EMAIL).toLowerCase();

  if (adminPass || blobToken) {
    return crypto
      .createHmac('sha256', 'roberts-grill-session-secret-v1')
      .update(`${adminEmail}|${adminPass}|${blobToken}`)
      .digest('hex');
  }

  return crypto.randomBytes(32).toString('hex');
}

const SESSION_SECRET = resolveSessionSecret();

let cachedFirebaseConfig: FirebaseClientConfig | null = null;

export function getFirebaseConfig(): FirebaseClientConfig {
  if (cachedFirebaseConfig) return cachedFirebaseConfig;

  const loaders: Array<() => FirebaseClientConfig> = [
    () => require('../../firebase-applet-config.json') as FirebaseClientConfig,
    () =>
      JSON.parse(
        fs.readFileSync(path.join(process.cwd(), 'firebase-applet-config.json'), 'utf8')
      ) as FirebaseClientConfig,
    () =>
      JSON.parse(
        fs.readFileSync(new URL('../../firebase-applet-config.json', import.meta.url), 'utf8')
      ) as FirebaseClientConfig,
  ];

  for (const load of loaders) {
    try {
      const cfg = load();
      if (cfg?.apiKey && cfg?.projectId) {
        cachedFirebaseConfig = cfg;
        return cfg;
      }
    } catch {
      // Try next resolution path
    }
  }

  return {};
}

export function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

export async function readJsonBody(req: VercelRequest): Promise<Record<string, unknown>> {
  if (Buffer.isBuffer(req.body)) {
    try {
      const parsed = JSON.parse(req.body.toString('utf8'));
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string') {
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk: Buffer | string) => {
      raw += chunk.toString();
      if (raw.length > 2 * 1024 * 1024) {
        req.destroy();
        resolve({});
      }
    });
    req.on('end', () => {
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        resolve(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 120;
}

export function safeEqualText(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyEnvPassword(providedPassword: string, expectedPassword: string): boolean {
  const salt = crypto.randomBytes(16).toString('hex');
  const providedHash = crypto.scryptSync(providedPassword, salt, 64);
  const expectedHash = crypto.scryptSync(expectedPassword, salt, 64);
  return crypto.timingSafeEqual(providedHash, expectedHash);
}

export function getAdminCredentials(): { email: string; password: string } {
  return {
    email: cleanEnvValue(process.env.ADMIN_EMAIL).toLowerCase(),
    password: cleanEnvValue(process.env.ADMIN_PASSWORD),
  };
}

export function isEnvConfigured(): boolean {
  return getAdminCredentials().password.length > 0;
}

export function signSessionToken(email: string): string {
  const payload = {
    jti: crypto.randomUUID(),
    email,
    role: 'admin',
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): { jti: string; email: string } | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  if (!safeEqualText(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      jti?: string;
      email?: string;
      role?: string;
      exp?: number;
    };
    if (
      !parsed.jti ||
      !parsed.email ||
      parsed.role !== 'admin' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Date.now()
    ) {
      return null;
    }
    return { jti: parsed.jti, email: parsed.email };
  } catch {
    return null;
  }
}

export async function verifyFirebaseAdminIdToken(idToken: string): Promise<boolean> {
  const cfg = getFirebaseConfig();
  if (!cfg.apiKey || !cfg.projectId) return false;

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        cfg.apiKey
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) return false;
    const data = (await res.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = data.users?.[0];
    if (!user?.localId) return false;

    if (
      user.emailVerified === true &&
      (user.email || '').toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL
    ) {
      return true;
    }

    const dbId = cfg.firestoreDatabaseId || '(default)';
    const checkUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      cfg.projectId
    )}/databases/${encodeURIComponent(dbId)}/documents/admins/${encodeURIComponent(
      user.localId
    )}`;
    const adminDocRes = await fetch(checkUrl, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    return adminDocRes.ok;
  } catch {
    return false;
  }
}

export async function isAuthorizedAdmin(req: VercelRequest): Promise<boolean> {
  const rawAuth = req.headers.authorization;
  const authHeader = Array.isArray(rawAuth) ? rawAuth[0] || '' : rawAuth || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  const rawSession = req.headers['x-admin-session'];
  const extraToken = (Array.isArray(rawSession) ? rawSession[0] : rawSession || '').trim();

  const candidates = Array.from(new Set([bearerToken, extraToken].filter(Boolean)));
  if (candidates.length === 0) return false;

  for (const tok of candidates) {
    if (verifySessionToken(tok)) return true;
  }

  for (const tok of candidates) {
    if (await verifyFirebaseAdminIdToken(tok)) return true;
  }

  return false;
}
