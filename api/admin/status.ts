import type { ServerResponse } from 'http';
import { getAdminCredentials, sendJson, type VercelRequest } from './_auth.js';

export default function handler(req: VercelRequest, res: ServerResponse) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Método não permitido.' });
    return;
  }

  const creds = getAdminCredentials();
  const configured = creds.password.length > 0;

  sendJson(res, 200, {
    configured,
    hasEmail: creds.email.length > 0,
    hasPassword: configured,
    source: configured ? 'env' : 'none',
    runtime: 'vercel',
    vercelEnv: process.env.VERCEL_ENV || null,
  });
}
