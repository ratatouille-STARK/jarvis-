import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { buildLocalAgentPackageFiles } from './src/lib/agentPackage.ts';
import { CHROME_BG, CHROME_CONTENT_JS } from './src/lib/agentTemplates/chromeExtensionFiles.ts';
import { computeShouldAutoExecute, DEFAULT_PERMISSION_POLICY } from './src/lib/appHelpers.ts';
import {
  getOptionalGeminiClient,
  isGeminiConfigured,
  resolveGeminiApiKey,
  routeCognitiveChat,
} from './src/server/cloudRouter.ts';
import { createJarvisTools } from './src/server/jarvisTools.ts';
import { mapToolCallToProposalWithAdvice } from './src/server/proposalMappers.ts';
import { searchBestProductDeals } from './src/server/shoppingEngine.ts';
import { generateMusicCompositionDeliverable } from './src/server/studioEngine.ts';

const TOTAL_ROUNDS = 5;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHttpHealth(url, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.status > 0) {
        return res;
      }
    } catch (err) {
      lastErr = err;
    }
    await sleep(120);
  }
  throw new Error(`Timeout aguardando ${url}/health: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`);
}

async function stopChildProcess(child) {
  if (!child || child.killed || child.exitCode !== null) return;
  child.kill('SIGTERM');
  const exited = await Promise.race([
    new Promise((resolve) => child.once('exit', () => resolve(true))),
    sleep(2500).then(() => false),
  ]);
  if (!exited && child.exitCode === null) {
    child.kill('SIGKILL');
    await sleep(200);
  }
}

async function runSingleRound(roundIdx) {
  const basePort = 19700 + roundIdx * 20;
  const fallbackBasePort = basePort + 10;
  const dynamicOrigin = `https://ais-dev-stress-round-${roundIdx}.us-west2.run.app`;
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), `jarvis-stress-r${roundIdx}-`));
  const tmpDir = path.join(tmpRoot, 'jarvis-pc-agent (16)');
  await fs.mkdir(tmpDir, { recursive: true });
  const spawnedChildren = [];
  const serversToClose = [];

  try {
    // 1. Extrair pacote v6.0.0 dentro de pasta com espacos e parenteses e validar sintaxe
    const pkgFiles = buildLocalAgentPackageFiles(dynamicOrigin);
    for (const [relPath, content] of Object.entries(pkgFiles)) {
      assert.ok(
        !content.includes('de83df4f-363d-4c96-a9a3-fa6326cfd947'),
        `${relPath} nao deve conter applet ID antigo chumbado`
      );
      const destPath = path.join(tmpDir, relPath);
      await fs.mkdir(path.dirname(destPath), { recursive: true });
      await fs.writeFile(destPath, content, 'utf8');
    }

    for (const mjsName of [
      'agent.mjs',
      'agent-watchdog.mjs',
      'setup-jarvis.mjs',
      'connect-jarvis.mjs',
      'pair-browser.mjs',
      'chrome-extension/background.js',
      'chrome-extension/bridge-config.js',
      'chrome-extension/cockpit-relay.js',
      'chrome-extension/content.js',
    ]) {
      execFileSync(process.execPath, ['--check', path.join(tmpDir, mjsName)], { stdio: 'pipe' });
    }

    for (const batName of [
      'Conectar-Jarvis.bat',
      'instalar-autostart-windows.bat',
      'remover-autostart-windows.bat',
      'parear-no-navegador.bat',
      'iniciar-jarvis-agente.bat',
    ]) {
      const bat = await fs.readFile(path.join(tmpDir, batName), 'utf8');
      assert.ok(bat.includes('\r\n'), `${batName} deve usar CRLF`);
      assert.ok(!bat.replace(/=="\\"/g, '').includes('\\"'), `${batName} nao pode conter escape invalido \\" do cmd.exe`);
      assert.ok(!/\)\s*else\s*\(|^\s*if\b.*\(\s*$/im.test(bat), `${batName} nao pode usar bloco if (...) com caminhos`);
      assert.ok(!/^\s*(tle|\/d|et|9009)\s*$/im.test(bat), `${batName} nao pode ter comandos quebrados`);
    }

    const vbs = await fs.readFile(path.join(tmpDir, 'iniciar-oculto.vbs'), 'utf8');
    assert.ok(vbs.includes('\r\n'), 'iniciar-oculto.vbs deve usar CRLF');
    assert.ok(!vbs.includes('\\"'), 'iniciar-oculto.vbs nao pode conter escape JS \\"');
    assert.ok(vbs.includes('agent-watchdog.mjs'), 'iniciar-oculto.vbs deve apontar para agent-watchdog.mjs');

    const manifest = JSON.parse(
      await fs.readFile(path.join(tmpDir, 'chrome-extension/manifest.json'), 'utf8')
    );
    assert.equal(manifest.manifest_version, 3, 'Extensao Chrome deve ser MV3');
    assert.equal(manifest.version, '6.0.0', 'Manifesto deve estar na v6.0.0');
    assert.ok(
      manifest.content_scripts.some(
        (cs) => Array.isArray(cs.js) && cs.js.includes('cockpit-relay.js')
      ),
      'manifest.json deve registrar cockpit-relay.js'
    );

    // Executar setup-jarvis.mjs dentro da pasta com espacos e parenteses
    execFileSync(process.execPath, [path.join(tmpDir, 'setup-jarvis.mjs')], {
      cwd: tmpDir,
      stdio: 'pipe',
    });

    // 2. Subir agent.mjs na porta base efêmera
    const agentProc1 = spawn(process.execPath, [path.join(tmpDir, 'agent.mjs')], {
      cwd: tmpDir,
      env: { ...process.env, JARVIS_PORT: String(basePort), JARVIS_STRICT_PORT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    spawnedChildren.push(agentProc1);

    let agent1Stderr = '';
    agentProc1.stderr.on('data', (d) => {
      agent1Stderr += d.toString();
    });

    const baseUrl = `http://127.0.0.1:${basePort}`;
    const healthRes = await waitForHttpHealth(baseUrl, 9000);
    assert.equal(healthRes.status, 200, `Round ${roundIdx} /health falhou: ${agent1Stderr}`);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.version, '6.0.0');
    assert.equal(healthJson.port, basePort);
    assert.equal(healthJson.dadosSyncReady, true);
    assert.ok(typeof healthJson.pid === 'number' && healthJson.pid > 0);
    assert.ok(typeof healthJson.dirHash === 'string' && healthJson.dirHash.length >= 8);

    const activePortSaved = (await fs.readFile(path.join(tmpDir, '.jarvis-active-port'), 'utf8')).trim();
    assert.equal(Number(activePortSaved), basePort);

    // 3. Testar CORS + Private-Network em OPTIONS, 200 (/pair/claim), 401 (/status token invalido), 403 (chrome-extension /pair/claim), 404 (rota invalida)
    const optRes = await fetch(`${baseUrl}/status`, {
      method: 'OPTIONS',
      headers: {
        Origin: dynamicOrigin,
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Private-Network': 'true',
      },
    });
    assert.equal(optRes.status, 204);
    assert.equal(optRes.headers.get('access-control-allow-origin'), dynamicOrigin);
    assert.equal(optRes.headers.get('access-control-allow-private-network'), 'true');

    const claimRes = await fetch(`${baseUrl}/pair/claim`, {
      method: 'POST',
      headers: {
        Origin: dynamicOrigin,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ client: 'jarvis-stress-test' }),
    });
    assert.equal(claimRes.status, 200);
    assert.equal(claimRes.headers.get('access-control-allow-origin'), dynamicOrigin);
    assert.equal(claimRes.headers.get('access-control-allow-private-network'), 'true');
    const claimJson = await claimRes.json();
    assert.equal(claimJson.ok, true);
    assert.ok(typeof claimJson.token === 'string' && claimJson.token.length >= 32);

    const badAuthRes = await fetch(`${baseUrl}/status`, {
      headers: {
        Origin: dynamicOrigin,
        Authorization: 'Bearer wrong_token_stress',
      },
    });
    assert.equal(badAuthRes.status, 401);
    assert.equal(badAuthRes.headers.get('access-control-allow-origin'), dynamicOrigin);
    assert.equal(badAuthRes.headers.get('access-control-allow-private-network'), 'true');

    const extClaimForbiddenRes = await fetch(`${baseUrl}/pair/claim`, {
      method: 'POST',
      headers: {
        Origin: 'chrome-extension://abcdefabcdefabcdefabcdefabcdefab',
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(extClaimForbiddenRes.status, 403);
    assert.equal(
      extClaimForbiddenRes.headers.get('access-control-allow-origin'),
      'chrome-extension://abcdefabcdefabcdefabcdefabcdefab'
    );
    assert.equal(extClaimForbiddenRes.headers.get('access-control-allow-private-network'), 'true');

    const evilOriginRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://evil-attacker.example.com' },
    });
    assert.equal(evilOriginRes.status, 403);
    assert.equal(evilOriginRes.headers.get('access-control-allow-origin'), null);

    const notFoundRes = await fetch(`${baseUrl}/rota-inexistente-stress`, {
      headers: {
        Origin: dynamicOrigin,
        Authorization: `Bearer ${claimJson.token}`,
      },
    });
    assert.equal(notFoundRes.status, 404);
    assert.equal(notFoundRes.headers.get('access-control-allow-origin'), dynamicOrigin);
    assert.equal(notFoundRes.headers.get('access-control-allow-private-network'), 'true');

    // 4. Testar /status autenticado + /dados/sync & /dados/load (persistência local entre contas)
    const statusOkRes = await fetch(`${baseUrl}/status`, {
      headers: {
        Origin: dynamicOrigin,
        Authorization: `Bearer ${claimJson.token}`,
      },
    });
    assert.equal(statusOkRes.status, 200);
    const statusOkJson = await statusOkRes.json();
    assert.equal(statusOkJson.ok, true);
    assert.equal(statusOkJson.version, '6.0.0');
    assert.equal(statusOkJson.port, basePort);

    const sampleMemories = [{ id: `mem_r${roundIdx}`, category: 'project', title: 'Teste Stress', content: `Round ${roundIdx}` }];
    const sampleMcps = [{ id: `mcp_r${roundIdx}`, name: 'Context7 MCP', enabled: true }];
    const sampleEvos = [{ id: `evo_r${roundIdx}`, title: 'Skill Teste', status: 'approved' }];
    const syncRes = await fetch(`${baseUrl}/dados/sync`, {
      method: 'POST',
      headers: {
        Origin: dynamicOrigin,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${claimJson.token}`,
      },
      body: JSON.stringify({
        data: {
          memories: sampleMemories,
          skills: [{ id: `sk_r${roundIdx}`, title: 'Skill Teste' }],
          mcpServers: sampleMcps,
          evolutionProposals: sampleEvos,
          settings: { visualTheme: 'jarvis', round: roundIdx },
        },
      }),
    });
    assert.equal(syncRes.status, 200);
    const syncJson = await syncRes.json();
    assert.equal(syncJson.ok, true);
    assert.ok(Array.isArray(syncJson.savedKeys) && syncJson.savedKeys.includes('memories'));
    assert.ok(syncJson.savedKeys.includes('mcpServers'));
    assert.ok(syncJson.savedKeys.includes('evolutionProposals'));

    const loadRes = await fetch(`${baseUrl}/dados/load`, {
      headers: {
        Origin: dynamicOrigin,
        Authorization: `Bearer ${claimJson.token}`,
      },
    });
    assert.equal(loadRes.status, 200);
    const loadJson = await loadRes.json();
    assert.equal(loadJson.ok, true);
    assert.equal(loadJson.data.memories[0].id, `mem_r${roundIdx}`);
    assert.equal(loadJson.data.mcpServers[0].id, `mcp_r${roundIdx}`);
    assert.equal(loadJson.data.evolutionProposals[0].id, `evo_r${roundIdx}`);
    assert.equal(loadJson.data.settings.round, roundIdx);

    // 4b. Testar /dados/backup-auto (GET inicial -> POST snapshot completo -> arquivo em disco -> GET restauracao)
    const emptyAutoBackupRes = await fetch(`${baseUrl}/dados/backup-auto`, {
      headers: {
        Origin: dynamicOrigin,
        Authorization: `Bearer ${claimJson.token}`,
      },
    });
    assert.equal(emptyAutoBackupRes.status, 200);
    const emptyAutoBackupJson = await emptyAutoBackupRes.json();
    assert.equal(emptyAutoBackupJson.ok, true);
    assert.equal(emptyAutoBackupJson.exists, false);

    const fullSnapshot = {
      schemaVersion: '6.0.0',
      settings: { voiceName: 'Charon', visualTheme: 'jarvis', round: roundIdx },
      memories: sampleMemories,
      skills: [{ id: `sk_r${roundIdx}`, title: 'Skill Teste', domain: 'code', summary: 'Resumo', validatedScript: 'echo ok' }],
      episodes: [{ id: `ep_r${roundIdx}`, sessionLabel: 'Sessão Teste', summary: 'Resumo', transcriptText: '[Você]: oi', turnCount: 2 }],
      workspaces: [{ id: `ws_r${roundIdx}`, slug: 'projeto-teste', name: 'Projeto Teste' }],
      mcpServers: sampleMcps,
      evolutionProposals: sampleEvos,
      chatThreads: [{ id: 'thread_1', title: 'Conversa', messages: [] }],
    };
    const saveAutoBackupRes = await fetch(`${baseUrl}/dados/backup-auto`, {
      method: 'POST',
      headers: {
        Origin: dynamicOrigin,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${claimJson.token}`,
      },
      body: JSON.stringify({ snapshot: fullSnapshot }),
    });
    assert.equal(saveAutoBackupRes.status, 200);
    const saveAutoBackupJson = await saveAutoBackupRes.json();
    assert.equal(saveAutoBackupJson.ok, true);
    assert.equal(saveAutoBackupJson.file, 'dados/jarvis-cerebro-auto.json');

    const autoBackupDiskRaw = await fs.readFile(path.join(tmpDir, 'dados/jarvis-cerebro-auto.json'), 'utf8');
    const autoBackupDisk = JSON.parse(autoBackupDiskRaw);
    assert.equal(autoBackupDisk.snapshot.workspaces[0].id, `ws_r${roundIdx}`);

    const getAutoBackupRes = await fetch(`${baseUrl}/dados/backup-auto`, {
      headers: {
        Origin: dynamicOrigin,
        Authorization: `Bearer ${claimJson.token}`,
      },
    });
    assert.equal(getAutoBackupRes.status, 200);
    const getAutoBackupJson = await getAutoBackupRes.json();
    assert.equal(getAutoBackupJson.ok, true);
    assert.equal(getAutoBackupJson.exists, true);
    assert.equal(getAutoBackupJson.snapshot.memories[0].id, `mem_r${roundIdx}`);
    assert.equal(getAutoBackupJson.snapshot.workspaces[0].name, 'Projeto Teste');
    assert.equal(getAutoBackupJson.snapshot.settings.voiceName, 'Charon');

    const newDynamicAppUrl = `https://aistudio.google.com/apps/stress-account-${roundIdx}?showPreview=true`;
    const appUrlSyncRes = await fetch(`${baseUrl}/config/app-url`, {
      method: 'POST',
      headers: {
        Origin: dynamicOrigin,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${claimJson.token}`,
      },
      body: JSON.stringify({ cockpitUrl: newDynamicAppUrl }),
    });
    assert.equal(appUrlSyncRes.status, 200);
    const appUrlSyncJson = await appUrlSyncRes.json();
    assert.equal(appUrlSyncJson.ok, true);
    assert.equal(appUrlSyncJson.cockpitUrl, newDynamicAppUrl);

    await stopChildProcess(agentProc1);

    // 5. Testar fallback automatico de porta quando fallbackBasePort está ocupada (simulando processo preso/zombie)
    const blockerServer = http.createServer((_req, res) => {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Legacy zombie 401' }));
    });
    serversToClose.push(blockerServer);
    await new Promise((resolve) => blockerServer.listen(fallbackBasePort, '127.0.0.1', resolve));

    const zombieHealth = await fetch(`http://127.0.0.1:${fallbackBasePort}/health`);
    assert.equal(zombieHealth.status, 401);

    const agentProc2 = spawn(process.execPath, [path.join(tmpDir, 'agent.mjs')], {
      cwd: tmpDir,
      env: { ...process.env, JARVIS_PORT: String(fallbackBasePort), JARVIS_STRICT_PORT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    spawnedChildren.push(agentProc2);

    const fallbackPort = fallbackBasePort + 1;
    const fallbackUrl = `http://127.0.0.1:${fallbackPort}`;
    const fbHealthRes = await waitForHttpHealth(fallbackUrl, 9000);
    assert.equal(fbHealthRes.status, 200);
    const fbHealthJson = await fbHealthRes.json();
    assert.equal(fbHealthJson.ok, true);
    assert.equal(fbHealthJson.port, fallbackPort);

    const activeFallbackSaved = (await fs.readFile(path.join(tmpDir, '.jarvis-active-port'), 'utf8')).trim();
    assert.equal(Number(activeFallbackSaved), fallbackPort);

    const fbStatusRes = await fetch(`${fallbackUrl}/status`, {
      headers: {
        Origin: dynamicOrigin,
        Authorization: `Bearer ${claimJson.token}`,
      },
    });
    assert.equal(fbStatusRes.status, 200);

    // 6. Testar fallback multi-origem da chave Gemini + degradacao limpa sem chave
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevApi = process.env.API_KEY;
    const prevOr = process.env.OPENROUTER_API_KEY;
    const prevGroq = process.env.GROQ_API_KEY;
    try {
      delete process.env.GEMINI_API_KEY;
      process.env.API_KEY = `test_fallback_key_round_${roundIdx}`;
      assert.equal(resolveGeminiApiKey(), `test_fallback_key_round_${roundIdx}`);
      assert.equal(isGeminiConfigured(), true);
      assert.ok(getOptionalGeminiClient() !== null);

      if (roundIdx === 1) {
        delete process.env.API_KEY;
        delete process.env.OPENROUTER_API_KEY;
        delete process.env.GROQ_API_KEY;
        if (!resolveGeminiApiKey()) {
          assert.equal(getOptionalGeminiClient(), null);
          const chatRes = await routeCognitiveChat({
            messages: [{ role: 'user', text: 'Olá Jarvis, tudo bem?' }],
            systemInstruction: 'Responda em português.',
            tools: [],
            cognitiveMode: 'balanced',
          });
          assert.ok(typeof chatRes.replyText === 'string' && chatRes.replyText.length > 10);

          const musicRes = await generateMusicCompositionDeliverable({
            geminiClient: null,
            prompt: 'Música synthwave sobre código limpo',
            crossReviewEnabled: false,
          });
          assert.equal(musicRes.deliverable.kind, 'music_composition');

          const dealRes = await searchBestProductDeals({
            geminiClient: null,
            query: 'SSD NVMe 1TB',
          });
          assert.ok(Array.isArray(dealRes.verifiedUrls) && dealRes.verifiedUrls.length > 0);
        }
      }
    } finally {
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
      if (prevApi === undefined) delete process.env.API_KEY;
      else process.env.API_KEY = prevApi;
      if (prevOr === undefined) delete process.env.OPENROUTER_API_KEY;
      else process.env.OPENROUTER_API_KEY = prevOr;
      if (prevGroq === undefined) delete process.env.GROQ_API_KEY;
      else process.env.GROQ_API_KEY = prevGroq;
    }
  } finally {
    for (const child of spawnedChildren) {
      await stopChildProcess(child);
    }
    for (const srv of serversToClose) {
      await new Promise((resolve) => srv.close(() => resolve()));
    }
    await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  }
}

async function main() {
  console.log(`Iniciando bateria de estresse Jarvis v6.0.0 (${TOTAL_ROUNDS} rodadas consecutivas)...`);
  let passed = 0;
  for (let round = 1; round <= TOTAL_ROUNDS; round++) {
    const t0 = Date.now();
    await runSingleRound(round);
    passed++;
    console.log(`[PASS] Rodada ${round}/${TOTAL_ROUNDS} concluida em ${Date.now() - t0}ms`);
  }
  // 7. Verificar tools de auto-evolucao, acoes imediatas YouTube/Chrome e Extensao Chrome Bridge
  for (const agentFlag of [false, true]) {
    const tools = createJarvisTools(agentFlag);
    const names = new Set(tools.map((t) => t.name));
    assert.ok(names.has('list_pending_evolutions'));
    assert.ok(names.has('approve_evolution_proposals'));
    assert.ok(names.has('reject_evolution_proposals'));
    const chromeTool = tools.find((t) => t.name === 'propose_chrome_control');
    assert.ok(chromeTool?.parameters?.properties?.command?.enum?.includes('skip_ad'));
    assert.ok(chromeTool?.parameters?.properties?.command?.enum?.includes('toggle_fullscreen'));
    assert.ok(chromeTool?.parameters?.properties?.command?.enum?.includes('seek_forward'));
    assert.ok(chromeTool?.parameters?.properties?.command?.enum?.includes('seek_backward'));
  }

  for (const cmd of ['skip_ad', 'enter_fullscreen', 'toggle_fullscreen', 'toggle_play_pause', 'seek_forward', 'seek_backward']) {
    const prop = mapToolCallToProposalWithAdvice({ name: 'propose_chrome_control', args: { command: cmd, reason: 'Teste direto' } }, []);
    assert.equal(prop.autoExecute, true, `${cmd} deve ter autoExecute: true`);
    assert.equal(computeShouldAutoExecute(prop, DEFAULT_PERMISSION_POLICY), true, `${cmd} deve executar imediatamente sem pedir permissao`);
  }
  const ytProp = mapToolCallToProposalWithAdvice({ name: 'propose_browser_youtube', args: { action: 'search_youtube', queryOrUrl: 'lo-fi coding', reason: 'Abrir video' } }, []);
  assert.equal(ytProp.autoExecute, true);
  assert.equal(computeShouldAutoExecute(ytProp, DEFAULT_PERMISSION_POLICY), true);

  const closeTabProp = mapToolCallToProposalWithAdvice({ name: 'propose_chrome_control', args: { command: 'close_tab', reason: 'Fechar aba' } }, []);
  assert.equal(closeTabProp.autoExecute, false);
  assert.equal(computeShouldAutoExecute(closeTabProp, DEFAULT_PERMISSION_POLICY), false);

  assert.ok(CHROME_CONTENT_JS.includes('ok: skipped'), 'skip_ad no Chrome Content deve retornar ok: skipped');
  assert.ok(CHROME_BG.includes('*://*.youtube.com/*'), 'Chrome background deve buscar YouTube em todas as janelas');

  console.log(`RESULTADO FINAL: ${passed}/${TOTAL_ROUNDS} PASS`);
}

main().catch((err) => {
  console.error('[FAIL] Erro no teste de estresse Jarvis:', err);
  process.exit(1);
});
