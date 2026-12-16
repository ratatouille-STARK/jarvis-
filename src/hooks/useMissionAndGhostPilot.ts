import type React from 'react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import { saveValidatedSkill } from '../lib/cerebroStore';
import {
  captureScreenPeekClient,
  executeViaLocalAgent,
  openBlenderGui,
  runLocalMissionBlender,
  runLocalMissionCheck,
} from '../lib/localBridge';
import { extractVideoKeyframes } from '../lib/videoFrameExtractor';
import type {
  AuditEntry,
  AutonomousMission,
  ChatMessage,
  CognitiveMode,
  LocalAgentStatus,
  OpenRoutingPriority,
  PreferredOpenFamily,
  ProposedAction,
  SkillDomain,
  StudioDeliverable,
  ValidatedSkill,
} from '../types/jarvis';

interface UseMissionAndGhostPilotParams {
  agentStatus: LocalAgentStatus;
  agentUrl: string;
  agentToken: string;
  ghostPilotMaxSteps: number;
  defaultMissionCycles: number;
  activeWorkspaceId: string;
  skillsSummaryFallback: string;
  cognitiveMode: CognitiveMode;
  openRoutingPriority: OpenRoutingPriority;
  preferredOpenFamily: PreferredOpenFamily;
  liveScreenMonitor: boolean;
  setLiveScreenMonitor: Dispatch<SetStateAction<boolean>>;
  latestContextRef: MutableRefObject<{ userUid: string | null }>;
  setUiNotice: Dispatch<SetStateAction<string | null>>;
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  setProposedActions: Dispatch<SetStateAction<ProposedAction[]>>;
  setMissions: Dispatch<SetStateAction<AutonomousMission[]>>;
  setSkills: Dispatch<SetStateAction<ValidatedSkill[]>>;
  setRightDrawerOpen: Dispatch<SetStateAction<boolean>>;
  setLeftDrawerOpen: Dispatch<SetStateAction<boolean>>;
  setActiveStudioDeliverable: Dispatch<SetStateAction<StudioDeliverable | null>>;
  handleApproveAction: (action: ProposedAction) => Promise<{ ok: boolean; output: string } | void>;
  recordAudit: (entry: Omit<AuditEntry, 'id' | 'timestamp'>) => Promise<void>;
}

export function useMissionAndGhostPilot({
  agentStatus,
  agentUrl,
  agentToken,
  ghostPilotMaxSteps,
  defaultMissionCycles,
  activeWorkspaceId,
  skillsSummaryFallback,
  cognitiveMode,
  openRoutingPriority,
  preferredOpenFamily,
  liveScreenMonitor,
  setLiveScreenMonitor,
  latestContextRef,
  setUiNotice,
  setMessages,
  setProposedActions,
  setMissions,
  setSkills,
  setRightDrawerOpen,
  setLeftDrawerOpen,
  setActiveStudioDeliverable,
  handleApproveAction,
  recordAudit,
}: UseMissionAndGhostPilotParams) {
  const [runningMissionId, setRunningMissionId] = useState<string | null>(null);
  const [analyzingVideo, setAnalyzingVideo] = useState(false);
  const [ghostLoopRunning, setGhostLoopRunning] = useState(false);
  const [ghostLoopProgress, setGhostLoopProgress] = useState<{
    step: number;
    maxSteps: number;
    lastAction?: string;
  } | null>(null);
  const ghostLoopAbortRef = useRef<boolean>(false);
  const videoInputRef = useRef<HTMLInputElement | null>(null);

  const handleStopChainedGhostPilot = useCallback(() => {
    ghostLoopAbortRef.current = true;
    setUiNotice('Ghost Pilot encadeado interrompido imediatamente pelo operador.');
  }, [setUiNotice]);

  const handleStartChainedGhostPilot = async (goal: string, maxStepsOverride?: number) => {
    const cleanGoal = goal.trim();
    if (!cleanGoal) return;
    if (!agentStatus.connected) {
      setUiNotice('Conecte o Agente Local v6.0 para executar o Ghost Pilot encadeado.');
      return;
    }
    const maxSteps = Math.min(15, Math.max(1, Math.round(maxStepsOverride ?? ghostPilotMaxSteps)));
    ghostLoopAbortRef.current = false;
    setGhostLoopRunning(true);
    setUiNotice(null);
    const historyNotes: string[] = [];

    try {
      for (let step = 1; step <= maxSteps; step++) {
        if (ghostLoopAbortRef.current) break;

        setGhostLoopProgress({
          step,
          maxSteps,
          lastAction: historyNotes[historyNotes.length - 1],
        });

        const capAction: ProposedAction = {
          id: `act_ghost_cap_${Date.now()}_${step}`,
          toolName: 'propose_screen_vision_action',
          category: 'vision_input',
          title: `Ghost Pilot (Passo ${step}/${maxSteps}): Capturar tela`,
          summary: cleanGoal,
          riskLevel: 'low',
          requiresLocalAgent: true,
          args: { action: 'capture_screen' },
          status: 'approved',
          createdAt: new Date().toISOString(),
        };
        const capRes = await executeViaLocalAgent(agentUrl, agentToken, capAction);
        if (ghostLoopAbortRef.current) break;
        if (!capRes.screenshotDataUrl) {
          setUiNotice(`Ghost Pilot parou no passo ${step}: captura de tela indisponível.`);
          break;
        }

        const base64 = capRes.screenshotDataUrl.replace(/^data:image\/\w+;base64,/, '');
        const locateRes = await fetch('/api/jarvis/vision-locate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            screenshotBase64: base64,
            mimeType: 'image/png',
            goal: cleanGoal,
            screenWidth: window.screen.width || 1920,
            screenHeight: window.screen.height || 1080,
            stepIndex: step,
            maxSteps,
            historyNote: historyNotes.join(' -> '),
          }),
        });
        const locateData = (await locateRes.json()) as {
          found?: boolean;
          missionCompleted?: boolean;
          x?: number;
          y?: number;
          elementLabel?: string;
          explanation?: string;
          error?: string;
        };
        if (ghostLoopAbortRef.current) break;
        if (!locateRes.ok) {
          throw new Error(locateData.error || 'Erro ao analisar tela no Ghost Pilot.');
        }

        if (locateData.missionCompleted) {
          const msg = `Ghost Pilot concluiu a missão "${cleanGoal}" em ${step - 1} clique(s).`;
          setUiNotice(msg);
          setMessages((prev) => [
            ...prev,
            {
              id: `msg_${Date.now()}_ghost`,
              role: 'model',
              text: msg,
              timestamp: new Date().toISOString(),
            },
          ]);
          break;
        }

        if (!locateData.found || typeof locateData.x !== 'number' || typeof locateData.y !== 'number') {
          setUiNotice(
            `Ghost Pilot pausou no passo ${step}/${maxSteps}: ${locateData.explanation || 'elemento não encontrado.'}`
          );
          break;
        }

        const stepLabel = locateData.elementLabel || `(${locateData.x}, ${locateData.y})`;
        historyNotes.push(`${stepLabel}`);
        setGhostLoopProgress({ step, maxSteps, lastAction: `Clicando em ${stepLabel}` });

        const clickAction: ProposedAction = {
          id: `act_ghost_click_${Date.now()}_${step}`,
          toolName: 'propose_screen_vision_action',
          category: 'vision_input',
          title: `Ghost Pilot (${step}/${maxSteps}): ${stepLabel}`,
          summary: locateData.explanation || `Clique em (${locateData.x}, ${locateData.y})`,
          riskLevel: 'medium',
          requiresLocalAgent: true,
          args: { action: 'click_xy', x: locateData.x, y: locateData.y },
          status: 'approved',
          createdAt: new Date().toISOString(),
        };
        await executeViaLocalAgent(agentUrl, agentToken, clickAction);
        await recordAudit({
          title: clickAction.title,
          category: 'vision_input',
          riskLevel: 'medium',
          decision: 'Autorizado',
          target: `(${locateData.x}, ${locateData.y})`,
          details: `Ghost Pilot encadeado passo ${step}/${maxSteps}: ${cleanGoal}`,
        });

        if (step >= maxSteps) {
          setUiNotice(
            `Ghost Pilot atingiu o limite configurado de ${maxSteps} passo(s) para "${cleanGoal}".`
          );
          break;
        }

        await new Promise((resolve) => window.setTimeout(resolve, 900));
      }
    } catch (err) {
      setUiNotice(err instanceof Error ? err.message : 'Erro no Ghost Pilot encadeado.');
    } finally {
      setGhostLoopRunning(false);
      setGhostLoopProgress(null);
    }
  };

  const handleLocateOnScreenshot = async (screenshotDataUrl: string, goal: string) => {
    setUiNotice(null);
    try {
      const base64 = screenshotDataUrl.replace(/^data:image\/\w+;base64,/, '');
      const res = await fetch('/api/jarvis/vision-locate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          screenshotBase64: base64,
          mimeType: 'image/png',
          goal,
          screenWidth: window.screen.width || 1920,
          screenHeight: window.screen.height || 1080,
        }),
      });
      const data = (await res.json()) as {
        found?: boolean;
        x?: number;
        y?: number;
        elementLabel?: string;
        explanation?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Erro ao mapear elemento na tela.');
      if (!data.found) {
        setUiNotice(`Ghost Pilot não encontrou "${goal}" na captura atual: ${data.explanation || ''}`);
        return;
      }

      const clickProposal: ProposedAction = {
        id: `act_vis_${Date.now()}`,
        toolName: 'propose_screen_vision_action',
        category: 'vision_input',
        title: `Ghost Pilot: Clicar em "${data.elementLabel || goal}"`,
        summary: data.explanation || `Mover cursor e clicar em (${data.x}, ${data.y}).`,
        riskLevel: 'medium',
        requiresLocalAgent: true,
        args: {
          action: 'click_xy',
          x: data.x,
          y: data.y,
        },
        previewCode: `CLICK_XY em X=${data.x}, Y=${data.y}`,
        previewLanguage: 'powershell',
        status: 'pending',
        createdAt: new Date().toISOString(),
      };
      setProposedActions((prev) => [clickProposal, ...prev]);
      setRightDrawerOpen(true);
    } catch (err) {
      setUiNotice(err instanceof Error ? err.message : 'Erro na visão computacional.');
    }
  };

  const executeAutonomousMission = async (
    mission: AutonomousMission,
    maxCyclesOverride?: number
  ) => {
    if (!agentStatus.connected) {
      setUiNotice(
        'Conecte o Agente Local v6.0 na aba "Agente PC" para rodar missões autônomas na sandbox.'
      );
      return;
    }

    const maxCycles = Math.min(
      5,
      Math.max(1, maxCyclesOverride ?? mission.maxCycles ?? defaultMissionCycles)
    );
    const startCycle =
      mission.status === 'paused_quota' && mission.currentCycle > 0 ? mission.currentCycle : 1;

    setRunningMissionId(mission.id);
    setUiNotice(null);

    let activeScript = mission.currentScript;
    let activeVerifyCmd = mission.verifyCommand;

    try {
      for (let cycle = startCycle; cycle <= maxCycles; cycle++) {
        setMissions((prev) =>
          prev.map((m) =>
            m.id === mission.id
              ? {
                  ...m,
                  status: 'executing',
                  currentCycle: cycle,
                  maxCycles,
                  currentScript: activeScript,
                  errorMessage: undefined,
                }
              : m
          )
        );

        let execRes: {
          exitCode: number;
          stdout: string;
          stderr: string;
          previewImageBase64?: string;
          blendOutputPath?: string;
        };

        if (mission.missionType === 'blender_3d') {
          execRes = await runLocalMissionBlender(agentUrl, agentToken, {
            workspaceFolder: mission.workspaceFolder,
            targetFileName: mission.targetFileName,
            script: activeScript,
          });
        } else {
          execRes = await runLocalMissionCheck(agentUrl, agentToken, {
            workspaceFolder: mission.workspaceFolder,
            targetFileName: mission.targetFileName,
            script: activeScript,
            verifyCommand: activeVerifyCmd,
          });
        }

        const previewDataUrl = execRes.previewImageBase64
          ? `data:image/png;base64,${execRes.previewImageBase64}`
          : undefined;

        setMissions((prev) =>
          prev.map((m) =>
            m.id === mission.id
              ? {
                  ...m,
                  status: 'inspecting',
                  previewDataUrl: previewDataUrl ?? m.previewDataUrl,
                  blendOutputPath: execRes.blendOutputPath ?? m.blendOutputPath,
                }
              : m
          )
        );

        const iterRes = await fetch('/api/jarvis/mission/iterate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: mission.title,
            goal: mission.goal,
            missionType: mission.missionType,
            workspaceFolder: mission.workspaceFolder,
            targetFileName: mission.targetFileName,
            cycle,
            maxCycles,
            currentScript: activeScript,
            exitCode: execRes.exitCode,
            stdout: execRes.stdout,
            stderr: execRes.stderr,
            previewImageBase64: execRes.previewImageBase64,
            skillsSummary: skillsSummaryFallback,
            cognitiveMode,
            openRoutingPriority,
            preferredOpenFamily,
          }),
        });

        const iterData = (await iterRes.json()) as {
          status?: 'completed' | 'self_correcting' | 'failed';
          passed?: boolean;
          critique?: string;
          nextScript?: string;
          verifyCommand?: string;
          providerLabel?: string;
          quotaPaused?: boolean;
          error?: string;
          skillCandidate?: {
            title: string;
            domain: SkillDomain;
            summary: string;
            validatedScript: string;
          };
        };

        if (iterRes.status === 429 || iterData.quotaPaused) {
          const pauseMsg =
            iterData.error ||
            'Limite momentâneo de cota atingido. Clique em "Retomar Ciclo" para continuar de onde parou.';
          setMissions((prev) =>
            prev.map((m) =>
              m.id === mission.id
                ? {
                    ...m,
                    status: 'paused_quota',
                    currentCycle: cycle,
                    maxCycles,
                    errorMessage: pauseMsg,
                  }
                : m
            )
          );
          setUiNotice(pauseMsg);
          return;
        }

        if (!iterRes.ok) {
          throw new Error(iterData.error || 'Erro ao avaliar ciclo da missão autônoma.');
        }

        if (iterData.passed || iterData.status === 'completed') {
          const critiqueText = iterData.critique || 'Missão validada com sucesso na sandbox.';
          setMissions((prev) =>
            prev.map((m) =>
              m.id === mission.id
                ? {
                    ...m,
                    status: 'completed',
                    currentCycle: cycle,
                    maxCycles,
                    lastCritique: critiqueText,
                    errorMessage: undefined,
                  }
                : m
            )
          );

          if (iterData.skillCandidate) {
            try {
              const currentUid = latestContextRef.current.userUid;
              if (currentUid) {
                const savedSkill = await saveValidatedSkill(currentUid, {
                  ...iterData.skillCandidate,
                  workspaceId: activeWorkspaceId,
                });
                setSkills((prev) => [savedSkill, ...prev]);
              } else {
                const nowIso = new Date().toISOString();
                setSkills((prev) => [
                  {
                    id: `local_sk_${Date.now()}`,
                    ...iterData.skillCandidate!,
                    workspaceId: activeWorkspaceId,
                    usageCount: 1,
                    createdAt: nowIso,
                    updatedAt: nowIso,
                  },
                  ...prev,
                ]);
              }
            } catch {
              // Nao interrompe a conclusao se o salvamento da skill falhar
            }
          }

          if (
            mission.missionType === 'blender_3d' &&
            mission.openGuiOnComplete !== false &&
            execRes.blendOutputPath
          ) {
            try {
              await openBlenderGui(agentUrl, agentToken, execRes.blendOutputPath);
            } catch {
              // Usuario ainda pode abrir pelo botao na gaveta
            }
          }

          await recordAudit({
            title: mission.title,
            category: 'mission',
            riskLevel: 'medium',
            decision: 'Autorizado',
            target: `~/${mission.workspaceFolder}/${mission.targetFileName}`,
            details: `${critiqueText} (${cycle}/${maxCycles} ciclos)`.slice(0, 220),
          });

          setMessages((prev) => [
            ...prev,
            {
              id: `msg_${Date.now()}_msn`,
              role: 'model',
              text: `Missão "${mission.title}" concluída em ${cycle}/${maxCycles} ciclo(s): ${critiqueText} Skill salva na Biblioteca do Cérebro.`,
              timestamp: new Date().toISOString(),
            },
          ]);
          return;
        }

        if (iterData.status === 'self_correcting' && iterData.nextScript) {
          activeScript = iterData.nextScript;
          if (iterData.verifyCommand) activeVerifyCmd = iterData.verifyCommand;
          setMissions((prev) =>
            prev.map((m) =>
              m.id === mission.id
                ? {
                    ...m,
                    status: 'self_correcting',
                    currentCycle: cycle,
                    maxCycles,
                    currentScript: activeScript,
                    verifyCommand: activeVerifyCmd,
                    lastCritique: iterData.critique || 'Aplicando autocorreção...',
                  }
                : m
            )
          );
          continue;
        }

        const failCritique = iterData.critique || 'A missão encerrou sem passar na validação.';
        setMissions((prev) =>
          prev.map((m) =>
            m.id === mission.id
              ? {
                  ...m,
                  status: 'failed',
                  currentCycle: cycle,
                  maxCycles,
                  lastCritique: failCritique,
                }
              : m
          )
        );
        await recordAudit({
          title: mission.title,
          category: 'mission',
          riskLevel: 'medium',
          decision: 'Falha',
          target: `~/${mission.workspaceFolder}/${mission.targetFileName}`,
          details: failCritique.slice(0, 220),
        });
        return;
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Falha na missão autônoma.';
      setMissions((prev) =>
        prev.map((m) =>
          m.id === mission.id
            ? {
                ...m,
                status: 'failed',
                errorMessage: msg,
              }
            : m
        )
      );
      setUiNotice(msg);
    } finally {
      setRunningMissionId(null);
    }
  };

  const handleStartMission = (mission: AutonomousMission, maxCycles: number) => {
    void executeAutonomousMission(mission, maxCycles);
  };

  const handleResumeMission = (mission: AutonomousMission) => {
    void executeAutonomousMission(mission, mission.maxCycles);
  };

  const handleDenyMission = async (mission: AutonomousMission) => {
    setMissions((prev) =>
      prev.map((m) => (m.id === mission.id ? { ...m, status: 'denied' } : m))
    );
    await recordAudit({
      title: mission.title,
      category: 'mission',
      riskLevel: 'medium',
      decision: 'Negado',
      target: `~/${mission.workspaceFolder}/${mission.targetFileName}`,
      details: 'Missão autônoma cancelada pelo usuário na Fila de Concessão.',
    });
  };

  const handleOpenBlenderGui = async (mission: AutonomousMission) => {
    if (!mission.blendOutputPath) return;
    setUiNotice(null);
    try {
      await openBlenderGui(agentUrl, agentToken, mission.blendOutputPath);
    } catch (err) {
      setUiNotice(err instanceof Error ? err.message : 'Erro ao abrir Blender GUI.');
    }
  };

  // Monitoramento continuo opcional com frame-diff e timeout de 10 minutos
  useEffect(() => {
    if (!liveScreenMonitor || !agentStatus.connected) return;
    const startedAt = Date.now();
    const tick = async () => {
      if (Date.now() - startedAt > 10 * 60 * 1000) {
        setLiveScreenMonitor(false);
        setUiNotice('Monitoramento ao vivo encerrado automaticamente após 10 min para poupar seu PC e cota.');
        return;
      }
      try {
        const peek = await captureScreenPeekClient(agentUrl, agentToken);
        if (peek.changed && peek.screenshotDataUrl) {
          const snapAction: ProposedAction = {
            id: `act_peek_${Date.now()}`,
            toolName: 'propose_screen_vision_action',
            category: 'vision_input',
            title: 'Monitoramento Contínuo (Frame alterado)',
            summary: `Tela atualizada em DPI real (${peek.screenWidth || '?'}x${peek.screenHeight || '?'}).`,
            riskLevel: 'low',
            requiresLocalAgent: true,
            args: { action: 'capture_screen' },
            status: 'executed',
            createdAt: new Date().toISOString(),
            executedAt: new Date().toISOString(),
            screenshotDataUrl: peek.screenshotDataUrl,
          };
          setProposedActions((prev) => [
            snapAction,
            ...prev.filter((a) => !a.id.startsWith('act_peek_')).slice(0, 20),
          ]);
        }
      } catch {
        // Silencioso em ciclo de monitoramento leve
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 8000);
    return () => window.clearInterval(id);
  }, [liveScreenMonitor, agentStatus.connected, agentUrl, agentToken, setLiveScreenMonitor, setProposedActions, setUiNotice]);

  const handleCaptureHdNow = async (cropCenter = false) => {
    if (!agentStatus.connected) {
      setUiNotice('Conecte o Agente Local v6.0 para capturar a tela em HD.');
      return;
    }
    setUiNotice(null);
    const w = window.screen.width || 1920;
    const h = window.screen.height || 1080;
    const region = cropCenter
      ? {
          x: Math.round(w * 0.2),
          y: Math.round(h * 0.15),
          width: Math.round(w * 0.6),
          height: Math.round(h * 0.65),
        }
      : undefined;

    const action: ProposedAction = {
      id: `act_vis_${Date.now()}`,
      toolName: 'propose_screen_vision_action',
      category: 'vision_input',
      title: cropCenter ? 'Ghost Pilot: Zoom HD Centro (DPI 1:1)' : 'Ghost Pilot: Captura HD da Tela',
      summary: cropCenter
        ? 'Recorte nítido da região central da tela em DPI real.'
        : 'Captura nítida da tela inteira em DPI 1:1.',
      riskLevel: 'low',
      requiresLocalAgent: true,
      args: { action: 'capture_screen', ...(region ? { region } : {}) },
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    setProposedActions((prev) => [action, ...prev]);
    setRightDrawerOpen(true);
    await handleApproveAction(action);
  };

  const handleVideoFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAnalyzingVideo(true);
    setUiNotice(null);
    setLeftDrawerOpen(true);

    try {
      const bundle = await extractVideoKeyframes(file, 8);
      const res = await fetch('/api/jarvis/analyze-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          frames: bundle.frames,
          fileName: bundle.fileName,
          durationSec: bundle.durationSec,
          width: bundle.width,
          height: bundle.height,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        summary?: string;
        deliverable?: StudioDeliverable;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.deliverable) {
        throw new Error(data.error || 'Falha ao analisar vídeo quadro a quadro.');
      }
      const deliverable = data.deliverable;
      setActiveStudioDeliverable(deliverable);
      setMessages((prev) => [
        ...prev,
        {
          id: `msg_${Date.now()}_vid`,
          role: 'model',
          text: `Vídeo "${bundle.fileName}" analisado frame a frame (${bundle.durationSec}s):\n\n${data.summary || deliverable.summary}`,
          timestamp: new Date().toISOString(),
          studioDeliverable: deliverable,
        },
      ]);
    } catch (err) {
      setUiNotice(err instanceof Error ? err.message : 'Erro ao inspecionar vídeo.');
    } finally {
      setAnalyzingVideo(false);
    }
  };

  const handleSendBlenderScriptToConcession = (title: string, pythonScript: string) => {
    const hwWarning =
      agentStatus.hardwareTier === 'red'
        ? `ALERTA 8 GB RAM CRÍTICO (${agentStatus.ramFreeGb?.toFixed(1)} GB livres): feche apps pesados antes de abrir no Blender.`
        : agentStatus.hardwareTier === 'yellow'
          ? `Aviso (${agentStatus.ramFreeGb?.toFixed(1)} GB livres): Blender será aberto em prioridade baixa.`
          : undefined;

    const proposal: ProposedAction = {
      id: `act_bld_${Date.now()}`,
      toolName: 'propose_blender_modeling',
      category: 'blender',
      title: `Enviar para Blender: ${title}`,
      summary: 'Executa o script Python 3D correspondente à cena aprovada no Estúdio Web.',
      hardwareGuardWarning: hwWarning,
      riskLevel: 'medium',
      requiresLocalAgent: true,
      args: { projectTitle: title, pythonScript, openGui: true },
      previewCode: pythonScript,
      previewLanguage: 'python',
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    setActiveStudioDeliverable(null);
    setProposedActions((prev) => [proposal, ...prev]);
    setRightDrawerOpen(true);
  };

  const handleSendFfmpegToConcession = (title: string, command: string) => {
    const proposal: ProposedAction = {
      id: `act_ff_${Date.now()}`,
      toolName: 'run_ffmpeg_light',
      category: 'studio',
      title: `FFmpeg Leve: ${title}`,
      summary: 'Processamento leve de mídia (-threads 2, BelowNormal) na sandbox Jarvis_Workspace.',
      riskLevel: 'medium',
      requiresLocalAgent: true,
      args: { operation: 'probe', inputPath: '~/Videos', outputName: 'saida_jarvis.mp4' },
      previewCode: command,
      previewLanguage: 'powershell',
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    setActiveStudioDeliverable(null);
    setProposedActions((prev) => [proposal, ...prev]);
    setRightDrawerOpen(true);
  };

  return {
    runningMissionId,
    analyzingVideo,
    ghostLoopRunning,
    ghostLoopProgress,
    videoInputRef,
    handleStopChainedGhostPilot,
    handleStartChainedGhostPilot,
    handleLocateOnScreenshot,
    handleStartMission,
    handleResumeMission,
    handleDenyMission,
    handleOpenBlenderGui,
    handleCaptureHdNow,
    handleVideoFileSelected,
    handleSendBlenderScriptToConcession,
    handleSendFfmpegToConcession,
  };
}
