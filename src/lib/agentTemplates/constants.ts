export const AI_STUDIO_APP_URL =
  'https://aistudio.google.com/apps/6e967b23-a860-4e1e-b060-1b37d44269db?showAssistant=true&showPreview=true&fullscreenApplet=true';
export const DEFAULT_COCKPIT_URL = AI_STUDIO_APP_URL;
export const DEV_COCKPIT_ORIGIN = 'https://ais-dev-4z3lnrmmv6jzbtepbjjt27-512985079947.us-west2.run.app';
export const PRE_COCKPIT_ORIGIN = 'https://ais-pre-4z3lnrmmv6jzbtepbjjt27-512985079947.us-west2.run.app';

export function isValidAiStudioAppUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw.trim().split('#')[0]);
    if (parsed.hostname === 'aistudio.google.com' && parsed.pathname.startsWith('/apps/')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function detectInitialAiStudioAppUrl(): string {
  try {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem('jarvis_ai_studio_app_url');
      if (isValidAiStudioAppUrl(saved)) return saved.trim().split('#')[0];
      if (typeof document !== 'undefined' && isValidAiStudioAppUrl(document.referrer)) {
        return document.referrer.trim().split('#')[0];
      }
      if (isValidAiStudioAppUrl(window.location.href)) {
        return window.location.href.trim().split('#')[0];
      }
    }
  } catch {
    // Ignora
  }
  return AI_STUDIO_APP_URL;
}

export function resolveExternalCockpitUrl(cockpitUrl?: string): string {
  if (!cockpitUrl || !/^https?:\/\//i.test(cockpitUrl)) return AI_STUDIO_APP_URL;
  try {
    const parsed = new URL(cockpitUrl.split('#')[0]);
    if (parsed.hostname.endsWith('.run.app')) {
      return AI_STUDIO_APP_URL;
    }
    if (parsed.hostname === 'aistudio.google.com') {
      if (parsed.pathname.startsWith('/apps/')) {
        return parsed.toString();
      }
      return AI_STUDIO_APP_URL;
    }
    return parsed.origin + (parsed.pathname === '/' ? '' : parsed.pathname);
  } catch {
    return AI_STUDIO_APP_URL;
  }
}

export function toWindowsCrlf(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
}
