'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { SimState } from '../lib/types';
import { THEME_CHANGE_EVENT, isLightThemeActive } from '../lib/theme';

interface Props {
  state: SimState | null;
  selectedRobotId?: number | null;
  onSelectRobot?: (id: number) => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
}

type ViewAngle = 'full' | 'isometric' | 'elevated' | 'top' | 'low';

interface RobotVisual {
  group: THREE.Group;
  body: THREE.Mesh;
  nose: THREE.Mesh;
  cargo: THREE.Mesh;
  halo: THREE.Mesh;
  pathLine: THREE.Line;
  pathGeo: THREE.BufferGeometry;
  pathMat: THREE.LineBasicMaterial;
  pathCapacity: number;
  x: number;
  z: number;
  yaw: number;
}

interface CameraTween {
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  startTarget: THREE.Vector3;
  endTarget: THREE.Vector3;
  startTime: number;
  durationMs: number;
}

const ANGLE_META: Array<{ id: ViewAngle; label: string; title: string }> = [
  { id: 'full', label: '⛶ Full View', title: 'Fit entire warehouse cleanly inside viewport' },
  { id: 'isometric', label: '📐 Isometric', title: '45° corner perspective fitted to grid' },
  { id: 'elevated', label: '👁️ Angled', title: 'Elevated front overview' },
  { id: 'top', label: '⬇️ Top-Down', title: '90° overhead architectural plan view' },
  { id: 'low', label: '🏙️ Flyover', title: 'Low-angle aisle perspective' },
];

/**
 * Computes camera position and target so the entire warehouse bounding box
 * fits cleanly inside the viewport at the requested viewing angle.
 */
function computeAnglePose(
  angle: ViewAngle,
  width: number,
  height: number,
  aspect: number,
  fovDeg: number
): { pos: THREE.Vector3; target: THREE.Vector3 } {
  const cx = (width - 1) / 2;
  const cz = (height - 1) / 2;
  const target = new THREE.Vector3(cx, 0.15, cz);

  // Direction vectors from target toward camera for each angle preset
  const dirMap: Record<ViewAngle, THREE.Vector3> = {
    full: new THREE.Vector3(0.0, 0.92, 0.88).normalize(),
    isometric: new THREE.Vector3(0.68, 0.78, 0.72).normalize(),
    elevated: new THREE.Vector3(0.0, 0.56, 0.92).normalize(),
    top: new THREE.Vector3(0.0, 1.0, 0.008).normalize(),
    low: new THREE.Vector3(0.32, 0.28, 0.95).normalize(),
  };

  const marginMap: Record<ViewAngle, number> = {
    full: 1.08,
    isometric: 1.1,
    elevated: 1.12,
    top: 1.08,
    low: 0.76,
  };

  const viewDir = dirMap[angle];
  const worldUp = new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(worldUp, viewDir).normalize();
  if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
  const up = new THREE.Vector3().crossVectors(viewDir, right).normalize();

  // Warehouse floor & rack bounding box relative to target
  const minX = -0.6 - cx;
  const maxX = width - 0.4 - cx;
  const minY = -0.15;
  const maxY = 1.05;
  const minZ = -0.6 - cz;
  const maxZ = height - 0.4 - cz;

  let halfW = 0;
  let halfH = 0;
  let maxDepth = 0;
  const xs = [minX, maxX];
  const ys = [minY, maxY];
  const zs = [minZ, maxZ];

  for (const x of xs) {
    for (const y of ys) {
      for (const z of zs) {
        halfW = Math.max(halfW, Math.abs(x * right.x + y * right.y + z * right.z));
        halfH = Math.max(halfH, Math.abs(x * up.x + y * up.y + z * up.z));
        maxDepth = Math.max(maxDepth, x * viewDir.x + y * viewDir.y + z * viewDir.z);
      }
    }
  }

  const vFovRad = THREE.MathUtils.degToRad(fovDeg);
  const tanHalfV = Math.tan(vFovRad / 2);
  const tanHalfH = tanHalfV * Math.max(0.4, aspect);

  const distV = halfH / tanHalfV;
  const distH = halfW / tanHalfH;
  const distance = (Math.max(distV, distH) + maxDepth * 0.5) * marginMap[angle];

  const pos = target.clone().addScaledVector(viewDir, Math.max(6, distance));
  return { pos, target };
}

/**
 * High-performance 60 FPS 3D Warehouse Simulator powered by Three.js.
 * Uses InstancedMesh batching for static tiles and pre-allocated dynamic line buffers
 * for zero-GC-jitter rendering, delta-time robot interpolation, and bounding-box-fitted view angles.
 */
export default function Warehouse3D({
  state,
  selectedRobotId,
  onSelectRobot,
  isFullscreen = false,
  onToggleFullscreen,
}: Props) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef<SimState | null>(state);
  const selectedIdRef = useRef<number | null | undefined>(selectedRobotId);

  const [followMode, setFollowMode] = useState(false);
  const [activeAngle, setActiveAngle] = useState<ViewAngle>('full');
  const [fps, setFps] = useState<number>(60);
  const followModeRef = useRef(followMode);
  const activeAngleRef = useRef<ViewAngle>(activeAngle);

  stateRef.current = state;
  selectedIdRef.current = selectedRobotId;
  followModeRef.current = followMode;
  activeAngleRef.current = activeAngle;

  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const tweenRef = useRef<CameraTween | null>(null);

  const applyViewAngle = useCallback((angle: ViewAngle, immediate = false) => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    const container = mountRef.current;
    const g = stateRef.current?.grid;
    if (!cam || !ctrl || !container) return;

    const w = g?.width ?? 30;
    const h = g?.height ?? 20;
    const aspect = Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight);
    const { pos, target } = computeAnglePose(angle, w, h, aspect, cam.fov);

    setActiveAngle(angle);
    setFollowMode(false);

    if (immediate) {
      tweenRef.current = null;
      cam.position.copy(pos);
      ctrl.target.copy(target);
      ctrl.update();
    } else {
      tweenRef.current = {
        startPos: cam.position.clone(),
        endPos: pos,
        startTarget: ctrl.target.clone(),
        endTarget: target,
        startTime: performance.now(),
        durationMs: 360,
      };
    }
  }, []);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    const isLightInit = isLightThemeActive();
    scene.background = new THREE.Color(isLightInit ? '#f1f5f9' : '#090d16');

    const camera = new THREE.PerspectiveCamera(
      46,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      400
    );
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2 - 0.03;
    controls.minDistance = 4;
    controls.maxDistance = 160;
    controlsRef.current = controls;

    // Cancel automatic camera tween if the user manually orbits/pans/zooms
    const cancelTween = () => {
      tweenRef.current = null;
    };
    controls.addEventListener('start', cancelTween);

    // Balanced studio lighting without expensive real-time shadow maps
    const hemi = new THREE.HemisphereLight('#f8fafc', '#1e293b', 0.95);
    scene.add(hemi);
    const dir = new THREE.DirectionalLight('#ffffff', 0.9);
    dir.position.set(22, 36, 20);
    scene.add(dir);

    const gridGroup = new THREE.Group();
    const robotGroup = new THREE.Group();
    const pathGroup = new THREE.Group();
    scene.add(gridGroup, pathGroup, robotGroup);

    const robotVisuals = new Map<number, RobotVisual>();

    // Shared geometries & materials
    const shelfGeo = new THREE.BoxGeometry(0.86, 0.9, 0.86);
    const padGeo = new THREE.BoxGeometry(0.92, 0.08, 0.92);
    const shelfMat = new THREE.MeshStandardMaterial({
      color: isLightInit ? '#64748b' : '#334155',
      roughness: 0.65,
      metalness: 0.1,
    });
    const pickupMat = new THREE.MeshStandardMaterial({
      color: '#d97706',
      emissive: '#78350f',
      emissiveIntensity: 0.35,
    });
    const dropoffMat = new THREE.MeshStandardMaterial({
      color: '#059669',
      emissive: '#064e3b',
      emissiveIntensity: 0.35,
    });
    const chargeMat = new THREE.MeshStandardMaterial({
      color: '#4f46e5',
      emissive: '#312e81',
      emissiveIntensity: 0.45,
    });

    const bodyGeo = new THREE.CylinderGeometry(0.35, 0.38, 0.28, 24);
    const noseGeo = new THREE.BoxGeometry(0.14, 0.08, 0.24);
    const noseMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    const cargoGeo = new THREE.BoxGeometry(0.42, 0.3, 0.42);
    const cargoMat = new THREE.MeshStandardMaterial({ color: '#10b981', roughness: 0.4 });
    const haloGeo = new THREE.RingGeometry(0.42, 0.51, 28);
    haloGeo.rotateX(-Math.PI / 2);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const dummy = new THREE.Object3D();
    const followVec = new THREE.Vector3();

    const onPointerDown = (ev: MouseEvent) => {
      if (!onSelectRobot) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(robotGroup.children, true);
      for (const h of hits) {
        let obj: THREE.Object3D | null = h.object;
        while (obj && obj.userData?.robotId === undefined) obj = obj.parent;
        if (obj?.userData?.robotId !== undefined) {
          onSelectRobot(Number(obj.userData.robotId));
          break;
        }
      }
    };
    renderer.domElement.addEventListener('click', onPointerDown);

    const resize = () => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      if (!followModeRef.current && stateRef.current?.grid) {
        const { width, height } = stateRef.current.grid;
        const { pos, target } = computeAnglePose(activeAngleRef.current, width, height, w / h, camera.fov);
        camera.position.copy(pos);
        controls.target.copy(target);
        controls.update();
      }
    };
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    let builtKey = '';
    let cameraInitialized = false;
    let activeThemeKey = isLightInit ? 'light' : 'dark';
    let floorGeo: THREE.PlaneGeometry | null = null;
    let floorMat: THREE.MeshStandardMaterial | null = null;

    const clearGridGroup = () => {
      while (gridGroup.children.length) {
        const child = gridGroup.children[0];
        gridGroup.remove(child);
        if (child instanceof THREE.GridHelper) {
          child.geometry.dispose();
          if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
          else child.material.dispose();
        } else if (child instanceof THREE.InstancedMesh) {
          child.dispose();
        }
      }
      if (floorGeo) {
        floorGeo.dispose();
        floorGeo = null;
      }
      if (floorMat) {
        floorMat.dispose();
        floorMat = null;
      }
    };

    const onThemeChange = () => {
      const light = isLightThemeActive();
      activeThemeKey = light ? 'light' : 'dark';
      scene.background = new THREE.Color(light ? '#f1f5f9' : '#090d16');
      shelfMat.color.set(light ? '#64748b' : '#334155');
      builtKey = '';
    };
    window.addEventListener(THEME_CHANGE_EVENT, onThemeChange);

    let rafId = 0;
    let lastTime = performance.now();
    let fpsFrames = 0;
    let fpsWindowStart = performance.now();

    const animate = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      // Update lightweight FPS readout every 500ms
      fpsFrames += 1;
      if (now - fpsWindowStart >= 500) {
        const measured = Math.round((fpsFrames * 1000) / (now - fpsWindowStart));
        setFps(measured);
        fpsFrames = 0;
        fpsWindowStart = now;
      }

      // Smooth 60 FPS exponential smoothing alpha tuned for 60Hz+ displays
      const moveAlpha = 1 - Math.exp(-16 * dt);
      const turnAlpha = 1 - Math.exp(-18 * dt);

      const st = stateRef.current;
      if (st?.grid) {
        const { width, height, cells } = st.grid;
        const layoutKey = `${activeThemeKey}:${width}x${height}:${cells.map((r) => r.join('')).join('|')}`;
        if (layoutKey !== builtKey) {
          builtKey = layoutKey;
          clearGridGroup();

          const light = activeThemeKey === 'light';
          floorGeo = new THREE.PlaneGeometry(width, height);
          floorMat = new THREE.MeshStandardMaterial({
            color: light ? '#e2e8f0' : '#0f172a',
            roughness: 0.92,
          });
          const floor = new THREE.Mesh(floorGeo, floorMat);
          floor.rotation.x = -Math.PI / 2;
          floor.position.set(width / 2 - 0.5, 0, height / 2 - 0.5);
          gridGroup.add(floor);

          const gridColor = light ? '#cbd5e1' : '#1e293b';
          const gridHelper = new THREE.GridHelper(
            Math.max(width, height),
            Math.max(width, height),
            gridColor,
            gridColor
          );
          gridHelper.position.set(width / 2 - 0.5, 0.01, height / 2 - 0.5);
          gridGroup.add(gridHelper);

          // Collect tile coordinates and batch into 4 InstancedMesh draw calls
          const shelves: Array<[number, number]> = [];
          const pickups: Array<[number, number]> = [];
          const dropoffs: Array<[number, number]> = [];
          const chargers: Array<[number, number]> = [];

          for (let r = 0; r < height; r++) {
            for (let c = 0; c < width; c++) {
              const ct = cells[r]?.[c] ?? 0;
              if (ct === 1) shelves.push([c, r]);
              else if (ct === 2) pickups.push([c, r]);
              else if (ct === 3) dropoffs.push([c, r]);
              else if (ct === 4) chargers.push([c, r]);
            }
          }

          const addInstances = (
            coords: Array<[number, number]>,
            geo: THREE.BufferGeometry,
            mat: THREE.Material,
            y: number
          ) => {
            if (!coords.length) return;
            const inst = new THREE.InstancedMesh(geo, mat, coords.length);
            for (let i = 0; i < coords.length; i++) {
              dummy.position.set(coords[i][0], y, coords[i][1]);
              dummy.updateMatrix();
              inst.setMatrixAt(i, dummy.matrix);
            }
            inst.instanceMatrix.needsUpdate = true;
            gridGroup.add(inst);
          };

          addInstances(shelves, shelfGeo, shelfMat, 0.45);
          addInstances(pickups, padGeo, pickupMat, 0.04);
          addInstances(dropoffs, padGeo, dropoffMat, 0.04);
          addInstances(chargers, padGeo, chargeMat, 0.04);

          if (!cameraInitialized) {
            cameraInitialized = true;
            const aspect = Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight);
            const { pos, target } = computeAnglePose(activeAngleRef.current, width, height, aspect, camera.fov);
            camera.position.copy(pos);
            controls.target.copy(target);
            controls.update();
          }
        }

        // Synchronize robots cleanly with zero per-frame allocations
        const seenIds = new Set<number>();

        for (const r of st.robots) {
          seenIds.add(r.id);
          let entry = robotVisuals.get(r.id);
          if (!entry) {
            const grp = new THREE.Group();
            grp.userData.robotId = r.id;
            const body = new THREE.Mesh(
              bodyGeo,
              new THREE.MeshStandardMaterial({ color: r.color, roughness: 0.35 })
            );
            body.position.y = 0.2;

            const nose = new THREE.Mesh(noseGeo, noseMat);
            nose.position.set(0, 0.28, 0.22);

            const cargo = new THREE.Mesh(cargoGeo, cargoMat);
            cargo.position.y = 0.5;

            const halo = new THREE.Mesh(
              haloGeo,
              new THREE.MeshBasicMaterial({ color: '#38bdf8', side: THREE.DoubleSide })
            );
            halo.position.y = 0.06;

            grp.add(body, nose, cargo, halo);
            robotGroup.add(grp);

            const initialCap = 128;
            const positions = new Float32Array(initialCap * 3);
            const pathGeo = new THREE.BufferGeometry();
            pathGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
            pathGeo.setDrawRange(0, 0);
            const pathMat = new THREE.LineBasicMaterial({
              color: r.color,
              transparent: true,
              opacity: 0.7,
            });
            const pathLine = new THREE.Line(pathGeo, pathMat);
            pathLine.frustumCulled = false;
            pathGroup.add(pathLine);

            entry = {
              group: grp,
              body,
              nose,
              cargo,
              halo,
              pathLine,
              pathGeo,
              pathMat,
              pathCapacity: initialCap,
              x: r.col,
              z: r.row,
              yaw: 0,
            };
            robotVisuals.set(r.id, entry);
          }

          const dx = r.col - entry.x;
          const dz = r.row - entry.z;
          const dist = Math.hypot(dx, dz);

          if (dist > 3.5) {
            entry.x = r.col;
            entry.z = r.row;
          } else {
            entry.x += dx * moveAlpha;
            entry.z += dz * moveAlpha;
            if (dist > 0.015) {
              const targetYaw = Math.atan2(dx, dz);
              const diff = Math.atan2(Math.sin(targetYaw - entry.yaw), Math.cos(targetYaw - entry.yaw));
              entry.yaw += diff * turnAlpha;
            }
          }

          entry.group.position.set(entry.x, 0, entry.z);
          entry.group.rotation.y = entry.yaw;
          entry.cargo.visible = Boolean(r.carrying);

          const isSel = selectedIdRef.current === r.id;
          const haloMat = entry.halo.material as THREE.MeshBasicMaterial;
          if (isSel) {
            entry.halo.visible = true;
            haloMat.color.set('#38bdf8');
          } else if (r.state === 'waiting') {
            entry.halo.visible = true;
            haloMat.color.set('#f59e0b');
          } else if (r.state === 'charging') {
            entry.halo.visible = true;
            haloMat.color.set('#6366f1');
          } else if (r.state === 'blocked') {
            entry.halo.visible = true;
            haloMat.color.set('#ef4444');
          } else {
            entry.halo.visible = false;
          }

          // Update pre-allocated path vertex buffer in place
          const pathLen = r.path?.length ?? 0;
          if (pathLen > 0) {
            const needed = pathLen + 1;
            if (needed > entry.pathCapacity) {
              entry.pathCapacity = Math.max(needed, entry.pathCapacity * 2);
              const resized = new Float32Array(entry.pathCapacity * 3);
              entry.pathGeo.setAttribute('position', new THREE.BufferAttribute(resized, 3));
            }
            const attr = entry.pathGeo.getAttribute('position') as THREE.BufferAttribute;
            attr.setXYZ(0, entry.x, 0.1, entry.z);
            for (let i = 0; i < pathLen; i++) {
              const [pr, pc] = r.path[i];
              attr.setXYZ(i + 1, pc, 0.1, pr);
            }
            attr.needsUpdate = true;
            entry.pathGeo.setDrawRange(0, needed);
            entry.pathLine.visible = true;
          } else {
            entry.pathLine.visible = false;
          }
        }

        // Cleanup removed robots and their GPU buffers
        for (const [id, entry] of Array.from(robotVisuals.entries())) {
          if (!seenIds.has(id)) {
            robotGroup.remove(entry.group);
            pathGroup.remove(entry.pathLine);
            (entry.body.material as THREE.Material).dispose();
            (entry.halo.material as THREE.Material).dispose();
            entry.pathGeo.dispose();
            entry.pathMat.dispose();
            robotVisuals.delete(id);
          }
        }

        // Smooth animated camera transitions when switching angle presets
        if (tweenRef.current) {
          const tw = tweenRef.current;
          const elapsed = now - tw.startTime;
          const u = Math.min(1, elapsed / tw.durationMs);
          const eased = 1 - Math.pow(1 - u, 3);
          camera.position.lerpVectors(tw.startPos, tw.endPos, eased);
          controls.target.lerpVectors(tw.startTarget, tw.endTarget, eased);
          if (u >= 1) tweenRef.current = null;
        } else if (followModeRef.current && selectedIdRef.current != null) {
          const target = robotVisuals.get(selectedIdRef.current);
          if (target) {
            followVec.set(target.x, 0.3, target.z);
            controls.target.lerp(followVec, 1 - Math.exp(-10 * dt));
          }
        }
      }

      controls.update();
      renderer.render(scene, camera);
      rafId = requestAnimationFrame(animate);
    };
    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.removeEventListener('start', cancelTween);
      window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange);
      renderer.domElement.removeEventListener('click', onPointerDown);
      clearGridGroup();
      for (const entry of Array.from(robotVisuals.values())) {
        (entry.body.material as THREE.Material).dispose();
        (entry.halo.material as THREE.Material).dispose();
        entry.pathGeo.dispose();
        entry.pathMat.dispose();
      }
      robotVisuals.clear();
      shelfGeo.dispose();
      padGeo.dispose();
      shelfMat.dispose();
      pickupMat.dispose();
      dropoffMat.dispose();
      chargeMat.dispose();
      bodyGeo.dispose();
      noseGeo.dispose();
      noseMat.dispose();
      cargoGeo.dispose();
      cargoMat.dispose();
      haloGeo.dispose();
      controls.dispose();
      renderer.dispose();
    };
  }, [onSelectRobot]);

  return (
    <div className="relative w-full h-full">
      <div ref={mountRef} className="w-full h-full" />

      {/* Top-Right 60 FPS Performance Pill */}
      <div className="absolute top-3 right-3 z-10 pointer-events-none flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface/85 border border-surface-2 backdrop-blur text-[10px] font-mono text-gray-300 shadow">
        <span className={`w-1.5 h-1.5 rounded-full ${fps >= 50 ? 'bg-emerald-400' : fps >= 30 ? 'bg-amber-400' : 'bg-rose-400'}`} />
        <span>{fps} FPS</span>
        <span className="text-gray-500">·</span>
        <span className="uppercase text-sky-400 font-bold">{activeAngle}</span>
      </div>

      {/* Bottom Camera Angle & Full-Warehouse Framing Bar */}
      <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 z-10 text-[11px] pointer-events-none">
        <div className="flex flex-wrap items-center gap-1.5 pointer-events-auto">
          {ANGLE_META.map(({ id, label, title }) => (
            <button
              key={id}
              type="button"
              onClick={() => applyViewAngle(id)}
              title={title}
              className={`px-2.5 py-1 rounded-lg border font-semibold backdrop-blur transition-colors ${
                activeAngle === id && !followMode
                  ? 'bg-accent border-blue-400 text-white shadow'
                  : 'bg-surface/90 hover:bg-surface-2 border-gray-700 text-gray-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 pointer-events-auto">
          <button
            type="button"
            onClick={() => setFollowMode((f) => !f)}
            className={`px-2.5 py-1 rounded-lg border font-semibold backdrop-blur transition-colors ${
              followMode
                ? 'bg-sky-600 border-sky-400 text-white shadow'
                : 'bg-surface/90 hover:bg-surface-2 border-gray-700 text-gray-200'
            }`}
          >
            {followMode ? '🎯 Following Robot' : '🎯 Follow Selected'}
          </button>
          {onToggleFullscreen && (
            <button
              type="button"
              onClick={onToggleFullscreen}
              title="Expand 3D View to Fullscreen (F)"
              className="px-2.5 py-1 rounded-lg border font-semibold backdrop-blur transition-colors bg-surface/90 hover:bg-surface-2 border-gray-700 text-gray-200"
            >
              {isFullscreen ? '⤢ Exit Fullscreen' : '⛶ Expand Fullscreen'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
