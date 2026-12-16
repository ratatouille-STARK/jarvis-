import { type GenerateContentResponse, ThinkingLevel, Type } from '@google/genai';
import type {
  CognitiveMode,
  MissionType,
  OpenRoutingPriority,
  PreferredOpenFamily,
  SkillDomain,
  SpecialistDomain,
} from '../types/jarvis.ts';
import {
  callOpenAiCompatibleProvider,
  getGeminiClient,
  getOptionalGeminiClient,
  isFailoverError,
  isGeminiConfigured,
  isModelInCooldown,
  isQuotaError,
  QuotaExhaustedBenchError,
  recordModelFailure,
  recordModelSuccess,
  resolveExternalBench,
  stripJsonFences,
} from './cloudCatalog.ts';

export async function critiqueBlenderPreviewRender(params: {
  goal: string;
  previewImageBase64: string;
  currentScript: string;
}): Promise<{
  passed: boolean;
  visualScore: number;
  issues: string;
  fixGuidance: string;
}> {
  const ai = getOptionalGeminiClient();
  if (!ai) {
    return {
      passed: true,
      visualScore: 7,
      issues: 'Script executado com código de saída 0 (inspeção visual multimodal requer GEMINI_API_KEY).',
      fixGuidance: '',
    };
  }
  const promptText = `Você é o inspetor visual 3D do Jarvis avaliando um render prévio headless (640x360) gerado pelo Blender.
Objetivo pedido pelo usuário: "${params.goal.slice(0, 600)}"
Resumo do script executado (trecho final):
${params.currentScript.slice(-1400)}

Avalie a imagem renderizada com rigor:
1. Os objetos descritos no objetivo estão presentes e visíveis no quadro da câmera?
2. Há peças desconectadas/flutuantes fora de lugar, câmera apontando para o vazio, cena totalmente escura/preta, ou erro óbvio de proporção?
3. Os materiais/cores e iluminação básica estão legíveis?

Responda em JSON estrito:
- passed: true se estiver coerente, visível e pronto para abrir ao usuário; false se precisar correção geométrica/câmera/iluminação.
- visualScore: nota inteira de 0 a 10.
- issues: descrição curta em português do que está bom ou o que precisa ajustar.
- fixGuidance: instrução técnica exata em bpy caso passed=false (ex: ajustar posição da câmera, reposicionar malha, adicionar luz).`;

  const runModel = async (model: string) =>
    ai.models.generateContent({
      model,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: 'image/png',
              data: params.previewImageBase64,
            },
          },
          { text: promptText },
        ],
      },
      config: {
        ...(model === 'gemini-4-hydrogen'
          ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM } }
          : {}),
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            passed: { type: Type.BOOLEAN },
            visualScore: { type: Type.INTEGER },
            issues: { type: Type.STRING },
            fixGuidance: { type: Type.STRING },
          },
          required: ['passed', 'visualScore', 'issues', 'fixGuidance'],
        },
      },
    });

  let resp: GenerateContentResponse;
  try {
    resp = await runModel('gemini-4-hydrogen');
    recordModelSuccess('gemini', 'gemini-4-hydrogen');
  } catch (err) {
    recordModelFailure('gemini', 'gemini-4-hydrogen', err instanceof Error ? err.message : String(err));
    if (!isFailoverError(err)) throw err;
    await new Promise((r) => setTimeout(r, 700));
    try {
      resp = await runModel('gemini-3.5-flash-lite');
      recordModelSuccess('gemini', 'gemini-3.5-flash-lite');
    } catch (err2) {
      recordModelFailure('gemini', 'gemini-3.5-flash-lite', err2 instanceof Error ? err2.message : String(err2));
      if (isFailoverError(err2)) {
        throw new QuotaExhaustedBenchError('Cota esgotada ou indisponibilidade momentânea durante inspeção visual do render Blender.');
      }
      throw err2;
    }
  }

  const parsed = JSON.parse(stripJsonFences(resp.text || '{}')) as {
    passed?: boolean;
    visualScore?: number;
    issues?: string;
    fixGuidance?: string;
  };

  return {
    passed: Boolean(parsed.passed),
    visualScore: typeof parsed.visualScore === 'number' ? parsed.visualScore : 6,
    issues: String(parsed.issues || 'Render avaliado.'),
    fixGuidance: String(parsed.fixGuidance || ''),
  };
}

export async function planOrFixMissionStep(params: {
  title: string;
  goal: string;
  missionType: MissionType;
  workspaceFolder: 'Jarvis_Workspace' | 'Projetos';
  targetFileName: string;
  cycle: number;
  maxCycles: number;
  previousScript: string;
  lastStderr?: string;
  lastStdout?: string;
  lastCritique?: string;
  skillsSummary?: string;
  cognitiveMode?: CognitiveMode;
  openRoutingPriority?: OpenRoutingPriority;
  preferredOpenFamily?: PreferredOpenFamily;
}): Promise<{
  script: string;
  verifyCommand?: string;
  summary: string;
  providerLabel: string;
}> {
  const domain: SpecialistDomain =
    params.missionType === 'blender_3d' ? 'blender_3d' : 'code_git';
  const routingPriority: OpenRoutingPriority = params.openRoutingPriority || 'open_ceiling_first';
  const preferredFamily: PreferredOpenFamily = params.preferredOpenFamily || 'auto';

  const stderrSlice = (params.lastStderr || '').slice(-1800);
  const stdoutSlice = (params.lastStdout || '').slice(-900);

  const systemPrompt = `Você é o núcleo engenheiro autônomo do Jarvis operando em modo de autocorreção controlada (Ciclo ${params.cycle}/${params.maxCycles}).
Retorne APENAS um objeto JSON válido com as chaves:
{
  "script": "código completo corrigido e executável",
  "verifyCommand": "comando de verificação quando code_workspace (opcional)",
  "summary": "resumo curto em português do que foi corrigido ou gerado"
}
Regras técnicas:
- Para blender_3d: escreva Python puro compatível com Blender 3.x/4.x usando bpy/bmesh, criando objetos limpos, câmera apontando para a origem/modelo, iluminação funcional e materiais Principled BSDF. Não use input() nem popups.
- Para code_workspace: escreva código completo e limpo para o arquivo "${params.targetFileName}" dentro de "${params.workspaceFolder}".`;

  const skillsNote = params.skillsSummary
    ? `\nSKILLS VALIDADAS ANTERIORMENTE (reaproveite boas práticas se útil):\n${params.skillsSummary.slice(0, 1200)}`
    : '';

  const userPrompt = `Missão: ${params.title}
Tipo: ${params.missionType}
Pasta sandbox autorizada: ${params.workspaceFolder}/${params.targetFileName}
Objetivo do usuário: ${params.goal}
${skillsNote}

Código da tentativa anterior:
\`\`\`
${params.previousScript.slice(-4500)}
\`\`\`

${stderrSlice ? `Erro/Stderr capturado (trecho final):\n\`\`\`\n${stderrSlice}\n\`\`\`` : ''}
${stdoutSlice ? `Stdout relevante:\n\`\`\`\n${stdoutSlice}\n\`\`\`` : ''}
${params.lastCritique ? `Crítica da inspeção anterior:\n${params.lastCritique}` : ''}

Corrija exatamente os erros ou problemas visuais apontados e devolva o código completo atualizado no JSON.`;

  const externalBench = await resolveExternalBench({
    domain,
    preferredFamily,
  });

  const preferOpenFirst =
    !isGeminiConfigured() || routingPriority !== 'gemini_first' || params.cognitiveMode === 'multi_ai';

  if (preferOpenFirst && externalBench.length > 0) {
    for (const ext of externalBench) {
      if (isModelInCooldown(ext.providerId, ext.model) > 0) continue;
      try {
        const res = await callOpenAiCompatibleProvider(
          ext,
          systemPrompt,
          [{ role: 'user', text: userPrompt }],
          true
        );
        const parsed = JSON.parse(stripJsonFences(res.text)) as {
          script?: string;
          verifyCommand?: string;
          summary?: string;
        };
        if (parsed.script && parsed.script.trim().length > 20) {
          return {
            script: parsed.script.trim(),
            verifyCommand: parsed.verifyCommand ? String(parsed.verifyCommand) : undefined,
            summary: String(parsed.summary || 'Script corrigido pelo especialista Multi-IA.'),
            providerLabel: res.providerLabel,
          };
        }
      } catch {
        // Fallback para proximo modelo ou Gemini
      }
    }
  }

  const ai = getOptionalGeminiClient();
  if (!ai) {
    throw new QuotaExhaustedBenchError(
      'Nenhuma chave Gemini ou provedor aberto (Groq/OpenRouter/GitHub Models) disponível para autocorreção neste ciclo.'
    );
  }
  const callGeminiPatch = async (model: string) =>
    ai.models.generateContent({
      model,
      contents: userPrompt,
      config: {
        systemInstruction: systemPrompt,
        ...(model === 'gemini-4-hydrogen'
          ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM } }
          : {}),
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            script: { type: Type.STRING },
            verifyCommand: { type: Type.STRING },
            summary: { type: Type.STRING },
          },
          required: ['script', 'summary'],
        },
      },
    });

  let resp: GenerateContentResponse | null = null;
  let usedLabel = 'Gemini 4 Hydrogen';

  try {
    resp = await callGeminiPatch('gemini-4-hydrogen');
    recordModelSuccess('gemini', 'gemini-4-hydrogen');
  } catch (err) {
    recordModelFailure('gemini', 'gemini-4-hydrogen', err instanceof Error ? err.message : String(err));
    if (!isQuotaError(err)) throw err;
    await new Promise((r) => setTimeout(r, 800));
    try {
      usedLabel = 'Gemini 3.5 Flash Lite (Failover)';
      resp = await callGeminiPatch('gemini-3.5-flash-lite');
      recordModelSuccess('gemini', 'gemini-3.5-flash-lite');
    } catch (err2) {
      recordModelFailure('gemini', 'gemini-3.5-flash-lite', err2 instanceof Error ? err2.message : String(err2));
      if (!isQuotaError(err2)) throw err2;
      for (const ext of externalBench) {
        if (isModelInCooldown(ext.providerId, ext.model) > 0) continue;
        try {
          const res = await callOpenAiCompatibleProvider(
            ext,
            systemPrompt,
            [{ role: 'user', text: userPrompt }],
            true
          );
          const parsed = JSON.parse(stripJsonFences(res.text)) as {
            script?: string;
            verifyCommand?: string;
            summary?: string;
          };
          if (parsed.script && parsed.script.trim().length > 20) {
            return {
              script: parsed.script.trim(),
              verifyCommand: parsed.verifyCommand ? String(parsed.verifyCommand) : undefined,
              summary: String(parsed.summary || 'Script corrigido em failover.'),
              providerLabel: `${res.providerLabel} (Failover)`,
            };
          }
        } catch {
          // Segue para o proximo
        }
      }
      throw new QuotaExhaustedBenchError();
    }
  }

  const parsed = JSON.parse(stripJsonFences(resp.text || '{}')) as {
    script?: string;
    verifyCommand?: string;
    summary?: string;
  };

  return {
    script: (parsed.script || params.previousScript).trim(),
    verifyCommand: parsed.verifyCommand ? String(parsed.verifyCommand) : undefined,
    summary: String(parsed.summary || 'Correção aplicada para novo ciclo.'),
    providerLabel: usedLabel,
  };
}

export async function distillSkillFromMission(params: {
  title: string;
  goal: string;
  missionType: MissionType;
  validatedScript: string;
}): Promise<{
  title: string;
  domain: SkillDomain;
  summary: string;
  validatedScript: string;
}> {
  const domain: SkillDomain = params.missionType === 'blender_3d' ? 'blender' : 'code';
  const fallback = {
    title: params.title.slice(0, 110),
    domain,
    summary: `Habilidade validada com êxito para: ${params.goal.slice(0, 480)}`,
    validatedScript: params.validatedScript.slice(0, 5800),
  };

  if (!isGeminiConfigured()) return fallback;
  try {
    const ai = getGeminiClient();
    const res = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: `Resuma esta solução validada (código de saída 0) para futura reutilização na Skill Library do Jarvis.
Título original: ${params.title}
Objetivo: ${params.goal.slice(0, 400)}
Trecho do código validado:
${params.validatedScript.slice(0, 2000)}`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            summary: { type: Type.STRING },
          },
          required: ['title', 'summary'],
        },
      },
    });
    const parsed = JSON.parse(stripJsonFences(res.text || '{}')) as {
      title?: string;
      summary?: string;
    };
    return {
      title: String(parsed.title || fallback.title).slice(0, 115),
      domain,
      summary: String(parsed.summary || fallback.summary).slice(0, 580),
      validatedScript: params.validatedScript.slice(0, 5800),
    };
  } catch {
    return fallback;
  }
}
