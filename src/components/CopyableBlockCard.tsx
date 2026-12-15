import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface CopyableBlockCardProps {
  label: string;
  content: string;
  language?: string;
  compact?: boolean;
  maxHeightClass?: string;
}

export function CopyableBlockCard({
  label,
  content,
  language,
  compact = false,
  maxHeightClass = 'max-h-56',
}: CopyableBlockCardProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback para contextos onde Clipboard API nao esta disponivel
      try {
        const ta = document.createElement('textarea');
        ta.value = content;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      } catch {
        // Ignora
      }
    }
  };

  return (
    <div className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#080B12]">
      <div
        className={`flex items-center justify-between gap-2 border-b border-white/[0.06] ${
          compact ? 'px-2.5 py-1' : 'px-3 py-1.5'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[11px] font-medium text-cyan-300">{label}</span>
          {language && (
            <span className="shrink-0 font-mono text-[10px] uppercase text-slate-500">
              {language}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex shrink-0 items-center gap-1 rounded bg-white/[0.06] px-2 py-0.5 text-[10px] font-semibold text-slate-200 transition-colors hover:bg-white/[0.12] whitespace-nowrap"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" />
              Copiado
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              Copiar
            </>
          )}
        </button>
      </div>
      <pre
        className={`${maxHeightClass} overflow-auto whitespace-pre-wrap ${
          compact ? 'p-2.5' : 'p-3'
        } font-mono text-[11px] leading-relaxed text-slate-200`}
      >
        {content}
      </pre>
    </div>
  );
}

interface InlineCopyButtonProps {
  text: string;
  label?: string;
  copiedLabel?: string;
  className?: string;
}

export function InlineCopyButton({
  text,
  label = 'Copiar',
  copiedLabel = 'Copiado',
  className = '',
}: InlineCopyButtonProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignora
    }
  };

  return (
    <button
      type="button"
      onClick={(e) => void handleCopy(e)}
      className={`inline-flex shrink-0 items-center gap-1 rounded border border-white/[0.08] bg-[#0D121D] px-2 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:bg-white/[0.06] whitespace-nowrap ${className}`}
    >
      {copied ? (
        <>
          <Check className="h-3 w-3 text-emerald-400" />
          <span>{copiedLabel}</span>
        </>
      ) : (
        <>
          <Copy className="h-3 w-3" />
          <span>{label}</span>
        </>
      )}
    </button>
  );
}
