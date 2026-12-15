import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { LiveVoiceState, VisualTheme } from '../types/jarvis';

interface JarvisOrb3DProps {
  voiceState: LiveVoiceState;
  visualTheme?: VisualTheme;
  inputLevelRef: React.MutableRefObject<number>;
  outputLevelRef: React.MutableRefObject<number>;
}

const CLASSIC_STATE_COLOR: Record<LiveVoiceState, number> = {
  disconnected: 0x38bdf8,
  standby_wake: 0x0ea5e9,
  connecting: 0xf59e0b,
  listening: 0x06b6d4,
  thinking: 0xf59e0b,
  speaking: 0xfbbf24,
  paused: 0x64748b,
};

const RUBY_STATE_COLOR: Record<LiveVoiceState, number> = {
  disconnected: 0xf43f5e,
  standby_wake: 0xe11d48,
  connecting: 0xf59e0b,
  listening: 0xf97316,
  thinking: 0xf59e0b,
  speaking: 0xfbbf24,
  paused: 0x64748b,
};

const _targetColor = new THREE.Color();
const _currentColor = new THREE.Color(0x38bdf8);
const _targetAccent = new THREE.Color();
const _currentAccent = new THREE.Color(0xf59e0b);
const _dummyObj = new THREE.Object3D();

export function JarvisOrb3D({
  voiceState,
  visualTheme = 'jarvis',
  inputLevelRef,
  outputLevelRef,
}: JarvisOrb3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const voiceStateRef = useRef<LiveVoiceState>(voiceState);
  const visualThemeRef = useRef<VisualTheme>(visualTheme);
  const [webglError, setWebglError] = useState(false);

  useEffect(() => {
    voiceStateRef.current = voiceState;
  }, [voiceState]);

  useEffect(() => {
    visualThemeRef.current = visualTheme;
  }, [visualTheme]);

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
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError(true);
      return;
    }

    let lastWidth = container.clientWidth || 420;
    let lastHeight = container.clientHeight || 360;

    renderer.setSize(lastWidth, lastHeight);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError(true);
    };
    const handleContextRestored = () => {
      setWebglError(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, lastWidth / lastHeight, 0.1, 100);
    camera.position.set(0, 0.1, 6.35);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTexture;
    pmremGenerator.dispose();

    const hemiLight = new THREE.HemisphereLight(0x38bdf8, 0x080b12, 0.75);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfef3c7, 1.35);
    keyLight.position.set(4, 5, 5);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x06b6d4, 1.05);
    rimLight.position.set(-4, -3, -4);
    scene.add(rimLight);

    const orbGroup = new THREE.Group();
    scene.add(orbGroup);

    const coreGeo = new THREE.IcosahedronGeometry(0.76, 4);
    const coreMat = new THREE.MeshPhysicalMaterial({
      color: 0x0ea5e9,
      emissive: 0x06b6d4,
      emissiveIntensity: 0.72,
      roughness: 0.16,
      metalness: 0.28,
      clearcoat: 1.0,
      clearcoatRoughness: 0.12,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    orbGroup.add(coreMesh);

    const latticeGeo = new THREE.IcosahedronGeometry(1.08, 2);
    const latticeMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.35,
      wireframe: true,
      roughness: 0.35,
      metalness: 0.85,
      transparent: true,
      opacity: 0.28,
    });
    const latticeMesh = new THREE.Mesh(latticeGeo, latticeMat);
    orbGroup.add(latticeMesh);

    const ringMatPrimary = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.94,
      roughness: 0.16,
      emissive: 0x0891b2,
      emissiveIntensity: 0.18,
    });
    const ringMatAccent = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      metalness: 0.88,
      roughness: 0.22,
      emissive: 0xd97706,
      emissiveIntensity: 0.28,
    });

    const ring1 = new THREE.Mesh(new THREE.TorusGeometry(1.38, 0.02, 16, 108), ringMatPrimary);
    ring1.rotation.x = Math.PI / 3;
    orbGroup.add(ring1);

    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(1.66, 0.015, 16, 108), ringMatAccent);
    ring2.rotation.y = Math.PI / 4;
    ring2.rotation.x = -Math.PI / 5;
    orbGroup.add(ring2);

    const tickCount = 12;
    const tickGeo = new THREE.BoxGeometry(0.028, 0.012, 0.068);
    const tickMat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      metalness: 0.9,
      roughness: 0.18,
      emissive: 0xd97706,
      emissiveIntensity: 0.35,
    });
    const tickMesh = new THREE.InstancedMesh(tickGeo, tickMat, tickCount);
    tickMesh.frustumCulled = false;
    for (let i = 0; i < tickCount; i++) {
      const angle = (i / tickCount) * Math.PI * 2;
      _dummyObj.position.set(Math.cos(angle) * 1.66, Math.sin(angle) * 1.66, 0);
      _dummyObj.rotation.set(0, 0, angle);
      _dummyObj.scale.setScalar(1);
      _dummyObj.updateMatrix();
      tickMesh.setMatrixAt(i, _dummyObj.matrix);
    }
    tickMesh.instanceMatrix.needsUpdate = true;
    tickMesh.computeBoundingSphere();
    ring2.add(tickMesh);

    const ring3 = new THREE.Mesh(new THREE.TorusGeometry(1.94, 0.011, 14, 108), ringMatPrimary);
    ring3.rotation.z = Math.PI / 3;
    orbGroup.add(ring3);

    const particleCount = 1100;
    const basePositions = new Float32Array(particleCount * 3);
    const currentPositions = new Float32Array(particleCount * 3);
    for (let i = 0; i < particleCount; i++) {
      const phi = Math.acos(1 - (2 * (i + 0.5)) / particleCount);
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      const radius = 1.26 + (i % 7) * 0.075;
      const x = radius * Math.sin(phi) * Math.cos(theta);
      const y = radius * Math.sin(phi) * Math.sin(theta);
      const z = radius * Math.cos(phi);
      basePositions[i * 3] = x;
      basePositions[i * 3 + 1] = y;
      basePositions[i * 3 + 2] = z;
      currentPositions[i * 3] = x;
      currentPositions[i * 3 + 1] = y;
      currentPositions[i * 3 + 2] = z;
    }

    const particleGeo = new THREE.BufferGeometry();
    particleGeo.setAttribute('position', new THREE.BufferAttribute(currentPositions, 3));
    const particleMat = new THREE.PointsMaterial({
      color: 0x38bdf8,
      size: 0.022,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const particles = new THREE.Points(particleGeo, particleMat);
    orbGroup.add(particles);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    let resizeRafId = 0;
    const applyResize = () => {
      resizeRafId = 0;
      if (disposed || !container) return;
      const w = container.clientWidth || 420;
      const h = container.clientHeight || 360;
      if (w === lastWidth && h === lastHeight) return;
      lastWidth = w;
      lastHeight = h;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const handleResize = () => {
      if (resizeRafId) return;
      resizeRafId = requestAnimationFrame(applyResize);
    };
    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    let frameId = 0;
    let disposed = false;
    const clock = new THREE.Clock();
    let smoothLevel = 0;
    let ringVelocity = 0.28;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function tick() {
      if (disposed) return;
      const delta = Math.min(clock.getDelta(), 0.05);
      const elapsed = clock.getElapsedTime();
      const currentState = voiceStateRef.current;
      const isRuby = visualThemeRef.current === 'ruby';

      const rawAudio =
        currentState === 'speaking'
          ? outputLevelRef.current
          : currentState === 'listening'
            ? inputLevelRef.current
            : currentState === 'thinking'
              ? 0.24 + Math.sin(elapsed * 4.2) * 0.1
              : currentState === 'paused'
                ? 0.05 + Math.sin(elapsed * 1.2) * 0.015
                : 0.035;

      smoothLevel = THREE.MathUtils.damp(smoothLevel, rawAudio, 9, delta);

      const targetSpeed =
        currentState === 'speaking'
          ? 1.35 + smoothLevel * 1.25
          : currentState === 'thinking'
            ? 1.75
            : currentState === 'listening'
              ? 0.65 + smoothLevel * 0.7
              : currentState === 'paused'
                ? 0.12
                : 0.24;
      ringVelocity = THREE.MathUtils.damp(ringVelocity, targetSpeed, 5, delta);

      const palette = isRuby ? RUBY_STATE_COLOR : CLASSIC_STATE_COLOR;
      _targetColor.setHex(palette[currentState]);
      _currentColor.lerp(_targetColor, 1 - Math.exp(-5.5 * delta));

      _targetAccent.setHex(0xf59e0b);
      _currentAccent.lerp(_targetAccent, 1 - Math.exp(-5.5 * delta));

      coreMat.color.copy(_currentColor);
      coreMat.emissive.copy(_currentColor);
      coreMat.emissiveIntensity = 0.7 + smoothLevel * 1.25;
      latticeMat.color.copy(_currentColor);
      latticeMat.emissive.copy(_currentColor);
      particleMat.color.copy(_currentColor);
      ringMatPrimary.emissive.copy(_currentColor);
      ringMatAccent.color.copy(_currentAccent);
      ringMatAccent.emissive.copy(_currentAccent);
      tickMat.color.copy(_currentAccent);
      tickMat.emissive.copy(_currentAccent);
      hemiLight.color.copy(_currentColor);
      rimLight.color.copy(_currentColor);

      const coreScale = 1 + smoothLevel * 0.24 + Math.sin(elapsed * 2.0) * 0.02;
      coreMesh.scale.setScalar(coreScale);
      latticeMesh.scale.setScalar(1 + smoothLevel * 0.11);

      coreMesh.rotation.y += delta * 0.3;
      latticeMesh.rotation.y -= delta * 0.18;
      latticeMesh.rotation.x += delta * 0.09;

      ring1.rotation.z += delta * ringVelocity * 0.5;
      ring1.rotation.y += delta * 0.15;
      ring2.rotation.x -= delta * ringVelocity * 0.62;
      ring2.rotation.z += delta * 0.18;
      ring3.rotation.y += delta * ringVelocity * 0.35;

      const posAttr = particleGeo.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const pulseAmp = 0.03 + smoothLevel * 0.32;
      for (let i = 0; i < particleCount; i++) {
        const idx = i * 3;
        const wave = Math.sin(elapsed * 2.8 + i * 0.17) * pulseAmp;
        const mult = 1 + wave + smoothLevel * 0.14;
        arr[idx] = basePositions[idx] * mult;
        arr[idx + 1] = basePositions[idx + 1] * mult;
        arr[idx + 2] = basePositions[idx + 2] * mult;
      }
      posAttr.needsUpdate = true;

      orbGroup.rotation.y = Math.sin(elapsed * 0.32) * 0.15;

      renderer.render(scene, camera);
      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      cancelAnimationFrame(resizeRafId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      coreGeo.dispose();
      coreMat.dispose();
      latticeGeo.dispose();
      latticeMat.dispose();
      ring1.geometry.dispose();
      ring2.geometry.dispose();
      ring3.geometry.dispose();
      tickGeo.dispose();
      tickMat.dispose();
      ringMatPrimary.dispose();
      ringMatAccent.dispose();
      particleGeo.dispose();
      particleMat.dispose();
      envTexture.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [inputLevelRef, outputLevelRef]);

  if (webglError) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#080B12]">
        <div
          className={`h-36 w-36 rounded-full border-2 ${
            visualTheme === 'ruby'
              ? 'border-rose-400/40 bg-rose-500/10'
              : 'border-cyan-400/40 bg-cyan-500/10'
          }`}
        />
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      aria-label="Orbe holográfico do Jarvis"
      className={`absolute inset-0 overflow-hidden ${
        visualTheme === 'ruby'
          ? 'bg-[radial-gradient(circle_at_50%_46%,rgba(244,63,94,0.09)_0%,rgba(8,11,18,0)_62%)]'
          : 'bg-[radial-gradient(circle_at_50%_46%,rgba(56,189,248,0.1)_0%,rgba(8,11,18,0)_62%)]'
      }`}
    />
  );
}
