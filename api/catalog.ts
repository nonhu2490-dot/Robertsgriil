import type { ServerResponse } from 'http';
import { get, put } from '@vercel/blob';
import {
  getBlobTokenOption,
  hasBlobAuth,
  inspectAdminAuthorization,
  readJsonBody,
  sanitizeBlobError,
  sendJson,
  type VercelRequest,
} from './admin/_auth.js';

const CATALOG_BLOB_PATH = 'roberts-grill/catalog-v1.json';
const MAX_CATALOG_BYTES = 4 * 1024 * 1024;

async function readCatalogFromBlob() {
  const tokenOpt = getBlobTokenOption();
  let result = null;
  let lastError: unknown = null;

  for (const access of ['public', 'private'] as const) {
    try {
      const candidate = await get(CATALOG_BLOB_PATH, {
        access,
        useCache: false,
        ...tokenOpt,
      });
      if (candidate && candidate.statusCode === 200 && candidate.stream) {
        result = candidate;
        break;
      }
    } catch (err) {
      lastError = err;
    }
  }

  if (!result || result.statusCode !== 200 || !result.stream) {
    if (lastError) {
      const msg = (lastError instanceof Error ? lastError.message : String(lastError)).toLowerCase();
      if (!msg.includes('not found') && !msg.includes('404') && !msg.includes('private') && !msg.includes('public')) {
        throw lastError;
      }
    }
    return null;
  }

  const parsed = (await new Response(result.stream).json()) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object') return null;
  return parsed;
}

export default async function handler(req: VercelRequest, res: ServerResponse) {
  if (req.method === 'GET') {
    if (!hasBlobAuth()) {
      sendJson(res, 200, { exists: false });
      return;
    }
    try {
      const catalog = await readCatalogFromBlob();
      if (!catalog || !catalog.settings || !Array.isArray(catalog.menuItems)) {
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

  const authCheck = await inspectAdminAuthorization(req);
  if (!authCheck.authorized) {
    const message =
      authCheck.reason === 'NOT_ADMIN_EMAIL' && authCheck.email
        ? `A conta conectada (${authCheck.email}) não tem permissão administrativa.`
        : 'Faça login novamente no painel administrativo para salvar o cardápio.';
    sendJson(res, 401, {
      code: authCheck.reason || 'UNAUTHORIZED',
      error: message,
    });
    return;
  }

  if (!hasBlobAuth()) {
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

  const tokenOpt = getBlobTokenOption();

  try {
    await put(CATALOG_BLOB_PATH, jsonStr, {
      access: 'public',
      contentType: 'application/json',
      addRandomSuffix: false,
      allowOverwrite: true,
      cacheControlMaxAge: 0,
      ...tokenOpt,
    });
    sendJson(res, 200, { ok: true, stored: true, updatedAtMs: payload.updatedAtMs });
  } catch (publicErr) {
    try {
      await put(CATALOG_BLOB_PATH, jsonStr, {
        access: 'private',
        contentType: 'application/json',
        addRandomSuffix: false,
        allowOverwrite: true,
        cacheControlMaxAge: 0,
        ...tokenOpt,
      });
      sendJson(res, 200, { ok: true, stored: true, updatedAtMs: payload.updatedAtMs });
    } catch (privateErr) {
      const detail = sanitizeBlobError(privateErr || publicErr);
      const lower = detail.toLowerCase();
      const friendly =
        lower.includes('access denied') || lower.includes('token')
          ? 'Token BLOB_READ_WRITE_TOKEN inválido na Vercel. Cole somente a chave vercel_blob_rw_... em Environment Variables e clique em Redeploy.'
          : lower.includes('suspended') || lower.includes('does not exist')
          ? `Loja Vercel Blob indisponível (${detail}). Confira o Storage na Vercel.`
          : `Falha ao salvar catálogo na nuvem (${detail || 'erro Vercel Blob'}).`;
      sendJson(res, 500, {
        code: 'BLOB_CATALOG_WRITE_FAILED',
        error: friendly,
        detail,
      });
    }
  }
}
