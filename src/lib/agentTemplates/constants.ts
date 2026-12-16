export const AI_STUDIO_APP_URL = '';
export const DEFAULT_COCKPIT_URL = '';
export const DEV_COCKPIT_ORIGIN = '';
export const PRE_COCKPIT_ORIGIN = '';

export function isValidAiStudioAppUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw.trim().split('#')[0]);
    if (parsed.hostname === 'aistudio.google.com' && parsed.pathname.startsWith('/apps/')) {
      return true;
    }
    if (parsed.protocol === 'https:' && parsed.hostname.endsWith('.run.app')) {
      return true;
    }
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function detectInitialAiStudioAppUrl(): string {
  try {
    if (typeof document !== 'undefined' && document.referrer) {
      const refClean = document.referrer.trim().split('#')[0];
      const refUrl = new URL(refClean);
      if (refUrl.hostname === 'aistudio.google.com' && refUrl.pathname.startsWith('/apps/')) {
        return refClean;
      }
    }
  } catch {
    // Ignora
  }
  try {
    if (typeof window !== 'undefined') {
      const hrefClean = window.location.href.trim().split('#')[0];
      const saved = window.localStorage.getItem('jarvis_ai_studio_app_url');
      if (isValidAiStudioAppUrl(hrefClean)) {
        const hrefUrl = new URL(hrefClean);
        if (hrefUrl.hostname === 'aistudio.google.com' && hrefUrl.pathname.startsWith('/apps/')) {
          return hrefClean;
        }
        if (saved && isValidAiStudioAppUrl(saved) && saved.includes('aistudio.google.com/apps/')) {
          return saved.trim().split('#')[0];
        }
        if (hrefUrl.hostname.endsWith('.run.app')) {
          return hrefClean;
        }
      }
      if (isValidAiStudioAppUrl(saved)) {
        return saved.trim().split('#')[0];
      }
      if (isValidAiStudioAppUrl(hrefClean)) {
        return hrefClean;
      }
    }
  } catch {
    // Ignora
  }
  return 'https://aistudio.google.com';
}

export function resolveExternalCockpitUrl(cockpitUrl?: string): string {
  if (cockpitUrl && /^https?:\/\//i.test(cockpitUrl)) {
    try {
      const parsed = new URL(cockpitUrl.trim().split('#')[0]);
      if (parsed.hostname === 'aistudio.google.com') {
        return parsed.pathname.startsWith('/apps/') ? parsed.toString() : 'https://aistudio.google.com';
      }
      if (
        parsed.hostname.endsWith('.run.app') ||
        parsed.hostname === 'localhost' ||
        parsed.hostname === '127.0.0.1'
      ) {
        return parsed.origin + (parsed.pathname === '/' ? '' : parsed.pathname) + parsed.search;
      }
      return parsed.toString();
    } catch {
      // Fallback abaixo
    }
  }
  return detectInitialAiStudioAppUrl();
}

export function toWindowsCrlf(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
}
