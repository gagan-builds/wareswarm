'use client';

import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { SimState } from '../lib/types';
import { THEME_CHANGE_EVENT, isLightThemeActive } from '../lib/theme';

interface Props {
  state: SimState | null;
  selectedRobotId?: number | null;
  onSelectRobot?: (id: number) => void;
}

/**
 * Interactive 3D Warehouse Simulator powered by Three.js.
 * Synchronizes directly with the same SimState as the 2D Canvas, rendering
 * 3D shelf racks, charging/pickup/dropoff stations, animated AGVs with cargo pods,
 * planned path lines, orbit/zoom/pan, top-down camera, and individual robot follow mode.
 */
export default function Warehouse3D({ state, selectedRobotId, onSelectRobot }: Props) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef<SimState | null>(state);
  const selectedIdRef = useRef<number | null | undefined>(selectedRobotId);
  const [followMode, setFollowMode] = useState(false);
  const followModeRef = useRef(followMode);

  stateRef.current = state;
  selectedIdRef.current = selectedRobotId;
  followModeRef.current = followMode;

  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);

  const setTopDownCamera = () => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    const g = stateRef.current?.grid;
    if (!cam || !ctrl) return;
    const cx = (g?.width ?? 30) / 2;
    const cz = (g?.height ?? 20) / 2;
    cam.position.set(cx, Math.max(g?.width ?? 30, g?.height ?? 20) * 0.95, cz + 0.01);
    ctrl.target.set(cx, 0, cz);
    ctrl.update();
    setFollowMode(false);
  };

  const setIsometricCamera = () => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    const g = stateRef.current?.grid;
    if (!cam || !ctrl) return;
    const w = g?.width ?? 30;
    const h = g?.height ?? 20;
    cam.position.set(w * 0.5, Math.max(w, h) * 0.72, h * 1.18);
    ctrl.target.set(w / 2, 0, h / 2);
    ctrl.update();
    setFollowMode(false);
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    const isLightInit = document.documentElement.classList.contains('light');
    scene.background = new THREE.Color(isLightInit ? '#f1f5f9' : '#090d16');

    const camera = new THREE.PerspectiveCamera(
      48,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      300
    );
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = true;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2 - 0.05;
    controlsRef.current = controls;

    // Lights
    const ambient = new THREE.AmbientLight('#cbd5e1', 0.85);
    scene.add(ambient);
    const dir = new THREE.DirectionalLight('#ffffff', 1.1);
    dir.position.set(18, 28, 16);
    dir.castShadow = true;
    scene.add(dir);

    const gridGroup = new THREE.Group();
    const robotGroup = new THREE.Group();
    const pathGroup = new THREE.Group();
    scene.add(gridGroup, pathGroup, robotGroup);

    const robotMeshes = new Map<
      number,
      {
        group: THREE.Group;
        body: THREE.Mesh;
        cargo: THREE.Mesh;
        halo: THREE.Mesh;
        x: number;
        z: number;
      }
    >();

    let builtKey = '';
    let cameraInitialized = false;
    const shelfGeo = new THREE.BoxGeometry(0.86, 0.9, 0.86);
    const padGeo = new THREE.BoxGeometry(0.92, 0.08, 0.92);
    const shelfMat = new THREE.MeshStandardMaterial({ color: isLightInit ? '#64748b' : '#475569', roughness: 0.65 });
    const pickupMat = new THREE.MeshStandardMaterial({ color: '#d97706', emissive: '#78350f', emissiveIntensity: 0.35 });
    const dropoffMat = new THREE.MeshStandardMaterial({ color: '#059669', emissive: '#064e3b', emissiveIntensity: 0.35 });
    const chargeMat = new THREE.MeshStandardMaterial({ color: '#4f46e5', emissive: '#312e81', emissiveIntensity: 0.45 });

    const bodyGeo = new THREE.CylinderGeometry(0.35, 0.38, 0.28, 20);
    const cargoGeo = new THREE.BoxGeometry(0.42, 0.3, 0.42);
    const cargoMat = new THREE.MeshStandardMaterial({ color: '#10b981', roughness: 0.4 });
    const haloGeo = new THREE.RingGeometry(0.42, 0.5, 24);
    haloGeo.rotateX(-Math.PI / 2);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();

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
    };
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    let activeThemeKey = isLightInit ? 'light' : 'dark';
    const onThemeChange = () => {
      const light = isLightThemeActive();
      activeThemeKey = light ? 'light' : 'dark';
      scene.background = new THREE.Color(light ? '#f1f5f9' : '#090d16');
      shelfMat.color.set(light ? '#64748b' : '#475569');
      builtKey = '';
    };
    window.addEventListener(THEME_CHANGE_EVENT, onThemeChange);

    let rafId = 0;
    const animate = () => {
      const st = stateRef.current;
      if (st?.grid) {
        const { width, height, cells } = st.grid;
        const layoutKey = `${activeThemeKey}:${width}x${height}:${cells.map((r) => r.join('')).join('|')}`;
        if (layoutKey !== builtKey) {
          builtKey = layoutKey;
          while (gridGroup.children.length) gridGroup.remove(gridGroup.children[0]);

          const light = activeThemeKey === 'light';
          // Floor plane
          const floor = new THREE.Mesh(
            new THREE.PlaneGeometry(width, height),
            new THREE.MeshStandardMaterial({ color: light ? '#e2e8f0' : '#0f172a', roughness: 0.9 })
          );
          floor.rotation.x = -Math.PI / 2;
          floor.position.set(width / 2 - 0.5, 0, height / 2 - 0.5);
          gridGroup.add(floor);

          const gridColor = light ? '#cbd5e1' : '#1e293b';
          const gridHelper = new THREE.GridHelper(Math.max(width, height), Math.max(width, height), gridColor, gridColor);
          gridHelper.position.set(width / 2 - 0.5, 0.01, height / 2 - 0.5);
          gridGroup.add(gridHelper);

          for (let r = 0; r < height; r++) {
            for (let c = 0; c < width; c++) {
              const ct = cells[r]?.[c] ?? 0;
              if (ct === 1) {
                const m = new THREE.Mesh(shelfGeo, shelfMat);
                m.position.set(c, 0.45, r);
                gridGroup.add(m);
              } else if (ct === 2) {
                const m = new THREE.Mesh(padGeo, pickupMat);
                m.position.set(c, 0.04, r);
                gridGroup.add(m);
              } else if (ct === 3) {
                const m = new THREE.Mesh(padGeo, dropoffMat);
                m.position.set(c, 0.04, r);
                gridGroup.add(m);
              } else if (ct === 4) {
                const m = new THREE.Mesh(padGeo, chargeMat);
                m.position.set(c, 0.04, r);
                gridGroup.add(m);
              }
            }
          }

          if (!cameraInitialized) {
            cameraInitialized = true;
            camera.position.set(width * 0.5, Math.max(width, height) * 0.72, height * 1.18);
            controls.target.set(width / 2, 0, height / 2);
            controls.update();
          }
        }

        // Sync Robots
        const seenIds = new Set<number>();
        while (pathGroup.children.length) pathGroup.remove(pathGroup.children[0]);

        for (const r of st.robots) {
          seenIds.add(r.id);
          let entry = robotMeshes.get(r.id);
          if (!entry) {
            const grp = new THREE.Group();
            grp.userData.robotId = r.id;
            const body = new THREE.Mesh(
              bodyGeo,
              new THREE.MeshStandardMaterial({ color: r.color, roughness: 0.35 })
            );
            body.position.y = 0.2;
            const cargo = new THREE.Mesh(cargoGeo, cargoMat);
            cargo.position.y = 0.5;
            const halo = new THREE.Mesh(
              haloGeo,
              new THREE.MeshBasicMaterial({ color: '#38bdf8', side: THREE.DoubleSide })
            );
            halo.position.y = 0.06;
            grp.add(body, cargo, halo);
            robotGroup.add(grp);
            entry = { group: grp, body, cargo, halo, x: r.col, z: r.row };
            robotMeshes.set(r.id, entry);
          }

          entry.x += (r.col - entry.x) * 0.22;
          entry.z += (r.row - entry.z) * 0.22;
          entry.group.position.set(entry.x, 0, entry.z);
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

          // Planned path ribbon
          if (r.path && r.path.length > 0) {
            const pts = [new THREE.Vector3(entry.x, 0.1, entry.z)];
            for (const [pr, pc] of r.path) {
              pts.push(new THREE.Vector3(pc, 0.1, pr));
            }
            const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
            const lineMat = new THREE.LineBasicMaterial({ color: r.color, transparent: true, opacity: 0.65 });
            pathGroup.add(new THREE.Line(lineGeo, lineMat));
          }
        }

        for (const [id, entry] of Array.from(robotMeshes.entries())) {
          if (!seenIds.has(id)) {
            robotGroup.remove(entry.group);
            robotMeshes.delete(id);
          }
        }

        // Individual robot follow mode
        if (followModeRef.current && selectedIdRef.current != null) {
          const target = robotMeshes.get(selectedIdRef.current);
          if (target) {
            controls.target.lerp(new THREE.Vector3(target.x, 0.3, target.z), 0.15);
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
      window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange);
      renderer.domElement.removeEventListener('click', onPointerDown);
      controls.dispose();
      renderer.dispose();
    };
  }, [onSelectRobot]);

  return (
    <div className="relative w-full h-full">
      <div ref={mountRef} className="w-full h-full" />
      <div className="absolute bottom-3 left-3 flex flex-wrap items-center gap-1.5 z-10 text-[11px]">
        <button
          type="button"
          onClick={setIsometricCamera}
          className="px-2.5 py-1 rounded-lg bg-surface/90 hover:bg-surface-2 border border-gray-700 text-gray-200 font-semibold backdrop-blur"
        >
          3D Orbit View
        </button>
        <button
          type="button"
          onClick={setTopDownCamera}
          className="px-2.5 py-1 rounded-lg bg-surface/90 hover:bg-surface-2 border border-gray-700 text-gray-200 font-semibold backdrop-blur"
        >
          Top-Down Camera
        </button>
        <button
          type="button"
          onClick={() => setFollowMode((f) => !f)}
          className={`px-2.5 py-1 rounded-lg border font-semibold backdrop-blur ${
            followMode
              ? 'bg-sky-600 border-sky-400 text-white'
              : 'bg-surface/90 hover:bg-surface-2 border-gray-700 text-gray-200'
          }`}
        >
          {followMode ? '🎯 Following Robot' : '🎯 Follow Selected'}
        </button>
      </div>
    </div>
  );
}
