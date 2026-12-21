import type { ServerResponse } from 'http';
import { sendJson, type VercelRequest } from './_auth.js';

export default function handler(req: VercelRequest, res: ServerResponse) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Método não permitido.' });
    return;
  }
  sendJson(res, 200, { ok: true });
}
