import type { ServerResponse } from 'http';
import {
  getAdminCredentials,
  isValidEmail,
  readJsonBody,
  safeEqualText,
  sendJson,
  signSessionToken,
  verifyEnvPassword,
  type VercelRequest,
} from './_auth.js';

export default async function handler(req: VercelRequest, res: ServerResponse) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Método não permitido.' });
    return;
  }

  const creds = getAdminCredentials();
  if (!creds.password) {
    const envLabel = process.env.VERCEL_ENV || 'Production';
    sendJson(res, 409, {
      code: 'ENV_REQUIRED',
      hasEmail: creds.email.length > 0,
      hasPassword: false,
      error: `As variáveis ADMIN_EMAIL e ADMIN_PASSWORD ainda não apareceram neste deploy (${envLabel}). Confirme que estão marcadas em "Production" na Vercel e clique em Deployments → ⋮ → Redeploy.`,
    });
    return;
  }

  const body = await readJsonBody(req);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!isValidEmail(email) || !password || password.length > 128) {
    sendJson(res, 400, { error: 'Informe um e-mail e uma senha válidos.' });
    return;
  }

  const emailOk = !creds.email || safeEqualText(email, creds.email);
  const passwordOk = verifyEnvPassword(password, creds.password);

  if (!emailOk || !passwordOk) {
    sendJson(res, 401, { error: 'E-mail ou senha incorretos.' });
    return;
  }

  const token = signSessionToken(email);
  sendJson(res, 200, { token, email, source: 'env' });
}
