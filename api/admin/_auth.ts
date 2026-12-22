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

export interface AdminAuthResult {
  authorized: boolean;
  reason?: 'MISSING_TOKEN' | 'INVALID_TOKEN' | 'NOT_ADMIN_EMAIL';
  email?: string;
}

const ALLOWED_ADMIN_EMAILS = new Set([
  'nonhu2490@gmail.com',
  'admin@x.com',
]);
const FALLBACK_FIREBASE_PROJECT_ID = 'intrepid-artwork-k7jcg';
const FALLBACK_FIRESTORE_DB_ID =
  'ai-studio-robertsgrillpwa-bcdc9b6a-b302-4726-ae0c-7e4af910368f';
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: Record<string, string> | null = null;
let cachedCertsExpiresAt = 0;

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

export function resolveBlobToken(): string {
  const raw = cleanEnvValue(process.env.BLOB_READ_WRITE_TOKEN);
  if (!raw) return '';
  const match = raw.match(/vercel_blob_rw_[A-Za-z0-9_]+/);
  if (match) return match[0];
  return raw.replace(/^BLOB_READ_WRITE_TOKEN=/i, '').replace(/^Bearer\s+/i, '').trim();
}

export function hasBlobAuth(): boolean {
  if (resolveBlobToken()) return true;
  return Boolean(
    cleanEnvValue(process.env.VERCEL_OIDC_TOKEN) &&
      cleanEnvValue(process.env.BLOB_STORE_ID)
  );
}

export function getBlobTokenOption(): { token?: string } {
  const token = resolveBlobToken();
  return token ? { token } : {};
}

export function sanitizeBlobError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  return raw
    .replace(/vercel_blob_rw_[A-Za-z0-9_]+/g, '[token]')
    .slice(0, 180);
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
      if (cfg?.projectId) {
        cachedFirebaseConfig = cfg;
        return cfg;
      }
    } catch {
      // Try next resolution path
    }
  }

  return {
    projectId: FALLBACK_FIREBASE_PROJECT_ID,
    firestoreDatabaseId: FALLBACK_FIRESTORE_DB_ID,
  };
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
      if (raw.length > 4.5 * 1024 * 1024) {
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

async function getGoogleFirebaseCerts(forceRefresh = false): Promise<Record<string, string>> {
  if (!forceRefresh && cachedCerts && Date.now() < cachedCertsExpiresAt) {
    return cachedCerts;
  }
  const res = await fetch(FIREBASE_CERTS_URL);
  if (!res.ok) {
    throw new Error('Failed to fetch Firebase public certificates');
  }
  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;
  cachedCerts = certs;
  cachedCertsExpiresAt = Date.now() + maxAgeSec * 1000;
  return certs;
}

interface VerifiedFirebaseClaims {
  uid: string;
  email: string;
  emailVerified: boolean;
  signInProvider: string;
}

async function verifyFirebaseJwtCryptographic(
  idToken: string,
  projectId: string
): Promise<VerifiedFirebaseClaims | null> {
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;

  try {
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return null;

    let certs = await getGoogleFirebaseCerts(false);
    let cert = certs[header.kid];
    if (!cert) {
      certs = await getGoogleFirebaseCerts(true);
      cert = certs[header.kid];
    }
    if (!cert) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const isValidSig = verifier.verify(cert, Buffer.from(sigB64, 'base64url'));
    if (!isValidSig) return null;

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      email_verified?: boolean;
      firebase?: { sign_in_provider?: string };
    };

    const nowSec = Math.floor(Date.now() / 1000);
    if (
      payload.aud !== projectId ||
      payload.iss !== `https://securetoken.google.com/${projectId}` ||
      !payload.sub ||
      payload.sub.length > 128 ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec ||
      typeof payload.iat !== 'number' ||
      payload.iat > nowSec + 300
    ) {
      return null;
    }

    return {
      uid: payload.sub,
      email: (payload.email || '').toLowerCase(),
      emailVerified: Boolean(payload.email_verified),
      signInProvider: payload.firebase?.sign_in_provider || '',
    };
  } catch {
    return null;
  }
}

async function verifyFirebaseViaIdentityToolkit(
  idToken: string,
  apiKey: string
): Promise<VerifiedFirebaseClaims | null> {
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        apiKey
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        emailVerified?: boolean;
        providerUserInfo?: Array<{ providerId?: string }>;
      }>;
    };
    const user = data.users?.[0];
    if (!user?.localId) return null;
    return {
      uid: user.localId,
      email: (user.email || '').toLowerCase(),
      emailVerified: Boolean(user.emailVerified),
      signInProvider: user.providerUserInfo?.[0]?.providerId || '',
    };
  } catch {
    return null;
  }
}

export async function inspectAdminAuthorization(
  req: VercelRequest
): Promise<AdminAuthResult> {
  const rawAuth = req.headers.authorization;
  const authHeader = Array.isArray(rawAuth) ? rawAuth[0] || '' : rawAuth || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  const rawSession = req.headers['x-admin-session'];
  const extraToken = (Array.isArray(rawSession) ? rawSession[0] : rawSession || '').trim();

  const candidates = Array.from(new Set([bearerToken, extraToken].filter(Boolean)));
  if (candidates.length === 0) {
    return { authorized: false, reason: 'MISSING_TOKEN' };
  }

  for (const tok of candidates) {
    const session = verifySessionToken(tok);
    if (session) {
      return { authorized: true, email: session.email };
    }
  }

  const cfg = getFirebaseConfig();
  const projectId = cfg.projectId || FALLBACK_FIREBASE_PROJECT_ID;
  const dbId = cfg.firestoreDatabaseId || FALLBACK_FIRESTORE_DB_ID;

  let rejectedEmail: string | undefined;

  for (const tok of candidates) {
    let claims = await verifyFirebaseJwtCryptographic(tok, projectId);
    if (!claims && cfg.apiKey) {
      claims = await verifyFirebaseViaIdentityToolkit(tok, cfg.apiKey);
    }
    if (!claims) continue;

    if (
      ALLOWED_ADMIN_EMAILS.has(claims.email) &&
      (claims.emailVerified || claims.signInProvider === 'password')
    ) {
      return { authorized: true, email: claims.email };
    }

    try {
      const checkUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        projectId
      )}/databases/${encodeURIComponent(dbId)}/documents/admins/${encodeURIComponent(
        claims.uid
      )}`;
      const adminDocRes = await fetch(checkUrl, {
        headers: { Authorization: `Bearer ${tok}` },
      });
      if (adminDocRes.ok) {
        return { authorized: true, email: claims.email };
      }
    } catch {
      // fall through
    }

    if (claims.email) {
      rejectedEmail = claims.email;
    }
  }

  if (rejectedEmail) {
    return {
      authorized: false,
      reason: 'NOT_ADMIN_EMAIL',
      email: rejectedEmail,
    };
  }

  return { authorized: false, reason: 'INVALID_TOKEN' };
}

export async function isAuthorizedAdmin(req: VercelRequest): Promise<boolean> {
  const result = await inspectAdminAuthorization(req);
  return result.authorized;
}
