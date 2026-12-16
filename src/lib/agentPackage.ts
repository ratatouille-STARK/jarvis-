import JSZip from 'jszip';
import {
  isValidAiStudioAppUrl,
  resolveExternalCockpitUrl,
  toWindowsCrlf,
} from './agentTemplates/constants.ts';
import { buildAgentMjs, WATCHDOG_MJS } from './agentTemplates/agentRuntimeMjs.ts';
import {
  buildConnectJarvisBat,
  buildInstallAutostartBat,
  buildPairBrowserBat,
  HIDDEN_VBS,
  README_TXT,
  REMOVE_AUTOSTART_BAT,
  START_BAT,
  START_SH,
  WINDOWS_VOICE_DAEMON_PS1,
} from './agentTemplates/batScripts.ts';
import {
  CHROME_BG,
  CHROME_BRIDGE_CONFIG_JS,
  CHROME_COCKPIT_RELAY_JS,
  CHROME_CONTENT_JS,
  CHROME_MANIFEST,
} from './agentTemplates/chromeExtensionFiles.ts';
import {
  buildConnectJarvisMjs,
  buildPairBrowserMjs,
  buildSetupJarvisMjs,
} from './agentTemplates/launchersMjs.ts';

export {
  AI_STUDIO_APP_URL,
  detectInitialAiStudioAppUrl,
  isValidAiStudioAppUrl,
} from './agentTemplates/constants.ts';

export function buildLocalAgentPackageFiles(
  cockpitUrl?: string,
  customAiStudioUrl?: string
): Record<string, string> {
  let cockpitOrigin = 'http://localhost:3000';
  if (typeof window !== 'undefined' && /^https?:\/\//i.test(window.location.origin)) {
    cockpitOrigin = window.location.origin;
  }
  if (cockpitUrl && /^https?:\/\//i.test(cockpitUrl)) {
    try {
      const rawParsed = new URL(cockpitUrl.split('#')[0]);
      if (
        rawParsed.hostname.endsWith('.run.app') ||
        rawParsed.hostname === 'aistudio.google.com' ||
        rawParsed.hostname === 'localhost' ||
        rawParsed.hostname === '127.0.0.1'
      ) {
        cockpitOrigin = rawParsed.origin;
      }
    } catch {
      // Mantém origin detectada
    }
  }

  const cleanCockpitUrl = isValidAiStudioAppUrl(customAiStudioUrl)
    ? customAiStudioUrl.trim().split('#')[0]
    : resolveExternalCockpitUrl(cockpitUrl);

  const rawFiles: Record<string, string> = {
    'agent.mjs': buildAgentMjs(cockpitOrigin, cleanCockpitUrl),
    'agent-watchdog.mjs': WATCHDOG_MJS,
    'setup-jarvis.mjs': buildSetupJarvisMjs(cleanCockpitUrl, cockpitOrigin),
    'connect-jarvis.mjs': buildConnectJarvisMjs(cleanCockpitUrl),
    'Conectar-Jarvis.bat': buildConnectJarvisBat(),
    'pair-browser.mjs': buildPairBrowserMjs(cleanCockpitUrl),
    'windows-voice-daemon.ps1': WINDOWS_VOICE_DAEMON_PS1,
    'iniciar-oculto.vbs': HIDDEN_VBS,
    'instalar-autostart-windows.bat': buildInstallAutostartBat(),
    'remover-autostart-windows.bat': REMOVE_AUTOSTART_BAT,
    'parear-no-navegador.bat': buildPairBrowserBat(),
    'iniciar-jarvis-agente.bat': START_BAT,
    'iniciar-jarvis-agente.sh': START_SH,
    'LEIA-ME.txt': README_TXT,
    'chrome-extension/manifest.json': CHROME_MANIFEST,
    'chrome-extension/bridge-config.js': CHROME_BRIDGE_CONFIG_JS,
    'chrome-extension/cockpit-relay.js': CHROME_COCKPIT_RELAY_JS,
    'chrome-extension/content.js': CHROME_CONTENT_JS,
    'chrome-extension/background.js': CHROME_BG,
  };

  for (const [key, val] of Object.entries(rawFiles)) {
    if (key.endsWith('.bat') || key.endsWith('.vbs') || key.endsWith('.ps1')) {
      rawFiles[key] = toWindowsCrlf(val);
    }
  }
  return rawFiles;
}

export async function downloadLocalAgentZip(
  cockpitUrl?: string,
  customAiStudioUrl?: string
): Promise<void> {
  const files = buildLocalAgentPackageFiles(cockpitUrl, customAiStudioUrl);
  const zip = new JSZip();
  for (const [filePath, content] of Object.entries(files)) {
    zip.file(filePath, content);
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'jarvis-pc-agent.zip';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
