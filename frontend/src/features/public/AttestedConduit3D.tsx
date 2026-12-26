import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { prefersReducedMotion } from '../../lib/motion';
import type { ResolvedTheme } from '../../lib/theme-context';
import type { LandingScenario } from './landingScenarios';

export interface CardTargetAnchors {
  isStacked: boolean;
  stageWidth: number;
  folioPort: { x: number; y: number };
  folioTopRight: { x: number; y: number };
  lineagePort: { x: number; y: number };
  gutterX: number;
}

interface Theme3DConfig {
  envBg: number;
  glassColor: number;
  glassOpacity: number;
  roughness: number;
  metalness: number;
  innerFacetA: number;
  innerFacetB: number;
  innerOpacity: number;
  coreColor: number;
  ribColor: number;
  ribOpacity: number;
  keyLight: number;
  fillLight: number;
  rimLight: number;
  stemColor: number;
  tubeFolioColor: number;
  tubeLineageColor: number;
  tubeGlowColor: number;
  nodeColor: number;
  exposure: number;
  isLight: boolean;
  envPanels: Array<{
    color: number;
    pos: [number, number, number];
    scale: [number, number, number];
  }>;
}

const THEME_3D_CONFIG: Record<ResolvedTheme, Theme3DConfig> = {
  'solar-ember': {
    envBg: 0x130e0b,
    glassColor: 0x2b1712,
    glassOpacity: 0.85,
    roughness: 0.05,
    metalness: 0.24,
    innerFacetA: 0xc27849,
    innerFacetB: 0x7f1d1d,
    innerOpacity: 0.5,
    coreColor: 0xe5a97c,
    ribColor: 0xe8b996,
    ribOpacity: 0.32,
    keyLight: 0xffedd5,
    fillLight: 0xe07a22,
    rimLight: 0x9f1239,
    stemColor: 0xd4945a,
    tubeFolioColor: 0xd4945a,
    tubeLineageColor: 0xe0a882,
    tubeGlowColor: 0x7c3a1d,
    nodeColor: 0xfde68a,
    exposure: 1.14,
    isLight: false,
    envPanels: [
      { color: 0xffe4cc, pos: [-4.5, 5.4, 4.5], scale: [6, 8, 1] },
      { color: 0xe59852, pos: [5.5, 2.0, 4.0], scale: [7, 7, 1] },
      { color: 0x9f1239, pos: [-4.8, -2.8, 3.5], scale: [5, 5, 1] },
      { color: 0x130e0b, pos: [0, -6.0, 2.0], scale: [10, 6, 1] },
    ],
  },
  'abyssal-aurora': {
    envBg: 0x060a15,
    glassColor: 0x142636,
    glassOpacity: 0.84,
    roughness: 0.04,
    metalness: 0.22,
    innerFacetA: 0x4f46e5,
    innerFacetB: 0x10b981,
    innerOpacity: 0.52,
    coreColor: 0x7dd3fc,
    ribColor: 0x93c5fd,
    ribOpacity: 0.3,
    keyLight: 0xe0f2fe,
    fillLight: 0x22d3ee,
    rimLight: 0x10b981,
    stemColor: 0x38bdf8,
    tubeFolioColor: 0x38bdf8,
    tubeLineageColor: 0x34d399,
    tubeGlowColor: 0x0d4f52,
    nodeColor: 0x6ee7b7,
    exposure: 1.16,
    isLight: false,
    envPanels: [
      { color: 0xe0f2fe, pos: [-4.5, 5.4, 4.5], scale: [6, 8, 1] },
      { color: 0x10b981, pos: [5.2, -1.8, 4.0], scale: [7, 7, 1] },
      { color: 0x4f46e5, pos: [-5.5, 0.8, 3.2], scale: [6, 6, 1] },
      { color: 0x060a15, pos: [0, -6.0, 2.0], scale: [10, 6, 1] },
    ],
  },
  glacier: {
    envBg: 0xe8eff5,
    glassColor: 0xeaf3f8,
    glassOpacity: 0.74,
    roughness: 0.04,
    metalness: 0.18,
    innerFacetA: 0x7dd3fc,
    innerFacetB: 0x818cf8,
    innerOpacity: 0.46,
    coreColor: 0xe0f7ff,
    ribColor: 0x6b87a3,
    ribOpacity: 0.34,
    keyLight: 0xffffff,
    fillLight: 0x7dd3fc,
    rimLight: 0x818cf8,
    stemColor: 0x3b82b6,
    tubeFolioColor: 0x3b82b6,
    tubeLineageColor: 0x6366f1,
    tubeGlowColor: 0xbae6fd,
    nodeColor: 0x0369a1,
    exposure: 1.14,
    isLight: true,
    envPanels: [
      { color: 0xffffff, pos: [-4.5, 6.0, 5.0], scale: [9, 10, 1] },
      { color: 0xbae6fd, pos: [5.5, 3.2, 4.5], scale: [8, 8, 1] },
      { color: 0x4b6a88, pos: [-5.5, -2.5, 3.8], scale: [7, 6, 1] },
      { color: 0x6483a1, pos: [4.5, -4.0, 3.5], scale: [7, 6, 1] },
    ],
  },
};

const TONE_NODE_HEX: Record<LandingScenario['tone'], number> = {
  succeeded: 0x34d399,
  warning: 0xfbbf24,
  danger: 0xf87171,
  replay: 0x38bdf8,
};

/**
 * Multi-tiered 12-sector brilliant-cut gemstone geometry (crown star/kite ring,
 * equatorial girdle, stepped pavilion ring, and lower culet apex).
 */
function createBrilliantCutGemGeometry(scale = 1): THREE.BufferGeometry {
  const sectors = 12;
  const top: [number, number, number] = [0, 1.32 * scale, 0];
  const bot: [number, number, number] = [0, -1.44 * scale, 0];

  const makeRing = (y: number, rx: number, rz: number, phaseOffset: number, jitter = 0) => {
    const pts: Array<[number, number, number]> = [];
    for (let i = 0; i < sectors; i++) {
      const a = (i / sectors) * Math.PI * 2 + phaseOffset;
      const rMod = 1 + (i % 2 === 0 ? jitter : -jitter);
      pts.push([Math.cos(a) * rx * rMod * scale, y * scale, Math.sin(a) * rz * rMod * scale]);
    }
    return pts;
  };

  const crown = makeRing(0.68, 0.56, 0.42, Math.PI / sectors, 0.05);
  const girdle = makeRing(0.1, 1.0, 0.66, 0, 0.03);
  const pavilion = makeRing(-0.6, 0.52, 0.36, Math.PI / sectors, 0.04);

  const positions: number[] = [];
  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
  ) => {
    positions.push(...a, ...b, ...c);
  };

  for (let i = 0; i < sectors; i++) {
    const next = (i + 1) % sectors;
    pushTri(top, crown[i]!, crown[next]!);
    pushTri(crown[i]!, girdle[i]!, girdle[next]!);
    pushTri(crown[i]!, girdle[next]!, crown[next]!);
    pushTri(girdle[i]!, pavilion[i]!, pavilion[next]!);
    pushTri(girdle[i]!, pavilion[next]!, girdle[next]!);
    pushTri(bot, pavilion[next]!, pavilion[i]!);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

function createInternalFacetPlane(rx: number, topY: number, botY: number): THREE.BufferGeometry {
  const pos = new Float32Array([
    0,
    topY,
    0,
    -rx,
    0.1,
    0,
    rx,
    0.1,
    0,
    0,
    botY,
    0,
    rx,
    0.1,
    0,
    -rx,
    0.1,
    0,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

function createRadialGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.28, 'rgba(255,255,255,0.54)');
    g.addColorStop(0.65, 'rgba(255,255,255,0.1)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

export interface AttestedConduit3DProps {
  theme: ResolvedTheme;
  tone?: LandingScenario['tone'];
  lifecycleStep?: number;
  playing?: boolean;
  activePathways?: readonly number[];
  cardTargets?: CardTargetAnchors | null;
  onFallback?: () => void;
}

export function AttestedConduit3D({
  theme,
  tone = 'warning',
  lifecycleStep = 3,
  playing = true,
  activePathways = [0, 1],
  cardTargets = null,
  onFallback,
}: AttestedConduit3DProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const toneRef = useRef(tone);
  const stepRef = useRef(lifecycleStep);
  const playingRef = useRef(playing);
  const activePathwaysRef = useRef(activePathways);
  const targetsRef = useRef(cardTargets);
  const rebuildPathsRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    toneRef.current = tone;
    stepRef.current = lifecycleStep;
    playingRef.current = playing;
    activePathwaysRef.current = activePathways;
  }, [tone, lifecycleStep, playing, activePathways]);

  useEffect(() => {
    targetsRef.current = cardTargets;
    rebuildPathsRef.current?.();
  }, [cardTargets]);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return undefined;

    const cfg = THEME_3D_CONFIG[theme];
    const reduced = prefersReducedMotion();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      onFallback?.();
      return undefined;
    }

    const width = container.clientWidth || 600;
    const height = container.clientHeight || 620;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = cfg.exposure;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 100);
    camera.position.set(0, -0.35, 8.6);
    camera.lookAt(0, -0.35, 0);

    // Procedural PMREM studio environment
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(cfg.envBg);
    const envGeos: THREE.BufferGeometry[] = [];
    const envMats: THREE.Material[] = [];
    for (const panel of cfg.envPanels) {
      const pGeo = new THREE.PlaneGeometry(panel.scale[0], panel.scale[1]);
      const pMat = new THREE.MeshBasicMaterial({ color: panel.color, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(pGeo, pMat);
      mesh.position.set(...panel.pos);
      mesh.lookAt(0, 0, 0);
      envScene.add(mesh);
      envGeos.push(pGeo);
      envMats.push(pMat);
    }
    const envRT = pmrem.fromScene(envScene, 0.04);
    scene.environment = envRT.texture;
    for (const g of envGeos) g.dispose();
    for (const m of envMats) m.dispose();
    pmrem.dispose();

    const ambient = new THREE.AmbientLight(cfg.rimLight, cfg.isLight ? 1.45 : 0.6);
    const keyLight = new THREE.DirectionalLight(cfg.keyLight, cfg.isLight ? 3.4 : 4.6);
    keyLight.position.set(-4.0, 4.6, 5.0);
    const fillLight = new THREE.PointLight(cfg.fillLight, cfg.isLight ? 18 : 24, 18);
    fillLight.position.set(4.0, 0.6, 3.6);
    const rimLight = new THREE.PointLight(cfg.rimLight, cfg.isLight ? 14 : 20, 18);
    rimLight.position.set(-2.5, -2.5, -3.0);
    const eqLight = new THREE.PointLight(cfg.coreColor, cfg.isLight ? 7.0 : 12.0, 6.5);
    eqLight.position.set(0.08, 0.14, 0.45);
    scene.add(ambient, keyLight, fillLight, rimLight, eqLight);

    // Crystal positioned cleanly above the junction and cards
    const crystalScale = 0.84;
    const crystalY = 1.68;
    const sculptureGroup = new THREE.Group();
    sculptureGroup.position.set(0, crystalY, 0);
    scene.add(sculptureGroup);

    const outerGeo = createBrilliantCutGemGeometry(crystalScale);
    const outerMat = new THREE.MeshPhysicalMaterial({
      color: cfg.glassColor,
      roughness: cfg.roughness,
      metalness: cfg.metalness,
      ior: 1.56,
      reflectivity: 1.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      envMapIntensity: cfg.isLight ? 2.6 : 3.2,
      flatShading: true,
      transparent: true,
      opacity: cfg.glassOpacity,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
      side: THREE.DoubleSide,
    });
    const outerMesh = new THREE.Mesh(outerGeo, outerMat);

    const innerGeo = createBrilliantCutGemGeometry(crystalScale * 0.6);
    const innerMat = new THREE.MeshPhysicalMaterial({
      color: cfg.innerFacetA,
      emissive: new THREE.Color(cfg.innerFacetB),
      emissiveIntensity: cfg.isLight ? 0.06 : 0.09,
      roughness: 0.08,
      metalness: 0.24,
      clearcoat: 0.9,
      flatShading: true,
      transparent: true,
      opacity: cfg.innerOpacity,
    });
    const innerMesh = new THREE.Mesh(innerGeo, innerMat);
    innerMesh.rotation.y = Math.PI / 12;

    const planeGeo = createInternalFacetPlane(
      0.72 * crystalScale,
      1.08 * crystalScale,
      -1.15 * crystalScale,
    );
    const planeMatA = new THREE.MeshBasicMaterial({
      color: cfg.innerFacetA,
      transparent: true,
      opacity: cfg.isLight ? 0.14 : 0.13,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const planeMatB = new THREE.MeshBasicMaterial({
      color: cfg.innerFacetB,
      transparent: true,
      opacity: cfg.isLight ? 0.11 : 0.11,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const planeA = new THREE.Mesh(planeGeo, planeMatA);
    planeA.rotation.y = Math.PI / 4;
    const planeB = new THREE.Mesh(planeGeo, planeMatB);
    planeB.rotation.y = -Math.PI / 4;

    const edgesGeo = new THREE.EdgesGeometry(outerGeo, 14);
    const edgesMat = new THREE.LineBasicMaterial({
      color: cfg.ribColor,
      transparent: true,
      opacity: cfg.ribOpacity,
    });
    const edgesLines = new THREE.LineSegments(edgesGeo, edgesMat);

    const glowTex = createRadialGlowTexture();
    const eqHaloMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: cfg.coreColor,
      transparent: true,
      opacity: cfg.isLight ? 0.1 : 0.16,
      blending: THREE.NormalBlending,
      depthWrite: false,
    });
    const eqHalo = new THREE.Sprite(eqHaloMat);
    eqHalo.position.set(0.04, 0.08, 0.4);
    eqHalo.scale.set(0.48, 0.48, 1);

    sculptureGroup.add(outerMesh, innerMesh, planeA, planeB, edgesLines, eqHalo);

    // Distinct, understated optical stem + branching junction beneath the crystal
    const apexWorldY = crystalY - 1.44 * crystalScale;
    const junctionWorld = new THREE.Vector3(0, apexWorldY - 0.34, 0.05);

    const stemCurve = new THREE.LineCurve3(
      new THREE.Vector3(0, apexWorldY + 0.02, 0),
      junctionWorld,
    );
    const stemGeo = new THREE.TubeGeometry(stemCurve, 8, 0.011, 8, false);
    const stemMat = new THREE.MeshBasicMaterial({
      color: cfg.stemColor,
      transparent: true,
      opacity: 0.78,
    });
    const stemMesh = new THREE.Mesh(stemGeo, stemMat);

    const junctionCoreGeo = new THREE.OctahedronGeometry(0.046, 0);
    const junctionCoreMat = new THREE.MeshBasicMaterial({
      color: TONE_NODE_HEX[toneRef.current] ?? cfg.nodeColor,
    });
    const junctionCore = new THREE.Mesh(junctionCoreGeo, junctionCoreMat);
    junctionCore.position.copy(junctionWorld);

    const junctionRingGeo = new THREE.RingGeometry(0.064, 0.08, 24);
    const junctionRingMat = new THREE.MeshBasicMaterial({
      color: cfg.stemColor,
      transparent: true,
      opacity: cfg.isLight ? 0.46 : 0.44,
      side: THREE.DoubleSide,
    });
    const junctionRing = new THREE.Mesh(junctionRingGeo, junctionRingMat);
    junctionRing.position.copy(junctionWorld);

    const junctionHaloMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: TONE_NODE_HEX[toneRef.current] ?? cfg.nodeColor,
      transparent: true,
      opacity: cfg.isLight ? 0.24 : 0.38,
      blending: cfg.isLight ? THREE.NormalBlending : THREE.AdditiveBlending,
      depthWrite: false,
    });
    const junctionHalo = new THREE.Sprite(junctionHaloMat);
    junctionHalo.position.copy(junctionWorld);
    junctionHalo.scale.set(0.26, 0.26, 1);

    scene.add(stemMesh, junctionCore, junctionRing, junctionHalo);

    const pathwayGroup = new THREE.Group();
    scene.add(pathwayGroup);

    const nodeGeo = new THREE.SphereGeometry(0.038, 12, 12);
    const activeNodeColor = TONE_NODE_HEX[toneRef.current] ?? cfg.nodeColor;
    const nodeMat = new THREE.MeshBasicMaterial({ color: activeNodeColor });
    const nodeHaloMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: activeNodeColor,
      transparent: true,
      opacity: cfg.isLight ? 0.48 : 0.86,
      blending: cfg.isLight ? THREE.NormalBlending : THREE.AdditiveBlending,
      depthWrite: false,
    });
    const portGeo = new THREE.SphereGeometry(0.044, 12, 12);
    const portMat = new THREE.MeshBasicMaterial({ color: cfg.stemColor });

    let activeCurves: THREE.CatmullRomCurve3[] = [];
    let tubeMats: THREE.MeshBasicMaterial[] = [];
    let disposableGeos: THREE.BufferGeometry[] = [];
    let nodePairs: Array<{ mesh: THREE.Mesh; halo: THREE.Sprite }> = [];

    function screenToWorld(px: number, py: number, zWorld: number): THREE.Vector3 {
      const w = container?.clientWidth || 600;
      const h = container?.clientHeight || 620;
      const ndc = new THREE.Vector3((px / w) * 2 - 1, -(py / h) * 2 + 1, 0.5);
      ndc.unproject(camera);
      const dir = ndc.sub(camera.position).normalize();
      const dist = (zWorld - camera.position.z) / dir.z;
      return camera.position.clone().add(dir.multiplyScalar(dist));
    }

    function buildPathways() {
      while (pathwayGroup.children.length > 0) {
        pathwayGroup.remove(pathwayGroup.children[0]!);
      }
      for (const g of disposableGeos) g.dispose();
      for (const m of tubeMats) m.dispose();
      disposableGeos = [];
      tubeMats = [];
      nodePairs = [];

      const w = container?.clientWidth || 600;
      const h = container?.clientHeight || 620;
      const t = targetsRef.current;

      const folioEnd = t
        ? screenToWorld(t.folioPort.x, t.folioPort.y, 0.14)
        : screenToWorld(w * 0.34, h * 0.62, 0.14);

      const lineageEnd = t
        ? screenToWorld(t.lineagePort.x, t.lineagePort.y, 0.14)
        : screenToWorld(w * 0.78, h * 0.64, 0.14);

      const folioMidY = (junctionWorld.y + folioEnd.y) * 0.5;
      const folioCurve = new THREE.CatmullRomCurve3([
        junctionWorld,
        new THREE.Vector3(junctionWorld.x - 0.25, folioMidY + 0.08, 0.08),
        new THREE.Vector3(folioEnd.x, folioMidY - 0.06, 0.12),
        folioEnd,
      ]);

      let lineageCurve: THREE.CatmullRomCurve3;
      if (t?.isStacked) {
        const gutterWorld = screenToWorld(t.gutterX, h * 0.65, 0.12);
        const clearTop = screenToWorld(t.gutterX, t.folioPort.y - 16, 0.1);
        lineageCurve = new THREE.CatmullRomCurve3([
          junctionWorld,
          new THREE.Vector3(clearTop.x, Math.min(junctionWorld.y - 0.08, clearTop.y + 0.18), 0.08),
          new THREE.Vector3(gutterWorld.x, (clearTop.y + lineageEnd.y) * 0.5, 0.12),
          new THREE.Vector3(gutterWorld.x, lineageEnd.y + 0.22, 0.14),
          lineageEnd,
        ]);
      } else {
        // Smooth 4-point curve through the right-side negative-space channel
        const clearX = t
          ? Math.max(t.folioTopRight.x + 16, (t.folioTopRight.x + t.lineagePort.x) * 0.5)
          : w * 0.64;
        const clearTop = t
          ? screenToWorld(clearX, Math.max(0, t.folioPort.y - 18), 0.11)
          : screenToWorld(w * 0.66, h * 0.52, 0.11);
        lineageCurve = new THREE.CatmullRomCurve3([
          junctionWorld,
          new THREE.Vector3(clearTop.x * 0.58, junctionWorld.y - 0.04, 0.08),
          clearTop,
          lineageEnd,
        ]);
      }

      activeCurves = [folioCurve, lineageCurve];
      const colors = [cfg.tubeFolioColor, cfg.tubeLineageColor];

      activeCurves.forEach((curve, idx) => {
        const isActive = activePathwaysRef.current.includes(idx);
        const cGeo = new THREE.TubeGeometry(curve, 44, 0.013, 8, false);
        const gGeo = new THREE.TubeGeometry(curve, 44, 0.032, 8, false);
        const cMat = new THREE.MeshBasicMaterial({
          color: colors[idx] ?? cfg.tubeFolioColor,
          transparent: true,
          opacity: isActive ? (cfg.isLight ? 0.92 : 0.96) : cfg.isLight ? 0.42 : 0.44,
        });
        const gMat = new THREE.MeshBasicMaterial({
          color: cfg.tubeGlowColor,
          transparent: true,
          opacity: isActive ? (cfg.isLight ? 0.28 : 0.34) : 0.08,
          blending: cfg.isLight ? THREE.NormalBlending : THREE.AdditiveBlending,
          depthWrite: false,
        });
        disposableGeos.push(cGeo, gGeo);
        tubeMats.push(cMat, gMat);
        pathwayGroup.add(new THREE.Mesh(cGeo, cMat), new THREE.Mesh(gGeo, gMat));

        const endPt = curve.getPoint(1);
        const portMesh = new THREE.Mesh(portGeo, portMat);
        portMesh.position.copy(endPt);
        pathwayGroup.add(portMesh);

        const mesh = new THREE.Mesh(nodeGeo, nodeMat);
        const halo = new THREE.Sprite(nodeHaloMat);
        halo.scale.set(0.26, 0.26, 1);
        const pt = curve.getPoint((0.28 + idx * 0.25) % 0.92);
        mesh.position.copy(pt);
        halo.position.copy(pt);
        mesh.visible = isActive;
        halo.visible = isActive;
        pathwayGroup.add(mesh, halo);
        nodePairs.push({ mesh, halo });
      });
    }

    rebuildPathsRef.current = () => {
      buildPathways();
      renderer.render(scene, camera);
    };

    buildPathways();

    let targetPX = 0;
    let targetPY = 0;
    let isVisible = true;
    let contextLost = false;
    let rafId = 0;

    function onPointerMove(e: globalThis.PointerEvent) {
      if (reduced || e.pointerType !== 'mouse' || !container) return;
      const r = container.getBoundingClientRect();
      targetPX = ((e.clientX - r.left) / (r.width || 1) - 0.5) * 2;
      targetPY = ((e.clientY - r.top) / (r.height || 1) - 0.5) * 2;
    }

    function onResize() {
      if (!container) return;
      const w = container.clientWidth || 600;
      const h = container.clientHeight || 620;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      buildPathways();
      renderer.render(scene, camera);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 },
    );
    observer.observe(container);

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            onResize();
          })
        : null;
    resizeObserver?.observe(container);

    const canvas = renderer.domElement;
    const onLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
      onFallback?.();
    };
    const onRestored = () => {
      contextLost = false;
    };
    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', onRestored);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('resize', onResize);

    sculptureGroup.rotation.y = -0.18;
    sculptureGroup.rotation.x = 0.06;
    renderer.render(scene, camera);

    const clock = new THREE.Clock();
    function tick() {
      rafId = window.requestAnimationFrame(tick);
      if (reduced || !isVisible || contextLost) return;
      const t = clock.getElapsedTime();
      const targetColor = TONE_NODE_HEX[toneRef.current] ?? cfg.nodeColor;
      nodeMat.color.setHex(targetColor);
      nodeHaloMat.color.setHex(targetColor);
      junctionCoreMat.color.setHex(targetColor);
      junctionHaloMat.color.setHex(targetColor);

      sculptureGroup.rotation.y = -0.18 + Math.sin(t * 0.3) * 0.14 + targetPX * 0.18;
      sculptureGroup.rotation.x = 0.06 - targetPY * 0.08;
      innerMesh.rotation.y = Math.PI / 12 - t * 0.2;
      junctionCore.rotation.y = t * 0.8;
      eqLight.intensity = (cfg.isLight ? 5.5 : 10.5) + Math.sin(t * 1.8 + stepRef.current) * 1.4;

      activeCurves.forEach((curve, idx) => {
        const isActive = activePathwaysRef.current.includes(idx);
        const cMat = tubeMats[idx * 2];
        const gMat = tubeMats[idx * 2 + 1];
        if (cMat) cMat.opacity = isActive ? (cfg.isLight ? 0.92 : 0.96) : cfg.isLight ? 0.38 : 0.4;
        if (gMat) gMat.opacity = isActive ? (cfg.isLight ? 0.24 : 0.28) : 0.08;

        if (playingRef.current) {
          const progress = (t * 0.36 + idx * 0.22) % 0.94;
          const pos = curve.getPoint(progress);
          const pair = nodePairs[idx];
          if (pair) {
            pair.mesh.visible = isActive;
            pair.halo.visible = isActive;
            pair.mesh.position.copy(pos);
            pair.halo.position.copy(pos);
          }
        }
      });

      renderer.render(scene, camera);
    }

    if (!reduced) {
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
      resizeObserver?.disconnect();
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('resize', onResize);
      rebuildPathsRef.current = null;
      for (const g of disposableGeos) g.dispose();
      for (const m of tubeMats) m.dispose();
      outerGeo.dispose();
      outerMat.dispose();
      innerGeo.dispose();
      innerMat.dispose();
      planeGeo.dispose();
      planeMatA.dispose();
      planeMatB.dispose();
      edgesGeo.dispose();
      edgesMat.dispose();
      glowTex.dispose();
      eqHaloMat.dispose();
      stemGeo.dispose();
      stemMat.dispose();
      junctionCoreGeo.dispose();
      junctionCoreMat.dispose();
      junctionRingGeo.dispose();
      junctionRingMat.dispose();
      junctionHaloMat.dispose();
      nodeGeo.dispose();
      nodeMat.dispose();
      nodeHaloMat.dispose();
      portGeo.dispose();
      portMat.dispose();
      envRT.dispose();
      renderer.dispose();
      if (canvas.parentElement === container) {
        container.removeChild(canvas);
      }
    };
  }, [theme, onFallback]);

  return (
    <div
      ref={hostRef}
      className="vw-conduit-3d-canvas"
      aria-hidden="true"
      data-testid="attested-conduit-3d"
    />
  );
}
