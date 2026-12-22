import type { ServerResponse } from 'http';
import { get, put } from '@vercel/blob';
import {
  getBlobTokenOption,
  hasBlobAuth,
  inspectAdminAuthorization,
  readJsonBody,
  sendJson,
  type VercelRequest,
} from './admin/_auth.js';

const ORDERS_BLOB_PATH = 'roberts-grill/orders-v1.json';
const MAX_ORDERS_STORED = 150;
const ALLOWED_STATUSES = new Set([
  'recebido',
  'preparando',
  'saiu_entrega',
  'entregue',
  'cancelado',
]);

interface StoredOrder {
  id: string;
  code: string;
  source: 'delivery' | 'pdv';
  status: string;
  customerName: string;
  customerPhone: string;
  address: string;
  neighborhoodId: string;
  neighborhoodName: string;
  deliveryFee: number;
  discount: number;
  subtotal: number;
  total: number;
  paymentMethod: string;
  changeFor?: string;
  notes?: string;
  items: unknown[];
  createdAtMs: number;
  updatedAtMs: number;
}

async function readOrdersFromBlob(): Promise<StoredOrder[]> {
  const tokenOpt = getBlobTokenOption();
  let result = null;

  for (const access of ['public', 'private'] as const) {
    try {
      const candidate = await get(ORDERS_BLOB_PATH, {
        access,
        useCache: false,
        ...tokenOpt,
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
    return [];
  }

  const parsed = (await new Response(result.stream).json()) as {
    orders?: StoredOrder[];
  };
  return Array.isArray(parsed?.orders) ? parsed.orders : [];
}

async function writeOrdersToBlob(orders: StoredOrder[]): Promise<void> {
  const tokenOpt = getBlobTokenOption();
  const payload = JSON.stringify({
    orders: orders.slice(0, MAX_ORDERS_STORED),
    updatedAtMs: Date.now(),
  });

  try {
    await put(ORDERS_BLOB_PATH, payload, {
      access: 'public',
      contentType: 'application/json',
      addRandomSuffix: false,
      allowOverwrite: true,
      cacheControlMaxAge: 0,
      ...tokenOpt,
    });
  } catch {
    await put(ORDERS_BLOB_PATH, payload, {
      access: 'private',
      contentType: 'application/json',
      addRandomSuffix: false,
      allowOverwrite: true,
      cacheControlMaxAge: 0,
      ...tokenOpt,
    });
  }
}

export default async function handler(req: VercelRequest, res: ServerResponse) {
  if (req.method === 'GET') {
    const authCheck = await inspectAdminAuthorization(req);
    if (!authCheck.authorized) {
      sendJson(res, 401, { error: 'Sessão administrativa necessária.' });
      return;
    }
    if (!hasBlobAuth()) {
      sendJson(res, 200, { orders: [] });
      return;
    }
    try {
      const orders = await readOrdersFromBlob();
      sendJson(res, 200, { orders });
    } catch {
      sendJson(res, 200, { orders: [] });
    }
    return;
  }

  if (req.method === 'POST') {
    const body = await readJsonBody(req);
    const source = body.source === 'pdv' ? 'pdv' : 'delivery';

    if (source === 'pdv') {
      const authCheck = await inspectAdminAuthorization(req);
      if (!authCheck.authorized) {
        sendJson(res, 401, { error: 'Sessão administrativa necessária.' });
        return;
      }
    }

    if (!hasBlobAuth()) {
      sendJson(res, 200, { ok: true, stored: false });
      return;
    }

    const id =
      typeof body.id === 'string' && /^[a-zA-Z0-9_-]{3,100}$/.test(body.id)
        ? body.id
        : `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const code =
      typeof body.code === 'string' ? body.code.trim().slice(0, 20) : 'PED';
    const customerName =
      typeof body.customerName === 'string'
        ? body.customerName.trim().slice(0, 100)
        : '';
    const items = Array.isArray(body.items) ? body.items.slice(0, 40) : [];
    const total = Number(body.total);

    if (!customerName || items.length === 0 || !Number.isFinite(total) || total < 0 || total > 50000) {
      sendJson(res, 400, { error: 'Dados do pedido inválidos.' });
      return;
    }

    const status =
      source === 'pdv' &&
      typeof body.status === 'string' &&
      ALLOWED_STATUSES.has(body.status)
        ? body.status
        : 'recebido';

    const nowMs = Date.now();
    const order: StoredOrder = {
      id,
      code,
      source,
      status,
      customerName,
      customerPhone:
        typeof body.customerPhone === 'string'
          ? body.customerPhone.trim().slice(0, 30)
          : '',
      address:
        typeof body.address === 'string' ? body.address.trim().slice(0, 240) : '',
      neighborhoodId:
        typeof body.neighborhoodId === 'string'
          ? body.neighborhoodId.trim().slice(0, 80)
          : 'balcao',
      neighborhoodName:
        typeof body.neighborhoodName === 'string'
          ? body.neighborhoodName.trim().slice(0, 100)
          : 'Retirada no balcão',
      deliveryFee: Math.max(0, Math.min(500, Number(body.deliveryFee) || 0)),
      discount: Math.max(0, Math.min(5000, Number(body.discount) || 0)),
      subtotal: Math.max(0, Math.min(50000, Number(body.subtotal) || 0)),
      total: Math.max(0, Math.min(50000, total)),
      paymentMethod:
        typeof body.paymentMethod === 'string'
          ? body.paymentMethod.trim().slice(0, 60)
          : 'PIX',
      changeFor:
        typeof body.changeFor === 'string' ? body.changeFor.trim().slice(0, 30) : '',
      notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 400) : '',
      items,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };

    try {
      const existing = await readOrdersFromBlob();
      const merged = [order, ...existing.filter((o) => o.id !== order.id)];
      await writeOrdersToBlob(merged);
      sendJson(res, 200, { ok: true, id: order.id, createdAtMs: nowMs });
    } catch {
      sendJson(res, 500, { error: 'Não foi possível registrar o pedido.' });
    }
    return;
  }

  if (req.method === 'PATCH') {
    const authCheck = await inspectAdminAuthorization(req);
    if (!authCheck.authorized) {
      sendJson(res, 401, { error: 'Sessão administrativa necessária.' });
      return;
    }
    if (!hasBlobAuth()) {
      sendJson(res, 200, { ok: true, stored: false });
      return;
    }

    const body = await readJsonBody(req);
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    const status = typeof body.status === 'string' ? body.status.trim() : '';

    if (!id || !ALLOWED_STATUSES.has(status)) {
      sendJson(res, 400, { error: 'Pedido ou status inválido.' });
      return;
    }

    try {
      const existing = await readOrdersFromBlob();
      const nowMs = Date.now();
      const updated = existing.map((o) =>
        o.id === id ? { ...o, status, updatedAtMs: nowMs } : o
      );
      await writeOrdersToBlob(updated);
      sendJson(res, 200, { ok: true, updatedAtMs: nowMs });
    } catch {
      sendJson(res, 500, { error: 'Falha ao atualizar pedido.' });
    }
    return;
  }

  sendJson(res, 405, { error: 'Método não permitido.' });
}
