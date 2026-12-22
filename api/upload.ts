import crypto from 'crypto';
import fs from 'fs';
import type { ServerResponse } from 'http';
import { put } from '@vercel/blob';
import {
  cleanEnvValue,
  sendJson,
  verifySessionToken,
  type VercelRequest,
} from './admin/_auth.js';

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const ALLOWED_FOLDERS = new Set(['products', 'branding']);
const ALLOWED_MIME_TYPES = new Map<string, string>([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
]);

const BOOTSTRAPPED_ADMIN_EMAIL = 'nonhu2490@gmail.com';

interface FirebaseClientConfig {
  apiKey?: string;
  projectId?: string;
  firestoreDatabaseId?: string;
}

let cachedFirebaseConfig: FirebaseClientConfig | null = null;

function getFirebaseConfig(): FirebaseClientConfig {
  if (cachedFirebaseConfig) return cachedFirebaseConfig;
  try {
    const raw = fs.readFileSync(
      new URL('../firebase-applet-config.json', import.meta.url),
      'utf8'
    );
    cachedFirebaseConfig = JSON.parse(raw) as FirebaseClientConfig;
    return cachedFirebaseConfig;
  } catch {
    return {};
  }
}

function detectImageMime(buffer: Buffer): string | null {
  if (buffer.length < 12) return null;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 'image/png';
  }
  // GIF: GIF87a or GIF89a
  const gifSig = buffer.subarray(0, 6).toString('ascii');
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return 'image/gif';
  }
  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

async function verifyFirebaseAdminIdToken(idToken: string): Promise<boolean> {
  const cfg = getFirebaseConfig();
  if (!cfg.apiKey || !cfg.projectId) return false;

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(cfg.apiKey)}`,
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

    // Also allow any admin UID present in Firestore /admins/{uid} using the caller's own ID token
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

async function isAuthorizedAdmin(req: VercelRequest): Promise<boolean> {
  const rawAuth = req.headers.authorization;
  const authHeader = Array.isArray(rawAuth) ? rawAuth[0] || '' : rawAuth || '';
  if (!authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  if (!token) return false;

  if (verifySessionToken(token)) {
    return true;
  }
  return verifyFirebaseAdminIdToken(token);
}

async function readBinaryBody(req: VercelRequest): Promise<Buffer | null> {
  if (Buffer.isBuffer(req.body)) {
    return req.body.length <= MAX_UPLOAD_BYTES ? req.body : null;
  }
  if (req.body instanceof Uint8Array) {
    const buf = Buffer.from(req.body);
    return buf.length <= MAX_UPLOAD_BYTES ? buf : null;
  }

  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let aborted = false;

    req.on('data', (chunk: Buffer | string) => {
      if (aborted) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > MAX_UPLOAD_BYTES) {
        aborted = true;
        resolve(null);
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (aborted) return;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', () => resolve(null));
  });
}

export default async function handler(req: VercelRequest, res: ServerResponse) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Método não permitido.' });
    return;
  }

  const blobToken = cleanEnvValue(process.env.BLOB_READ_WRITE_TOKEN);
  if (!blobToken) {
    sendJson(res, 503, {
      code: 'BLOB_NOT_CONFIGURED',
      error:
        'Vercel Blob (BLOB_READ_WRITE_TOKEN) não está configurado neste ambiente.',
    });
    return;
  }

  const authorized = await isAuthorizedAdmin(req);
  if (!authorized) {
    sendJson(res, 401, {
      error: 'Faça login novamente no painel administrativo para enviar fotos.',
    });
    return;
  }

  const rawFolder = req.headers['x-upload-folder'];
  const folderInput = (Array.isArray(rawFolder) ? rawFolder[0] : rawFolder || 'products')
    .trim()
    .toLowerCase();
  const folder = ALLOWED_FOLDERS.has(folderInput) ? folderInput : 'products';

  const buffer = await readBinaryBody(req);
  if (!buffer || buffer.length === 0) {
    sendJson(res, 400, {
      error: 'Imagem vazia ou maior que 4 MB.',
    });
    return;
  }

  const detectedMime = detectImageMime(buffer);
  const ext = detectedMime ? ALLOWED_MIME_TYPES.get(detectedMime) : undefined;
  if (!detectedMime || !ext) {
    sendJson(res, 400, {
      error: 'Formato inválido. Envie uma imagem JPG, PNG, WebP ou GIF.',
    });
    return;
  }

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
    sendJson(res, 200, { url: blob.url, provider: 'vercel-blob' });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const isPrivateStore = rawMsg.toLowerCase().includes('private');
    sendJson(res, 500, {
      error: isPrivateStore
        ? 'O Vercel Blob está configurado como Privado. Altere o acesso do Blob para Público na Vercel para as fotos aparecerem para todos.'
        : 'Falha ao salvar imagem no Vercel Blob.',
    });
  }
}
