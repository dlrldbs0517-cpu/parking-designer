import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  CLEAR_HEIGHT, CURB_H, CURB_W, FLOOR_H, LINE_W, WALL_T,
  coreInterior, coreInteriorOf, pickCoreDoorSide, rampFootprint, rampShape, rampsForLevel,
  siteMarginsOf, stairCoreInterior,
} from "./layout.js?v=554";
import { analyzeOnPlate, rampMesh, slopePlan } from "./rampModules.js?v=554";
import { rampPathH } from "./rampCut.js?v=554";
import { isLegacyEquivalent, state, subscribe, summary } from "./state.js?v=554";
import { chargerRect } from "./stallMarks.js?v=554";

const DRAW_CAP = 12;
let renderer;
let camera;
let controls;
let scene;
let building;
let host;
let signature = "";
let frame = 0;

export function mountScene(container) {
  scene = new THREE.Scene();
  scene.background = new THREE.Color("#ddd6cb");
  camera = new THREE.PerspectiveCamera(42, 1, 0.1, 800);
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  container.appendChild(renderer.domElement);

  controls = new OrbitControls(camera, renderer.domElement);
  globalThis.__scene3d = { get camera() { return camera; }, get controls() { return controls; } };
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.55;
  controls.mouseButtons = {
    LEFT: THREE.MOUSE.ROTATE,
    MIDDLE: THREE.MOUSE.DOLLY,
    RIGHT: THREE.MOUSE.PAN,
  };

  const hemi = new THREE.HemisphereLight("#fff7ee", "#c8b8a4", 0.9);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight("#fff5ea", 1.15);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  scene.add(sun, sun.target);

  building = new THREE.Group();
  scene.add(building);

  let lastSizeOk = false;
  const paintOnce = () => {
    if (!renderer || !scene || !camera) return;
    controls.update();
    renderer.render(scene, camera);
  };
  const resize = () => {
    const rect = container.getBoundingClientRect();
    // flex 자식이 잠시 0이면 부모 scene-view 크기로 폴백
    const parent = container.parentElement;
    const pref = parent && parent.getBoundingClientRect();
    const w = Math.max(rect.width, pref?.width || 0, 2);
    const h = Math.max(rect.height, pref?.height || 0, 2);
    const ok = w > 4 && h > 4;
    camera.aspect = w / Math.max(h, 1);
    camera.updateProjectionMatrix();
    // updateStyle=true: CSS 픽셀 크기도 맞춰 0×0 표시를 막는다
    renderer.setSize(w, h, true);
    renderer.domElement.style.width = `${w}px`;
    renderer.domElement.style.height = `${h}px`;
    renderer.domElement.style.display = "block";
    lastSizeOk = ok;
    return ok;
  };
  const tryBuild = (attempt = 0) => {
    if (state.resultTab !== "model") return;
    const ok = resize();
    if (!ok && attempt < 20) {
      requestAnimationFrame(() => tryBuild(attempt + 1));
      return;
    }
    try {
      rebuild(sun);
      paintOnce();
    } catch (err) {
      signature = ""; // 실패 시 재시도 가능하게
      console.error("3D rebuild failed", err);
      paintOnce();
      const box = document.getElementById("step2-error");
      if (box) {
        box.hidden = false;
        box.textContent = `3D 모델 생성 오류: ${err && err.message ? err.message : err}`;
      }
    }
  };
  new ResizeObserver(() => {
    const wasOk = lastSizeOk;
    const ok = resize();
    // 0×0 → 실제 크기로 바뀌면 카메라를 다시 잡는다
    if (ok && !wasOk && state.resultTab === "model") {
      signature = "";
      tryBuild(0);
    } else if (ok) {
      paintOnce();
    }
  }).observe(container);
  resize();
  // 마운트 직후 빈 씬이라도 배경색이 보이게 한 프레임 그림 (회색 scene-root만 보이는 상태 방지)
  renderer.setClearColor(0xddd6cb, 1);
  paintOnce();

  const sceneView = () => document.getElementById("scene-view");
  const sceneVisible = () => {
    const view = sceneView();
    return Boolean(view && !view.hidden && state.resultTab === "model");
  };

  subscribe(() => {
    if (state.resultTab !== "model") return;
    // 레이아웃 확정 후 빌드 (hidden→show 직후 0×0 방지)
    requestAnimationFrame(() => requestAnimationFrame(() => tryBuild(0)));
  });

  const loop = () => {
    frame = requestAnimationFrame(loop);
    if (sceneVisible()) {
      controls.update();
      renderer.render(scene, camera);
    }
  };
  loop();

  const resetBtn = document.getElementById("reset-camera");
  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      signature = "";
      tryBuild(0);
    });
  }

  // open3d에서 강제 재빌드할 때 사용
  return {
    forceRebuild: () => { signature = ""; tryBuild(0); },
    resize,
    hasCanvas: () => Boolean(renderer?.domElement?.parentElement),
    canvasSize: () => {
      const el = renderer?.domElement;
      if (!el) return { w: 0, h: 0 };
      return { w: el.width || 0, h: el.height || 0 };
    },
  };
}

const paint = makePaint();

function rebuild(sun) {
  if (!state.plate || !building || !camera || !controls) return;
  const info = summary();
  const floors = Math.max(1, info.floors);
  const drawn = Math.min(floors, DRAW_CAP);
  const single = state.floorView !== "all";
  const next = JSON.stringify({
    plate: state.plate,
    cores: state.cores,
    buildings: state.buildings,
    openings: state.openings,
    ramps: state.ramps,
    rampForm: state.rampForm,
    lowerRampForm: state.lowerRampForm,
    lowerRampMode: state.lowerRampMode,
    route: state.route,
    columns: state.columns.length,
    stalls: state.stalls.length,
    floors,
    floorView: state.floorView,
  });
  const keepCamera = signature === next;
  host = building;
  clearGroup(building);

  const plate = state.plate;
  // (2026-12-01) 평면(위=북, y 위로)과 같은 방향으로: 3D는 평면 y를 Z에 그대로 썼더니 위에서 보면 좌우가 뒤집혀 보였음
  // → 깊이 방향을 거울로 뒤집어(Z' = D − Z) 평면과 같은 손잡이로 맞춤
  if (plate) { building.scale.set(1, 1, -1); building.position.set(0, 0, plate.depth); }
  const concrete = standard("#d5d0c8", 0.86, paint.concrete);
  const columnMat = standard("#8d887f", 0.78, paint.concrete);
  const hazard = standard("#111", 0.6, paint.hazard);
  const coreMat = standard("#cfc8be", 0.82, paint.concrete);
  const rampMat = standard("#8d8680", 0.7, paint.groove);
  rampMat.side = THREE.DoubleSide;
  const aisleMat = standard("#2f6b45", 0.42, paint.epoxy);
  const stallMats = {
    general: standard("#b7b4ae", 0.8),
    extended: standard("#86efac", 0.72),
    disabled: standard("#3b82f6", 0.62),
    eco: standard("#eab308", 0.7),
    parallel: standard("#94a3b8", 0.7),
  };
  const lineMat = standard("#f4f1ea", 0.4);
  const inMat = standard("#1f6b62", 0.45);
  const outMat = standard("#b5522a", 0.45);

  const levels = single ? [Math.max(0, Math.min(drawn - 1, state.floorView))] : [...Array(drawn).keys()];
  levels.forEach((level) => {
    const base = single ? 0 : -level * FLOOR_H;
    const floor = new THREE.Group();
    building.add(floor);
    host = floor;
    try {
      addSlab(plate, base, concrete, level, floors);
      addAisles(base, aisleMat);
      addStallPads(base, stallMats);
      host.add(stallLines(base, lineMat));
      addArrows(base);
      state.columns.forEach((column, index) => addColumn(column, index, base, columnMat, hazard));
      addClearance(base);
      state.cores.forEach((core) => addCore(core, coreMat, base));
      // B1(level 0): 지상→지하 진입 램프. B2+(level≥1): 층간 다른 경로(기본 alternate).
      const levelRamps = rampsForLevel(
        state.ramps,
        plate,
        level,
        state.lowerRampMode || (plate && plate.lowerRampMode) || "alternate",
        state.lowerRampOverrides,
      );
      levelRamps.forEach((ramp) => {
        try {
          if (useChain3D(ramp, plate)) {
            addModuleRamp(ramp, rampMat, base, hazard, level);
          } else {
            addRamp(ramp, rampMat, base, hazard, level);
          }
        } catch (rampErr) {
          console.warn("3D ramp skip", level, rampErr);
        }
      });
      addSiteSetback(base);
      addWalls(concrete, base, level, floors);
      // (r521) 입구·출구 표시(부스·차단봉·문턱) 전부 없앰 — 사용자 요청
      addLabel(`B${level + 1}`, plate.width / 2, base + 1.2, -2.2, 6.4);
    } catch (levelErr) {
      console.warn("3D floor skip", level, levelErr);
      addLabel(`B${level + 1}?`, plate.width / 2, base + 1.2, -2.2, 6.4);
    }
  });

  host = building;
  let towerH = 0;
  if (!single) {
    addGrade(plate);
    addLabel("지상", plate.width / 2, FLOOR_H + 1.2, -3);
    if (state.floorView === "all") towerH = addTowers();
  }
  if (floors > drawn) addLabel(`외 ${floors - drawn}개 층`, plate.width + 8, -drawn * FLOOR_H / 2, plate.depth / 2);

  const stack = single ? 1 : drawn;
  const rampReach = state.ramps.reduce((reach, ramp) => {
    let box;
    try {
      const shape = rampShape(ramp, plate);
      box = shape.footprint || rampFootprint(ramp, plate);
    } catch (e) {
      box = rampFootprint(ramp, plate);
    }
    if (!box || !Number.isFinite(box.x) || !Number.isFinite(box.y)) return reach;
    return Math.max(reach, Math.max(0, -box.x), Math.max(0, -box.y), Math.max(0, box.x + box.w - plate.width), Math.max(0, box.y + box.d - plate.depth));
  }, 0);
  const siteM = siteMarginsOf({
    ...plate,
    siteMargin: plate.siteMargin != null ? plate.siteMargin : state.siteMargin,
    siteMargins: plate.siteMargins || state.siteMargins,
  });
  const marginReach = Math.max(siteM.n || 0, siteM.s || 0, siteM.e || 0, siteM.w || 0, rampReach);
  let span = Math.max(plate.width + marginReach, plate.depth + marginReach, stack * FLOOR_H, towerH + FLOOR_H, 20);
  if (!Number.isFinite(span) || span < 1) span = Math.max(plate.width || 40, plate.depth || 40, 20);
  sun.position.set(-plate.width * 0.2, span, plate.depth * 0.2);
  sun.target.position.set(plate.width / 2, single ? 1 : -drawn * FLOOR_H / 2, plate.depth / 2);
  sun.shadow.camera.left = -span;
  sun.shadow.camera.right = span * 1.4;
  sun.shadow.camera.top = span;
  sun.shadow.camera.bottom = -span;
  sun.shadow.camera.near = 0.5;
  sun.shadow.camera.far = span * 4;
  sun.shadow.camera.updateProjectionMatrix();

  // 대형 평면·다층에서 기본 far=800이면 모델이 잘려 빈 화면처럼 보인다
  const camFar = Math.max(800, span * 8, 2000);
  camera.near = 0.5;
  camera.far = camFar;
  camera.updateProjectionMatrix();

  if (!keepCamera) {
    const center = new THREE.Vector3(plate.width / 2, single ? 1.2 : -((drawn - 1) * FLOOR_H) / 2, plate.depth / 2);
    const dist = towerH > 0 ? 1.25 : 1;
    const cx = center.x + plate.width * 0.9 * dist;
    const cy = center.y + span * 0.42 * dist;
    const cz = center.z + plate.depth * 1.05 * dist;
    if (Number.isFinite(cx) && Number.isFinite(cy) && Number.isFinite(cz)) {
      camera.position.set(cx, cy, cz);
      controls.target.copy(center);
      controls.update();
    }
  }
  // 성공한 뒤에만 signature 고정 — 중간에 throw 나면 재시도 가능
  signature = next;
}

/** 지상선 위 반투명 타워 매스. B1·전체 층 보기일 때만. 반환: 최고 타워 높이(m). */
function addTowers() {
  let maxH = 0;
  const mat = new THREE.MeshStandardMaterial({
    color: "#9aa7b5",
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
    roughness: 0.9,
    metalness: 0.02,
  });
  (state.buildings || []).forEach((b) => {
    const core = (state.cores || []).find((c) => c.buildingId === b.id && (c.kind || "building") !== "stair");
    if (!core || !b.tower) return;
    const tw = b.tower;
    const h = (b.floors || 1) * (b.floorHeight || 2.9);
    maxH = Math.max(maxH, h);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(tw.w, h, tw.d), mat);
    mesh.position.set(core.x + (tw.dx || 0) + tw.w / 2, FLOOR_H + h / 2, core.y + (tw.dy || 0) + tw.d / 2);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    host.add(mesh);
    addLabel(`${b.name} ${b.floors}F`, core.x + (tw.dx || 0) + tw.w / 2, FLOOR_H + h + 1.4, core.y + (tw.dy || 0) + tw.d / 2, 5);
  });
  return maxH;
}

function standard(color, roughness, map) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.02, map: map || null });
}

function addSlab(plate, base, material, level = 0, floors = 1) {
  const shape = new THREE.Shape();
  let poly = (plate.polygon && plate.polygon.length >= 3)
    ? plate.polygon
    : [{ x: 0, y: 0 }, { x: plate.width, y: 0 }, { x: plate.width, y: plate.depth }, { x: 0, y: plate.depth }];
  // 닫힘 점 중복 제거(ExtrudeGeometry 퇴화 방지)
  if (poly.length > 1) {
    const a = poly[0];
    const b = poly[poly.length - 1];
    if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) poly = poly.slice(0, -1);
  }
  poly.forEach((p, i) => (i ? shape.lineTo(p.x, p.y) : shape.moveTo(p.x, p.y)));
  shape.closePath();
  // (r549) 이 층 바닥 구멍 = 이 층에서 아래층으로 내려가는 램프 자리(층마다 다름). 맨 아래층은 구멍 없음.
  //   전에는 모든 층에 지상→B1 램프 자리만 뚫어서, 외부 출입 + 평면 안 층간 직선 램프면 층간 램프 자리가 안 뚫렸음.
  let below = [];
  try {
    const mode = state.lowerRampMode || (plate && plate.lowerRampMode) || "alternate";
    if (level + 1 < floors) below = rampsForLevel(state.ramps, plate, level + 1, mode, state.lowerRampOverrides);
  } catch (e) { below = []; }
  rampHoles(plate, below).forEach((hole) => {
    const path = new THREE.Path();
    path.moveTo(hole.x, hole.y);
    path.lineTo(hole.x, hole.y + hole.d);
    path.lineTo(hole.x + hole.w, hole.y + hole.d);
    path.lineTo(hole.x + hole.w, hole.y);
    path.lineTo(hole.x, hole.y);
    shape.holes.push(path);
  });
  let geometry;
  try {
    geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.28, bevelEnabled: false });
  } catch (e) {
    // hole 퇴화 등으로 Extrude 실패 시 단순 박스 슬래브
    geometry = new THREE.BoxGeometry(plate.width, 0.28, plate.depth);
    const slab = new THREE.Mesh(geometry, material);
    slab.position.set(plate.width / 2, base - 0.14, plate.depth / 2);
    slab.receiveShadow = true;
    host.add(slab);
    return;
  }
  geometry.rotateX(Math.PI / 2);
  const slab = new THREE.Mesh(geometry, material);
  slab.position.set(0, base, 0);
  slab.receiveShadow = true;
  host.add(slab);
}

/** (r518) 3D도 평면과 같은 모양으로: 모듈 사슬 램프는 «예전 직선과 같다»고 봐도 rampShape가 조각을 못 주면(바깥 상자만) 사슬로 그림 */
function useChain3D(ramp, plate) {
  if (!ramp?.modules?.length) return false;
  if (!isLegacyEquivalent(ramp, plate)) return true;
  let pcs = null; try { pcs = rampShape(ramp, plate).pieces; } catch (e) { pcs = null; }
  return !(pcs && pcs.length);
}
function rampHoles(plate, ramps = state.ramps) {
  const holes = [];
  (ramps || []).forEach((ramp) => {
    // 바깥(이격 띠)에서 도는 U자·180°·나선은 바닥을 안 뚫음(벽에서 수평으로 들어옴)
    if (ramp.placement === "external" && ["outer9090", "outer180", "spiral"].includes(ramp.form)) return;
    if (useChain3D(ramp, plate)) {
      const legal = Number(plate.legalStalls) || 0;
      const site = analyzeOnPlate(ramp, plate, { legalStalls: legal, blocks: plate.blockRects || [] });
      (site.block || []).forEach((b) => {
        const x = Math.max(0.6, b.x);
        const y = Math.max(0.6, b.y);
        const x2 = Math.min(plate.width - 0.6, b.x + b.w);
        const y2 = Math.min(plate.depth - 0.6, b.y + b.d);
        if (x2 - x > 1.2 && y2 - y > 1.2) holes.push({ x, y, w: x2 - x, d: y2 - y });
      });
      if (!(site.block || []).length && site.openings?.[0]) {
        const op = site.openings[0];
        const mouth = 2.4;
        const half = (op.width || ramp.width) / 2;
        if (op.edge === "w") holes.push({ x: 0.6, y: op.t - half, w: mouth, d: op.width || ramp.width });
        if (op.edge === "e") holes.push({ x: plate.width - 0.6 - mouth, y: op.t - half, w: mouth, d: op.width || ramp.width });
        if (op.edge === "s") holes.push({ x: op.t - half, y: 0.6, w: op.width || ramp.width, d: mouth });
        if (op.edge === "n") holes.push({ x: op.t - half, y: plate.depth - 0.6 - mouth, w: op.width || ramp.width, d: mouth });
      }
      return;
    }
    const box = rampFootprint(ramp, plate);
    const x = Math.max(0.6, box.x);
    const y = Math.max(0.6, box.y);
    const x2 = Math.min(plate.width - 0.6, box.x + box.w);
    const y2 = Math.min(plate.depth - 0.6, box.y + box.d);
    if (x2 - x > 1.2 && y2 - y > 1.2) {
      holes.push({ x, y, w: x2 - x, d: y2 - y });
      return;
    }
    const mouth = 2.4;
    const half = ramp.width / 2;
    if (ramp.edge === "w") holes.push({ x: 0.6, y: ramp.t - half, w: mouth, d: ramp.width });
    if (ramp.edge === "e") holes.push({ x: plate.width - 0.6 - mouth, y: ramp.t - half, w: mouth, d: ramp.width });
    if (ramp.edge === "s") holes.push({ x: ramp.t - half, y: 0.6, w: ramp.width, d: mouth });
    if (ramp.edge === "n") holes.push({ x: ramp.t - half, y: plate.depth - 0.6 - mouth, w: ramp.width, d: mouth });
  });
  return holes.filter((hole) => hole.w > 0.8 && hole.d > 0.8 && hole.x > 0.2 && hole.y > 0.2);
}

function addAisles(base, material) {
  state.aisles.forEach((aisle) => {
    const pad = new THREE.Mesh(new THREE.BoxGeometry(Math.max(aisle.w, 0.05), 0.02, Math.max(aisle.d, 0.05)), material);
    pad.position.set(aisle.x + aisle.w / 2, base + 0.02, aisle.y + aisle.d / 2);
    pad.receiveShadow = true;
    host.add(pad);
  });
}

function stallLines(base, material) {
  const group = new THREE.Group();
  const across = new THREE.BoxGeometry(1, 0.012, LINE_W);
  const along = new THREE.BoxGeometry(LINE_W, 0.012, 1);
  state.stalls.forEach((stall) => {
    const y = base + 0.045;
    strip(group, across, material, stall.x + stall.w / 2, y, stall.y, stall.w, 1);
    strip(group, across, material, stall.x + stall.w / 2, y, stall.y + stall.d, stall.w, 1);
    strip(group, along, material, stall.x, y, stall.y + stall.d / 2, 1, stall.d);
    strip(group, along, material, stall.x + stall.w, y, stall.y + stall.d / 2, 1, stall.d);
  });
  return group;
}

function strip(group, geometry, material, x, y, z, sx, sz) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.scale.set(sx, 1, sz);
  group.add(mesh);
}

function addCore(core, material, base) {
  const t = WALL_T;
  const h = FLOOR_H - 0.05;
  const doorSide = null;   // (r523) 코어 문 표시 없앰 — 네 벽 모두 막힌 상자로
  const interior = state.gridOnly !== false ? null : coreInteriorOf(core, state.aisles, state.plate?.blockRects);
  const doorW = interior?.door
    ? Math.max(interior.door.w, interior.door.d)
    : Math.min(1.2, Math.min(core.w, core.d) * 0.34);

  // 네 벽 — 출입문 면만 개구
  const walls = [
    { side: "n", x: core.x + core.w / 2, z: core.y + core.d - t / 2, sx: core.w, sz: t },
    { side: "s", x: core.x + core.w / 2, z: core.y + t / 2, sx: core.w, sz: t },
    { side: "w", x: core.x + t / 2, z: core.y + core.d / 2, sx: t, sz: core.d },
    { side: "e", x: core.x + core.w - t / 2, z: core.y + core.d / 2, sx: t, sz: core.d },
  ];
  walls.forEach((w) => {
    if (w.side !== doorSide) {
      wallBox(w.x, base, w.z, w.sx, w.sz, material, h);
      return;
    }
    // 출입문 개구: 좌우(또는 상하) 벽 조각
    if (doorSide === "n" || doorSide === "s") {
      const gap = Math.min(doorW, core.w * 0.4);
      const left = (core.w - gap) / 2;
      if (left > 0.15) {
        wallBox(core.x + left / 2, base, w.z, left, t, material, h);
        wallBox(core.x + core.w - left / 2, base, w.z, left, t, material, h);
      }
      const zDoor = doorSide === "s" ? core.y + 0.1 : core.y + core.d - 0.1;
      const frame = standard("#2b2a28", 0.5);
      const doorMat = standard("#3d4a43", 0.55);
      wallBox(core.x + core.w / 2, base, zDoor, gap + 0.16, 0.08, frame, 2.15);
      wallBox(core.x + core.w / 2 - gap * 0.22, base, zDoor + (doorSide === "s" ? 0.04 : -0.04), gap * 0.42, 0.04, doorMat, 2.05);
      wallBox(core.x + core.w / 2 + gap * 0.22, base, zDoor + (doorSide === "s" ? 0.04 : -0.04), gap * 0.42, 0.04, doorMat, 2.05);
    } else {
      const gap = Math.min(doorW, core.d * 0.4);
      const low = (core.d - gap) / 2;
      if (low > 0.15) {
        wallBox(w.x, base, core.y + low / 2, t, low, material, h);
        wallBox(w.x, base, core.y + core.d - low / 2, t, low, material, h);
      }
      const xDoor = doorSide === "w" ? core.x + 0.1 : core.x + core.w - 0.1;
      const frame = standard("#2b2a28", 0.5);
      const doorMat = standard("#3d4a43", 0.55);
      wallBox(xDoor, base, core.y + core.d / 2, 0.08, gap + 0.16, frame, 2.15);
      wallBox(xDoor + (doorSide === "w" ? 0.04 : -0.04), base, core.y + core.d / 2 - gap * 0.22, 0.04, gap * 0.42, doorMat, 2.05);
      wallBox(xDoor + (doorSide === "w" ? 0.04 : -0.04), base, core.y + core.d / 2 + gap * 0.22, 0.04, gap * 0.42, doorMat, 2.05);
    }
  });

  const cabin = standard("#1c1c1c", 0.45);
  const shaft = standard("#4b5563", 0.55);
  const stairMat = standard("#94a3b8", 0.5);
  (interior?.elevators || []).forEach((el) => {
    wallBox(el.x + el.w / 2, base, el.y + el.d / 2, el.w, el.d, shaft, h * 0.98);
    wallBox(el.x + el.w / 2, base, el.y + el.d / 2, Math.max(0.6, el.w - 0.35), Math.max(0.5, el.d - 0.35), cabin, 2.15);
    addLabel(el.label || "EL", el.x + el.w / 2, base + h + 0.1, el.y + el.d / 2, 1.8);
  });
  (interior?.stairs || (interior?.stair ? [interior.stair] : [])).forEach((st) => {
    wallBox(st.x + st.w / 2, base, st.y + st.d / 2, st.w, st.d, stairMat, 0.18);
    const steps = 6;
    for (let i = 0; i < steps; i += 1) {
      const t0 = i / steps;
      const t1 = (i + 1) / steps;
      if (st.w >= st.d) {
        wallBox(st.x + st.w * (t0 + t1) / 2, base + 0.12 + i * 0.22, st.y + st.d / 2, st.w / steps - 0.02, st.d * 0.9, stairMat, 0.2);
      } else {
        wallBox(st.x + st.w / 2, base + 0.12 + i * 0.22, st.y + st.d * (t0 + t1) / 2, st.w * 0.9, st.d / steps - 0.02, stairMat, 0.2);
      }
    }
    addLabel("계단", st.x + st.w / 2, base + h + 0.1, st.y + st.d / 2, 1.8);
  });
  const labelText = core.kind === "stair" ? "피난계단" : "코어";
  addLabel(labelText, core.x + core.w / 2, base + h + 0.2, core.y + core.d / 2, 2.2);
}

function addRamp(ramp, material, base, hazard, level = 0) {
  const plate = state.plate;
  const shape = rampShape(ramp, plate);
  const footprint = shape.footprint || rampFootprint(ramp, plate);
  const H = FLOOR_H;
  // path에 하강 h가 있으면 리본 메시로 그린다(곡선·원형·직선 공통).
  const curved = shape.path && shape.path.length >= 2 && shape.path.some((p) => p.h != null)
    && (shape.kind === "curved" || shape.kind === "spiral" || shape.outerKind || shape.externalCurve);
  const hasPath = shape.path && shape.path.length >= 2 && shape.path.some((p) => p.h != null);
  if (hasPath) {
    addRampRibbon(shape, ramp, material, base, H);
  } else {
    addRampQuad(ramp, footprint, material, base, H);
  }
  // 곡선·외곽 램프는 AABB 연석이 부채꼴/상자 벽을 만들므로 경로 리본 치마만 쓴다.
  if (!curved) addRampEdges(ramp, footprint, base, hazard, level);
}

/** 모듈 사슬 램프: rampMesh 삼각형을 BufferGeometry로. */
function addModuleRamp(ramp, material, base, hazard, level = 0) {
  const plate = state.plate;
  const H = FLOOR_H;
  // 외곽·곡선 형태는 legacy path 리본이 맞고, 직선 모듈 사슬로 그리면 팬/어긋난 메시가 된다.
  const form = ramp.form || plate?.rampForm || "";
  // 외곽·곡선 형태는 shape.path 리본이 정답. 직선 모듈 사슬로 그리면 어긋나거나 팬처럼 보인다.
  const preferShape = form === "spiral" || form === "outer180" || form === "outer9090" || form === "curve90";
  // (r518) 예전 모양 경로는 rampShape가 실제 조각·중심선을 줄 때만 — 모듈 사슬은 바깥 상자만 와서 넓적한 판으로 그려졌음
  let legacyOk = false;
  try { const sh = rampShape(ramp, plate); legacyOk = Boolean((sh.path && sh.path.length > 1) || (sh.pieces && sh.pieces.length)); } catch (e) { legacyOk = false; }
  if ((preferShape || isLegacyEquivalent(ramp, plate)) && legacyOk) {
    addRamp(ramp, material, base, hazard);
    return;
  }
  const legal = Number(plate.legalStalls) || Number(plate.stallRules?.legalStalls) || 0;
  const plan = slopePlan(ramp, { floorHeight: H, legalStalls: legal });
  // groundY: 이 층 슬래브 위가 램프 시작 높이. rampMesh는 top - k*H.
  const groundY = base + H;
  const mesh = rampMesh(ramp, plan, { floorHeight: H, groundY });
  const mk = (coords, mat) => {
    if (!coords || coords.length < 9) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(coords, 3));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    host.add(m);
  };
  mk(mesh.surface, material);
  mk(mesh.walls, standard("#6b6358", 0.75));
  if (mesh.curbs?.length) {
    // curbs는 사각형 링 좌표 — 간단히 연석 박스로 대체하지 않고 면으로
    mk(mesh.curbs, hazard || standard("#c4a035", 0.6));
  }
  // 외부 연결 개구부는 addWalls cuts가 edge/t를 씀(applyPlateMeta로 맞춤)
}

/**
 * 중심선 path(x,y,h)를 따라 폭·두께 있는 경사 리본.
 * 구간마다 독립 법선으로 삼각형을 붙이면 곡선에서 부채꼴 팬이 생기므로,
 * 접선 평균 오프셋 + 공유 정점 + 슬래브 두께로 통로처럼 그린다.
 */
function addRampRibbon(shape, ramp, material, base, H) {
  const raw = shape.path || [];
  // XY 중복·극소 구간 제거(수직으로만 떨어지는 끝점 포함)
  const path = [];
  raw.forEach((p) => {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
    const prev = path[path.length - 1];
    if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) < 0.08) {
      // 같은 자리 높이만 갱신
      if (p.h != null) prev.h = p.h;
      return;
    }
    path.push({ x: p.x, y: p.y, h: p.h == null ? (prev ? prev.h : 0) : p.h });
  });
  if (path.length < 2) return;

  const laneW = Number(shape.width) || Number(ramp.width) || 6;
  const half = Math.min(Math.max(laneW, 6) / 2, 4.0); // 차로 폭의 절반, 곡선 안쪽이 접히지 않게 상한
  const thick = 0.22;
  const wallH = 0.55;

  // 각 점에서 접선→수평 법선 (끝점은 이웃 한쪽)
  const frames = path.map((p, i) => {
    const a = path[Math.max(0, i - 1)];
    const b = path[Math.min(path.length - 1, i + 1)];
    let tx = b.x - a.x;
    let tz = b.y - a.y;
    let len = Math.hypot(tx, tz);
    if (len < 1e-6) {
      const j = Math.min(path.length - 1, i + 1);
      const k = Math.max(0, i - 1);
      tx = path[j].x - path[k].x;
      tz = path[j].y - path[k].y;
      len = Math.hypot(tx, tz) || 1;
    }
    tx /= len;
    tz /= len;
    const y = base + H - Math.max(0, Math.min(H, Number(p.h) || 0));
    return {
      cx: p.x,
      cz: p.y,
      y,
      nx: -tz,
      nz: tx,
    };
  });

  const positions = [];
  const pushTri = (a, b, c) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };
  const left = (f) => [f.cx + f.nx * half, f.y, f.cz + f.nz * half];
  const right = (f) => [f.cx - f.nx * half, f.y, f.cz - f.nz * half];
  const down = (v) => [v[0], v[1] - thick, v[2]];
  const up = (v, h) => [v[0], v[1] + h, v[2]];

  for (let i = 0; i < frames.length - 1; i += 1) {
    const f0 = frames[i];
    const f1 = frames[i + 1];
    const l0 = left(f0);
    const r0 = right(f0);
    const l1 = left(f1);
    const r1 = right(f1);
    // 윗면
    pushTri(l0, r0, r1);
    pushTri(l0, r1, l1);
    // 아랫면(두께)
    pushTri(down(r0), down(l0), down(l1));
    pushTri(down(r0), down(l1), down(r1));
    // 측면 치마(얇은 벽) — AABB 연석 대신 경로를 따라감
    pushTri(l0, l1, up(l1, wallH));
    pushTri(l0, up(l1, wallH), up(l0, wallH));
    pushTri(r1, r0, up(r0, wallH));
    pushTri(r1, up(r0, wallH), up(r1, wallH));
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(positions), 3));
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  host.add(mesh);
}

function addRampQuad(ramp, footprint, material, base, H) {
  const low = base + 0.12;
  const high = base + H;
  let corners;
  if (ramp.edge === "s") {
    corners = [
      [footprint.x, high, footprint.y],
      [footprint.x + footprint.w, high, footprint.y],
      [footprint.x + footprint.w, low, footprint.y + footprint.d],
      [footprint.x, low, footprint.y + footprint.d],
    ];
  } else if (ramp.edge === "n") {
    corners = [
      [footprint.x, low, footprint.y],
      [footprint.x + footprint.w, low, footprint.y],
      [footprint.x + footprint.w, high, footprint.y + footprint.d],
      [footprint.x, high, footprint.y + footprint.d],
    ];
  } else if (ramp.edge === "w") {
    corners = [
      [footprint.x, high, footprint.y],
      [footprint.x, high, footprint.y + footprint.d],
      [footprint.x + footprint.w, low, footprint.y + footprint.d],
      [footprint.x + footprint.w, low, footprint.y],
    ];
  } else {
    corners = [
      [footprint.x, low, footprint.y],
      [footprint.x, low, footprint.y + footprint.d],
      [footprint.x + footprint.w, high, footprint.y + footprint.d],
      [footprint.x + footprint.w, high, footprint.y],
    ];
  }
  const positions = new Float32Array([
    ...corners[0], ...corners[1], ...corners[2],
    ...corners[0], ...corners[2], ...corners[3],
  ]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  host.add(mesh);
}

/** 대지 이격 경계(점선) — 결과 3D에서도 이격이 보이게 */
function addSiteSetback(base) {
  const plate = state.plate;
  if (!plate) return;
  // (2026-12-01) 평면과 같게: 방향마다 직접 넣은 이격만 그림
  const ent = state.siteMargins || {};
  const has = (k) => ent[k] != null && ent[k] !== "" && Number.isFinite(Number(ent[k])) && Number(ent[k]) > 0.05;
  if (!["n", "s", "e", "w"].some(has)) return;
  const m = { n: has("n") ? Number(ent.n) : 0, s: has("s") ? Number(ent.s) : 0, e: has("e") ? Number(ent.e) : 0, w: has("w") ? Number(ent.w) : 0 };
  const y = base + 0.08;
  const W = plate.width; const D = plate.depth;
  const segs = [];
  if (has("s")) segs.push([[-m.w, -m.s], [W + m.e, -m.s]]);
  if (has("n")) segs.push([[-m.w, D + m.n], [W + m.e, D + m.n]]);
  if (has("w")) segs.push([[-m.w, -m.s], [-m.w, D + m.n]]);
  if (has("e")) segs.push([[W + m.e, -m.s], [W + m.e, D + m.n]]);
  const mat = new THREE.LineDashedMaterial({ color: 0x64748b, dashSize: 1.6, gapSize: 1.0, linewidth: 1 });
  segs.forEach(([p0, p1]) => {
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(p0[0], y, p0[1]), new THREE.Vector3(p1[0], y, p1[1])]);
    const line = new THREE.Line(geo, mat);
    line.computeLineDistances();
    host.add(line);
  });
  if (has("s")) addLabel(`대지 이격 ${m.s}m`, W / 2, base + 0.55, -m.s - 1.2, 10);
  if (has("n")) addLabel(`대지 이격 ${m.n}m`, W / 2, base + 0.55, D + m.n + 1.2, 10);
  if (has("w")) addLabel(`대지 이격 ${m.w}m`, -m.w - 1.2, base + 0.55, D / 2, 10);
  if (has("e")) addLabel(`대지 이격 ${m.e}m`, W + m.e + 1.2, base + 0.55, D / 2, 10);
}

/** (r520) 출입 램프가 평면 밖(외부)인지 — 외부면 B1 벽만 램프 자리를 뚫음 */
function rampIsExternal() {
  if ((state.rampPlacement || "internal") === "external") return true;
  return (state.ramps || []).some((r) => r && (r.placement === "external" || r.legacy?.placement === "external"));
}
function addWalls(material, base, level = 0, floors = 1) {
  const plate = state.plate;
  const poly = (plate.polygon && plate.polygon.length >= 3)
    ? plate.polygon
    : null;
  const isRect = !poly || (poly.length === 4
    && Math.abs(poly[0].x) < 1e-6 && Math.abs(poly[0].y) < 1e-6
    && Math.abs(poly[2].x - plate.width) < 1e-6 && Math.abs(poly[2].y - plate.depth) < 1e-6);
  if (!isRect && poly) {
    // 다각형 외벽: 각 변을 얇은 박스로 근사(개구 절단은 사각형 평면에서만)
    for (let i = 0; i < poly.length; i += 1) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 0.05) continue;
      const cx = (a.x + b.x) / 2;
      const cz = (a.y + b.y) / 2;
      const ang = Math.atan2(dy, dx);
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(len, 1.15, 0.24),
        material,
      );
      mesh.position.set(cx, base + 1.15 / 2, cz);
      mesh.rotation.y = -ang;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      host.add(mesh);
    }
    return;
  }
  // (r521) 지하층 외벽은 4면 모두 막힘 — 단, (r526) 차가 실제로 지나가는 램프 자리만 램프 폭만큼 뚫음
  const cuts = rampWallCuts(plate, level, floors);
  segments(plate.width, cuts.s).forEach(([a, b]) => wallBox((a + b) / 2, base, 0.12, b - a, 0.24, material, 1.15));
  segments(plate.width, cuts.n).forEach(([a, b]) => wallBox((a + b) / 2, base, plate.depth - 0.12, b - a, 0.24, material, 1.15));
  segments(plate.depth, cuts.w).forEach(([a, b]) => wallBox(0.12, base, (a + b) / 2, 0.24, b - a, material, 1.15));
  segments(plate.depth, cuts.e).forEach(([a, b]) => wallBox(plate.width - 0.12, base, (a + b) / 2, 0.24, b - a, material, 1.15));
}

function addThreshold(opening, material, base) {
  const plate = state.plate;
  const width = opening.width;
  const depth = 0.7;
  if (opening.edge === "s") boxAt(opening.t, base + 0.05, depth / 2, width, depth, material);
  if (opening.edge === "n") boxAt(opening.t, base + 0.05, plate.depth - depth / 2, width, depth, material);
  if (opening.edge === "w") boxAt(depth / 2, base + 0.05, opening.t, depth, width, material);
  if (opening.edge === "e") boxAt(plate.width - depth / 2, base + 0.05, opening.t, depth, width, material);
}

function addGrade(plate) {
  const y = FLOOR_H;
  const points = [
    new THREE.Vector3(0, y, 0),
    new THREE.Vector3(plate.width, y, 0),
    new THREE.Vector3(plate.width, y, plate.depth),
    new THREE.Vector3(0, y, plate.depth),
    new THREE.Vector3(0, y, 0),
  ];
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  host.add(new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: "#8d4030" })));
}

function addLabel(text, x, y, z, width = 12) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = text === "비상구" ? "#16824a" : "#1e1a16";
  context.font = "600 54px Segoe UI, Malgun Gothic, sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(text, 256, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
  sprite.position.set(x, y, z);
  sprite.scale.set(width, width / 4, 1);
  host.add(sprite);
}

function boxAt(x, y, z, w, d, material) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, 0.05, d), material);
  mesh.position.set(x, y, z);
  host.add(mesh);
}

/**
 * (r526) 램프 경로가 외벽선을 지나는 곳 → 이 층 벽(바닥~1.15m)에 차가 부딪히면 그 자리만 뚫음.
 *  - 이 층으로 내려오는 램프(rampsForLevel(level)): 이 층 바닥 기준 높이 = H − h
 *  - 이 층에서 내려가는 램프(rampsForLevel(level+1)): 높이 = −h
 *  램프 면이 벽 꼭대기보다 낮고, 차 지붕(면+2.1m)이 바닥보다 높으면 막힘으로 봄.
 */
function rampWallCuts(plate, level, floors) {
  const cuts = { s: [], n: [], w: [], e: [] };
  const W = plate.width; const D = plate.depth;
  const mode = state.lowerRampMode || plate.lowerRampMode || "alternate";
  const inside = (p) => p.x > 0.01 && p.x < W - 0.01 && p.y > 0.01 && p.y < D - 0.01;
  const add = (edge, t, width) => {
    const half = width / 2 + 0.4;
    cuts[edge].push({ start: t - half, end: t + half });
  };
  const scan = (ramp, rel) => {
    let info = null;
    try { info = rampPathH(ramp, plate); } catch (e) { info = null; }
    if (!info) return;
    const { path, width } = info;
    const Hr = Number(info.H) || FLOOR_H;
    for (let i = 1; i < path.length; i += 1) {
      const a = path[i - 1]; const b = path[i];
      if (inside(a) === inside(b)) continue;
      // 네 변 중 이 선분이 지나는 변
      const tests = [
        ["s", "y", 0], ["n", "y", D], ["w", "x", 0], ["e", "x", W],
      ];
      tests.forEach(([edge, ax, v]) => {
        const da = a[ax] - v; const db = b[ax] - v;
        if ((da > 0.005 && db > 0.005) || (da < -0.005 && db < -0.005)) return;
        const k = Math.abs(db - da) < 1e-9 ? 0.5 : Math.max(0, Math.min(1, da / (da - db)));
        const x = a.x + (b.x - a.x) * k; const y = a.y + (b.y - a.y) * k;
        const along = ax === "y" ? x : y;
        const len = ax === "y" ? W : D;
        if (along < -0.5 || along > len + 0.5) return;
        const h = a.h + (b.h - a.h) * k;
        const z = rel(h, Hr);
        if (z < 1.2 && z + 2.1 > 0) add(edge, along, width);
      });
    }
    // (r548) 외부 U자·180° 층간 램프처럼 끝이 벽선 위에 딱 걸친 경우(안→밖으로 넘는 선분이 없음): 끝점이 벽에서 0.8m 안이고 이 층 높이면 그 자리 뚫기
    [path[0], path[path.length - 1]].forEach((p) => {
      if (!p) return;
      const z = rel(p.h, Hr);
      if (!(z < 1.2 && z + 2.1 > 0)) return;
      [["s", Math.abs(p.y), p.x, W], ["n", Math.abs(p.y - D), p.x, W], ["w", Math.abs(p.x), p.y, D], ["e", Math.abs(p.x - W), p.y, D]].forEach(([edge, dist, along, len]) => {
        if (dist <= 0.8 && along > -0.5 && along < len + 0.5 && !cuts[edge].some((c) => along >= c.start && along <= c.end)) add(edge, along, width);
      });
    });
  };
  try {
    rampsForLevel(state.ramps, plate, level, mode, state.lowerRampOverrides).forEach((r) => scan(r, (h, H) => H - h));
    if (level + 1 < floors) rampsForLevel(state.ramps, plate, level + 1, mode, state.lowerRampOverrides).forEach((r) => scan(r, (h) => -h));
  } catch (e) { /* 그대로 막힘 */ }
  return cuts;
}

function wallBox(x, base, z, w, d, material, height) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, height, d), material);
  mesh.position.set(x, base + height / 2, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  host.add(mesh);
}

function segments(length, cuts) {
  let spans = [[0, length]];
  cuts.forEach((cut) => {
    const next = [];
    spans.forEach(([start, end]) => {
      if (cut.end <= start || cut.start >= end) {
        next.push([start, end]);
        return;
      }
      if (cut.start > start) next.push([start, cut.start]);
      if (cut.end < end) next.push([cut.end, end]);
    });
    spans = next.filter(([start, end]) => end - start > 0.2);
  });
  return spans;
}

function stallTypeOf(stall) {
  if (!stall) return "general";
  if (stall.parallel || stall.type === "parallel") return "parallel";
  return stall.type || "general";
}

function addStallPads(base, materials) {
  const fallback = materials.general || standard("#b7b4ae", 0.8);
  state.stalls.forEach((stall) => {
    const mat = materials[stallTypeOf(stall)] || fallback;
    const pad = new THREE.Mesh(new THREE.BoxGeometry(stall.w - 0.04, 0.02, stall.d - 0.04), mat);
    pad.position.set(stall.x + stall.w / 2, base + 0.03, stall.y + stall.d / 2);
    pad.receiveShadow = true;
    host.add(pad);
    if (stallTypeOf(stall) === "eco") {
      // 전기차 충전기(높이 1.4m)
      const r = chargerRect(stall);
      const box = new THREE.Mesh(new THREE.BoxGeometry(r.w, 1.4, r.d), standard("#1f2937", 0.5));
      box.position.set(r.x + r.w / 2, base + 0.7, r.y + r.d / 2);
      box.castShadow = true;
      host.add(box);
    }
  });
  if (!state.debugColumns) return;
  const alert = standard("#b42318", 0.35);
  (state.columnConflicts || []).forEach((stall) => {
    const pad = new THREE.Mesh(new THREE.BoxGeometry(stall.w - 0.04, 0.05, stall.d - 0.04), alert);
    pad.position.set(stall.x + stall.w / 2, base + 0.06, stall.y + stall.d / 2);
    host.add(pad);
  });
}

function addClearance(base) {
  const mark = state.clearance;
  if (!mark || !(mark.gap > 0)) return;
  const length = Math.max(0.02, mark.x2 - mark.x1);
  const bar = new THREE.Mesh(new THREE.BoxGeometry(length, 0.04, 0.06), standard("#9a3412", 0.2));
  bar.position.set((mark.x1 + mark.x2) / 2, base + 0.12, mark.y);
  host.add(bar);
  addLabel(`${mark.gap.toFixed(2)}m`, (mark.x1 + mark.x2) / 2, base + 0.45, mark.y - 0.15, 1.6);
}

function addColumn(column, index, base, concrete, hazard) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(column.w, FLOOR_H - 1, column.d), concrete);
  mesh.position.set(column.x + column.w / 2, base + 1 + (FLOOR_H - 1) / 2, column.y + column.d / 2);
  mesh.castShadow = true;
  host.add(mesh);
  const band = new THREE.Mesh(new THREE.BoxGeometry(column.w + 0.02, 1, column.d + 0.02), hazard);
  band.position.set(column.x + column.w / 2, base + 0.5, column.y + column.d / 2);
  band.castShadow = true;
  host.add(band);
  addLabel(`C${index + 1}`, column.x + column.w / 2, base + 2.2, column.y + column.d / 2, 1.3);
}

function addArrows(base) {
  const drives = state.drives || [];
  const material = standard("#f7f4ee", 0.35);
  drives.forEach((segment) => {
    // (r529) 램프 위·출입구에서 램프로 이어지는 화살표는 3D에서 뺌(차로 화살표만 유지) — 사용자 요청
    if (segment.onRamp || segment.gate) return;
    const dx = segment.x2 - segment.x1;
    const dy = segment.y2 - segment.y1;
    const length = Math.hypot(dx, dy);
    if (length < 0.8) return;
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.4, length - 0.7), 0.02, 0.38), material);
    shaft.position.set((segment.x1 + segment.x2) / 2, base + 0.07, (segment.y1 + segment.y2) / 2);
    shaft.rotation.y = -Math.atan2(dy, dx);
    host.add(shaft);
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.9, 6), material);
    head.position.set(segment.x2, base + 0.08, segment.y2);
    head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx, 0, dy).normalize());
    host.add(head);
  });
}

function addGates(base) {
  const used = new Set();
  state.openings.forEach((opening, index) => {
    if (used.has(index)) return;
    const twin = state.openings.findIndex((other, otherIndex) => otherIndex !== index && other.edge === opening.edge && Math.abs(other.t - opening.t) < 1.2);
    if (twin >= 0) used.add(twin);
    const label = twin >= 0 ? "입구·출구" : opening.kind === "in" ? "입구" : "출구";
    const spot = gatePoint(opening);
    const booth = new THREE.Mesh(new THREE.BoxGeometry(1.2, 2.2, 1.1), standard("#ece7df", 0.6));
    booth.position.set(spot.boothX, base + 1.1, spot.boothZ);
    booth.castShadow = true;
    host.add(booth);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(opening.width * 0.7, 0.08, 0.12), standard("#f2f2f2", 0.3, paint.hazard));
    arm.position.set(spot.x, base + 1.15, spot.z);
    if (opening.edge === "w" || opening.edge === "e") arm.rotation.y = Math.PI / 2;
    host.add(arm);
    addLabel(label, spot.x, base + CLEAR_HEIGHT + 0.35, spot.z, 3.2);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(opening.edge === "w" || opening.edge === "e" ? 0.12 : opening.width, 0.12, opening.edge === "w" || opening.edge === "e" ? opening.width : 0.12), standard("#111", 0.4, paint.hazard));
    bar.position.set(spot.x, base + CLEAR_HEIGHT, spot.z);
    host.add(bar);
  });
}

function gatePoint(opening) {
  const plate = state.plate;
  if (opening.edge === "s") return { x: opening.t, z: 1.2, boothX: opening.t + opening.width / 2 - 0.8, boothZ: 1.6 };
  if (opening.edge === "n") return { x: opening.t, z: plate.depth - 1.2, boothX: opening.t - opening.width / 2 + 0.8, boothZ: plate.depth - 1.6 };
  if (opening.edge === "w") return { x: 1.2, z: opening.t, boothX: 1.6, boothZ: opening.t + opening.width / 2 - 0.8 };
  return { x: plate.width - 1.2, z: opening.t, boothX: plate.width - 1.6, boothZ: opening.t - opening.width / 2 + 0.8 };
}

function addRampEdges(ramp, footprint, base, hazard, level = 0) {
  const curb = standard("#d8d4cc", 0.7);
  const wall = standard("#c8c2b8", 0.75);
  const low = base + 0.12;
  const high = base + FLOOR_H;
  const outerHigh = ramp.edge === "s" || ramp.edge === "w";
  const samples = 10;
  const alongX = ramp.edge === "n" || ramp.edge === "s";
  for (let index = 0; index < samples; index += 1) {
    const t = (index + 0.5) / samples;
    const height = (outerHigh ? high : low) + ((outerHigh ? low : high) - (outerHigh ? high : low)) * t;
    if (alongX) {
      const z = footprint.y + footprint.d * t;
      slopedPiece(footprint.x + CURB_W / 2, height, z, CURB_W, footprint.d / samples, CURB_H, curb);
      slopedPiece(footprint.x + footprint.w - CURB_W / 2, height, z, CURB_W, footprint.d / samples, CURB_H, curb);
      slopedPiece(footprint.x + 0.18, height, z, 0.16, footprint.d / samples, 0.9, wall);
      slopedPiece(footprint.x + footprint.w - 0.18, height, z, 0.16, footprint.d / samples, 0.9, wall);
    } else {
      const x = footprint.x + footprint.w * t;
      slopedPiece(x, height, footprint.y + CURB_W / 2, footprint.w / samples, CURB_W, CURB_H, curb);
      slopedPiece(x, height, footprint.y + footprint.d - CURB_W / 2, footprint.w / samples, CURB_W, CURB_H, curb);
      slopedPiece(x, height, footprint.y + 0.18, footprint.w / samples, 0.16, 0.9, wall);
      slopedPiece(x, height, footprint.y + footprint.d - 0.18, footprint.w / samples, 0.16, 0.9, wall);
    }
  }
  return;   // (r521) 램프 입구 차단봉도 없앰
  if (state.openings.some((opening) => opening.edge === ramp.edge && Math.abs(opening.t - ramp.t) < 1)) return;
  const outer = gatePoint({ ...ramp, width: ramp.width, t: ramp.t, edge: ramp.edge });
  const bar = new THREE.Mesh(new THREE.BoxGeometry(alongX ? footprint.w : 0.12, 0.16, alongX ? 0.12 : footprint.d), hazard);
  bar.position.set(outer.x, (rampIsExternal() ? base : base + FLOOR_H) + CLEAR_HEIGHT, outer.z);
  host.add(bar);
}

function slopedPiece(x, surface, z, w, d, height, material) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(Math.max(w, 0.05), height, Math.max(d, 0.05)), material);
  mesh.position.set(x, surface + height / 2, z);
  host.add(mesh);
}

function curbBox(x, base, z, w, d, material) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, CURB_H, d), material);
  mesh.position.set(x, base + CURB_H / 2, z);
  host.add(mesh);
}

function makePaint() {
  return { concrete: speckle(), hazard: stripes(), groove: grooves(), epoxy: speckle("#1d4d32", "#3e8a5a") };
}

function canvasTexture(draw) {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  draw(canvas.getContext("2d"), canvas);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function speckle(a = "#c8c2b8", b = "#8f8a82") {
  return canvasTexture((ctx) => {
    ctx.fillStyle = a;
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 80; i += 1) {
      ctx.fillStyle = b;
      ctx.globalAlpha = 0.25;
      ctx.fillRect(Math.random() * 128, Math.random() * 128, 3, 3);
    }
  });
}

function stripes() {
  return canvasTexture((ctx) => {
    ctx.fillStyle = "#161616";
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = "#f0c400";
    ctx.lineWidth = 14;
    for (let i = -128; i < 256; i += 28) {
      ctx.beginPath();
      ctx.moveTo(i, 128);
      ctx.lineTo(i + 128, 0);
      ctx.stroke();
    }
  });
}

function grooves() {
  return canvasTexture((ctx) => {
    ctx.fillStyle = "#9a938c";
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = "#6e675f";
    for (let y = 0; y < 128; y += 10) ctx.fillRect(0, y, 128, 3);
  });
}

function clearGroup(group) {
  const geometries = new Set();
  const materials = new Set();
  group.traverse((child) => {
    if (child.geometry) geometries.add(child.geometry);
    if (child.material) {
      const list = Array.isArray(child.material) ? child.material : [child.material];
      list.forEach((item) => materials.add(item));
    }
  });
  geometries.forEach((item) => item.dispose());
  materials.forEach((item) => item.dispose());
  group.clear();
}
