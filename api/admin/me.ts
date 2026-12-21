import type { ServerResponse } from 'http';
import { sendJson, verifySessionToken, type VercelRequest } from './_auth.js';

export default function handler(req: VercelRequest, res: ServerResponse) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Método não permitido.' });
    return;
  }

  const header = req.headers.authorization || '';
  const authHeader = Array.isArray(header) ? header[0] || '' : header;
  if (!authHeader.startsWith('Bearer ')) {
    sendJson(res, 401, { error: 'Sessão administrativa necessária.' });
    return;
  }

  const verified = verifySessionToken(authHeader.slice(7).trim());
  if (!verified) {
    sendJson(res, 401, { error: 'Sessão expirada ou inválida.' });
    return;
  }

  sendJson(res, 200, { email: verified.email, role: 'admin' });
}
