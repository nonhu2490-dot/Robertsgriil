import { useState } from 'react';
import { Download, Share, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { BrandLogo } from './BrandLogo';

interface PWAInstallButtonProps {
  variant?: 'header' | 'banner';
}

export function PWAInstallBanner({ variant = 'banner' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, dismissed, dismiss, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (variant === 'header') {
    if (!isInstallable && !isIOS) {
      return null;
    }

    return (
      <>
        <button
          onClick={() => (isInstallable ? install() : setShowIOSGuide(true))}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#eab308] hover:text-[#facc15] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-4 h-4" />
          Instalar App
        </button>

        {showIOSGuide && (
          <IOSInstallModal onClose={() => setShowIOSGuide(false)} />
        )}
      </>
    );
  }

  if (dismissed || (!isInstallable && !isIOS)) {
    return null;
  }

  return (
    <>
      <div className="bg-[#1b1210] border-b border-[#312520] px-4 py-2.5">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <BrandLogo size={34} />
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-semibold text-[#faf7f2] truncate">
                Instale o app Robert&apos;s Grill
              </p>
              <p className="text-[11px] sm:text-xs text-[#a6998f] truncate">
                Peça mais rápido direto da tela inicial do seu celular.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => (isInstallable ? install() : setShowIOSGuide(true))}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#b91c1c] hover:bg-[#991b1b] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 min-h-[40px] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Instalar
            </button>
            <button
              onClick={dismiss}
              aria-label="Fechar aviso de instalação"
              className="p-2 rounded-lg text-[#a6998f] hover:text-[#faf7f2] hover:bg-[#2a1e1a] transition-colors min-h-[40px] min-w-[40px] flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {showIOSGuide && <IOSInstallModal onClose={() => setShowIOSGuide(false)} />}
    </>
  );
}

function IOSInstallModal({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-sm rounded-2xl bg-[#16100e] border border-[#312520] p-6 shadow-2xl">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-3">
            <BrandLogo size={38} />
            <div>
              <h3 className="font-display text-xl font-bold text-[#faf7f2]">
                Instalar no iPhone
              </h3>
              <p className="text-xs text-[#a6998f]">Adicionar à tela de início</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-lg text-[#a6998f] hover:text-[#faf7f2] min-h-[40px] min-w-[40px] flex items-center justify-center cursor-pointer"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <ol className="space-y-3 text-sm text-[#d6ccc2] leading-relaxed">
          <li className="flex items-start gap-2.5">
            <span className="font-mono text-[#eab308] font-semibold">1.</span>
            <span>
              Toque no botão <Share className="inline w-4 h-4 mx-0.5 text-[#eab308]" />{' '}
              <strong className="text-[#faf7f2]">Compartilhar</strong> na barra do Safari.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <span className="font-mono text-[#eab308] font-semibold">2.</span>
            <span>
              Role para baixo e toque em{' '}
              <strong className="text-[#faf7f2]">Adicionar à Tela de Início</strong>.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <span className="font-mono text-[#eab308] font-semibold">3.</span>
            <span>
              Confirme tocando em <strong className="text-[#faf7f2]">Adicionar</strong>.
            </span>
          </li>
        </ol>

        <button
          onClick={onClose}
          className="mt-6 w-full py-3 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] text-white text-sm font-semibold transition-colors cursor-pointer"
        >
          Entendi
        </button>
      </div>
    </div>
  );
}

export function OfflineBanner() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 md:bottom-5 left-4 z-50 flex items-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xl">
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>Sem conexão — exibindo cardápio salvo offline.</span>
    </div>
  );
}
