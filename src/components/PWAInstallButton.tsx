import React, { useState } from 'react';
import { Download, MonitorDown, WifiOff } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../lib/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showDesktopGuide, setShowDesktopGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/15 font-medium text-amber-200 transition-colors hover:bg-amber-500/25 whitespace-nowrap shrink-0 ${
          compact ? 'h-8 px-3 text-xs' : 'px-4 py-2 text-xs font-semibold'
        }`}
      >
        <MonitorDown className="h-3.5 w-3.5" />
        <span>Instalar App</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowDesktopGuide(true)}
        className={`inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#131A29] font-medium text-slate-200 transition-colors hover:bg-[#192235] whitespace-nowrap shrink-0 ${
          compact ? 'h-8 px-3 text-xs' : 'px-4 py-2 text-xs font-semibold'
        }`}
      >
        <Download className="h-3.5 w-3.5 text-amber-400" />
        <span>App Desktop</span>
      </button>

      {showDesktopGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4">
          <div className="w-full max-w-md rounded-xl border border-white/[0.08] bg-[#0D121D] p-6">
            <h3 className="font-display text-base font-semibold text-slate-100">
              Instalar Jarvis como Aplicativo Desktop
            </h3>
            {isIOS ? (
              <p className="mt-2.5 text-xs leading-relaxed text-slate-300">
                1. Toque em <strong>Compartilhar</strong> na barra do Safari.
                <br />
                2. Escolha <strong>Adicionar à Tela de Início</strong> para abrir em janela própria.
              </p>
            ) : (
              <div className="mt-2.5 space-y-2 text-xs leading-relaxed text-slate-300">
                <p>
                  No <strong>Edge</strong> ou <strong>Chrome</strong>, clique no ícone de instalação na barra de endereço (ou menu <span className="font-mono text-slate-200">⋮ &gt; Aplicativos &gt; Instalar Jarvis</span>) para rodar em janela própria sem barra do navegador.
                </p>
                <p className="text-slate-400">
                  Dica: se estiver vendo o aplicativo embutido no preview, abra a URL pública direta para o navegador habilitar a instalação na área de trabalho.
                </p>
              </div>
            )}
            <button
              type="button"
              onClick={() => setShowDesktopGuide(false)}
              className="mt-5 w-full rounded-lg bg-amber-500 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400"
            >
              Entendi
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg border border-amber-400/40 bg-[#0D121D] px-3.5 py-2 text-xs font-medium text-amber-200">
      <WifiOff className="h-3.5 w-3.5 text-amber-400" />
      <span>Sem internet — modo local em cache; reconexão automática ativa</span>
    </div>
  );
};
