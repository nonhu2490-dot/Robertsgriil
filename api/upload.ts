import crypto from 'crypto';
import type { ServerResponse } from 'http';
import { put } from '@vercel/blob';
import {
  cleanEnvValue,
  inspectAdminAuthorization,
  readJsonBody,
  resolveBlobToken,
  sanitizeBlobError,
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
  if (typeof req.body === 'string') {
    const buf = Buffer.from(req.body, 'binary');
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
        ? `A conta conectada (${authCheck.email}) não tem permissão administrativa.`
        : 'Faça login novamente no painel administrativo para enviar fotos.';
    sendJson(res, 401, {
      code: authCheck.reason || 'UNAUTHORIZED',
      error: message,
    });
    return;
  }

  const blobToken = resolveBlobToken();
  const hasOidc = Boolean(
    cleanEnvValue(process.env.VERCEL_OIDC_TOKEN) && cleanEnvValue(process.env.BLOB_STORE_ID)
  );
  if (!blobToken && !hasOidc) {
    sendJson(res, 503, {
      code: 'BLOB_NOT_CONFIGURED',
      error:
        'Vercel Blob (BLOB_READ_WRITE_TOKEN) não está configurado neste ambiente.',
    });
    return;
  }

  const rawContentType = req.headers['content-type'];
  const contentTypeHeader = (
    Array.isArray(rawContentType) ? rawContentType[0] : rawContentType || ''
  ).toLowerCase();

  let buffer: Buffer | null = null;
  let folderInput = '';

  if (contentTypeHeader.includes('application/json')) {
    const body = await readJsonBody(req);
    const b64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
    const cleanedB64 = b64.includes(',') ? b64.slice(b64.indexOf(',') + 1) : b64;
    if (cleanedB64) {
      const decoded = Buffer.from(cleanedB64, 'base64');
      if (decoded.length <= MAX_UPLOAD_BYTES) {
        buffer = decoded;
      }
    }
    if (typeof body.folder === 'string') {
      folderInput = body.folder.trim().toLowerCase();
    }
  } else {
    buffer = await readBinaryBody(req);
  }

  if (!folderInput) {
    const rawFolder = req.headers['x-upload-folder'];
    folderInput = (Array.isArray(rawFolder) ? rawFolder[0] : rawFolder || 'products')
      .trim()
      .toLowerCase();
  }
  const folder = ALLOWED_FOLDERS.has(folderInput) ? folderInput : 'products';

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

  const tokenOption = blobToken ? { token: blobToken } : {};

  try {
    const blob = await put(pathname, buffer, {
      access: 'public',
      contentType: detectedMime,
      addRandomSuffix: true,
      ...tokenOption,
    });
    sendJson(res, 200, { url: blob.url, provider: 'vercel-blob' });
    return;
  } catch (publicErr) {
    try {
      const privateBlob = await put(pathname, buffer, {
        access: 'private',
        contentType: detectedMime,
        addRandomSuffix: true,
        ...tokenOption,
      });
      sendJson(res, 200, {
        url: `/api/media?p=${encodeURIComponent(privateBlob.pathname)}`,
        provider: 'vercel-blob-private',
      });
      return;
    } catch (privateErr) {
      const detail = sanitizeBlobError(privateErr || publicErr);
      const lower = detail.toLowerCase();
      const friendly =
        lower.includes('access denied') || lower.includes('token')
          ? 'Token BLOB_READ_WRITE_TOKEN inválido na Vercel. Cole somente a chave vercel_blob_rw_... em Environment Variables e clique em Redeploy.'
          : 'Falha ao salvar imagem no Vercel Blob.';
      sendJson(res, 500, {
        code: 'BLOB_UPLOAD_FAILED',
        error: friendly,
        detail,
      });
    }
  }
}
