import 'dotenv/config';
import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { put } from '@vercel/blob';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Ephemeral signing key fallback if SESSION_SECRET is not provided in env
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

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

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '512kb' }));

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
      const blobToken = cleanEnvValue(process.env.BLOB_READ_WRITE_TOKEN);
      if (!blobToken) {
        res.status(503).json({
          code: 'BLOB_NOT_CONFIGURED',
          error: 'BLOB_READ_WRITE_TOKEN não está configurado neste servidor.',
        });
        return;
      }

      const authHeader = req.headers.authorization || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      let authorized = Boolean(token && verifySessionToken(token));

      if (!authorized && token) {
        try {
          const cfg = JSON.parse(
            fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8')
          ) as { apiKey?: string; projectId?: string; firestoreDatabaseId?: string };
          if (cfg.apiKey) {
            const lookup = await fetch(
              `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(cfg.apiKey)}`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ idToken: token }),
              }
            );
            if (lookup.ok) {
              const data = (await lookup.json()) as {
                users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
              };
              const user = data.users?.[0];
              if (
                user?.emailVerified === true &&
                (user.email || '').toLowerCase() === 'nonhu2490@gmail.com'
              ) {
                authorized = true;
              }
            }
          }
        } catch {
          authorized = false;
        }
      }

      if (!authorized) {
        res.status(401).json({ error: 'Sessão administrativa necessária para enviar fotos.' });
        return;
      }

      const buffer = Buffer.isBuffer(req.body) ? req.body : null;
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

      const rawFolder = String(req.headers['x-upload-folder'] || 'products').toLowerCase();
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
        res.status(500).json({ error: 'Falha ao salvar imagem no Vercel Blob.' });
      }
    }
  );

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
