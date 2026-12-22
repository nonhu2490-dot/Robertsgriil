import type { ServerResponse } from 'http';
import { Readable } from 'stream';
import type { ReadableStream as NodeReadableStream } from 'stream/web';
import { get } from '@vercel/blob';
import { cleanEnvValue, sendJson, type VercelRequest } from './admin/_auth.js';

const SAFE_MEDIA_PATH = /^roberts-grill\/(products|branding)\/[a-zA-Z0-9._-]+$/;
const ALLOWED_IMAGE_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export default async function handler(req: VercelRequest, res: ServerResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Método não permitido.' });
    return;
  }

  const blobToken = cleanEnvValue(process.env.BLOB_READ_WRITE_TOKEN);
  if (!blobToken) {
    res.statusCode = 404;
    res.end();
    return;
  }

  let pathname = '';
  try {
    const parsedUrl = new URL(req.url || '/', 'http://localhost');
    pathname = (parsedUrl.searchParams.get('p') || '').trim();
  } catch {
    pathname = '';
  }

  if (!pathname || pathname.includes('..') || !SAFE_MEDIA_PATH.test(pathname)) {
    res.statusCode = 400;
    res.end('Invalid media path');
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
      res.statusCode = 404;
      res.end('Not found');
      return;
    }

    const contentType = ALLOWED_IMAGE_MIME.has(result.blob.contentType)
      ? result.blob.contentType
      : 'image/jpeg';

    res.statusCode = 200;
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (typeof result.blob.size === 'number' && result.blob.size > 0) {
      res.setHeader('Content-Length', String(result.blob.size));
    }

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(
      result.stream as unknown as NodeReadableStream
    );
    nodeStream.on('error', () => {
      if (!res.headersSent) res.statusCode = 500;
      res.end();
    });
    nodeStream.pipe(res);
  } catch {
    if (!res.headersSent) {
      res.statusCode = 404;
    }
    res.end();
  }
}
