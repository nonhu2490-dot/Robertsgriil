import crypto from 'crypto';
import type { ServerResponse } from 'http';
import { put } from '@vercel/blob';
import {
  cleanEnvValue,
  inspectAdminAuthorization,
  sendJson,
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

function detectImageMime(buffer: Buffer): string | null {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 'image/png';
  }
  const gifSig = buffer.subarray(0, 6).toString('ascii');
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return 'image/gif';
  }
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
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

  const authCheck = await inspectAdminAuthorization(req);
  if (!authCheck.authorized) {
    const message =
      authCheck.reason === 'NOT_ADMIN_EMAIL' && authCheck.email
        ? `A conta conectada (${authCheck.email}) não tem permissão administrativa. Saia do painel e entre com a conta principal (nonhu2490@gmail.com).`
        : 'Faça login novamente no painel administrativo para enviar fotos.';
    sendJson(res, 401, {
      code: authCheck.reason || 'UNAUTHORIZED',
      error: message,
    });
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
    if (rawMsg.toLowerCase().includes('private')) {
      try {
        const privateBlob = await put(pathname, buffer, {
          access: 'private',
          contentType: detectedMime,
          addRandomSuffix: true,
          token: blobToken,
        });
        sendJson(res, 200, {
          url: `/api/media?p=${encodeURIComponent(privateBlob.pathname)}`,
          provider: 'vercel-blob-private',
        });
        return;
      } catch {
        // Fall through to error response
      }
    }
    sendJson(res, 500, {
      error: 'Falha ao salvar imagem no Vercel Blob. Confira o token BLOB_READ_WRITE_TOKEN na Vercel.',
    });
  }
}
