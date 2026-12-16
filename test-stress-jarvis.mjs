import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { buildLocalAgentPackageFiles } from './src/lib/agentPackage.ts';
import { isGeminiConfigured, resolveGeminiApiKey } from './src/server/cloudRouter.ts';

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
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), `jarvis-stress-r${roundIdx}-`));
  const spawnedChildren = [];
  const serversToClose = [];

  try {
    // 1. Extrair pacote v6.0.0 gerado e validar sintaxe de todos os arquivos
    const pkgFiles = buildLocalAgentPackageFiles(dynamicOrigin);
    for (const [relPath, content] of Object.entries(pkgFiles)) {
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
    ]) {
      execFileSync(process.execPath, ['--check', path.join(tmpDir, mjsName)], { stdio: 'pipe' });
    }

    const connectBat = await fs.readFile(path.join(tmpDir, 'Conectar-Jarvis.bat'), 'utf8');
    assert.ok(connectBat.includes('\r\n'), 'Conectar-Jarvis.bat deve usar CRLF');
    assert.ok(!/^\s*(tle|\/d|et|9009)\s*$/im.test(connectBat), 'Conectar-Jarvis.bat nao pode ter comandos quebrados');
    assert.ok(connectBat.includes('connect-jarvis.mjs'), 'Conectar-Jarvis.bat deve chamar connect-jarvis.mjs');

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
          settings: { visualTheme: 'jarvis', round: roundIdx },
        },
      }),
    });
    assert.equal(syncRes.status, 200);
    const syncJson = await syncRes.json();
    assert.equal(syncJson.ok, true);
    assert.ok(Array.isArray(syncJson.savedKeys) && syncJson.savedKeys.includes('memories'));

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
    assert.equal(loadJson.data.settings.round, roundIdx);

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

    // 6. Testar fallback multi-origem da chave Gemini no servidor
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevApi = process.env.API_KEY;
    try {
      delete process.env.GEMINI_API_KEY;
      process.env.API_KEY = `test_fallback_key_round_${roundIdx}`;
      assert.equal(resolveGeminiApiKey(), `test_fallback_key_round_${roundIdx}`);
      assert.equal(isGeminiConfigured(), true);
    } finally {
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
      if (prevApi === undefined) delete process.env.API_KEY;
      else process.env.API_KEY = prevApi;
    }
  } finally {
    for (const child of spawnedChildren) {
      await stopChildProcess(child);
    }
    for (const srv of serversToClose) {
      await new Promise((resolve) => srv.close(() => resolve()));
    }
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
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
  console.log(`RESULTADO FINAL: ${passed}/${TOTAL_ROUNDS} PASS`);
}

main().catch((err) => {
  console.error('[FAIL] Erro no teste de estresse Jarvis:', err);
  process.exit(1);
});
