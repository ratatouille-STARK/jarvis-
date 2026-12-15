import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ChevronLeft,
  ChevronRight,
  Code2,
  Download,
  Eye,
  Film,
  Layers,
  Music,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { CopyableBlockCard, InlineCopyButton } from './CopyableBlockCard';
import type { StudioDeliverable, ThreeSceneSpec } from '../types/jarvis';

interface StudioPreviewModalProps {
  deliverable: StudioDeliverable | null;
  agentConnected?: boolean;
  onClose: () => void;
  onSendBlenderScriptToConcession?: (title: string, pythonScript: string) => void;
  onSendFfmpegToConcession?: (title: string, command: string) => void;
}

function buildBlenderPythonFromSpec(spec: ThreeSceneSpec): string {
  const lines: string[] = [
    'import bpy',
    'bpy.ops.object.select_all(action="SELECT")',
    'bpy.ops.object.delete(use_global=False)',
    '',
  ];

  spec.parts.forEach((p, idx) => {
    const safeName = (p.name || `Part_${idx}`).replace(/[^a-zA-Z0-9_]/g, '_');
    const [px, py, pz] = p.position;
    const [sx, sy, sz] = p.scale;
    const [rx, ry, rz] = p.rotation || [0, 0, 0];

    if (p.shape === 'sphere') {
      lines.push(`bpy.ops.mesh.primitive_uv_sphere_add(location=(${px}, ${-pz}, ${py}))`);
    } else if (p.shape === 'cylinder' || p.shape === 'capsule') {
      lines.push(`bpy.ops.mesh.primitive_cylinder_add(location=(${px}, ${-pz}, ${py}))`);
    } else if (p.shape === 'cone') {
      lines.push(`bpy.ops.mesh.primitive_cone_add(location=(${px}, ${-pz}, ${py}))`);
    } else if (p.shape === 'torus') {
      lines.push(`bpy.ops.mesh.primitive_torus_add(location=(${px}, ${-pz}, ${py}))`);
    } else {
      lines.push(`bpy.ops.mesh.primitive_cube_add(location=(${px}, ${-pz}, ${py}))`);
    }

    lines.push(`obj = bpy.context.active_object`);
    lines.push(`obj.name = "${safeName}"`);
    lines.push(`obj.scale = (${sx}, ${sz}, ${sy})`);
    lines.push(`obj.rotation_euler = (${rx}, ${rz}, ${ry})`);
    lines.push(`mat = bpy.data.materials.new(name="Mat_${safeName}")`);
    lines.push(`mat.use_nodes = True`);
    lines.push(`bsdf = mat.node_tree.nodes.get("Principled BSDF")`);

    const hex = (p.color || '#38bdf8').replace('#', '');
    const r = parseInt(hex.slice(0, 2) || '38', 16) / 255;
    const g = parseInt(hex.slice(2, 4) || 'bd', 16) / 255;
    const b = parseInt(hex.slice(4, 6) || 'f8', 16) / 255;
    lines.push(
      `if bsdf:\n    bsdf.inputs["Base Color"].default_value = (${r.toFixed(3)}, ${g.toFixed(3)}, ${b.toFixed(3)}, 1.0)\n    bsdf.inputs["Metallic"].default_value = ${p.metalness ?? 0.5}\n    bsdf.inputs["Roughness"].default_value = ${p.roughness ?? 0.35}`
    );
    lines.push(`obj.data.materials.append(mat)\n`);
  });

  return lines.join('\n');
}

function StudioThreeViewport({ spec }: { spec: ThreeSceneSpec }) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const [autoRotate, setAutoRotate] = useState(true);
  const [dockVisible, setDockVisible] = useState(true);
  const [webglFailed, setWebglFailed] = useState(false);

  useEffect(() => {
    if (controlsRef.current) {
      controlsRef.current.autoRotate = autoRotate;
    }
  }, [autoRotate]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const w = container.clientWidth || 860;
    const h = container.clientHeight || 500;
    renderer.setSize(w, h);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(spec.backgroundColor || '#0b101b');
    if (spec.horizonFogColor) {
      scene.fog = new THREE.Fog(spec.horizonFogColor, 14, 48);
    }

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const camPos = spec.cameraPos || [4.6, 3.4, 5.8];
    const camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 150);
    camera.position.set(camPos[0], camPos[1], camPos[2]);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.autoRotate = autoRotate;
    controls.autoRotateSpeed = 1.2;
    controls.minDistance = 1.8;
    controls.maxDistance = 30;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.target.set(0, 0.6, 0);
    controlsRef.current = controls;

    // Iluminacao de estudio 3 pontos (quente/frio + preenchimento)
    const hemi = new THREE.HemisphereLight(0xcbd5e1, 0x0f172a, 0.7);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1d6, 2.2);
    keyLight.position.set(6, 9, 5);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.15);
    rimLight.position.set(-5, 4, -6);
    scene.add(rimLight);

    // Chao sutil e grade de referencia
    const groundGeo = new THREE.PlaneGeometry(40, 40);
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0x0d1320,
      roughness: 0.88,
      metalness: 0.12,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.02;
    ground.receiveShadow = true;
    scene.add(ground);

    const grid = new THREE.GridHelper(16, 16, 0x334155, 0x1e293b);
    grid.position.y = 0;
    scene.add(grid);

    const createdGeos: THREE.BufferGeometry[] = [groundGeo];
    const createdMats: THREE.Material[] = [groundMat];
    const modelGroup = new THREE.Group();
    scene.add(modelGroup);

    for (const part of spec.parts) {
      let geo: THREE.BufferGeometry;
      if (part.shape === 'sphere') {
        geo = new THREE.SphereGeometry(0.5, 28, 20);
      } else if (part.shape === 'cylinder') {
        geo = new THREE.CylinderGeometry(0.5, 0.5, 1, 24);
      } else if (part.shape === 'cone') {
        geo = new THREE.ConeGeometry(0.5, 1, 24);
      } else if (part.shape === 'torus') {
        geo = new THREE.TorusGeometry(0.45, 0.14, 16, 48);
      } else if (part.shape === 'capsule') {
        geo = new THREE.CapsuleGeometry(0.35, 0.6, 10, 20);
      } else {
        geo = new THREE.BoxGeometry(1, 1, 1);
      }

      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(part.color || '#38bdf8'),
        metalness: Math.min(1, Math.max(0, Number(part.metalness ?? 0.5))),
        roughness: Math.min(1, Math.max(0.05, Number(part.roughness ?? 0.35))),
        emissive: part.emissive ? new THREE.Color(part.emissive) : new THREE.Color(0x000000),
        emissiveIntensity: Number(part.emissiveIntensity ?? 0),
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(part.position[0], part.position[1], part.position[2]);
      if (part.rotation) {
        mesh.rotation.set(part.rotation[0], part.rotation[1], part.rotation[2]);
      }
      mesh.scale.set(part.scale[0], part.scale[1], part.scale[2]);
      mesh.castShadow = !isSoftwareGl;
      mesh.receiveShadow = true;
      modelGroup.add(mesh);

      createdGeos.push(geo);
      createdMats.push(mat);
    }

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const nw = container.clientWidth || 860;
      const nh = container.clientHeight || 500;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    });
    resizeObserver.observe(container);

    let disposed = false;
    let rafId = 0;

    const tick = () => {
      if (disposed) return;
      controls.update();
      renderer.render(scene, camera);
      rafId = requestAnimationFrame(tick);
    };
    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      controls.dispose();
      createdGeos.forEach((g) => g.dispose());
      createdMats.forEach((m) => m.dispose());
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [spec]);

  const handleResetCam = () => {
    const camPos = spec.cameraPos || [4.6, 3.4, 5.8];
    if (cameraRef.current && controlsRef.current) {
      cameraRef.current.position.set(camPos[0], camPos[1], camPos[2]);
      controlsRef.current.target.set(0, 0.6, 0);
      controlsRef.current.update();
    }
  };

  if (webglFailed) {
    return (
      <div className="flex h-[460px] items-center justify-center rounded-lg border border-white/[0.08] bg-[#080B12] text-xs text-slate-400">
        WebGL indisponível neste dispositivo. Exporte o script Python para abrir no Blender.
      </div>
    );
  }

  return (
    <div className="relative h-[480px] w-full overflow-hidden rounded-lg border border-white/[0.08] bg-[#080B12]">
      <div ref={mountRef} className="h-full w-full" />

      {/* Dock inferior retratil sem backdrop-blur sobre WebGL */}
      <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-3">
        {dockVisible ? (
          <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-lg border border-white/15 bg-[#0D121D] px-3 py-1.5 text-xs text-slate-200">
            <span className="font-mono text-[11px] text-cyan-300 tabular-nums">
              {spec.parts.length} peças PBR
            </span>
            <span className="text-slate-600">·</span>
            <button
              type="button"
              onClick={() => setAutoRotate((v) => !v)}
              className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                autoRotate
                  ? 'bg-cyan-500/20 text-cyan-200'
                  : 'bg-white/[0.05] text-slate-300 hover:bg-white/[0.1]'
              }`}
            >
              {autoRotate ? 'Girar: Ligado' : 'Girar: Pausado'}
            </button>
            <button
              type="button"
              onClick={handleResetCam}
              className="inline-flex items-center gap-1 rounded bg-white/[0.05] px-2 py-1 text-[11px] text-slate-200 hover:bg-white/[0.1]"
            >
              <RotateCcw className="h-3 w-3" />
              Reset Câmera
            </button>
            <button
              type="button"
              onClick={() => setDockVisible(false)}
              className="rounded px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200"
            >
              Recolher
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setDockVisible(true)}
            className="pointer-events-auto rounded-lg border border-white/15 bg-[#0D121D] px-3 py-1 text-[11px] text-slate-300 hover:text-white"
          >
            Controles 3D
          </button>
        )}
      </div>
    </div>
  );
}

export function StudioPreviewModal({
  deliverable,
  agentConnected = false,
  onClose,
  onSendBlenderScriptToConcession,
  onSendFfmpegToConcession,
}: StudioPreviewModalProps) {
  const [viewMode, setViewMode] = useState<'preview' | 'code'>('preview');
  const [slideIndex, setSlideIndex] = useState(0);

  useEffect(() => {
    setViewMode('preview');
    setSlideIndex(0);
  }, [deliverable?.id]);

  useEffect(() => {
    if (!deliverable || deliverable.kind !== 'slides_deck' || !deliverable.slides?.length) return;
    const total = deliverable.slides.length;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') setSlideIndex((i) => Math.min(total - 1, i + 1));
      if (e.key === 'ArrowLeft') setSlideIndex((i) => Math.max(0, i - 1));
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [deliverable, onClose]);

  if (!deliverable) return null;

  const downloadBlob = (content: string, fileName: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-white/10 bg-[#0D121D]">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#131A29] px-5 py-3.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-xs text-cyan-300">
              {deliverable.kind === 'video_storyboard' ? (
                <Film className="h-4 w-4" />
              ) : deliverable.kind === 'music_composition' ? (
                <Music className="h-4 w-4" />
              ) : (
                <Layers className="h-4 w-4" />
              )}
              <span className="font-mono uppercase tracking-wider">
                Estúdio Jarvis · {deliverable.kind}
              </span>
            </div>
            <h2 className="mt-0.5 truncate font-display text-base font-semibold text-slate-100">
              {deliverable.title}
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {(deliverable.kind === 'website_html' || deliverable.kind === 'design_svg') && (
              <button
                type="button"
                onClick={() => setViewMode((m) => (m === 'preview' ? 'code' : 'preview'))}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0D121D] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/[0.06]"
              >
                {viewMode === 'preview' ? (
                  <>
                    <Code2 className="h-3.5 w-3.5" />
                    Ver Código
                  </>
                ) : (
                  <>
                    <Eye className="h-3.5 w-3.5" />
                    Prévia Visual
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-white/10 bg-[#0D121D] p-1.5 text-slate-400 hover:text-white"
              aria-label="Fechar estúdio"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <p className="text-xs leading-relaxed text-slate-300">{deliverable.summary}</p>

          {deliverable.crossReview?.enabled && (
            <div
              className={`rounded-lg border px-4 py-3 text-xs ${
                deliverable.crossReview.passed
                  ? 'border-emerald-500/30 bg-emerald-950/15 text-emerald-200'
                  : 'border-amber-500/35 bg-amber-950/15 text-amber-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <ShieldCheck className="h-4 w-4" />
                  Revisão Cruzada ({deliverable.crossReview.executorLabel} →{' '}
                  {deliverable.crossReview.reviewerLabel})
                </span>
                <span className="font-mono tabular-nums font-semibold">
                  Qualidade: {deliverable.crossReview.qualityScore}/10
                </span>
              </div>
              {deliverable.crossReview.summaryNote && (
                <p className="mt-1 text-slate-300">{deliverable.crossReview.summaryNote}</p>
              )}
              {deliverable.crossReview.pointByPointMatches &&
                deliverable.crossReview.pointByPointMatches.length > 0 && (
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[11px] text-slate-300">
                    {deliverable.crossReview.pointByPointMatches.map((pt, i) => (
                      <li key={i}>{pt}</li>
                    ))}
                  </ul>
                )}
            </div>
          )}

          {deliverable.closedAssetsNotice && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 px-4 py-2.5 text-xs text-amber-200">
              <strong>Transparência sobre ativos fechados:</strong> {deliverable.closedAssetsNotice}
            </div>
          )}

          {/* 1. THREE.JS 3D */}
          {deliverable.kind === 'threejs_3d' && deliverable.threeSceneSpec && (
            <div className="space-y-3">
              <StudioThreeViewport spec={deliverable.threeSceneSpec} />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-slate-400">
                  Cena leve no navegador (0 travamentos no PC de 8 GB).
                </span>
                <div className="flex flex-wrap gap-2">
                  <InlineCopyButton
                    text={buildBlenderPythonFromSpec(deliverable.threeSceneSpec!)}
                    label="Copiar Python (.py)"
                  />
                  <InlineCopyButton
                    text={JSON.stringify(deliverable.threeSceneSpec, null, 2)}
                    label="Copiar Spec 3D"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      downloadBlob(
                        buildBlenderPythonFromSpec(deliverable.threeSceneSpec!),
                        `${deliverable.title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.py`,
                        'text/x-python'
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#131A29] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/[0.06]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Baixar Script Blender (.py)
                  </button>
                  {onSendBlenderScriptToConcession && (
                    <button
                      type="button"
                      onClick={() => {
                        onSendBlenderScriptToConcession(
                          deliverable.title,
                          buildBlenderPythonFromSpec(deliverable.threeSceneSpec!)
                        );
                        onClose();
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                    >
                      Enviar para Blender via Concessão
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 2. WEBSITE HTML */}
          {deliverable.kind === 'website_html' && deliverable.htmlOrCode && (
            <div className="space-y-3">
              {viewMode === 'preview' ? (
                <iframe
                  title={deliverable.title}
                  sandbox="allow-scripts"
                  srcDoc={deliverable.htmlOrCode}
                  className="h-[500px] w-full rounded-lg border border-white/10 bg-white"
                />
              ) : (
                <CopyableBlockCard
                  label={`${deliverable.title} (.html)`}
                  language="html"
                  content={deliverable.htmlOrCode}
                />
              )}
              <div className="flex justify-end gap-2">
                <InlineCopyButton text={deliverable.htmlOrCode} label="Copiar HTML" />
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      deliverable.htmlOrCode!,
                      `${deliverable.title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.html`,
                      'text/html'
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                >
                  <Download className="h-3.5 w-3.5" />
                  Baixar .HTML
                </button>
              </div>
            </div>
          )}

          {/* 3. SLIDES DECK */}
          {deliverable.kind === 'slides_deck' &&
            deliverable.slides &&
            deliverable.slides.length > 0 && (
              <div className="space-y-3">
                {(() => {
                  const slides = deliverable.slides!;
                  const active = slides[Math.min(slideIndex, slides.length - 1)];
                  const activeSlideText = `${active.title}${active.subtitle ? `\n${active.subtitle}` : ''}\n${active.bullets.map((b) => `- ${b}`).join('\n')}`;
                  return (
                    <div className="flex min-h-[380px] flex-col justify-between rounded-xl border border-white/10 bg-[#131A29] p-8">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] uppercase tracking-widest text-amber-400 tabular-nums">
                            Slide {slideIndex + 1} / {slides.length} · {active.layout}
                          </span>
                          <InlineCopyButton text={activeSlideText} label="Copiar Slide" />
                        </div>
                        <h3 className="mt-3 font-display text-2xl font-bold text-slate-50">
                          {active.title}
                        </h3>
                        {active.subtitle && (
                          <p className="mt-1.5 text-sm text-cyan-300">{active.subtitle}</p>
                        )}
                        <ul className="mt-6 space-y-2.5 text-sm text-slate-200">
                          {active.bullets.map((b, idx) => (
                            <li key={idx} className="flex items-start gap-2.5">
                              <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-amber-400 shrink-0" />
                              <span>{b}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-4">
                        <button
                          type="button"
                          disabled={slideIndex === 0}
                          onClick={() => setSlideIndex((i) => Math.max(0, i - 1))}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#0D121D] px-3 py-1.5 text-xs text-slate-200 disabled:opacity-40"
                        >
                          <ChevronLeft className="h-4 w-4" />
                          Anterior
                        </button>
                        <div className="flex items-center gap-2">
                          <InlineCopyButton
                            text={JSON.stringify(slides, null, 2)}
                            label="Copiar Deck JSON"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              downloadBlob(
                                JSON.stringify(slides, null, 2),
                                `${deliverable.title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_slides.json`,
                                'application/json'
                              )
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0D121D] px-3 py-1.5 text-xs text-slate-200"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Exportar Deck
                          </button>
                        </div>
                        <button
                          type="button"
                          disabled={slideIndex >= slides.length - 1}
                          onClick={() => setSlideIndex((i) => Math.min(slides.length - 1, i + 1))}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#0D121D] px-3 py-1.5 text-xs text-slate-200 disabled:opacity-40"
                        >
                          Próximo
                          <ChevronRight className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

          {/* 4. DESIGN SVG */}
          {deliverable.kind === 'design_svg' && deliverable.svgMarkup && (
            <div className="space-y-3">
              {viewMode === 'preview' ? (
                <div className="flex min-h-[380px] items-center justify-center rounded-lg border border-white/10 bg-[#080B12] p-6">
                  <img
                    src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(
                      deliverable.svgMarkup.replace(/<script[\s\S]*?<\/script>/gi, '')
                    )}`}
                    alt={deliverable.title}
                    className="max-h-[360px] max-w-full object-contain"
                  />
                </div>
              ) : (
                <CopyableBlockCard
                  label={`${deliverable.title} (.svg)`}
                  language="svg"
                  content={deliverable.svgMarkup}
                />
              )}
              <div className="flex justify-end gap-2">
                <InlineCopyButton text={deliverable.svgMarkup} label="Copiar SVG" />
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      deliverable.svgMarkup!,
                      `${deliverable.title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.svg`,
                      'image/svg+xml'
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                >
                  <Download className="h-3.5 w-3.5" />
                  Baixar Vetor .SVG
                </button>
              </div>
            </div>
          )}

          {/* 5. VIDEO STORYBOARD & FFMPEG */}
          {deliverable.kind === 'video_storyboard' && deliverable.videoPlan && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-200">
                  Decupagem &amp; Storyboard ({deliverable.videoPlan.cuts.length} cortes)
                </span>
                <InlineCopyButton
                  text={deliverable.videoPlan.cuts
                    .map(
                      (c) =>
                        `[${c.startSec.toFixed(1)}s-${c.endSec.toFixed(1)}s] ${c.visual} | Legenda: ${c.caption} | ${c.transition} (${c.sfx})`
                    )
                    .join('\n')}
                  label="Copiar cortes"
                />
              </div>
              <div className="overflow-x-auto rounded-lg border border-white/[0.08] bg-[#131A29]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-white/[0.06] bg-[#0D121D] text-[11px] uppercase text-slate-400">
                    <tr>
                      <th className="px-3 py-2.5">Tempo</th>
                      <th className="px-3 py-2.5">Cena / Corte Visual</th>
                      <th className="px-3 py-2.5">Legenda Estilizada</th>
                      <th className="px-3 py-2.5">Transição &amp; SFX</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05] text-slate-200">
                    {deliverable.videoPlan.cuts.map((cut, i) => (
                      <tr key={i}>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-cyan-300 tabular-nums whitespace-nowrap">
                          {cut.startSec.toFixed(1)}s – {cut.endSec.toFixed(1)}s
                        </td>
                        <td className="px-3 py-2.5">{cut.visual}</td>
                        <td className="px-3 py-2.5 text-amber-200">{cut.caption}</td>
                        <td className="px-3 py-2.5 text-slate-400">
                          {cut.transition} · {cut.sfx}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <div className="space-y-2 rounded-lg border border-white/[0.07] bg-[#131A29] p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-200">Legendas (.SRT)</span>
                    <button
                      type="button"
                      onClick={() =>
                        downloadBlob(
                          deliverable.videoPlan!.srtSubtitles,
                          'legendas_jarvis.srt',
                          'text/plain'
                        )
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-300 hover:underline"
                    >
                      <Download className="h-3 w-3" />
                      Baixar .SRT
                    </button>
                  </div>
                  <CopyableBlockCard
                    label="Legendas .SRT"
                    language="srt"
                    content={deliverable.videoPlan.srtSubtitles}
                  />
                </div>

                <div className="space-y-2.5 rounded-lg border border-white/[0.07] bg-[#131A29] p-3.5">
                  <CopyableBlockCard
                    label="Pipeline FFmpeg Leve (8 GB RAM)"
                    language="bash"
                    content={deliverable.videoPlan.ffmpegCommand}
                  />
                  {agentConnected && onSendFfmpegToConcession && (
                    <button
                      type="button"
                      onClick={() => {
                        onSendFfmpegToConcession(
                          deliverable.title,
                          deliverable.videoPlan!.ffmpegCommand
                        );
                        onClose();
                      }}
                      className="w-full rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                    >
                      Enviar Render Leve para Fila de Concessão
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 6. MUSIC COMPOSITION */}
          {deliverable.kind === 'music_composition' && deliverable.musicSpec && (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-white/[0.07] bg-[#131A29] p-3">
                  <p className="text-[10px] uppercase tracking-wider text-slate-400">Gênero</p>
                  <p className="mt-1 text-xs font-semibold text-slate-100">
                    {deliverable.musicSpec.genre}
                  </p>
                </div>
                <div className="rounded-lg border border-white/[0.07] bg-[#131A29] p-3">
                  <p className="text-[10px] uppercase tracking-wider text-slate-400">Andamento</p>
                  <p className="mt-1 font-mono text-xs font-semibold text-cyan-300 tabular-nums">
                    {deliverable.musicSpec.bpm} BPM
                  </p>
                </div>
                <div className="rounded-lg border border-white/[0.07] bg-[#131A29] p-3">
                  <p className="text-[10px] uppercase tracking-wider text-slate-400">Tom / Clima</p>
                  <p className="mt-1 text-xs font-semibold text-amber-300">
                    {deliverable.musicSpec.musicalKey} · {deliverable.musicSpec.mood}
                  </p>
                </div>
                <div className="rounded-lg border border-white/[0.07] bg-[#131A29] p-3">
                  <p className="text-[10px] uppercase tracking-wider text-slate-400">Voz</p>
                  <p className="mt-1 text-xs font-semibold text-slate-100">
                    {deliverable.musicSpec.vocalStyle}
                  </p>
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.07] bg-[#131A29] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold text-slate-200">Instrumentação &amp; Arranjo</p>
                  <InlineCopyButton text={deliverable.musicSpec.instrumentation} label="Copiar" />
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-300">
                  {deliverable.musicSpec.instrumentation}
                </p>
              </div>

              <CopyableBlockCard
                label="Prompt de Produção de Áudio (Suno / Udio / Lyria)"
                language="prompt"
                content={deliverable.musicSpec.audioPrompt}
              />

              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-200">
                    Letra Estruturada por Seção
                  </span>
                  <div className="flex items-center gap-2">
                    <InlineCopyButton
                      text={deliverable.musicSpec.fullLyrics}
                      label="Copiar Letra Completa"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        downloadBlob(
                          `# ${deliverable.title}\n\nGênero: ${deliverable.musicSpec!.genre} | ${deliverable.musicSpec!.bpm} BPM | Tom: ${deliverable.musicSpec!.musicalKey}\nInstrumentação: ${deliverable.musicSpec!.instrumentation}\nPrompt de Áudio: ${deliverable.musicSpec!.audioPrompt}\n\n${deliverable.musicSpec!.fullLyrics}`,
                          `${deliverable.title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.txt`,
                          'text/plain;charset=utf-8'
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Baixar Letra (.TXT)
                    </button>
                  </div>
                </div>

                {deliverable.musicSpec.sections.map((sec, idx) => (
                  <div
                    key={`${sec.section}_${idx}`}
                    className="rounded-lg border border-white/[0.07] bg-[#131A29] p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                        {sec.section}
                      </span>
                      <div className="flex items-center gap-2">
                        {sec.performanceCue && (
                          <span className="text-[11px] italic text-slate-400">
                            {sec.performanceCue}
                          </span>
                        )}
                        <InlineCopyButton text={sec.lyrics} label="Copiar seção" />
                      </div>
                    </div>
                    <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-slate-200">
                      {sec.lyrics}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
