import 'dotenv/config';
import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import { Readable } from 'stream';
import type { ReadableStream as NodeReadableStream } from 'stream/web';
import { fileURLToPath } from 'url';
import { get, put } from '@vercel/blob';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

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

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

interface StoredCredential {
  email: string;
  salt: string;
  hashHex: string;
}

// One-time claimed credential held in server memory when env vars are not set.
// Any configured process.env.ADMIN_PASSWORD always takes precedence.
let claimedCredential: StoredCredential | null = null;
const revokedTokenIds = new Set<string>();

// Simple sliding-window rate limiter per IP for auth endpoints
const authAttempts = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = authAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    authAttempts.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 15) {
    return false;
  }
  entry.count += 1;
  return true;
}

function hashPasswordScrypt(password: string, salt: string): Buffer {
  return crypto.scryptSync(password, salt, 64);
}

function safeEqualText(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function cleanEnvValue(value: string | undefined): string {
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

function resolveBlobToken(): string {
  const raw = cleanEnvValue(process.env.BLOB_READ_WRITE_TOKEN);
  if (!raw) return '';
  const match = raw.match(/vercel_blob_rw_[A-Za-z0-9_]+/);
  if (match) return match[0];
  return raw.replace(/^BLOB_READ_WRITE_TOKEN=/i, '').replace(/^Bearer\s+/i, '').trim();
}

function sanitizeBlobError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  return raw
    .replace(/vercel_blob_rw_[A-Za-z0-9_]+/g, '[token]')
    .slice(0, 180);
}

function isEnvConfigured(): boolean {
  return cleanEnvValue(process.env.ADMIN_PASSWORD).length > 0;
}

function getAuthStatus(): { configured: boolean; source: 'env' | 'claimed' | 'none' } {
  if (isEnvConfigured()) {
    return { configured: true, source: 'env' };
  }
  if (claimedCredential) {
    return { configured: true, source: 'claimed' };
  }
  return { configured: false, source: 'none' };
}

function signSessionToken(email: string): string {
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

function verifySessionToken(token: string): { jti: string; email: string } | null {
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
      exp?: number;
      role?: string;
    };
    if (
      !parsed.jti ||
      !parsed.email ||
      parsed.role !== 'admin' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Date.now() ||
      revokedTokenIds.has(parsed.jti)
    ) {
      return null;
    }
    return { jti: parsed.jti, email: parsed.email };
  } catch {
    return null;
  }
}

function requireAdminToken(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sessão administrativa necessária.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const verified = verifySessionToken(token);
  if (!verified) {
    res.status(401).json({ error: 'Sessão expirada ou inválida.' });
    return;
  }
  (req as Request & { adminSession?: { jti: string; email: string } }).adminSession = verified;
  next();
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 120;
}

async function isAuthorizedUploadOrCatalog(req: Request): Promise<boolean> {
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const rawSession = req.headers['x-admin-session'];
  const extraToken = (Array.isArray(rawSession) ? rawSession[0] : rawSession || '').trim();
  const candidates = Array.from(new Set([bearerToken, extraToken].filter(Boolean)));
  if (candidates.length === 0) return false;

  for (const tok of candidates) {
    if (verifySessionToken(tok)) return true;
  }

  let cfg: { apiKey?: string; projectId?: string; firestoreDatabaseId?: string } = {};
  try {
    cfg = require('./firebase-applet-config.json') as typeof cfg;
  } catch {
    try {
      cfg = JSON.parse(
        fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8')
      ) as typeof cfg;
    } catch {
      cfg = {};
    }
  }
  if (!cfg.apiKey || !cfg.projectId) return false;

  for (const idToken of candidates) {
    try {
      const lookup = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(cfg.apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        }
      );
      if (!lookup.ok) continue;
      const data = (await lookup.json()) as {
        users?: Array<{
          localId?: string;
          email?: string;
          emailVerified?: boolean;
          providerUserInfo?: Array<{ providerId?: string }>;
        }>;
      };
      const user = data.users?.[0];
      if (!user?.localId) continue;
      const userEmail = (user.email || '').toLowerCase();
      if (
        (userEmail === 'nonhu2490@gmail.com' || userEmail === 'admin@x.com') &&
        (user.emailVerified === true ||
          user.providerUserInfo?.[0]?.providerId === 'password')
      ) {
        return true;
      }
      const dbId = cfg.firestoreDatabaseId || '(default)';
      const adminDocRes = await fetch(
        `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
          cfg.projectId
        )}/databases/${encodeURIComponent(dbId)}/documents/admins/${encodeURIComponent(
          user.localId
        )}`,
        { headers: { Authorization: `Bearer ${idToken}` } }
      );
      if (adminDocRes.ok) return true;
    } catch {
      // continue checking other candidates
    }
  }
  return false;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4.5mb' }));

  app.get('/api/admin/status', (_req: Request, res: Response) => {
    res.json(getAuthStatus());
  });

  // One-time bootstrap claim when no env password is configured
  app.post('/api/admin/setup', (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip)) {
      res.status(429).json({ error: 'Muitas tentativas. Aguarde um minuto.' });
      return;
    }

    if (isEnvConfigured() || claimedCredential) {
      res.status(409).json({ error: 'O acesso administrativo já foi configurado.' });
      return;
    }

    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Informe um e-mail válido.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'A senha deve ter pelo menos 6 caracteres.' });
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const hashHex = hashPasswordScrypt(password, salt).toString('hex');
    claimedCredential = { email, salt, hashHex };

    const token = signSessionToken(email);
    res.status(201).json({ token, email, source: 'claimed' });
  });

  app.post('/api/admin/login', (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip)) {
      res.status(429).json({ error: 'Muitas tentativas. Aguarde um minuto.' });
      return;
    }

    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!isValidEmail(email) || !password || password.length > 128) {
      res.status(400).json({ error: 'E-mail e senha são obrigatórios.' });
      return;
    }

    const status = getAuthStatus();
    if (!status.configured) {
      res.status(409).json({
        code: 'SETUP_REQUIRED',
        error: 'Defina primeiro o e-mail e a senha de administrador.',
      });
      return;
    }

    let valid = false;

    if (isEnvConfigured()) {
      const envPassword = cleanEnvValue(process.env.ADMIN_PASSWORD);
      const envEmail = cleanEnvValue(process.env.ADMIN_EMAIL).toLowerCase();
      const emailOk = !envEmail || safeEqualText(email, envEmail);
      const salt = crypto.randomBytes(16).toString('hex');
      const expected = hashPasswordScrypt(envPassword, salt);
      const provided = hashPasswordScrypt(password, salt);
      valid = emailOk && crypto.timingSafeEqual(expected, provided);
    } else if (claimedCredential) {
      const emailOk = safeEqualText(email, claimedCredential.email);
      const expected = Buffer.from(claimedCredential.hashHex, 'hex');
      const provided = hashPasswordScrypt(password, claimedCredential.salt);
      valid =
        emailOk &&
        expected.length === provided.length &&
        crypto.timingSafeEqual(expected, provided);
    }

    if (!valid) {
      res.status(401).json({ error: 'E-mail ou senha incorretos.' });
      return;
    }

    const token = signSessionToken(email);
    res.json({ token, email, source: status.source });
  });

  app.get('/api/admin/me', requireAdminToken, (req: Request, res: Response) => {
    const session = (req as Request & { adminSession?: { jti: string; email: string } }).adminSession;
    res.json({ email: session?.email, role: 'admin' });
  });

  app.post('/api/admin/logout', requireAdminToken, (req: Request, res: Response) => {
    const session = (req as Request & { adminSession?: { jti: string; email: string } }).adminSession;
    if (session?.jti) {
      revokedTokenIds.add(session.jti);
    }
    res.json({ ok: true });
  });

  app.post(
    '/api/upload',
    express.raw({ type: 'image/*', limit: '4.5mb' }),
    async (req: Request, res: Response) => {
      const authorized = await isAuthorizedUploadOrCatalog(req);
      if (!authorized) {
        res.status(401).json({
          error: 'Faça login novamente no painel administrativo para enviar fotos.',
        });
        return;
      }

      const blobToken = resolveBlobToken();
      if (!blobToken) {
        res.status(503).json({
          code: 'BLOB_NOT_CONFIGURED',
          error: 'BLOB_READ_WRITE_TOKEN não está configurado neste servidor.',
        });
        return;
      }

      let buffer: Buffer | null = Buffer.isBuffer(req.body) ? req.body : null;
      let folderInput = '';
      if (!buffer && req.body && typeof req.body === 'object') {
        const bodyObj = req.body as { imageBase64?: unknown; folder?: unknown };
        if (typeof bodyObj.imageBase64 === 'string') {
          const rawB64 = bodyObj.imageBase64.trim();
          const cleaned = rawB64.includes(',') ? rawB64.slice(rawB64.indexOf(',') + 1) : rawB64;
          if (cleaned) {
            const decoded = Buffer.from(cleaned, 'base64');
            if (decoded.length <= 4 * 1024 * 1024) {
              buffer = decoded;
            }
          }
        }
        if (typeof bodyObj.folder === 'string') {
          folderInput = bodyObj.folder.trim().toLowerCase();
        }
      }

      if (!buffer || buffer.length < 12) {
        res.status(400).json({ error: 'Imagem vazia ou inválida.' });
        return;
      }

      let detectedMime: string | null = null;
      let ext = 'jpg';
      if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
        detectedMime = 'image/jpeg';
        ext = 'jpg';
      } else if (
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47
      ) {
        detectedMime = 'image/png';
        ext = 'png';
      } else if (
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
      ) {
        detectedMime = 'image/webp';
        ext = 'webp';
      } else if (
        buffer.subarray(0, 6).toString('ascii') === 'GIF87a' ||
        buffer.subarray(0, 6).toString('ascii') === 'GIF89a'
      ) {
        detectedMime = 'image/gif';
        ext = 'gif';
      }

      if (!detectedMime) {
        res.status(400).json({ error: 'Envie uma imagem JPG, PNG, WebP ou GIF válida.' });
        return;
      }

      const rawFolder = folderInput || String(req.headers['x-upload-folder'] || 'products').toLowerCase();
      const folder = rawFolder === 'branding' ? 'branding' : 'products';
      const pathname = `roberts-grill/${folder}/${Date.now()}-${crypto
        .randomBytes(6)
        .toString('hex')}.${ext}`;

      try {
        const blob = await put(pathname, buffer, {
          access: 'public',
          contentType: detectedMime,
          addRandomSuffix: true,
          token: blobToken,
        });
        res.json({ url: blob.url, provider: 'vercel-blob' });
      } catch {
        try {
          const privateBlob = await put(pathname, buffer, {
            access: 'private',
            contentType: detectedMime,
            addRandomSuffix: true,
            token: blobToken,
          });
          res.json({
            url: `/api/media?p=${encodeURIComponent(privateBlob.pathname)}`,
            provider: 'vercel-blob-private',
          });
          return;
        } catch {
          res.status(500).json({ code: 'BLOB_UPLOAD_FAILED', error: 'Falha ao salvar imagem no Vercel Blob.' });
        }
      }
    }
  );

  app.get('/api/media', async (req: Request, res: Response) => {
    const blobToken = resolveBlobToken();
    const pathname = typeof req.query.p === 'string' ? req.query.p.trim() : '';
    if (
      !blobToken ||
      !pathname ||
      pathname.includes('..') ||
      !/^roberts-grill\/(products|branding)\/[a-zA-Z0-9._-]+$/.test(pathname)
    ) {
      res.status(404).end();
      return;
    }
    try {
      let result = null;
      try {
        result = await get(pathname, { access: 'private', token: blobToken });
      } catch (err) {
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (msg.includes('public')) {
          result = await get(pathname, { access: 'public', token: blobToken });
        } else {
          throw err;
        }
      }
      if (!result || result.statusCode !== 200 || !result.stream) {
        res.status(404).end();
        return;
      }
      res.setHeader('Content-Type', result.blob.contentType || 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      Readable.fromWeb(result.stream as unknown as NodeReadableStream).pipe(res);
    } catch {
      res.status(404).end();
    }
  });

  app.get('/api/catalog', async (_req: Request, res: Response) => {
    const blobToken = resolveBlobToken();
    if (!blobToken) {
      res.json({ exists: false });
      return;
    }
    try {
      let result = null;
      for (const access of ['public', 'private'] as const) {
        try {
          const candidate = await get('roberts-grill/catalog-v1.json', {
            access,
            useCache: false,
            token: blobToken,
          });
          if (candidate && candidate.statusCode === 200 && candidate.stream) {
            result = candidate;
            break;
          }
        } catch {
          // Try next access level
        }
      }
      if (!result || result.statusCode !== 200 || !result.stream) {
        res.json({ exists: false });
        return;
      }
      const parsed = (await new globalThis.Response(result.stream).json()) as Record<string, unknown>;
      if (!parsed || !parsed.settings || !Array.isArray(parsed.menuItems)) {
        res.json({ exists: false });
        return;
      }
      res.json({ exists: true, ...parsed });
    } catch {
      res.json({ exists: false });
    }
  });

  app.post('/api/catalog', async (req: Request, res: Response) => {
    const authorized = await isAuthorizedUploadOrCatalog(req);
    if (!authorized) {
      res.status(401).json({
        error: 'Faça login novamente no painel administrativo para salvar o cardápio.',
      });
      return;
    }
    const blobToken = resolveBlobToken();
    if (!blobToken) {
      res.status(503).json({
        code: 'BLOB_NOT_CONFIGURED',
        error: 'BLOB_READ_WRITE_TOKEN não está configurado neste servidor.',
      });
      return;
    }
    const body = req.body as Record<string, unknown>;
    if (!body?.settings || !Array.isArray(body.menuItems) || !Array.isArray(body.categories)) {
      res.status(400).json({ error: 'Dados de catálogo inválidos.' });
      return;
    }
    const payload = {
      settings: body.settings,
      categories: body.categories.slice(0, 80),
      menuItems: body.menuItems.slice(0, 250),
      neighborhoods: Array.isArray(body.neighborhoods) ? body.neighborhoods.slice(0, 200) : [],
      updatedAtMs: Date.now(),
    };
    const jsonStr = JSON.stringify(payload);
    try {
      await put('roberts-grill/catalog-v1.json', jsonStr, {
        access: 'public',
        contentType: 'application/json',
        addRandomSuffix: false,
        allowOverwrite: true,
        cacheControlMaxAge: 0,
        token: blobToken,
      });
      res.json({ ok: true, stored: true, updatedAtMs: payload.updatedAtMs });
    } catch (publicErr) {
      try {
        await put('roberts-grill/catalog-v1.json', jsonStr, {
          access: 'private',
          contentType: 'application/json',
          addRandomSuffix: false,
          allowOverwrite: true,
          cacheControlMaxAge: 0,
          token: blobToken,
        });
        res.json({ ok: true, stored: true, updatedAtMs: payload.updatedAtMs });
      } catch (privateErr) {
        const detail = sanitizeBlobError(privateErr || publicErr);
        const lower = detail.toLowerCase();
        const friendly =
          lower.includes('access denied') || lower.includes('token')
            ? 'Token BLOB_READ_WRITE_TOKEN inválido na Vercel. Cole somente a chave vercel_blob_rw_... em Environment Variables e clique em Redeploy.'
            : `Falha ao salvar catálogo na nuvem (${detail || 'erro Vercel Blob'}).`;
        res.status(500).json({ code: 'BLOB_CATALOG_WRITE_FAILED', error: friendly, detail });
      }
    }
  });

  app.get('/api/orders', async (req: Request, res: Response) => {
    const authorized = await isAuthorizedUploadOrCatalog(req);
    if (!authorized) {
      res.status(401).json({ error: 'Sessão administrativa necessária.' });
      return;
    }
    const blobToken = resolveBlobToken();
    if (!blobToken) {
      res.json({ orders: [] });
      return;
    }
    try {
      let result = null;
      for (const access of ['public', 'private'] as const) {
        try {
          const candidate = await get('roberts-grill/orders-v1.json', {
            access,
            useCache: false,
            token: blobToken,
          });
          if (candidate && candidate.statusCode === 200 && candidate.stream) {
            result = candidate;
            break;
          }
        } catch {
          // Try next access level
        }
      }
      if (!result || result.statusCode !== 200 || !result.stream) {
        res.json({ orders: [] });
        return;
      }
      const parsed = (await new globalThis.Response(result.stream).json()) as {
        orders?: unknown[];
      };
      res.json({ orders: Array.isArray(parsed?.orders) ? parsed.orders : [] });
    } catch {
      res.json({ orders: [] });
    }
  });

  app.post('/api/orders', async (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const source = body.source === 'pdv' ? 'pdv' : 'delivery';
    if (source === 'pdv') {
      const authorized = await isAuthorizedUploadOrCatalog(req);
      if (!authorized) {
        res.status(401).json({ error: 'Sessão administrativa necessária.' });
        return;
      }
    }
    const blobToken = resolveBlobToken();
    if (!blobToken) {
      res.json({ ok: true, stored: false });
      return;
    }
    try {
      let existing: Array<Record<string, unknown>> = [];
      for (const access of ['public', 'private'] as const) {
        try {
          const result = await get('roberts-grill/orders-v1.json', {
            access,
            useCache: false,
            token: blobToken,
          });
          if (result?.statusCode === 200 && result.stream) {
            const parsed = (await new globalThis.Response(result.stream).json()) as {
              orders?: Array<Record<string, unknown>>;
            };
            existing = Array.isArray(parsed?.orders) ? parsed.orders : [];
            break;
          }
        } catch {
          // try next access
        }
      }
      const nowMs = Date.now();
      const id =
        typeof body.id === 'string' && body.id.trim()
          ? body.id.trim()
          : `${nowMs}-${Math.random().toString(36).slice(2, 7)}`;
      const order = {
        ...body,
        id,
        source,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      const merged = [order, ...existing.filter((o) => o.id !== id)].slice(0, 150);
      const serialized = JSON.stringify({ orders: merged, updatedAtMs: nowMs });
      try {
        await put('roberts-grill/orders-v1.json', serialized, {
          access: 'public',
          contentType: 'application/json',
          addRandomSuffix: false,
          allowOverwrite: true,
          cacheControlMaxAge: 0,
          token: blobToken,
        });
      } catch {
        await put('roberts-grill/orders-v1.json', serialized, {
          access: 'private',
          contentType: 'application/json',
          addRandomSuffix: false,
          allowOverwrite: true,
          cacheControlMaxAge: 0,
          token: blobToken,
        });
      }
      res.json({ ok: true, id });
    } catch {
      res.json({ ok: true, stored: false });
    }
  });

  app.patch('/api/orders', async (req: Request, res: Response) => {
    const authorized = await isAuthorizedUploadOrCatalog(req);
    if (!authorized) {
      res.status(401).json({ error: 'Sessão administrativa necessária.' });
      return;
    }
    const blobToken = resolveBlobToken();
    if (!blobToken) {
      res.json({ ok: true, stored: false });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    const status = typeof body.status === 'string' ? body.status.trim() : '';
    if (!id || !status) {
      res.status(400).json({ error: 'Dados inválidos.' });
      return;
    }
    try {
      let existing: Array<Record<string, unknown>> = [];
      for (const access of ['public', 'private'] as const) {
        try {
          const result = await get('roberts-grill/orders-v1.json', {
            access,
            useCache: false,
            token: blobToken,
          });
          if (result?.statusCode === 200 && result.stream) {
            const parsed = (await new globalThis.Response(result.stream).json()) as {
              orders?: Array<Record<string, unknown>>;
            };
            existing = Array.isArray(parsed?.orders) ? parsed.orders : [];
            break;
          }
        } catch {
          // try next access
        }
      }
      if (existing.length > 0) {
        const nowMs = Date.now();
        const updated = existing.map((o) =>
          o.id === id ? { ...o, status, updatedAtMs: nowMs } : o
        );
        const serialized = JSON.stringify({ orders: updated, updatedAtMs: nowMs });
        try {
          await put('roberts-grill/orders-v1.json', serialized, {
            access: 'public',
            contentType: 'application/json',
            addRandomSuffix: false,
            allowOverwrite: true,
            cacheControlMaxAge: 0,
            token: blobToken,
          });
        } catch {
          await put('roberts-grill/orders-v1.json', serialized, {
            access: 'private',
            contentType: 'application/json',
            addRandomSuffix: false,
            allowOverwrite: true,
            cacheControlMaxAge: 0,
            token: blobToken,
          });
        }
      }
      res.json({ ok: true });
    } catch {
      res.json({ ok: true, stored: false });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    // Vite 8 injects /@vite/client in middlewareMode even with hmr: false and ws: false,
    // causing an unhandled WebSocket rejection against port 24678 in proxied previews.
    // Keep all exported style/HMR helpers intact while skipping the disabled socket connect.
    app.get('/@vite/client', async (_req: Request, res: Response, next: NextFunction) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR WebSocket disabled in middleware mode */'
          )
          .replace(
            'ws.send(JSON.stringify(data));',
            'ws?.readyState === 1 && ws.send(JSON.stringify(data));'
          );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(patched);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders(res, filePath) {
          if (filePath.endsWith('sw.js') || filePath.endsWith('manifest.webmanifest')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );

    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Rota não encontrada.' });
        return;
      }
      const indexPath = path.resolve(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(503).send('Aplicativo ainda não compilado. Execute npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Robert's Grill server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
