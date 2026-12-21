import type { ServerResponse } from 'http';
import { isEnvConfigured, sendJson, type VercelRequest } from './_auth.js';

export default function handler(req: VercelRequest, res: ServerResponse) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Método não permitido.' });
    return;
  }

  const configured = isEnvConfigured();
  sendJson(res, 200, {
    configured,
    source: configured ? 'env' : 'none',
    runtime: 'vercel',
  });
}
