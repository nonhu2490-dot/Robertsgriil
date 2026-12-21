import type { ServerResponse } from 'http';
import {
  isEnvConfigured,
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

  if (!isEnvConfigured()) {
    sendJson(res, 409, {
      code: 'ENV_REQUIRED',
      error:
        'Configure ADMIN_EMAIL e ADMIN_PASSWORD nas variáveis de ambiente da Vercel (ou ative E-mail/Senha no Firebase) para liberar o login.',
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

  const expectedEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const expectedPassword = (process.env.ADMIN_PASSWORD || '').trim();

  const emailOk = !expectedEmail || safeEqualText(email, expectedEmail);
  const passwordOk = verifyEnvPassword(password, expectedPassword);

  if (!emailOk || !passwordOk) {
    sendJson(res, 401, { error: 'E-mail ou senha incorretos.' });
    return;
  }

  const token = signSessionToken(email);
  sendJson(res, 200, { token, email, source: 'env' });
}
