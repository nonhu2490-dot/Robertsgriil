import type { ServerResponse } from 'http';
import { get, put } from '@vercel/blob';
import {
  cleanEnvValue,
  isAuthorizedAdmin,
  readJsonBody,
  sendJson,
  type VercelRequest,
} from './admin/_auth.js';

const CATALOG_BLOB_PATH = 'roberts-grill/catalog-v1.json';
const MAX_CATALOG_BYTES = 1.5 * 1024 * 1024;

async function readCatalogFromBlob(blobToken: string) {
  let result = null;
  try {
    result = await get(CATALOG_BLOB_PATH, {
      access: 'public',
      useCache: false,
      token: blobToken,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('private')) {
      result = await get(CATALOG_BLOB_PATH, {
        access: 'private',
        useCache: false,
        token: blobToken,
      });
    } else if (msg.includes('not found') || msg.includes('404')) {
      return null;
    } else {
      throw err;
    }
  }

  if (!result || result.statusCode !== 200 || !result.stream) {
    return null;
  }

  const parsed = (await new Response(result.stream).json()) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object') return null;
  return parsed;
}

export default async function handler(req: VercelRequest, res: ServerResponse) {
  const blobToken = cleanEnvValue(process.env.BLOB_READ_WRITE_TOKEN);

  if (req.method === 'GET') {
    if (!blobToken) {
      sendJson(res, 200, { exists: false });
      return;
    }
    try {
      const catalog = await readCatalogFromBlob(blobToken);
      if (!catalog || !Array.isArray(catalog.menuItems)) {
        sendJson(res, 200, { exists: false });
        return;
      }
      sendJson(res, 200, { exists: true, ...catalog });
    } catch {
      sendJson(res, 200, { exists: false });
    }
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Método não permitido.' });
    return;
  }

  const authorized = await isAuthorizedAdmin(req);
  if (!authorized) {
    sendJson(res, 401, {
      error: 'Faça login novamente no painel administrativo para salvar o cardápio.',
    });
    return;
  }

  if (!blobToken) {
    sendJson(res, 503, {
      code: 'BLOB_NOT_CONFIGURED',
      error: 'Vercel Blob (BLOB_READ_WRITE_TOKEN) não configurado neste ambiente.',
    });
    return;
  }

  const body = await readJsonBody(req);
  if (
    !body.settings ||
    typeof body.settings !== 'object' ||
    !Array.isArray(body.categories) ||
    !Array.isArray(body.menuItems) ||
    !Array.isArray(body.neighborhoods)
  ) {
    sendJson(res, 400, { error: 'Dados de catálogo inválidos.' });
    return;
  }

  const payload = {
    settings: body.settings,
    categories: body.categories.slice(0, 80),
    menuItems: body.menuItems.slice(0, 250),
    neighborhoods: body.neighborhoods.slice(0, 200),
    updatedAtMs: Date.now(),
  };

  const jsonStr = JSON.stringify(payload);
  if (Buffer.byteLength(jsonStr, 'utf8') > MAX_CATALOG_BYTES) {
    sendJson(res, 413, { error: 'Catálogo excedeu o tamanho máximo permitido.' });
    return;
  }

  try {
    await put(CATALOG_BLOB_PATH, jsonStr, {
      access: 'public',
      contentType: 'application/json',
      addRandomSuffix: false,
      allowOverwrite: true,
      token: blobToken,
    });
    sendJson(res, 200, { ok: true, updatedAtMs: payload.updatedAtMs });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message.toLowerCase() : '';
    if (rawMsg.includes('private')) {
      try {
        await put(CATALOG_BLOB_PATH, jsonStr, {
          access: 'private',
          contentType: 'application/json',
          addRandomSuffix: false,
          allowOverwrite: true,
          token: blobToken,
        });
        sendJson(res, 200, { ok: true, updatedAtMs: payload.updatedAtMs });
        return;
      } catch {
        // Fall through
      }
    }
    sendJson(res, 500, { error: 'Falha ao salvar catálogo na nuvem.' });
  }
}
