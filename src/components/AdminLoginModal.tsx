import { useEffect, useState } from 'react';
import {
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { ExternalLink, Lock, X } from 'lucide-react';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  FIREBASE_PROJECT_ID,
  googleProvider,
} from '../firebase';
import type { ServerAdminSession } from '../types';
import { BrandLogo } from './BrandLogo';

interface AdminLoginModalProps {
  open: boolean;
  onClose: () => void;
  onFirebaseSuccess: () => void;
  onServerSuccess: (session: ServerAdminSession) => void;
}

const FIREBASE_PROVIDERS_URL = `https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/providers`;

export function AdminLoginModal({
  open,
  onClose,
  onFirebaseSuccess,
  onServerSuccess,
}: AdminLoginModalProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [setupMode, setSetupMode] = useState(false);
  const [serverConfigured, setServerConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    if (!open) return;
    setError('');
    let active = true;
    fetch('/api/admin/status', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { configured?: boolean; runtime?: string } | null) => {
        if (!active || !data) return;
        const runtime = data.runtime === 'vercel' ? 'vercel' : 'node';
        setServerConfigured(Boolean(data.configured));
        setSetupMode(!data.configured && runtime !== 'vercel');
      })
      .catch(() => {
        // Static hosting fallback (e.g., Vercel static build)
        if (active) {
          setServerConfigured(null);
          setSetupMode(false);
        }
      });
    return () => {
      active = false;
    };
  }, [open]);

  if (!open) return null;

  const handleGoogleSignIn = async () => {
    setError('');
    setLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const signedEmail = (cred.user.email || '').toLowerCase();
      let allowed = signedEmail === BOOTSTRAPPED_ADMIN_EMAIL && cred.user.emailVerified;
      if (!allowed) {
        try {
          const adminSnap = await getDoc(doc(db, 'admins', cred.user.uid));
          allowed = adminSnap.exists();
        } catch {
          allowed = false;
        }
      }
      if (!allowed) {
        await signOut(auth);
        setError(
          `A conta Google "${signedEmail || 'selecionada'}" não tem permissão de administrador. Entre com ${BOOTSTRAPPED_ADMIN_EMAIL}.`
        );
        return;
      }
      onFirebaseSuccess();
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user') {
        setError('Login cancelado.');
      } else if (code === 'auth/unauthorized-domain') {
        setError(
          `Domínio (${window.location.hostname}) ainda não autorizado no Firebase. Adicione-o em Authentication → Configurações → Domínios autorizados.`
        );
      } else {
        setError('Não foi possível entrar com Google. Verifique se pop-ups estão liberados.');
      }
    } finally {
      setLoading(false);
    }
  };

  const authenticateViaServer = async (cleanEmail: string, rawPassword: string) => {
    const endpoint = setupMode ? '/api/admin/setup' : '/api/admin/login';
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cleanEmail, password: rawPassword }),
    });

    const data = (await response.json().catch(() => ({}))) as {
      token?: string;
      email?: string;
      code?: string;
      error?: string;
    };

    if (response.status === 409 && data.code === 'SETUP_REQUIRED') {
      setSetupMode(true);
      setServerConfigured(false);
      setError('Primeiro acesso: confirme seu e-mail e uma senha (mínimo 6 caracteres) para criar o acesso.');
      return false;
    }

    if (!response.ok || !data.token) {
      setError(data.error || 'E-mail ou senha inválidos.');
      return false;
    }

    onServerSuccess({ email: data.email || cleanEmail, token: data.token });
    return true;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setError('Preencha e-mail e senha.');
      return;
    }

    setLoading(true);
    try {
      // If first-run server setup is active, claim credentials immediately
      if (setupMode && serverConfigured === false) {
        if (password.length < 6) {
          setError('Escolha uma senha com pelo menos 6 caracteres.');
          return;
        }
        await authenticateViaServer(cleanEmail, password);
        return;
      }

      // 1. If server/Vercel env credentials are configured, authenticate directly (zero Firebase error noise)
      if (serverConfigured === true) {
        await authenticateViaServer(cleanEmail, password);
        return;
      }

      // 2. Otherwise try Firebase Auth Email/Password (works if enabled in Firebase Console)
      try {
        await signInWithEmailAndPassword(auth, cleanEmail, password);
        onFirebaseSuccess();
        return;
      } catch (fbErr) {
        const code = (fbErr as { code?: string })?.code || '';
        if (code === 'auth/operation-not-allowed') {
          try {
            await authenticateViaServer(cleanEmail, password);
            return;
          } catch {
            setError(
              'Confirme ADMIN_EMAIL e ADMIN_PASSWORD na Vercel e clique em Redeploy, ou use o botão Google acima.'
            );
            return;
          }
        }
        if (
          code === 'auth/invalid-credential' ||
          code === 'auth/user-not-found' ||
          code === 'auth/wrong-password'
        ) {
          setError('E-mail ou senha incorretos.');
          return;
        }
        if (code === 'auth/too-many-requests') {
          setError('Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.');
          return;
        }
        setError('Não foi possível entrar agora. Tente novamente.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[#16100e] border border-[#312520] p-6 sm:p-7 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-6">
          <div className="flex items-center gap-3">
            <BrandLogo size={42} />
            <div>
              <h2 className="font-display text-2xl font-bold text-[#faf7f2]">
                Área Administrativa
              </h2>
              <p className="text-xs text-[#a6998f]">
                {setupMode
                  ? 'Primeiro acesso — defina seu e-mail e senha'
                  : "Acesso ao painel Robert's Grill"}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Fechar"
            className="p-2 rounded-lg text-[#a6998f] hover:text-[#faf7f2] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={loading}
          className="w-full h-11 rounded-xl bg-[#faf7f2] hover:bg-[#e8e2d8] text-[#140d0b] text-sm font-semibold flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-60"
        >
          <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
            />
            <path
              fill="#FBBC05"
              d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
            />
            <path
              fill="#EA4335"
              d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
            />
          </svg>
          Entrar com Google
        </button>

        <div className="my-5 flex items-center gap-3 text-xs text-[#7d7066]">
          <div className="flex-1 h-px bg-[#2c211c]" />
          <span>ou com e-mail e senha</span>
          <div className="flex-1 h-px bg-[#2c211c]" />
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-[#d6ccc2] mb-1">
              E-mail
            </label>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="seuemail@dominio.com"
              className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm text-[#faf7f2] placeholder:text-[#786b62] focus:outline-none focus:border-[#eab308]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#d6ccc2] mb-1">
              Senha
            </label>
            <input
              type="password"
              required
              autoComplete={setupMode ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={setupMode ? 'Mínimo 6 caracteres' : '••••••••'}
              className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm text-[#faf7f2] placeholder:text-[#786b62] focus:outline-none focus:border-[#eab308]"
            />
          </div>

          {error && (
            <p className="text-xs text-amber-300 leading-relaxed bg-amber-500/10 border border-amber-500/25 rounded-xl p-3">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full h-11 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Lock className="w-4 h-4" />
            {loading
              ? 'Verificando...'
              : setupMode
              ? 'Criar acesso e entrar'
              : 'Entrar no painel'}
          </button>
        </form>

        {(setupMode || serverConfigured === false) && (
          <p className="mt-4 text-[11px] text-[#9c8f85] leading-relaxed text-center">
            Ou{' '}
            <a
              href={FIREBASE_PROVIDERS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#eab308] hover:underline inline-flex items-center gap-0.5"
            >
              ative E-mail/Senha no Firebase <ExternalLink className="w-3 h-3" />
            </a>{' '}
            para entrar sem variáveis na Vercel.
          </p>
        )}
      </div>
    </div>
  );
}
