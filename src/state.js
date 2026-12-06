import { calculateDemand, emptyDemand } from "./demand.js?v=574";
import { stallRuleTargets } from "./stallTypes.js?v=574";
import {
  extendedRequired,
  STALL_W_EXTENDED,
  rampFootprint as rampFootprintL,
  moduleRects as moduleRectsL,
  rampsForLevel,
  basementCount,
  bestLayoutFor,
  clampCore,
  clampOpening,
  defaultCore,
  defaultCores,
  defaultRampLength,
  defaultTower,
  externalRampClearance,
  generateVariants,
  intervalsOverlap,
  layoutParking,
  lowerFloorRamp,
  rampShape,
  referenceCase,
  siteMarginsOf,
  coreInterior,
  nudgeCoresClearOfRamps,
  snapCoreToCells,
  rampKeepOut,
  pickCoreDoorSide,
  spaceCoresForTowers,
  stairCore,
  stairCoreInterior,
  towerBlockRects,
  coreGridLines,
  fixedGridVariants,
  towerTransferNotes,
} from "./layout.js?v=574";
import {
  addModule as chainAddModule,
  applyPlateMeta,
  autoFit as chainAutoFit,
  isLegacyEquivalent as modulesLegacyEq,
  migrateLegacy,
  moveRamp as chainMoveRamp,
  removeModule as chainRemoveModule,
  rotateRamp as chainRotateRamp,
  setLength as chainSetLength,
  slopePlan,
  analyzeOnPlate,
  buildChain,
  buildChain as buildRampChain,
} from "./rampModules.js?v=574";
import {
  normalizePolygon,
  outsideBlockRects,
  isRectangularPlate,
  plateDimsFromPolygon,
  polygonFromPlate,
  rectPolygon,
  validatePolygon,
} from "./polygon.js?v=574";

export const state = {
  step: 1,
  households: 100,
  demand: emptyDemand(),
  floorView: "all",
  resultTab: "plan",
  siteType: "single",
  buildings: [],
  parkWidth: 48,
  parkDepth: 42,
  /** "rect" | "draw" | "coords" */
  plateShapeMode: "rect",
  /** 반시계 다각형(m). null이면 사각형 parkWidth×parkDepth */
  parkPolygon: null,
  platePolyError: "",
  columnSpacing: 8.1,
  columnWidth: 0.5,
  columnDepth: 0.5,
  minClear: 0,
  siteMargin: 20,
  siteMargins: { n: null, s: null, e: null, w: null },
  floorHeight: 3.2,
  spansX: "",
  columnAuto: true,
  coreSnap: true,     // 코어를 기둥 격자 칸에 맞춤
  pruneFragments: true,  // 줄에서 떨어진 1~2대 조각 칸 빼기
  gridOnly: true,        // (2026-11-30) 기둥 격자 반듯한 안(격자 우선 엔진) 우선
  removedCols: [],       // (2026-11-30) 코어 단계에서 뺀 격자 교점 기둥 "x,y"
  removedStalls: [],
  addedStalls: [],       // (r534) 결과 평면에서 끌어서 직접 넣은 칸     // (2026-11-30) 결과 단계에서 Shift+클릭으로 뺀 주차칸(칸 중심 "x,y")
  corePlaced: false,
  corePreview: null,  // 코어 단계: 고른 크기가 놓일 자리 미리보기(깜빡임)
  coreFlash: null,    // 코어 단계: 목록에서 고른 코어 잠깐 깜빡임 {index, until}  // 코어 단계: 사용자가 크기 정하고 「코어 놓기」를 눌러야 코어가 생김
  gridOptions: null,  // 코어 단계에서 계산한 기둥 격자 후보 [{cx, cy, stalls, score}]
  gridChosen: -1,
  gridKey: "",   // 기둥 간격 자동: 추천 단계에서 여러 가로·세로 간격(2·3·4대, 섞은 간격)을 돌려 고름
  spansY: "",
  trimDeadEnds: true,
  wallColumns: "front",
  noGroundAccess: false,
  roadEdge: "w",
  coreSet: false,   // 사용자가 코어를 직접 놓았으면 엔진이 코어를 옮기지 않음
  rampPos: "auto",
  stallRules: {
    disabled: true,
    disabledRate: 0.03,   // (r569) 서울 조례 3%(부설주차장 10대 이상, 올림) — 설정 창 기본값과 맞춤
    parallel: false,   // (2026-12-01) 자투리 평행주차 기능 뺌
    ecoMode: "auto",
    ecoRate: 0.05,
  },
  coreAuto: true,
  coreSearch: null,
  rampPlacement: "internal",   // (2026-12-01) 기본 내부(사용자가 외부 선택 가능)
  rampForm: "auto",
  lowerRampForm: "auto",
  lowerRampMode: "same",   // 기본: 출입 램프와 같은 자리
  /** 층간 램프 위치 덮어쓰기 { [groundId]: { edge, t, x?, y? } } */
  lowerRampOverrides: {},
  entranceMode: "integrated",
  circulation: "ccw",
  entranceWidth: 6,
  rampWidth: 6,
  rampLength: null,   // 비우면 층고·법정 경사로 자동(법정 최소)
  plate: null,
  columns: [],
  stalls: [],
  aisles: [],
  drives: [],
  route: [],
  connected: false,
  issues: [],
  columnConflicts: [],
  clearance: null,
  debugColumns: false,
  metrics: null,
  gridX: [],
  gridY: [],
  axis: "x",
  fixedAlong: "가로",
  flexAlong: "세로",
  cores: [],
  coreIndex: 0,
  core: null,
  openings: [],
  ramps: [],
  variants: [],
  variantIndex: 0,
  spec: null,
  revealStage: 6,
  referenceNotes: [],
  overlay: { url: "", mode: "off", opacity: 0.4, scale: 1, x: 0, y: 0 },
  tool: "core",
  selection: null,
  nextId: 1,
};

const listeners = new Set();

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function emit() {
  try { alignedOpenings(); } catch (e) { /* 출입구 맞춤 실패는 무시 */ }   // 외부 U자·180° 출입구를 다리 위치에
  listeners.forEach((listener) => listener());
}

export function plateFromState() {
  const rules = currentStallRules();
  const spansX = parseSpans(state.spansX);
  const spansY = parseSpans(state.spansY);
  let width = round1(state.parkWidth);
  let depth = round1(state.parkDepth);
  let polygon = null;
  state.platePolyError = "";
  if (state.parkPolygon && state.parkPolygon.length >= 3) {
    const errs = validatePolygon(state.parkPolygon);
    if (errs.length) {
      state.platePolyError = errs.join(" ");
      polygon = normalizePolygon(state.parkPolygon);
    } else {
      const dims = plateDimsFromPolygon(state.parkPolygon);
      polygon = dims.polygon;
      width = dims.width;
      depth = dims.depth;
      state.parkWidth = width;
      state.parkDepth = depth;
    }
  } else {
    polygon = rectPolygon(width, depth);
  }
  const plate = {
    width,
    depth,
    polygon,
    spacing: round1(state.columnSpacing),
    columnWidth: round1(state.columnWidth),
    columnDepth: round1(state.columnDepth),
    minClear: round1(state.minClear * 100) / 100,
    siteMargin: round1(state.siteMargin),
    siteMargins: { ...(state.siteMargins || {}) },
    floorHeight: round1(state.floorHeight),
    // 코어를 격자 칸에 맞추는 동안은 간격을 비워 두지 않는다(엔진이 배치마다 기둥 줄을 따로 잡으면 코어와 어긋남)
    spansX: spansX.values && spansX.values.length ? spansX.values : (state.coreSnap !== false && state.siteType !== "complex" ? [round1(state.columnSpacing)] : spansX.values),
    spansY: spansY.values && spansY.values.length ? spansY.values : (state.coreSnap !== false && state.siteType !== "complex" ? [round1(state.columnSpacing)] : spansY.values),
    trimDeadEnds: Boolean(state.trimDeadEnds),
    wallColumns: state.wallColumns || "front",
    noGroundAccess: Boolean(state.noGroundAccess),
    roadEdge: state.roadEdge || "w",
    rampPos: state.rampPos || "auto",
    pruneFragments: state.pruneFragments !== false,
    gridOnly: state.gridOnly !== false,
    removedCols: (state.removedCols || []).slice(),
    rampPlacement: state.rampPlacement,
    rampForm: state.rampForm || "auto",
    lowerRampForm: state.lowerRampForm || "auto",
    lowerRampMode: "same",
    lowerRampOverrides: { ...(state.lowerRampOverrides || {}) },
    legalStalls: rules.legalStalls,
    stallRules: rules,
  };
  // 비사각형 다각형만 밖 막힘 영역 추가 (사각형은 기존과 동일)
  let blocks = [];
  if (polygon && polygon.length >= 3 && !isRectangularPlate(polygon, width, depth)) {
    blocks = outsideBlockRects(polygon, 2);
  }
  if (state.siteType === "complex" && state.buildings.length) {
    plate.buildings = state.buildings;
    blocks = blocks.concat(towerBlockRects(state.buildings, state.cores, plate));
  }
  if (blocks.length) plate.blockRects = blocks;
  return plate;
}

export function setParkPolygon(poly, { silent = false } = {}) {
  const norm = normalizePolygon(poly);
  if (!norm) {
    state.parkPolygon = null;
    state.platePolyError = "다각형이 비어 있습니다.";
    if (!silent) emit();
    return false;
  }
  const errs = validatePolygon(norm);
  state.platePolyError = errs.join(" ");
  if (errs.length) {
    state.parkPolygon = norm; // 편집 중 표시는 유지
    if (!silent) emit();
    return false;
  }
  const dims = plateDimsFromPolygon(norm);
  state.parkPolygon = dims.polygon;
  state.parkWidth = dims.width;
  state.parkDepth = dims.depth;
  if (!silent) emit();
  return true;
}

export function clearParkPolygon() {
  state.parkPolygon = null;
  state.platePolyError = "";
  state.plateShapeMode = "rect";
  emit();
}

/** "4, 5, 6" → 숫자 배열. 비우면 null(기존 단일 간격). 3~15m 밖이면 error */
export function parseSpans(text) {
  const raw = String(text ?? "").trim();
  if (!raw) return { values: null, error: null };
  const parts = raw.split(/[,，\s]+/).filter(Boolean);
  const values = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    const n = Number(part);
    if (!Number.isFinite(n)) return { values: null, error: `"${part}"는 숫자가 아닙니다` };
    // 첫 간격은 벽에서 띄운 거리(캔틸레버)로 1~6m도 허용 — 뒤에 반복 간격이 있을 때만
    if (i === 0 && parts.length > 1 && n >= 1 && n <= 6) { values.push(n); continue; }
    if (n < 3 || n > 15) return { values: null, error: `${n}m는 3~15m 범위 밖입니다` };
    values.push(n);
  }
  return { values, error: null };
}

export function currentStallRules() {
  const demand = demandResult();
  const base = { ...(state.stallRules || {}) };
  const legalStalls = demand.legalStalls || 0;
  const ecoAuto = Boolean(demand.ecoAuto);
  return {
    ...base,
    legalStalls,
    ecoAuto,
    ecoBasis: demand.ecoBasis || "",
    disabledRate: Number(base.disabledRate) || 0.03,
    ecoRate: Number(base.ecoRate) || 0.05,
    parallel: base.parallel !== false,
  };
}

export function updateSiteMargins(all, partial) {
  if (all != null && Number.isFinite(Number(all))) {
    state.siteMargin = Math.max(0, Number(all));
  }
  if (partial && typeof partial === "object") {
    state.siteMargins = { ...(state.siteMargins || {}), ...partial };
  }
  syncPlateMeta();
  // (2026-12-01) 외부 출입 램프 시작점은 이격선에서 → 이격이 바뀌면 램프를 다시 맞춤
  if (state.rampPlacement === "external" && (state.ramps || []).length) {
    state.ramps = state.ramps.map((r) => { const n = { ...r }; fitExternalRampForm(n); return n; });
  }
  emit();
}

/** 이격·램프 형태 등 UI 상태를 plate에 동기화(도면 점선·재배치에 필요). */
export function syncPlateMeta() {
  if (!state.plate) return;
  state.plate = {
    ...state.plate,
    siteMargin: round1(state.siteMargin),
    siteMargins: { ...(state.siteMargins || {}) },
    rampForm: state.rampForm || "auto",
    lowerRampForm: state.lowerRampForm || "auto",
    lowerRampMode: "same",
    lowerRampOverrides: { ...(state.lowerRampOverrides || {}) },
    roadEdge: state.roadEdge || "w",
    rampPos: state.rampPos || "auto",
    pruneFragments: state.pruneFragments !== false,
    gridOnly: state.gridOnly !== false,
    removedCols: (state.removedCols || []).slice(),
  };
}

/** 법정 구획 부족을 전체 층(층당 × 층수) 기준으로 계산. 예: ["확장형 20/27 (층당 4/6)"] */
export function totalStallShortages(metrics) {
  const per = metrics && metrics.stallTypes;
  if (!per || !per.total) return [];
  const required = demandResult().legalStalls || 0;
  const floors = Math.max(1, basementCount(required, per.total) || 1);
  const total = per.total * floors;
  const t = stallRuleTargets({ ...currentStallRules(), placedStalls: total });
  const pt = metrics.stallTargets || {};
  const out = [];
  const chk = (key, label) => {
    const have = (per[key] || 0) * floors;
    const need = t[key] || 0;
    if (need > have) out.push(`${label} ${have}/${need}${floors > 1 ? ` (층당 ${per[key] || 0}/${pt[key] ?? "?"})` : ""}`);
  };
  chk("disabled", "장애인전용");
  chk("extended", "확장형");
  chk("eco", "친환경차");
  return out;
}

export function issueGroups() {
  const errors = [];
  const warnings = [];
  let hasColumnIssue = false;
  let hasNetworkIssue = false;
  let stallTypeDone = false;
  for (const issue of state.issues || []) {
    // 법정 구획(장애인·확장형·친환경)은 층당이 아니라 전체 층 기준으로 다시 판단해 한 줄로
    if (issue.type === "stallType") {
      if (!stallTypeDone) {
        stallTypeDone = true;
        const tot = totalStallShortages(state.metrics);
        if (tot.length) errors.push(`법정 구획 부족(전체 층): ${tot.join(" · ")}`);
      }
      continue;
    }
    let label = issue.label || issue.message || String(issue.type || issue);
    if (issue.marks && issue.marks.length) label += " (평면에 빨간 점으로 깜빡이는 자리)";   // (r537)
    // 대지·겹침·안내: 3D 보기는 가능 — 경고로만 표시
    if (
      issue.type === "notice"
      || issue.type === "warn"
      || issue.type === "roadless"
      || issue.type === "site"
      || issue.type === "overlap"
      || issue.type === "slope"
    ) {
      warnings.push(label);
      continue;
    }
    if (issue.type === "column") hasColumnIssue = true;
    // 동선·램프·출입 이슈는 3D를 막지 않음 — 경고로만
    if (issue.type === "opening" || issue.type === "ramp" || issue.type === "network" || issue.type === "road") {
      hasNetworkIssue = true;
      warnings.push(label);
      continue;
    }
    errors.push(label);
  }
  // metrics.columnHits는 이미 type:"column" 이슈로 들어가므로 중복 문구를 넣지 않는다.
  if (!hasColumnIssue && state.metrics && state.metrics.columnHits > 0) {
    warnings.push(`기둥이 주차칸과 ${state.metrics.columnHits}곳 겹칩니다.`);
  }
  // 동선 끊김은 3D 보기를 막지 않고 경고로 둔다(readyFor3d는 칸·램프·코어만 본다).
  if (hasNetworkIssue || (state.metrics && state.metrics.connected === false)) {
    warnings.push("차로가 하나로 이어지지 않거나 배치에 주의가 필요합니다.");
  }
  if (state.noLoopVariant) warnings.push("막다른 차로가 없는 배치안을 찾지 못해 가장 나은 안을 보여줘요 — 램프·코어 위치나 기둥 격자를 바꿔 보세요.");
  if (state.coreNoLoop) warnings.push("막다른 차로 없이 배치되는 코어 자리를 찾지 못했어요 — 램프 위치나 기둥 격자를 바꿔 보세요.");
  if (state.metrics && state.metrics.deadEnds > 0) warnings.push(`막다른 차로가 ${state.metrics.deadEnds}곳 있어요.`);
  return { errors, warnings };
}

export function rampFallback(plate) {
  // 도로변 내부 램프가 전부 불가일 때 옆 변 끝 후보(원본 휴리스틱의 축소판)
  if (!plate) return null;
  const edge = plate.roadEdge || state.roadEdge || "w";
  const side = edge === "n" || edge === "s" ? "w" : "s";
  return { edge: side, t: 8, note: "도로 쪽 끝" };
}

export function autoPlaceCore() {
  if (!state.plate) return;
  const core = defaultCore(state.plate);
  state.cores = [clampCore(core, state.plate)];
  state.coreIndex = 0;
  syncCore();
  state.coreAuto = true;
  state.coreSet = false;   // 자동 자리: 추천 때 엔진이 다듬어도 됨
  rebuildLayout();
  emit();
}

function syncCore() {
  state.core = state.cores[state.coreIndex] || state.cores[0] || null;
  if (state.core && state.coreIndex >= state.cores.length) state.coreIndex = 0;
}

/**
 * 램프에 모듈 사슬이 없으면 migrateLegacy로 채운다. 원래 값은 ramp.legacy에 남긴다.
 * 사슬이 바뀌면 analyzeOnPlate로 edge/t/placement를 맞춘다.
 */
export function ensureModules(ramp, plate) {
  if (!ramp || !plate) return ramp;
  const legal = Number(plate.legalStalls) || Number(plate.stallRules?.legalStalls) || 0;
  const floors = Math.max(1, basementCount(
    Number(state.demand?.required) || legal || 0,
    Math.max(1, Number(state.metrics?.stalls) || 50),
  ));
  let next = ramp;
  // (2026-11-29) 외부 회전형(U자 90·직선·90, 180° 나선, 외곽 회전)은 모듈 사슬로 못 바꾼다 — 바꾸면 내부 직선+회전으로
  // 뭉개져 외부 램프가 사라졌다. 옛 형태 그대로 엔진에 넘긴다(엔진이 rampShape로 처리).
  const form = ramp.form || state.rampForm;
  if ((ramp.placement || state.rampPlacement) === "external" && ["outer9090", "outer180", "spiral"].includes(form)
    && (!Array.isArray(ramp.modules) || !ramp.modules.length)) {
    const { modules, x, y, heading, ...rest } = ramp;
    return { ...rest, placement: "external", form };
  }
  if (!Array.isArray(ramp.modules) || !ramp.modules.length) {
    let shape = null;
    try { shape = rampShape(ramp, plate); } catch (e) { shape = null; }
    next = migrateLegacy(ramp, plate, shape);
    if (!next.levels) next.levels = floors;
  }
  const { ramp: synced } = applyPlateMeta(next, plate, { legalStalls: legal });
  return synced;
}

/** 사슬이 legacy를 다시 migrate한 결과와 같으면 true → 엔진·3D는 예전 경로 사용. */
export function isLegacyEquivalent(ramp, plate) {
  if (!ramp?.legacy || !plate) return false;
  let shape = null;
  try { shape = rampShape(ramp.legacy, plate); } catch (e) { shape = null; }
  return modulesLegacyEq(ramp, plate, shape);
}

function ensureStateRamps() {
  if (!state.plate || !state.ramps?.length) return;
  state.ramps = state.ramps.map((r) => ensureModules(r, state.plate));
}

export function stallKey(st) {
  return `${Math.round((st.x + st.w / 2) * 10) / 10},${Math.round((st.y + st.d / 2) * 10) / 10}`;
}
/** (r516) 결과 평면에서 사용자가 끈 기둥 줄 이동(순서대로)을 기둥에 다시 적용 */
export function applyGridLineMoves(cols) {
  const moves = state.gridLineMoves || [];
  if (!moves.length || !Array.isArray(cols)) return cols;
  let out = cols.map((c) => ({ ...c }));
  moves.forEach((m) => {
    out = out.map((c) => {
      const cc = m.axis === "x" ? c.x + c.w / 2 : c.y + c.d / 2;
      if (Math.abs(cc - m.from) > 0.03) return c;
      const d = m.to - m.from;
      return m.axis === "x" ? { ...c, x: Math.round((c.x + d) * 1000) / 1000 } : { ...c, y: Math.round((c.y + d) * 1000) / 1000 };
    });
  });
  return out;
}
export function addGridLineMove(axis, from, to) {
  if (Math.abs(to - from) < 0.005) return;
  state.gridLineMoves = (state.gridLineMoves || []).concat([{ axis, from: Math.round(from * 1000) / 1000, to: Math.round(to * 1000) / 1000 }]);
  // (r539) 빠진 기둥 자리(빨간 점)도 그 기둥 줄과 같이 옮김 → 옮긴 자리가 비면 기둥을 다시 세움
  const k = axis === "x" ? "x" : "y";
  state.issues = (state.issues || []).map((it) => {
    if (!it || !it.marks || !it.marks.length) return it;
    return { ...it, marks: it.marks.map((m) => (Math.abs(m[k] - from) <= 0.03 ? { ...m, [k]: Math.round(to * 1000) / 1000 } : m)) };
  });
  restoreLostColumns();
}
function adopt(result, keepObjects) {
  state.allStalls = result.stalls || [];
  // (r536) 손으로 옮긴 칸의 원래 자리는 숨김
  if ((state.hiddenStalls || []).length) {
    const hid = new Set(state.hiddenStalls);
    state.allStalls = state.allStalls.filter((st) => !hid.has(stallKey(st)));
  }
  // (r534) 손으로 넣은 칸: 새 배치의 칸·차로·기둥·코어와 안 겹치면 그대로 남김
  if ((state.addedStalls || []).length) {
    const ov = (a, b) => a.x < b.x + b.w - 0.02 && b.x < a.x + a.w - 0.02 && a.y < b.y + b.d - 0.02 && b.y < a.y + a.d - 0.02;
    const blocks = state.allStalls.concat(result.aisles || [], result.columns || [], (keepObjects ? state.cores : result.cores) || []);
    state.addedStalls = state.addedStalls.filter((m) => !blocks.some((b) => b && ov(m, b)));
    state.allStalls = state.allStalls.concat(state.addedStalls);
  }
  const rm = new Set(state.removedStalls || []);
  state.stalls = rm.size ? state.allStalls.filter((st) => !rm.has(stallKey(st))) : state.allStalls;
  state.aisles = result.aisles;
  state.walkways = [];   // (r501) 보행 통로 표시 뺌 — 엔진은 코어↔차로 연결용 1.5m 자리를 그대로 비워 둠(칸 안 놓음)
  state.columns = applyGridLineMoves(result.columns);
  state.drives = result.drives;
  state.route = result.route;
  state.issues = result.issues || [];
  state.columnConflicts = result.columnConflicts || [];
  state.clearance = result.clearance || null;
  state.metrics = result.metrics;
  state.connected = Boolean(result.metrics.valid);
  state.gridX = result.gridX;
  state.gridY = result.gridY;
  state.axis = result.axis;
  state.fixedAlong = result.fixedAlong;
  state.flexAlong = result.flexAlong;
  state.spec = result.spec;
  if (!keepObjects) {
    state.cores = result.cores;
    state.openings = result.openings;
    state.ramps = (result.ramps || []).map((r) => ensureModules(r, result.plate || state.plate));
    state.coreIndex = Math.min(state.coreIndex, Math.max(0, state.cores.length - 1));
    syncCore();
  }
  appendTransferNotes();
  // (r550) 기둥 격자 우선 — 배치를 받자마자 칸에만 막힌 빠진 기둥은 다시 세움
  try { restoreLostColumns(); } catch (e) { /* 그대로 */ }
  // (r566) 남은 빈 땅 채우기: 차로 옆 5m 띠에 아무것도 안 걸리는 일반 칸 자리가 있으면 넣음
  try { fillPockets(result); } catch (e) { /* 그대로 */ }
}

/** (r568) 엔진과 같은 일반 칸 깊이: 확장형 30% 대상(법정 50대 이상)이면 모든 줄을 5.2m로 맞춤, 아니면 5.0m */
function stallDepthNow() {
  try { return extendedRequired({ ...(state.plate || {}), legalStalls: currentStallRules().legalStalls }) ? 5.2 : 5.0; } catch (e) { return 5.0; }
}

/**
 * (r566) 배치를 받은 뒤 빈 땅 채우기. 엔진이 «출입구 앞»(이 층에선 안 쓰는 1층 출입구)·«접근 차로 앞» 등으로
 * 비워 둔 곳 중, 차로 옆 5m 띠에 칸·차로·기둥·코어·램프(+진입·도착 6m)·코어 문 앞·보행 통로·평면 밖과 안 겹치는
 * 일반 칸(2.5×5) 자리를 띠 따라 0.1m씩 밀며 채운다. 실제로 이 층 차로와 이어진 출입구 앞은 계속 비움.
 */
function fillPockets(result) {
  const P = state.plate;
  if (!P || !Array.isArray(state.aisles) || !state.aisles.length) return 0;
  const SW = 2.5; const SD = stallDepthNow();   // (r568) 엔진과 같은 깊이(확장형 대상이면 5.2)
  const ov = (a, b) => a.x < b.x + b.w - 0.02 && b.x < a.x + a.w - 0.02 && a.y < b.y + b.d - 0.02 && b.y < a.y + a.d - 0.02;
  const gap = (a, b) => Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w), a.y - (b.y + b.d), b.y - (a.y + a.d), 0);
  const aisles = state.aisles.filter((a) => a && Math.min(a.w, a.d) >= 5.5);
  const B = manualBlocks(null)
    .concat((result && result.walkways) || [])
    .concat(P.blockRects || [])
    .concat((state.cores || []).map((c) => c && c.interior && c.interior.doorClear).filter(Boolean));
  (state.openings || []).forEach((o) => {
    if (!o || !o.edge) return;
    const dep = 1.2; const W = Number(o.width) || 6;
    const m = o.edge === "s" ? { x: o.t - W / 2, y: 0, w: W, d: dep } : o.edge === "n" ? { x: o.t - W / 2, y: P.depth - dep, w: W, d: dep }
      : o.edge === "w" ? { x: 0, y: o.t - W / 2, w: dep, d: W } : { x: P.width - dep, y: o.t - W / 2, w: dep, d: W };
    if (aisles.some((a) => gap(a, m) < 0.3)) B.push(m);   // 이 층 차로와 이어진(쓰는) 출입구만 막음
  });
  // 확장형 30%: 칸이 늘면 확장형 비율이 떨어짐.
  // (r570) 칸마다 번갈아 정하면 일반·확장형이 한 칸씩 섞여 «따로따로» 보였음 →
  //  ① 전부 일반으로 채워도 30% 이상이면 그대로(섞지 않음)
  //  ② 모자라면: 먼저 들어가는 자리 전부를 확장형으로 채우고(모여서 놓임), 남은 자리는 30%가 유지될 때만 일반으로
  let needExt = false;
  try { needExt = extendedRequired({ ...P, legalStalls: currentStallRules().legalStalls }); } catch (e) { needExt = false; }
  const ext0 = (state.stalls || []).filter((q) => q.type === "extended").length;
  const baseN = (state.stalls || []).length;
  const pass = (init, mode) => {
    const out = init.slice();
    let extN = ext0 + out.filter((q) => q.type === "extended").length;
    aisles.forEach((a) => {
      // 네 변 모두(짧은 변 쪽도 — 넓적한 접근 차로 옆에도 칸이 붙게)
      ["s", "n", "w", "e"].forEach((side) => {
        const alongX = side === "s" || side === "n";
        if ((alongX ? a.w : a.d) < SW * 0.95) return;
        const zone = side === "s" ? { x: a.x, y: a.y - 5.2, w: a.w, d: 5.2 } : side === "n" ? { x: a.x, y: a.y + a.d, w: a.w, d: 5.2 }
          : side === "w" ? { x: a.x - 5.2, y: a.y, w: 5.2, d: a.d } : { x: a.x + a.w, y: a.y, w: 5.2, d: a.d };
        const near = B.concat(out).filter((b) => b && ov(b, { x: zone.x - 2.6, y: zone.y - 2.6, w: zone.w + 5.2, d: zone.d + 5.2 }));
        const lo = (alongX ? a.x : a.y) - 0.3 * SW; const hi = (alongX ? a.x + a.w : a.y + a.d) - 0.7 * SW;
        for (let u = lo; u <= hi + 1e-6; u += 0.1) {
          const ext = mode === "ext";
          if (mode === "ratio" && extN < Math.ceil(0.3 * (baseN + out.length + 1) - 1e-9)) return;   // 일반 하나 더 넣으면 30% 밑
          const w = ext ? STALL_W_EXTENDED : SW; const dd = ext ? 5.2 : SD;
          const st = side === "s" ? { x: u, y: a.y - dd, w, d: dd } : side === "n" ? { x: u, y: a.y + a.d, w, d: dd }
            : side === "w" ? { x: a.x - dd, y: u, w: dd, d: w } : { x: a.x + a.w, y: u, w: dd, d: w };
          if (st.x < -0.01 || st.y < -0.01 || st.x + st.w > P.width + 0.01 || st.y + st.d > P.depth + 0.01) continue;
          if (near.some((b) => ov(st, b))) continue;
          const r3 = (v) => Math.round(v * 1000) / 1000;
          const q = { ...st, x: r3(st.x), y: r3(st.y), type: ext ? "extended" : "general", phase: "pocket", aisle: { s: "n", n: "s", w: "e", e: "w" }[side], along: alongX ? "x" : "y" };
          out.push(q); near.push(q); if (ext) extN += 1;
          u += w - 0.1;
        }
      });
    });
    return out;
  };
  let added = pass([], "general");
  if (needExt && ext0 < Math.ceil(0.3 * (baseN + added.length) - 1e-9)) {
    added = pass(pass([], "ext"), "ratio");
  }
  if (!added.length) return 0;
  state.allStalls = (state.allStalls || []).concat(added);
  const rm = new Set(state.removedStalls || []);
  state.stalls = state.allStalls.filter((st) => !rm.has(stallKey(st)));
  return added.length;
}

function appendTransferNotes() {
  if (state.siteType !== "complex" || !state.buildings.length) return;
  const notes = towerTransferNotes(state.buildings, state.cores, state.columns);
  notes.forEach((note) => {
    state.issues.push({ type: "notice", label: note.label });
  });
}

export function refreshVariants(quick = false) {
  if (!state.plate) return;
  state.gridLineMoves = [];
  ensureStateRamps();
  state.variants = generateVariants({
    plate: state.plate,
    cores: state.cores,
    openings: alignedOpenings(),
    ramps: state.ramps,
    rampPlacement: state.rampPlacement,
    entranceMode: state.entranceMode,
    circulation: state.circulation,
    quick: Boolean(quick),
    // 사용자가 찍은 램프 시작점은 엔진이 옮기지 않음
    lockRamp: Boolean(state.rampStartSet),
    lockCores: Boolean(state.coreSet),
    onlySpecs: state.onlySpecs || null,
  });
  // (2026-12-01) 기둥·코어 고정: 막다른 차로 없는 안만 추천. 최선 1안 + 차로 방향이 다른 안 1개만(대수만 다른 비슷한 안은 뺌)
  if (state.gridOnly !== false && (state.variants || []).length > 1) {
    const all = state.variants.slice();
    const fixedOnes = all.filter((v) => v.spec && v.spec.fixedGrid);
    const base0 = fixedOnes.length ? fixedOnes : all;   // 고정 엔진 안이 있으면 그것만(예전 엔진 안은 기둥이 불규칙)
    const ok = base0.filter((v) => v.metrics && v.metrics.valid && !(v.metrics.deadEnds > 0));
    const extBad = (v) => (v.metrics && v.metrics.extShort > 0 ? 1 : 0);   // (r502) 확장형 30% 못 채운 안은 뒤로
    const noLoop = (v) => (v.metrics && v.metrics.loop === false ? 1 : 0);   // (r540) 순환 안 되는 안(ㄷ자)은 뒤로
    const pool = (ok.length ? ok : base0).slice().sort((a, b) => noLoop(a) - noLoop(b) || extBad(a) - extBad(b) || (b.metrics.stalls || 0) - (a.metrics.stalls || 0) || (Number(a.metrics.voidArea) || 0) - (Number(b.metrics.voidArea) || 0));
    const axisOf = (v) => (v.spec && v.spec.axis) || (v.metrics && v.metrics.axis) || "";
    const first = pool[0];
    const second = pool.find((v) => v !== first && axisOf(v) && axisOf(v) !== axisOf(first));
    state.variants = [first, second].filter(Boolean).map((v, i) => ({ ...v, recommended: i === 0 }));
    state.noLoopVariant = !ok.length;
  } else state.noLoopVariant = false;
}

export function applyVariant(index) {
  const variant = state.variants[index];
  if (!variant) return;
  state.gridLineMoves = [];   // (r516) 다른 안을 고르면 기둥 줄 이동은 처음부터
  state.variantIndex = index;
  state.removedStalls = [];
  state.addedStalls = [];
  state.hiddenStalls = []; state.coreHidden = [];
  // 기둥 간격 자동으로 고른 안이면 그 격자를 상태에도 반영(이후 평면·도면·3D가 같은 격자)
  if (variant.grid) {
    state.spansX = variant.grid.sx.join(", ");
    state.spansY = variant.grid.sy.join(", ");
    state.plate = { ...state.plate, spansX: variant.grid.sx.slice(), spansY: variant.grid.sy.slice() };
  }
  adopt(variant, false);
  emit();
}

/**
 * 램프·코어 위치를 유지한 채 배치안을 다시 돌려 최적 주차 배치를 고른다.
 * (베이 방향·packFrom 등 variantSpecs를 모두 비교)
 * @param {{ refresh?: boolean }} [opts] refresh=false면 후보 목록(generateVariants)을 다시 돌리지 않는다.
 */
export function optimizeLayout({ refresh = true } = {}) {
  if (!state.plate) return;
  syncPlateMeta();
  if (state.siteType === "complex" && state.buildings.length) {
    state.plate = {
      ...state.plate,
      buildings: state.buildings,
      blockRects: towerBlockRects(state.buildings, state.cores, state.plate),
    };
  }
  // 램프 form을 현재 설정에 맞춤
  state.ramps = (state.ramps || []).map((r) => ({
    ...r,
    placement: state.rampPlacement,
    form: state.rampForm || r.form || "auto",
  }));
  const best = bestLayoutFor({
    plate: state.plate,
    cores: state.cores,
    openings: alignedOpenings(),
    ramps: state.ramps,
    rampPlacement: state.rampPlacement,
    entranceMode: state.entranceMode,
    circulation: state.circulation,
    lockRamp: true,
    lockCores: Boolean(state.coreSet),
    noCoreRescue: true,
    spec: state.spec && state.spec.engine === "loopFirst" ? state.spec : undefined,
  });
  if (best) {
    adopt(best, true);
    state.spec = best.spec || state.spec;
  }
  // UI 후보 목록도 갱신(램프 형태만 바꿀 때는 생략해 응답을 빠르게)
  if (refresh) {
    refreshVariants();
    // (2026-11-30) 후보 중 추천안이 지금 평면보다 낫고(같은 잣대) 램프 자리가 같으면 추천안을 바로 보여줌
    const ri = (state.variants || []).findIndex((v) => v.recommended);
    const rec = ri >= 0 ? state.variants[ri] : null;
    const eff = (r) => {
      if (!r || !r.metrics) return -1e9;
      const m = r.metrics;
      const gf = r.gridFirst || (r.spec && r.spec.engine === "gridFirst");
      return (m.valid ? 1e5 : 0) + (m.valid && gf && state.gridOnly !== false ? 5e4 : 0) + (m.stalls || 0) * (gf ? 1.1 : 1) - (m.unsupported || 0) / 25 - (m.voidArea || 0) / 40;
    };
    const sameRamp = (a, b) => {
      const ra = (a && a.ramps) || []; const rb = (b && b.ramps) || [];
      return ra.length === rb.length && ra.every((r, i) => r.edge === rb[i].edge && Math.abs((r.t || 0) - (rb[i].t || 0)) < 0.05);
    };
    if (rec && best && eff(rec) > eff(best) + 1e-6 && sameRamp(rec, best)) applyVariant(ri);
  }
}

/** 셸에서도 코어 내부(승강기·계단) 미리보기를 붙인다. */
function attachCoreInteriorsPreview() {
  const aisles = state.aisles || [];
  const blocks = state.plate?.blockRects || [];
  state.cores = (state.cores || []).map((core) => {
    const doorSide = pickCoreDoorSide(core, aisles, blocks);
    const interior = core.kind === "stair"
      ? stairCoreInterior(core, doorSide)
      : coreInterior(core, doorSide);
    return { ...core, doorSide, interior };
  });
}

/** 셸 단계에서 코어가 램프 점유·동선을 막지 않게 밀어, 사면 차로 자리를 남긴다. */
function clearCoresFromRamps() {
  if (!state.plate || !(state.ramps && state.ramps.length) || !(state.cores && state.cores.length)) return;
  const buildings = state.siteType === "complex" ? state.buildings : null;
  state.cores = nudgeCoresClearOfRamps(state.cores, state.ramps, state.plate, buildings, { free: true, keepGrid: state.coreSnap !== false && state.siteType !== "complex" });
  if (state.siteType === "complex" && state.buildings.length) {
    const stairs = state.cores.filter((c) => c.kind === "stair");
    const spaced = spaceCoresForTowers(state.cores, state.buildings, state.plate);
    state.cores = spaced.filter((c) => (c.kind || "building") !== "stair").concat(stairs);
    state.cores = nudgeCoresClearOfRamps(state.cores, state.ramps, state.plate, state.buildings, { free: true });
    state.plate.blockRects = towerBlockRects(state.buildings, state.cores, state.plate);
  }
  attachCoreInteriorsPreview();
  syncCore();
}

export function rebuildLayout() {
  // 5·6 셸(주차 미생성)에서는 배치는 돌리지 않고, 코어·램프 겹침만 정리
  if (!(state.stalls && state.stalls.length) && !(state.variants && state.variants.length)) {
    clearCoresFromRamps();
    return;
  }
  // 추천을 한 번 돌린 뒤 코어 단계로 돌아와 끌 때도 램프 면에 붙이고 겹침 정리(전엔 이 경우 안 붙었음)
  clearCoresFromRamps();
  // 호환: 단일 배치 대신 최적 재탐색
  optimizeLayout();
}

function seedAccess() {
  const edge = state.roadEdge || "w";
  const along = edge === "n" || edge === "s" ? state.plate.width : state.plate.depth;
  const pos = state.rampPos && state.rampPos !== "auto" ? state.rampPos : undefined;
  if (!state.ramps.length) {
    state.ramps = [{
      id: state.nextId++,
      edge,
      t: round1(along / 2),
      width: state.rampWidth,
      length: defaultRampLength(state.plate, edge),
      placement: state.rampPlacement,
      form: state.rampForm || "auto",
      ...(pos ? { pos } : {}),
    }];
    fitExternalRampForm(state.ramps[0]);
  } else {
    state.ramps = state.ramps.map((ramp) => {
      const next = {
        ...ramp,
        edge: edge || ramp.edge,
        placement: state.rampPlacement,
        form: state.rampForm || ramp.form || "auto",
      };
      if (pos) next.pos = pos;
      else delete next.pos;
      fitExternalRampForm(next);
      // edge/placement가 바뀌면 사슬을 legacy에서 다시 맞춤
      if (next.modules && !(next.autoForm && next.modules.length) && (next.edge !== ramp.edge || next.placement !== ramp.placement)) {
        delete next.modules;
        delete next.x;
        delete next.y;
        delete next.heading;
        delete next.legacy;
      }
      return next;
    });
  }
  if (state.plate) state.ramps = state.ramps.map((r) => ensureModules(r, state.plate));
}

function clearParkingGeometry() {
  state.stalls = [];
  state.aisles = [];
  state.walkways = [];
  state.columns = [];
  state.drives = [];
  state.route = null;
  state.issues = [];
  state.columnConflicts = [];
  state.clearance = null;
  state.metrics = null;
  state.connected = false;
  state.variants = [];
  state.variantIndex = 0;
  state.gridX = null;
  state.gridY = null;
  state.axis = null;
  state.fixedAlong = null;
  state.flexAlong = null;
  state.spec = null;
}

/**
 * 평면·코어·램프만 준비한다(주차 칸·후보는 만들지 않음).
 * 5·6단계에서 사용자가 램프·코어를 지정할 때 쓴다.
 * @param {{ replaceCores?: boolean }} [opts] replaceCores=false면 기존 코어 위치를 유지한다.
 */
export function preparePlateShell(opts = {}) {
  const replaceCores = opts.replaceCores !== false;
  const notes = [];
  state.plate = plateFromState();
  if (state.siteType === "complex") {
    // (r498) 동 외곽을 뺐으므로 평면을 자동으로 키우지 않음(크기 단계에서 정한 값 그대로)
  }
  const complexPlate = () => ({
    ...state.plate,
    expectTowerW: Math.max(DEFAULT_TOWER_W, ...state.buildings.map((b) => Number(b.tower?.w) || 0)),
    expectTowerD: Math.max(DEFAULT_TOWER_D, ...state.buildings.map((b) => Number(b.tower?.d) || 0)),
  });
  // (r499) 단지형도 단일 건물과 같게: 동 코어는 4단계(기둥·코어)에서 «동 추가»로 격자 칸에 놓는다
  if (replaceCores) state.corePlaced = false;
  if (!state.cores.length || (replaceCores && state.siteType === "complex")) {
    state.cores = [{ ...defaultCore(state.plate), kind: "building" }];
  }
  state.cores = state.cores.map((core) => clampCore(core, state.plate));
  syncCore();
  if (state.siteType === "complex") {
    state.plate.blockRects = towerBlockRects(state.buildings, state.cores, state.plate);
    state.plate.buildings = state.buildings;
    const rampNote = ensureComplexRampFits();
    if (rampNote) notes.push(rampNote);
  }
  seedAccess();
  // 램프 점유와 겹치는 코어를 밀어 동선이 막히지 않게 한다(면에 접하도록).
  clearCoresFromRamps();
  state.referenceNotes = notes;
  state.step = 2;
  state.revealStage = 6;
  state.tool = "core";
  clearParkingGeometry();
  emit();
}

/**
 * 주차장 평면을 만든다.
 * @param {{ recommend?: boolean }} [opts] recommend=false면 후보 목록 없이 초안만(램프·코어 편집용).
 */
export function generatePlate(opts = {}) {
  preparePlateShell({ replaceCores: true });
  // recommend=false: 단일 초안 배치(호환). 마법사는 5·6에 shell만, 7에서 recommendLayouts.
  if (opts.recommend === false) {
    optimizeLayout({ refresh: false });
    if (!(state.stalls && state.stalls.length)) {
      const one = layoutParking({
        plate: state.plate,
        cores: state.cores,
        openings: alignedOpenings(),
        ramps: state.ramps,
        rampPlacement: state.rampPlacement,
        entranceMode: state.entranceMode,
        circulation: state.circulation,
        lockRamp: true,
        noCoreRescue: true,
      });
      if (one) adopt(one, true);
    }
    emit();
    return;
  }
  refreshVariants();
  const best = Math.max(0, state.variants.findIndex((variant) => variant.recommended));
  applyVariant(best);
  // 마법사 슬라이드는 main.js가 유지한다(생성 후 램프 단계에 머묾).
}

/** 7단계: 램프·코어를 고정한 채 추천 후보를 다시 찾는다. */
export function recommendLayouts() {
  if (!state.plate) preparePlateShell();
  else syncPlateMeta();
  // 기둥 격자는 코어 단계에서 이미 골랐음 → (r502) 놓은 코어로 상위 격자 후보를 한 번 더 비교한 뒤 그 격자로 주차 배치
  try { pickGridForPlacedCores(); } catch (e) { /* 그대로 */ }
  // (r503) 확장형은 기둥 줄 단위로: 줄을 넓혀 그 줄을 확장형 구역으로, 모자라면 한 줄 더
  try { widenStripsForExtended(); } catch (e) { /* 그대로 */ }
  refreshVariants();
  const best = Math.max(0, state.variants.findIndex((variant) => variant.recommended));
  applyVariant(best >= 0 ? best : 0);
}

// ── 기둥 간격 자동 ──
// 칸 폭 방향: 2대 5.5 · 3대 8.1 · 4대 10.5 / 칸 깊이 방향: 칸 5.2 + 차로 절반 3 = 8.2
const GRID_SPANS = [5.5, 8.1, 10.5];
function spanText(seq) {
  if (!seq || !seq.length) return "기본 8.1";
  const counts = [];
  seq.forEach((v) => {
    const last = counts[counts.length - 1];
    if (last && last.v === v) last.n += 1; else counts.push({ v, n: 1 });
  });
  return counts.map((c) => (c.n > 1 ? `${c.v}×${c.n}` : `${c.v}`)).join("·");
}
/** 간격 줄 → 실제 칸 길이들(마지막 자투리 합치기 포함, 엔진 gridLinesFrom과 같은 규칙) */
function spansOver(seq, L, base = 8.1) {
  const list = seq && seq.length ? seq : [base];
  const lines = [0];
  let cur = 0;
  for (let i = 0; ; i += 1) {
    cur += list[Math.min(i, list.length - 1)];
    if (cur >= L - 0.2) break;
    lines.push(cur);
  }
  const rest = L - lines[lines.length - 1];
  if (rest > 0.2) { if (rest < 2.5 && lines.length > 1) lines[lines.length - 1] = L; else lines.push(L); }
  const out = [];
  for (let i = 1; i < lines.length; i += 1) out.push(lines[i] - lines[i - 1]);
  return out;
}
/** 한 방향에 칸 폭 2.5m 칸이 몇 개 들어가는지 어림(기둥 0.5m + 여유 0.1m 빼고) */
function slotEstimate(seq, L) {
  return spansOver(seq, L).reduce((n, sp) => n + Math.max(0, Math.floor((sp - 0.6) / 2.5)), 0);
}
/** 한 방향 길이 L의 후보: 일정 간격 3개 + 섞은 간격(어림 칸 수 많은 순) */
export function axisGridCandidates(L, opts = {}) {
  // 간격은 항상 명시(빈 값이면 엔진이 배치마다 기둥 줄을 달리 잡아 코어와 어긋남)
  // (2026-11-30) 기둥·코어 고정 모드: 실무 표준 격자만 — 칸 방향 8.1(3대), 차로 방향 8.0 모듈(칸 5+차로 6+칸 5 = 16 = 8×2, 벽에서 4.0)
  if (state.gridOnly !== false) {
    const base = [
      { seq: [8.1], label: "8.1 반복 (칸 3대)", kind: "u" },
      { seq: [4.3, 8.0], label: "8.0 모듈 (벽에서 4.3, 실무 도면 기준)", kind: "u" },
      { seq: [8.0], label: "8.0 반복", kind: "u" },
    ];
    // 실무 모듈을 가운데 맞춤: 양쪽 벽 칸을 같게(벽 줄 주차 1줄 자리 3.5~6m) — 도면처럼 양 끝이 벽 줄
    const sym = [];
    [[8.0, 3.5, 6.5], [8.1, 2.5, 6.0]].forEach(([sp, lo, hi]) => {
      for (let k = Math.floor(L / sp); k >= 1; k -= 1) {
        const o = Math.round(((L - k * sp) / 2) * 10) / 10;
        if (o > hi) break;
        if (o < lo) continue;
        sym.push({ seq: [o, sp], label: `${sp} 모듈 (양쪽 벽 ${o})`, kind: "m", slots: slotEstimate([o, sp], L) });
        break;
      }
    });
    // (r502) 확장형 대상(법정 50대 이상)이면: 기둥 칸 일부를 8.4m로(2.6m 확장형 칸 3대가 들어감) 섞은 간격 후보
    const ext = [];
    let needExt = false;
    try { needExt = extendedRequired({ ...(state.plate || plateFromState()), legalStalls: currentStallRules().legalStalls }); } catch (e) { needExt = false; }
    // 탐색 단계에는 넣지 않음(빠른 점수가 예전 엔진 기준이라 오히려 나쁜 격자를 고르게 됨) — 추천 직전 비교에서만(opts.ext)
    if (needExt && opts.ext) {
      const cyc = (pat) => { const seq = []; let sum = 0; for (let i = 0; sum < L - 0.2 && i < 60; i += 1) { const v = pat[i % pat.length]; seq.push(v); sum += v; } return seq; };
      [[[8.4], "확장형 8.4 반복"], [[8.4, 8.1], "확장형 8.4·8.1 번갈아"], [[8.1, 8.4, 8.1], "확장형 8.4 (3칸에 1칸)"]]
        .forEach(([pat, label]) => ext.push({ seq: cyc(pat), label, kind: "m", ext: true, slots: slotEstimate(cyc(pat), L) }));
    }
    return base.concat(sym, ext);
  }
  const uni = [{ seq: [8.1], label: "8.1 반복", kind: "u" }, { seq: [10.5], label: "10.5 반복", kind: "u" }, { seq: [8.2], label: "8.2 반복", kind: "u" }];
  const mixes = [];
  for (let a = 0; a <= 3; a += 1) {
    for (let d = 0; d <= 5; d += 1) {
      for (let b = 0; b <= 10; b += 1) {
        const S = a * GRID_SPANS[0] + b * GRID_SPANS[1] + d * GRID_SPANS[2];
        if (S <= 0 || S > L - 0.2 || L - S > 1.6 || a + d === 0) continue;
        const mid = Array(b).fill(GRID_SPANS[1]);
        const odd = Array(d).fill(GRID_SPANS[2]).concat(Array(a).fill(GRID_SPANS[0]));
        [mid.concat(odd), odd.slice().reverse().concat(mid)].forEach((seq, k) => {
          if (k === 1 && !b) return;
          mixes.push({ seq, label: spanText(seq), kind: "m", slots: slotEstimate(seq, L), odd: a + d, rest: L - S });
        });
      }
    }
  }
  mixes.sort((p, q) => q.slots - p.slots || p.odd - q.odd || p.rest - q.rest);
  const seen = new Set();
  const top = [];
  for (const m of mixes) {
    if (seen.has(m.label)) continue;
    seen.add(m.label);
    top.push(m);
    if (top.length >= 5) break;
  }
  return uni.concat(top);
}
/**
 * 벽에서 띄운 일정 간격: 첫·끝 기둥 줄을 벽에서 o만큼 안쪽으로(그 사이는 외벽·캔틸레버로 받음, 6m 이하).
 * 기둥 줄이 평면 가운데에 오게 양쪽 띄움을 같게 한다.
 */
export function centeredGrid(s, L) {
  // L: 기둥 격자를 까는 안쪽 길이(벽 두께 뺀 길이). 끝 띄움이 2.5m 미만이면 마지막 줄이 벽으로 합쳐지므로 2.5m 이상만
  if (!(s > 0) || !(L > s)) return null;
  for (let k = Math.floor(L / s); k >= 1; k -= 1) {
    const o = Math.round(((L - k * s) / 2) * 10) / 10;
    if (o > 6) break;          // 캔틸레버 6m 넘으면 안 됨
    if (o < 2.5) continue;
    return { seq: [o, s], label: `${s} 반복 (벽에서 ${o}m 띄움)` };
  }
  return null;
}

/** 돌려 볼 가로×세로 조합(어림으로 미리 걸러냄) */
export function gridCombos(plate = state.plate) {
  const xs = axisGridCandidates(plate.width);
  const ys = axisGridCandidates(plate.depth);
  const out = [];
  xs.forEach((cx, i) => ys.forEach((cy, j) => {
    // 섞음×섞음은 각 방향 상위 2개끼리만
    if (cx.kind === "m" && cy.kind === "m" && (i > 4 || j > 4)) return;
    out.push({ cx: { seq: cx.seq, label: cx.label }, cy: { seq: cy.seq, label: cy.label } });
  }));
  return out;
}
let gridBasePlate = null;
function plateWithSpans(sx, sy) {
  return { ...(gridBasePlate || state.plate), spansX: sx.slice(), spansY: sy.slice() };
}
function bestValid(variants) {
  let best = null;
  (variants || []).forEach((v) => {
    const m = v.metrics || {};
    // (r502) 확장형 30%를 채운 격자 우선(법규) → 그다음 대수
    const score = (m.valid ? 100000 : 0) + 0 + (m.valid && !(m.extShort > 0) ? 50000 : 0) + (m.stalls || 0) * 100 - (Number(m.areaPerStall) || 99);
    if (!best || score > best.score) best = { v, score };
  });
  return best;
}
/** 코어 없이 짠 배치에서 차로 경계선(코어를 줄에 맞춰 놓을 기준선) — 작업자에서 부름 */
export function bandEdgesNoCore() {
  const keep = state.cores;   // 이미 놓은 코어는 그대로(새 코어만 빼고 짬)
  state.coreSet = true;
  const xs = new Set(); const ys = new Set();
  try {
    refreshVariants(true);
    (state.variants || []).filter((v) => v.metrics && v.metrics.stalls > 0)
      .sort((p, q) => q.metrics.stalls - p.metrics.stalls).slice(0, 2)
      .forEach((v) => (v.aisles || []).forEach((a) => {
        if (a.w >= a.d) { ys.add(Math.round(a.y * 10) / 10); ys.add(Math.round((a.y + a.d) * 10) / 10); }
        if (a.d >= a.w) { xs.add(Math.round(a.x * 10) / 10); xs.add(Math.round((a.x + a.w) * 10) / 10); }
      }));
  } catch (e) { /* 없음 */ }
  state.cores = keep;
  state.gridResults = [{ xs: [...xs], ys: [...ys] }];
}
/** 새 코어 후보 자리들을 빠르게 계산해 점수(작업자 여러 개가 나눠서 부름). state.cores = 이미 놓은 코어들 */
export function scoreCoreSpots(cands, full = false, lite = false) {
  const others = (state.cores || []).slice();
  state.onlySpecs = lite ? [0, 1] : null;   // 가볍게: 방향마다 한 안씩만
  const out = [];
  (cands || []).forEach((c) => {
    state.cores = others.concat([{ ...c, kind: "building", grid: true }]);
    state.coreSet = true;
    try {
      refreshVariants(!full);
      const b = bestValid(state.variants);
      if (b) out.push({ x: c.x, y: c.y, score: b.score, stalls: b.v.metrics.stalls || 0, valid: Boolean(b.v.metrics.valid) });
    } catch (e) { /* 이 자리는 건너뜀 */ }
  });
  state.cores = others;
  state.onlySpecs = null;
  state.gridResults = out;
}
/** 조합들을 빠르게 계산해 점수(작업자 여러 개가 나눠서 부름) */
export function scoreGridBatch(combos) {
  const base = state.plate;
  gridBasePlate = base;
  const out = [];
  (combos || []).forEach((c) => {
    try {
      state.plate = plateWithSpans(c.cx.seq, c.cy.seq);
      refreshVariants(true);
      const b = bestValid(state.variants);
      // 화면으로 돌려보내는 건 점수·코어 자리만(배치 전체를 보내면 큰 평면에서 화면이 멈춤)
      if (b) out.push({ cx: c.cx, cy: c.cy, score: b.score, stalls: b.v.metrics.stalls || 0, valid: Boolean(b.v.metrics.valid), cores: (b.v.cores || []).map((k) => { const { interior, ...rest } = k; return rest; }) });
    } catch (e) { /* 이 조합 건너뜀 */ }
  });
  state.plate = base;
  gridBasePlate = null;
  state.gridResults = out;
  return out;
}
/** 확인 단계: 엔진이 고른 코어를 격자 칸에 맞춘 뒤(코어 고정) 다시 계산 → 실제로 놓일 모양의 대수 */
export function verifyGridBatch(items) {
  const base = state.plate;
  const baseCores = state.cores;
  gridBasePlate = base;
  const out = [];
  (items || []).forEach((c) => {
    try {
      state.plate = plateWithSpans(c.cx.seq, c.cy.seq);
      const start = (c.cores && c.cores.length === baseCores.length)
        ? c.cores.map((k, i) => ({ ...baseCores[i], x: k.x, y: k.y, w: k.w, d: k.d }))
        : baseCores.map((k) => ({ ...k }));
      // 첫 코어는 가까운 격자 자리 3곳까지 시도(검사 통과하는 자리 우선), 나머지 코어는 가장 가까운 칸
      const keep = rampKeepOut(state.ramps, state.plate);
      const firstOpts = start.length ? snapCoreToCells(start[0], state.plate, keep, [], { all: 3 }) : [];
      let pick = null;
      for (const first of (firstOpts.length ? firstOpts : [start[0]])) {
        state.cores = start.map((k, i) => (i === 0 ? first : k));
        if (state.cores.length > 1) {
          const placed = [state.cores[0]];
          state.cores = [state.cores[0]].concat(state.cores.slice(1).map((k) => { const n = clampCore(snapCoreToCells(k, state.plate, keep, placed), state.plate); placed.push(n); return n; }));
        }
        state.cores = state.cores.map((k) => clampCore(k, state.plate));
        state.coreSet = true;
        // (r502) 확인 단계는 실제 추천과 같은 기둥·코어 고정 엔진으로 점수(빠른 모드 예전 엔진 점수와 실제 대수가 크게 달랐음)
        let b = null;
        if (state.gridOnly !== false) {
          let vs = [];
          try {
            vs = fixedGridVariants({
              plate: { ...state.plate, gridOnly: true }, cores: state.cores, openings: alignedOpenings(), ramps: state.ramps, rampPlacement: state.rampPlacement,
              entranceMode: state.entranceMode, circulation: state.circulation, lockRamp: Boolean(state.rampStartSet), lockCores: true,
            }) || [];
          } catch (e) { vs = []; }
          const okv = vs.filter((v) => v.metrics && v.metrics.valid && !(v.metrics.deadEnds > 0));
          b = bestValid(okv.length ? okv : vs);
        }
        if (!b) { refreshVariants(true); b = bestValid(state.variants); }
        if (b && (!pick || b.score > pick.score)) pick = { score: b.score, stalls: b.v.metrics.stalls || 0, valid: Boolean(b.v.metrics.valid), cores: state.cores.map((k) => { const { interior, ...rest } = k; return rest; }) };
        if (b && b.v.metrics && b.v.metrics.valid) break;
      }
      if (pick) out.push({ cx: c.cx, cy: c.cy, ...pick });
    } catch (e) { /* 건너뜀 */ }
  });
  state.plate = base;
  state.cores = baseCores;
  gridBasePlate = null;
  state.gridResults = out;
  return out;
}
/** 한 격자를 전체 후보(부가 안 포함)로 */
export function fullGridVariants(combo) {
  const base = state.plate;
  gridBasePlate = base;
  try {
    state.plate = plateWithSpans(combo.cx.seq, combo.cy.seq);
    refreshVariants(false);
    state.gridResults = [{ cx: combo.cx, cy: combo.cy, variants: state.variants, score: (bestValid(state.variants) || {}).score || 0 }];
  } finally {
    state.plate = base;
    gridBasePlate = null;
  }
  return state.gridResults;
}
/** 점수 결과 → 서로 다른 격자 상위 3개로 추천 목록 만들고 1등 적용 */
export function adoptGridResults(scored, fullByKey = {}) {
  const key = (r) => `${r.cx.label}|${r.cy.label}`;
  const sorted = (scored || []).slice().sort((p, q) => q.score - p.score);
  const top = sorted.slice(0, 3);
  const all = [];
  top.forEach((t, gi) => {
    const full = fullByKey[key(t)];
    const vs = full && full.length ? full : (t.variants || []);
    vs.forEach((v) => {
      all.push({
        ...v,
        recommended: false,
        id: `${"ABC"[gi] || ""}-${v.id}`,
        grid: { sx: t.cx.seq, sy: t.cy.seq, label: `가로 ${t.cx.label} × 세로 ${t.cy.label}`, rank: gi },
      });
    });
  });
  state.gridResults = null;
  if (!all.length) return false;
  const bestAll = bestValid(all);
  const bi = all.indexOf(bestAll.v);
  all[bi] = { ...all[bi], recommended: true };
  state.variants = all;
  applyVariant(bi);
  return true;
}
/** 모든 코어를 지금 격자 칸에 맞춤 */
export function snapAllCores() {
  if (!state.plate) return;   // (r498) 단지형 동 코어도 격자 칸에 맞춤
  const keep = rampKeepOut(state.ramps, state.plate);
  const placed = [];
  state.cores = state.cores.map((c) => {
    const n = clampCore(snapCoreToCells(c, state.plate, keep, placed), state.plate);
    placed.push(n);
    return n;
  });
  syncCore();
}
/** 놓은 코어(크기·대략 자리 그대로) 기준으로 격자 후보들을 다시 계산 — 작업자에서 부름. args: [격자 번호들] */
export function scoreGridsWithCores(idxs) {
  const base = { ...state.plate };
  const keepCores = state.cores.map((c) => ({ ...c }));
  const out = [];
  (idxs || []).forEach((i) => {
    const opt = state.gridOptions && state.gridOptions[i];
    if (!opt) return;
    state.plate = { ...base, spansX: opt.cx.seq.slice(), spansY: opt.cy.seq.slice() };
    // 코어를 지금 자리 그대로 / 새 격자 줄에 맞춘 자리 — 둘 다 해 보고 나은 쪽
    let pick = null;
    [false, true].forEach((snapIt) => {
      state.cores = keepCores.map((c) => ({ ...c }));
      try {
        if (snapIt) snapAllCores();
        state.coreSet = true;
        refreshVariants(true);
        const b = bestValid(state.variants);
        if (b && (!pick || b.score > pick.score)) pick = { score: b.score, stalls: b.v.metrics.stalls || 0, valid: Boolean(b.v.metrics.valid), cores: state.cores.map((c) => ({ x: c.x, y: c.y, w: c.w, d: c.d })) };
      } catch (e) { /* 건너뜀 */ }
    });
    if (pick) out.push({ i, stalls: pick.stalls, valid: pick.valid, cores: pick.cores });
  });
  state.plate = base;
  state.cores = keepCores;
  state.gridResults = out;
}
/** 코어 단계에서 기둥 격자 후보 i번을 고름 → 평면 격자 바꾸고 코어를 새 격자 칸에 맞춤 */
export function applyGridChoice(i) {
  const opt = state.gridOptions && state.gridOptions[i];
  if (!opt) return;
  state.gridChosen = i;
  state.spansX = opt.cx.seq.join(", ");
  state.spansY = opt.cy.seq.join(", ");
  state.plate = { ...state.plate, spansX: opt.cx.seq.slice(), spansY: opt.cy.seq.slice() };
  // 그 격자에서 대수가 잘 나온 코어 자리로 옮겨 놓고(코어 수가 같을 때) 격자 칸에 맞춤 — 그다음 사용자가 옮길 수 있음
  // 놓은 코어 기준으로 다시 계산해 둔 자리가 있으면 그 자리(크기 그대로)
  const wc = state.corePlaced && opt.withCore && opt.withCore.cores;
  const sameSize = !state.corePlaced && opt.cores && opt.cores.length === state.cores.length
    && opt.cores.every((c, k) => Math.abs(c.w - state.cores[k].w) < 0.05 && Math.abs(c.d - state.cores[k].d) < 0.05);
  if (wc && wc.length === state.cores.length) {
    state.cores = wc.map((c, k) => ({ ...state.cores[k], x: c.x, y: c.y }));
    syncCore();
  } else if (sameSize) {
    state.cores = opt.cores.map((c, i) => ({ ...state.cores[i], x: c.x, y: c.y, w: c.w, d: c.d }));
    syncCore();   // 엔진이 이미 격자에 맞춘 자리
  } else snapAllCores();
  // 기둥·코어 고정 모드에서 사용자가 아직 코어를 안 놓았으면: 사이드·정중앙 후보 중 대수가 가장 많은 칸
  state.coreNoLoop = false;
  if (!state.corePlaced && state.gridOnly !== false) autoCoreCells();
  if (state.corePlaced) state.coreSet = true;
  rebuildLayout();
  emit();
}
/** 코어 단계: 코어 크기(m)만 바꿈 — 아직 안 놓았으면 위치 계산 없이 크기만 */
export function setCoreSize(w, d) {
  const core = state.cores[state.coreIndex];
  if (!core) return;
  const W = Number(w); const D = Number(d);
  if (!(W >= 3 && W <= 30 && D >= 3 && D <= 30)) return;
  if (state.corePlaced) { updateCore({ w: W, d: D }); return; }
  state.cores[state.coreIndex] = { ...core, w: W, d: D };
  syncCore();
  emit();
}
/** 코어 단계: 정한 크기(m)로 코어 하나 추가 — 크기 그대로 기둥 줄에 맞춰, 다른 코어·램프와 안 겹치는 가까운 자리 */
function coreSpotFor(W, D) {
  const fresh = !state.corePlaced;
  const keep = rampKeepOut(state.ramps, state.plate);
  const others = fresh ? [] : state.cores.slice();
  let seed = { x: state.plate.width / 2 - W / 2, y: state.plate.depth / 2 - D / 2 };
  const opt = state.gridOptions && state.gridOptions[state.gridChosen];
  if (fresh && opt && opt.cores && opt.cores[0]) {
    const o = opt.cores[0];
    seed = { x: o.x + o.w / 2 - W / 2, y: o.y + o.d / 2 - D / 2 };
  }
  const core = clampCore({ ...seed, w: W, d: D, kind: "building", grid: true }, state.plate);
  return clampCore(snapCoreToCells(core, state.plate, keep, others), state.plate);
}
/** 「코어 추가」를 누르면 놓일 자리 미리보기(상태는 안 바꿈) */
export function previewCoreSized(w, d) {
  if (!state.plate) return null;
  const W = Number(w); const D = Number(d);
  if (!(W >= 3 && W <= 30 && D >= 3 && D <= 30)) return null;
  try { const c = coreSpotFor(W, D); return { x: c.x, y: c.y, w: c.w, d: c.d }; } catch (e) { return null; }
}
export function addCoreSized(w, d, spec = null, at = null) {
  if (!state.plate) return false;
  const W = Number(w); const D = Number(d);
  if (!(W >= 3 && W <= 30 && D >= 3 && D <= 30)) return false;
  const fresh = !state.corePlaced;
  let core = at ? clampCore({ x: at.x, y: at.y, w: W, d: D, kind: "building", grid: true }, state.plate) : coreSpotFor(W, D);
  if (spec) core.spec = { ...spec };
  state.corePreview = null;
  if (state.siteType === "complex") {
    // (r499) 단지형: 새 코어 = 아직 코어가 없는 동(없으면 동을 하나 더 만듦)
    const taken = new Set((fresh ? [] : state.cores).map((c) => c.buildingId));
    let b = state.buildings.find((x) => !taken.has(x.id));
    if (!b) { b = makeBuilding(state.buildings.length); state.buildings.push(b); }
    core.buildingId = b.id;
    core.kind = "building";
  }
  state.cores = fresh ? [core] : state.cores.concat([core]);
  state.coreIndex = state.cores.length - 1;
  // (2026-12-01) 기둥·코어 고정: 새 코어는 격자 칸을 꽉 채우는 크기로, 사이드·모서리 후보 중 대수 최대(막다른 차로 없는) 자리에
  if (state.gridOnly !== false) {
    try { autoCoreCells(state.coreIndex); } catch (e) { /* 그대로 */ }
  } else state.coreNoLoop = false;
  state.corePlaced = true;
  state.coreSet = true;
  syncCore();
  state.selection = { type: "core", index: state.coreIndex };
  rebuildLayout();
  emit();
  return true;
}
/** 고른 코어 안 승강기·계단 크기 정하기 (spec=null이면 자동으로) */
export function setCoreSpec(index, spec) {
  const core = state.cores[index];
  if (!core) return;
  const next = { ...core };
  if (spec) next.spec = { ...spec }; else delete next.spec;
  // 크기가 바뀌면 끌어 옮긴 승강기·계단 자리는 초기화(문 자리는 유지)
  if (next.interiorEdit) next.interiorEdit = { door: next.interiorEdit.door, items: {} };
  delete next.interior;
  state.cores[index] = next;
  state.coreIndex = index;
  syncCore();
  rebuildLayout();
  emit();
}
/** 고른 코어 출입문을 한 면(n·s·e·w) 가운데로 — 승강기·계단은 그 반대쪽 벽에 다시 붙음 */
export function setCoreDoor(index, side) {
  const core = state.cores[index];
  if (!core || !["n", "s", "e", "w"].includes(side)) return;
  const next = { ...core, interiorEdit: { door: { side, u: 0.5 }, items: {} } };
  delete next.interior;
  delete next.doorSide;
  state.cores[index] = next;
  state.coreIndex = index;
  syncCore();
  rebuildLayout();
  emit();
}
/** 코어 단계: 코어 하나 지우기 — 마지막 하나면 «아직 안 놓음»으로 */
export function deleteCoreAt(index) {
  if (!state.cores[index]) return;
  if (state.cores.length <= 1) {
    state.corePlaced = false;
    state.coreSet = false;
    emit();
    return;
  }
  state.cores.splice(index, 1);
  state.coreIndex = Math.max(0, Math.min(state.coreIndex, state.cores.length - 1));
  syncCore();
  state.selection = { type: "core", index: state.coreIndex };
  rebuildLayout();
  emit();
}
/** 코어 단계: 「코어 놓기」 — 정한 크기 그대로, 고른 격자에서 대수가 잘 나온 자리 근처 기둥 줄에 맞춰 둠 */
export function placeCoreNow() {
  if (!state.plate || !state.cores.length) return;
  const opt = state.gridOptions && state.gridOptions[state.gridChosen];
  if (opt && opt.cores && opt.cores.length === state.cores.length) {
    // 크기는 그대로, 중심만 그 자리로
    state.cores = state.cores.map((c, k) => {
      const o = opt.cores[k];
      return { ...c, x: o.x + o.w / 2 - c.w / 2, y: o.y + o.d / 2 - c.d / 2 };
    });
  }
  snapAllCores();
  state.corePlaced = true;
  state.coreNoLoop = false;
  state.coreSet = true;
  state.selection = { type: "core", index: state.coreIndex };
  rebuildLayout();
  emit();
}
/** 격자 후보를 다시 계산해야 하는지(평면·램프가 바뀌었는지) */
export function gridKeyNow() {
  const p = state.plate;
  if (!p) return "";
  const r = (state.ramps || []).map((x) => `${x.edge}:${x.t}:${x.placement}:${x.x}:${x.y}`).join(",");
  return `${p.width}x${p.depth}|${(p.polygon || []).length}|${state.floorHeight}|${state.rampPlacement}|${r}|${state.lowerRampMode}`;
}
/** 점수 결과 → 서로 다른 격자 상위 3개 후보로 저장 */
export function setGridOptions(scored) {
  const sorted = (scored || []).slice().sort((p, q) => q.score - p.score);
  const seen = new Set();
  const opts = [];
  sorted.forEach((r) => {
    const k = `${r.cx.label}|${r.cy.label}`;
    if (seen.has(k) || opts.length >= 3) return;
    seen.add(k);
    const b = r.variants ? bestValid(r.variants) : null;
    opts.push({
      cx: r.cx, cy: r.cy, score: r.score,
      stalls: r.stalls != null ? r.stalls : (b ? (b.v.metrics.stalls || 0) : 0),
      valid: r.valid != null ? r.valid : Boolean(b && b.v.metrics.valid),
      cores: r.cores || (b && b.v.cores ? b.v.cores.map((c) => { const { interior, ...rest } = c; return rest; }) : null),   // 격자 칸에 맞춘 코어 자리
    });
  });
  state.gridOptions = opts;
  // (r502) 추천 단계에서 실제 놓은 코어로 다시 비교할 격자 후보(상위 8개)
  const seen2 = new Set();
  state.gridCands = sorted.filter((r) => { const k = `${r.cx.label}|${r.cy.label}`; if (seen2.has(k)) return false; seen2.add(k); return true; })
    .slice(0, 8).map((r) => ({ cx: { seq: r.cx.seq.slice(), label: r.cx.label }, cy: { seq: r.cy.seq.slice(), label: r.cy.label } }));
  state.gridResults = null;
  state.gridKey = gridKeyNow();
}

/** (r503) 격자 하나를 놓은 코어로 계산(코어는 그 격자 칸에 다시 맞춤) → { v, score, cores, plate } */
function evalGridWithCores(plate, baseCores) {
  const keep = rampKeepOut(state.ramps, plate);
  const placed = [];
  const cores = baseCores.map((k) => { const n = clampCore(snapCoreToCells(k, plate, keep, placed), plate); placed.push(n); return n; });
  const inp = {
    plate: { ...plate, gridOnly: true }, cores, openings: alignedOpenings(), ramps: state.ramps, rampPlacement: state.rampPlacement,
    entranceMode: state.entranceMode, circulation: state.circulation, lockRamp: Boolean(state.rampStartSet), lockCores: true,
  };
  let vs = [];
  try { vs = state.siteType === "complex" ? (generateVariants(inp) || []) : (fixedGridVariants(inp) || []); } catch (e) { vs = []; }
  const okv = vs.filter((v) => v.metrics && v.metrics.valid && !(v.metrics.deadEnds > 0));
  const b = bestValid(okv.length ? okv : vs);
  return b ? { ...b, ok: okv.length > 0, cores, plate } : null;
}

/**
 * (r503) 확장형을 «기둥 줄 단위»로: 주차 줄 방향의 기둥 칸(8.0·8.1m)을 2.6m×3대가 들어가는 폭(8.3m 정도)으로 넓히면
 * 그 줄의 칸은 전부 2.6m 확장형이 된다. 확장형이 모자라는 동안 가장 좋은 줄을 하나씩 더 넓힌다(3→2 바꾸기 없이 비교).
 * 끝까지 모자라면 남은 만큼만 3→2 바꾸기. 넓히기 전(3→2 바꾸기만)보다 나쁘면 넓히지 않는다.
 */
function widenStripsForExtended() {
  if (state.gridOnly === false || !state.plate || !state.corePlaced) return;
  let need = false;
  try { need = extendedRequired({ ...state.plate, legalStalls: currentStallRules().legalStalls }); } catch (e) { need = false; }
  if (globalThis.__dbgStrip) console.log('[strip] need', need, 'corePlaced', state.corePlaced);
  if (!need) return;
  const base = state.plate;
  const W = Number(base.width) || 0; const D = Number(base.depth) || 0;
  const explicit = (sp, len) => {
    const list = (sp || []).map(Number).filter((v) => v > 0);
    const out = []; let c = 0;
    if (!list.length) return out;
    for (let i = 0; i < 80; i += 1) { const v = list[Math.min(i, list.length - 1)]; if (c + v >= len - 0.2) break; out.push(v); c += v; }
    return out;
  };
  const sx0 = explicit(base.spansX, W); const sy0 = explicit(base.spansY, D);
  if (!sx0.length || !sy0.length) return;
  const colW = Number(base.columnWidth) || 0.5; const clr = Number(base.minClear) || 0;
  const T = Math.round((3 * STALL_W_EXTENDED + colW + 2 * clr) * 100) / 100;   // 2.6m 칸 3대가 들어가는 기둥 간격
  const baseCores = state.cores.map((c) => ({ ...c }));
  // fast: 줄 후보 비교 중엔 엔진 후보 수를 줄여(__fxN) 빠르게 — 마지막 확정 계산만 전체로
  const run = (sx, sy, conv, fast = false) => {
    const prev = globalThis.__noExtConvert; const prevN = globalThis.__fxN; const prevS = globalThis.__extStripOnly;
    globalThis.__noExtConvert = !conv;
    globalThis.__extStripOnly = !!fast;   // (r507) 줄 비교 중엔 «넓힌 줄 안의 칸»만 확장형으로 셈 — 흩어진 2.6m 칸으로 채운 걸로 치지 않게
    if (fast && state.siteType === "complex") globalThis.__fxN = 6;   // 단일 건물은 계산이 가벼워 전체 후보로(빠른 모드가 줄을 잘못 고른 적 있음)
    try { return evalGridWithCores({ ...base, spansX: sx.slice(), spansY: sy.slice() }, baseCores); } finally { globalThis.__noExtConvert = prev; globalThis.__fxN = prevN; globalThis.__extStripOnly = prevS; }
  };
  const short = (r) => (r && r.v.metrics.extShort) || 0;
  // (r506) 줄 비교: 모자란 확장형 1대 = 대수 0.5대 손해로 침(나머지는 3→2 바꾸기로 채우므로)
  const eff = (r) => (r.v.metrics.stalls || 0) - 0.5 * short(r);
  const better = (a, b) => {
    if (!a) return false; if (!b) return true;
    if (a.ok !== b.ok) return a.ok;
    return eff(a) > eff(b);
  };
  const MAX_LOSS = 2;   // 줄 단위로 하려고 감수하는 대수 손해(대)
  // (r504) «넓혀서 나빠지면 안 넓힘» 비교는 뺌 — 확장형은 항상 줄 단위로(시험한 사례 전부 대수 차이 0, 계산만 한 번 더 들었음)
  const dbg = globalThis.__dbgStrip ? (...a) => console.log('[strip]', ...a) : () => {};
  dbg('T', T, 'sx0', sx0.join(','), 'sy0', sy0.join(','));
  let sx = sx0.slice(); let sy = sy0.slice();
  let cur = run(sx, sy, false, true);
  const widened = [];
  dbg('cur', cur && [cur.v.metrics.stalls, cur.ok, short(cur), cur.v.spec && cur.v.spec.axis]);
  // 단지형은 엔진 계산 한 번이 무거워(큰 평면 10초+) 줄마다 계산하지 않고, 지금 배치에서 줄 안의 2.5m 칸 수로 골라 한 번에 넓힘
  if (state.siteType === "complex" && cur && short(cur) > 0) {
    const axis = (cur.v.spec && cur.v.spec.axis) === "y" ? "y" : "x";
    const sp = (axis === "x" ? sx : sy).slice();
    const starts = []; { let c = 0; sp.forEach((v) => { starts.push(c); c += v; }); }
    const cnt = sp.map((v, i) => (cur.v.stalls || []).filter((st) => {
      if (st.type !== "general" || Math.min(st.w, st.d) > 2.55) return false;
      const m = axis === "x" ? st.x + st.w / 2 : st.y + st.d / 2;
      return m > starts[i] && m < starts[i] + v;
    }).length);
    let needN = short(cur);
    const coreC = state.cores.map((c) => (axis === "x" ? c.x + c.w / 2 : c.y + c.d / 2));
    const distCore = (i) => Math.min(...coreC.map((cc) => Math.abs(starts[i] + sp[i] / 2 - cc)));
    // (r507) 코어에 가까운 줄부터(칸이 적은 줄은 뒤로)
    sp.map((v, i) => ({ i, n: cnt[i], ok: !(v >= T - 0.01 || v < T - 0.6) })).filter((o) => o.ok && o.n >= 3).sort((p, q) => distCore(p.i) - distCore(q.i))
      .forEach((o) => { if (needN <= 0) return; sp[o.i] = T; widened.push(`${axis}${o.i}`); needN -= Math.floor(o.n * 0.9); });
    if (axis === "x") sx = sp; else sy = sp;
    cur = null;   // 아래 확정 계산으로
  }
  for (let step = 0; step < 6 && cur && short(cur) > 0; step += 1) {
    const axis = (cur.v.spec && cur.v.spec.axis) === "y" ? "y" : "x";   // 칸이 나란히 서는 방향의 기둥 칸만
    const sp = axis === "x" ? sx : sy;
    let best = null;
    // 계산을 줄이려고: 지금 배치에서 그 기둥 칸 안에 든 2.5m 일반 칸 수가 많은 줄부터 몇 개만(단일 5개·단지 3개)
    const starts = []; { let c = 0; sp.forEach((v) => { starts.push(c); c += v; }); }
    const inStrip = (i) => (cur.v.stalls || []).filter((st) => {
      if (st.type !== "general" || Math.min(st.w, st.d) > 2.55) return false;
      const m = axis === "x" ? st.x + st.w / 2 : st.y + st.d / 2;
      return m > starts[i] && m < starts[i] + sp[i];
    }).length;
    const pickIdx = sp.map((v, i) => i).filter((i) => !(sp[i] >= T - 0.01 || sp[i] < T - 0.6))
      .map((i) => ({ i, n: inStrip(i) })).filter((o) => o.n > 0).sort((p, q) => q.n - p.n)
      .slice(0, state.siteType === "complex" ? 3 : 5).map((o) => o.i);
    // (r507) 코어에 가까운 줄 우선 — 결과(대수−0.5×부족)가 최선과 1대 이내면 코어에 더 가까운 줄을 고름
    const coreC = state.cores.map((c) => (axis === "x" ? c.x + c.w / 2 : c.y + c.d / 2));
    const distCore = (i) => Math.min(...coreC.map((cc) => Math.abs(starts[i] + sp[i] / 2 - cc)));
    const tried = [];
    sp.forEach((v, i) => {
      if (!pickIdx.includes(i) && !(distCore(i) < 9)) return;   // 코어 바로 옆 줄은 칸 수와 상관없이 후보
      if (v >= T - 0.01 || v < T - 0.6) return;   // 이미 넓거나, 넓혀도 3대가 안 되는 칸
      const nsp = sp.slice(); nsp[i] = T;
      const r = axis === "x" ? run(nsp, sy, false, true) : run(sx, nsp, false, true);
      dbg(' try', axis, i, r && [r.v.metrics.stalls, r.ok, short(r)]);
      if (r) tried.push({ ...r, axis, i, nsp });
    });
    tried.forEach((r) => { if (better(r, best)) best = r; });
    if (best) {
      const near = tried.filter((r) => r.ok === best.ok && eff(r) >= eff(best) - 1 && short(r) < short(cur))
        .sort((p, q) => distCore(p.i) - distCore(q.i))[0];
      if (near) best = near;
    }
    // 확장형이 더 채워지고, 대수 손해가 2대 이하일 때만 넓힘(크게 줄면 그만 — 나머지는 3→2 바꾸기)
    if (!best || !(short(best) < short(cur)) || (best.v.metrics.stalls || 0) < (cur.v.metrics.stalls || 0) - MAX_LOSS) break;
    if (best.axis === "x") sx = best.nsp; else sy = best.nsp;
    widened.push(`${best.axis}${best.i}`);
    cur = best;
  }
  if (!widened.length) return;
  const fin = run(sx, sy, !cur || short(cur) > 0);   // 확정 계산(전체 후보). 끝까지 모자라면 남은 만큼 3→2
  if (!fin || !fin.ok) return;   // 넓힌 결과가 검사를 못 통과할 때만 안 넓힘(대수가 조금 줄어도 줄 단위 우선)
  state.plate = { ...base, spansX: sx.slice(), spansY: sy.slice() };
  state.cores = fin.cores;
  state.spansX = sx.join(", ");
  state.spansY = sy.join(", ");
  state.extStrips = widened;
  syncCore();
}

/**
 * (r502) 추천 직전: 놓은 코어 그대로(각 격자 칸에 다시 맞춤) 격자 후보들을 기둥·코어 고정 엔진으로 비교해 가장 좋은 격자를 고름.
 * 격자는 코어를 놓기 전에 골라서, 코어 자리와 안 맞는 격자가 남는 경우가 있었음(60×45 등).
 */
function pickGridForPlacedCores() {
  if (state.gridOnly === false || state.columnAuto === false || !state.corePlaced || !state.plate) return;
  if (state.siteType === "complex") return;   // 단지형은 계산이 무거워(큰 평면 10초+/회) 생략 — 동 추가 때 격자를 이미 다시 비교함
  const cands = (state.gridCands || []).concat(state.gridCandsAll || []);
  const cur = { cx: { seq: (state.plate.spansX || []).slice(), label: "현재" }, cy: { seq: (state.plate.spansY || []).slice(), label: "현재" } };
  if (cur.cx.seq.length && cur.cy.seq.length) cands.unshift(cur);
  // 단지형은 한 번 계산이 무거워 후보를 줄임
  cands.splice(state.siteType === "complex" ? 3 : 9);
  if (cands.length < 2) return;
  const base = state.plate;
  const baseCores = state.cores.map((c) => ({ ...c }));
  const evalOn = (plate, cores) => {
    const inp = {
      plate: { ...plate, gridOnly: true }, cores, openings: alignedOpenings(), ramps: state.ramps, rampPlacement: state.rampPlacement,
      entranceMode: state.entranceMode, circulation: state.circulation, lockRamp: Boolean(state.rampStartSet), lockCores: true,
    };
    let vs = [];
    try { vs = state.siteType === "complex" ? (generateVariants(inp) || []) : (fixedGridVariants(inp) || []); } catch (e) { vs = []; }
    const okv = vs.filter((v) => v.metrics && v.metrics.valid && !(v.metrics.deadEnds > 0));
    return bestValid(okv.length ? okv : vs);
  };
  let best = null;
  const seenK = new Set();
  cands.forEach((c) => {
    const key = `${c.cx.seq.join(",")}|${c.cy.seq.join(",")}`;
    if (seenK.has(key)) return;
    seenK.add(key);
    const plate = { ...base, spansX: c.cx.seq.slice(), spansY: c.cy.seq.slice() };
    if (state.siteType === "complex") { const prevN = globalThis.__fxN; globalThis.__fxN = 6; try { const r = evalGridWithCores(plate, baseCores); if (r && (!best || r.score > best.b.score + 1e-6)) best = { b: r, plate, cores: r.cores, c }; } finally { globalThis.__fxN = prevN; } return; }
    const keep = rampKeepOut(state.ramps, plate);
    const placed = [];
    const cores = baseCores.map((k) => { const n = clampCore(snapCoreToCells(k, plate, keep, placed), plate); placed.push(n); return n; });
    const b = evalOn(plate, cores);
    if (b && (!best || b.score > best.score + 1e-6)) best = { b, plate, cores, c };
  });
  if (!best || best.c === cur) return;
  state.plate = best.plate;
  state.cores = best.cores;
  state.spansX = best.c.cx.seq.join(", ");
  state.spansY = best.c.cy.seq.join(", ");
  syncCore();
}

/** 작업자 없이 한 번에(대체 경로) */
function recommendWithGrids() {
  const base = state.plate;
  const combos = gridCombos(base);
  const scored = scoreGridBatch(combos);
  const top = scored.slice().sort((p, q) => q.score - p.score)[0];
  const full = {};
  if (top) full[`${top.cx.label}|${top.cy.label}`] = fullGridVariants(top)[0].variants;
  state.plate = base;
  if (!adoptGridResults(scored, full)) {
    refreshVariants();
    const best0 = Math.max(0, state.variants.findIndex((variant) => variant.recommended));
    applyVariant(best0 >= 0 ? best0 : 0);
  }
}

export function loadReference() {
  const sample = referenceCase;
  state.siteType = "single";
  state.buildings = [];
  state.parkWidth = sample.width;
  state.parkDepth = sample.depth;
  state.columnSpacing = sample.spacing;
  state.columnWidth = sample.columnWidth;
  state.columnDepth = sample.columnDepth;
  state.minClear = sample.minClear;
  state.siteMargin = sample.siteMargin;
  state.rampPlacement = sample.rampPlacement;
  state.entranceMode = sample.entranceMode;
  state.circulation = sample.circulation;
  state.rampWidth = sample.ramp.width;
  state.rampLength = sample.ramp.length;
  state.entranceWidth = sample.ramp.width;
  state.demand.projectName = sample.projectName;
  state.referenceNotes = sample.notes.slice();
  state.sizeSet = true;
  state.rampStartSet = true;
  state.overlay = {
    url: "assets/reference-basement.png",
    mode: "off",
    opacity: 0.42,
    scale: 1,
    x: 0,
    y: 0,
  };
  state.plate = plateFromState();
  state.cores = sample.cores.map((core) => clampCore({ ...core }, state.plate));
  state.coreIndex = 0;
  syncCore();
  state.openings = [];
  state.ramps = [ensureModules({
    id: state.nextId++,
    ...sample.ramp,
    placement: "external",
  }, state.plate)];
  state.selection = null;
  refreshVariants();
  const best = Math.max(0, state.variants.findIndex((variant) => variant.recommended));
  state.step = 2;
  state.revealStage = 6;
  state.tool = "core";
  applyVariant(best);
}

export function setReveal(stage) {
  state.revealStage = stage;
  emit();
}

export function setStep(step) {
  if (step === 2 && !state.plate) return;
  if (step === 3 && !readyFor3d()) return;
  state.step = step;
  emit();
}

export function readyFor3d() {
  // 동선·램프 경고가 있어도 평면·칸·램프만 있으면 3D를 볼 수 있게 한다(경고는 UI에 남김).
  const hasAccess = (state.openings && state.openings.length > 0) || (state.ramps && state.ramps.length > 0);
  return Boolean(
    state.plate
    && state.cores.length
    && hasAccess
    && state.ramps.length
    && (state.stalls?.length > 0),
  );
}

export function demandResult() {
  return calculateDemand(state.demand, state.plate, state.columnSpacing);
}

export function summary() {
  const plate = state.plate;
  const placed = state.stalls.length;
  const demand = demandResult();
  state.households = demand.households;
  const required = demand.legalStalls;
  const floors = basementCount(required, placed);
  const totalStalls = placed * floors;
  const metrics = state.metrics;
  const buildingFloors = state.buildings.reduce((sum, b) => sum + (b.floors || 0), 0);
  const stairCores = state.cores.filter((c) => c.kind === "stair").length;
  return {
    width: plate ? plate.width : 0,
    depth: plate ? plate.depth : 0,
    plateArea: plate ? plate.width * plate.depth : 0,
    columns: state.columns.length,
    placed,
    required,
    floors,
    totalStalls,
    areaPerStall: placed ? (plate ? (plate.width * plate.depth) / placed : 0) : 0,
    coreArea: state.cores.reduce((sum, core) => sum + core.w * core.d, 0),
    access: accessLabel(),
    fixedAlong: state.fixedAlong,
    flexAlong: state.flexAlong,
    connected: state.connected,
    similarity: metrics ? metrics.similarity : 0,
    aisleRatio: metrics ? metrics.aisleRatio : 0,
    demand,
    siteType: state.siteType,
    buildingCount: state.buildings.length,
    buildingFloors,
    maxBuildingFloors: state.buildings.reduce((m, b) => Math.max(m, b.floors || 0), 0),
    stairCores,
    stallTypes: metrics ? metrics.stallTypes : null,
    stallTargets: metrics ? metrics.stallTargets : null,
    // 법정 구획 비율은 «전체 주차대수» 기준 → 층당 개수 × 층수, 목표도 전체 대수로 다시 계산
    stallTypesTotal: metrics && metrics.stallTypes ? Object.fromEntries(Object.entries(metrics.stallTypes).map(([k, v]) => [k, Number(v) * floors || 0])) : null,
    stallTargetsTotal: metrics && metrics.stallTypes ? stallRuleTargets({ ...currentStallRules(), placedStalls: totalStalls }) : null,
  };
}

export function updateCore(partial) {
  const current = state.cores[state.coreIndex];
  if (!current || !state.plate) return;
  let next = clampCore({ ...current, ...partial }, state.plate);
  if (![next.x, next.y, next.w, next.d].every(Number.isFinite)) return;
  // 코어는 기둥 격자 칸에 맞춰 놓는다(안쪽 배치만 바꿀 때는 그대로)
  if (state.coreSnap !== false && !(partial && partial.interiorEdit)) {   // (r524) 단지형도 격자에 맞춤
    const others = state.cores.filter((c, i) => i !== state.coreIndex);
    if (state.siteType === "complex" && !next.manualSize) {
      // 단지형: 동 코어 크기는 그대로, 변만 가장 가까운 기둥 줄에(칸 채우기로 크기가 바뀌지 않게)
      const sn = snapCoreToCells({ ...next, manualSize: true }, state.plate, rampKeepOut(state.ramps, state.plate), others);
      next = clampCore({ ...next, x: sn.x, y: sn.y, grid: true }, state.plate);
    } else {
      next = clampCore(snapCoreToCells(next, state.plate, rampKeepOut(state.ramps, state.plate), others), state.plate);
    }
  }
  state.cores[state.coreIndex] = next;
  state.coreSet = true;
  syncCore();
  state.selection = { type: "core", index: state.coreIndex };
  rebuildLayout();
  emit();
}

export function selectCore(index) {
  if (!state.cores[index]) return;
  state.coreIndex = index;
  syncCore();
  state.selection = { type: "core", index };
  emit();
}

export function addCore() {
  if (state.siteType === "complex") {
    // (r499) 평면이 있으면 4단계와 같게 격자 칸에 동 코어를 놓고, 없으면 동 목록에만 추가
    if (state.plate) addCoreSized(state.core?.w || 8.1, state.core?.d || 8);
    else addBuilding();
    return;
  }
  if (!state.plate) return;
  // 겹치지 않게 빈 자리에 둔다(기존 +2m 스택 버그 수정).
  const placed = defaultCores(state.plate, state.cores.length + 1);
  const next = placed[placed.length - 1];
  next.kind = "building";
  state.cores.push(clampCore(next, state.plate));
  state.corePlaced = true;
  state.coreNoLoop = false;
  state.coreIndex = state.cores.length - 1;
  syncCore();
  rebuildLayout();
  emit();
}

const DEFAULT_TOWER_W = 22;
const DEFAULT_TOWER_D = 14;

function makeBuilding(index) {
  const name = `${101 + index}동`;
  // (r498) 동 외곽(점선 사각형)·«동 아래 주차 금지» 뺌 — 동은 코어(계단·엘리베이터)만으로 표현
  return {
    id: state.nextId++,
    name,
    floors: 15,
    floorHeight: 2.9,
    blockUnder: false,
  };
}

function linkBuildingsToCores(cores) {
  const list = cores.map((c) => ({ ...c, kind: c.kind || "building" }));
  while (state.buildings.length < list.length) {
    state.buildings.push(makeBuilding(state.buildings.length, list[state.buildings.length]));
  }
  list.forEach((core, i) => {
    const b = state.buildings[i];
    if (!b) return;
    core.buildingId = b.id;
    core.kind = "building";
  });
  state.cores = list;
  state.coreIndex = 0;
  syncCore();
}

export function setSiteType(type) {
  if (type !== "single" && type !== "complex") return;
  if (state.siteType === type) return;
  state.siteType = type;
  if (type === "complex") {
    if (!state.buildings.length) {
      // (r499) 동 목록(이름·층수)만 만든다. 동 코어는 4단계(기둥·코어)에서 «동 추가»로 격자 칸에 놓음
      state.buildings = [makeBuilding(0)];
      state.corePlaced = false;
      state.coreSet = false;
      if (state.plate) state.cores = [{ ...defaultCore(state.plate), kind: "building" }];
      syncCore();
    }
    state.demand.active = { ...(state.demand.active || {}), apartment: true };
    state.noGroundAccess = true;
    // 단지형은 동·코어가 많아 외부 램프+짧은 대지 여유가 자주 깨진다 → 내부 램프를 기본으로.
    preferInternalRampForComplex("단지형으로 바꿔 내부 램프를 기본으로 썼습니다.");
  } else {
    state.buildings = [];
    if (state.plate) {
      state.cores = [clampCore({ ...defaultCore(state.plate), kind: "building" }, state.plate)];
    } else {
      state.cores = [];
    }
    state.coreIndex = 0;
    syncCore();
    if (state.plate) {
      state.plate.blockRects = [];
      state.plate.buildings = [];
    }
  }
  if (state.plate) rebuildLayout();
  emit();
}

/** 단지형은 내부 램프를 기본으로 쓴다(외부+짧은 대지 여유가 자주 깨짐). */
function preferInternalRampForComplex(notice) {
  if (state.rampPlacement === "internal"
    && (state.ramps || []).every((r) => (r.placement || "internal") === "internal")) {
    return;
  }
  state.rampPlacement = "internal";
  state.ramps = (state.ramps || []).map((r) => ({ ...r, placement: "internal" }));
  if (notice) state.referenceNotes = (state.referenceNotes || []).concat([notice]);
}

/** @returns {string|null} 사용자 안내 문장(바꿨을 때만). */
function ensureComplexRampFits() {
  if (state.siteType !== "complex") return null;
  const edge = state.roadEdge || (state.ramps[0] && state.ramps[0].edge) || "w";
  const length = defaultRampLength(state.plate || plateFromState(), edge);
  const external = state.rampPlacement === "external"
    || (state.ramps[0] && state.ramps[0].placement === "external");
  if (!external) return null;
  const ramp = {
    ...(state.ramps[0] || {}),
    edge,
    width: state.rampWidth || 6,
    length: state.rampLength || length,
    placement: "external",
  };
  const plate = {
    ...(state.plate || plateFromState()),
    buildings: state.buildings,
    siteMargin: state.siteMargin,
    siteMargins: state.siteMargins,
  };
  const clear = externalRampClearance(ramp, plate);
  if (clear.fits) return null;
  state.rampPlacement = "internal";
  state.ramps = (state.ramps || []).map((r) => ({ ...r, placement: "internal", length: r.length || length }));
  return `외부 램프(${clear.need}m)가 대지 여유 ${clear.have}m를 넘어 내부 램프로 바꿨습니다.`;
}

/** (r499) 단지형: 코어를 아직 안 놓은 동 */
export function unplacedBuildings() {
  if (state.siteType !== "complex") return [];
  const taken = new Set(state.corePlaced ? state.cores.map((c) => c.buildingId) : []);
  return state.buildings.filter((b) => !taken.has(b.id));
}

export function addBuilding() {
  if (state.siteType !== "complex") return;
  // (r499) 동 목록에만 추가 — 코어는 4단계에서 놓음
  state.buildings.push(makeBuilding(state.buildings.length));
  emit();
}

export function removeBuilding(id) {
  if (state.siteType !== "complex") return;
  if (state.buildings.length <= 1) return;
  state.buildings = state.buildings.filter((b) => b.id !== id);
  if (state.corePlaced) {
    state.cores = state.cores.filter((c) => c.buildingId !== id);
    if (!state.cores.length) { state.corePlaced = false; state.coreSet = false; if (state.plate) state.cores = [{ ...defaultCore(state.plate), kind: "building" }]; }
  }
  state.coreIndex = Math.min(state.coreIndex, Math.max(0, state.cores.length - 1));
  syncCore();
  if (state.plate) rebuildLayout();
  emit();
}

export function updateBuilding(id, partial) {
  const building = state.buildings.find((b) => b.id === id);
  if (!building) return;
  if (partial.name != null) building.name = String(partial.name);
  if (partial.floors != null) building.floors = Math.max(1, Number(partial.floors) || 1);
  if (partial.floorHeight != null) building.floorHeight = Math.max(2.5, Number(partial.floorHeight) || 2.9);
  if (partial.blockUnder != null) building.blockUnder = Boolean(partial.blockUnder);
  if (partial.tower) {
    building.tower = { ...building.tower, ...partial.tower };
  }
  if (state.plate) rebuildLayout();
  emit();
}

export function addStairCore(point) {
  const probe = state.plate || plateFromState();
  let near = point;
  if (!near) {
    // 빈 자리: 기존 코어와 겹치지 않는 후보
    const cx = probe.width / 2;
    const cy = probe.depth * 0.25;
    near = { x: cx, y: cy };
  }
  const core = stairCore(probe, near);
  // 다른 코어와 겹치면 x를 밀어 본다.
  const others = state.cores.slice();
  for (let k = 0; k < 8; k += 1) {
    const hit = others.some((o) => {
      const ox = Math.min(core.x + core.w, o.x + o.w) - Math.max(core.x, o.x);
      const oy = Math.min(core.y + core.d, o.y + o.d) - Math.max(core.y, o.y);
      return ox > 0.01 && oy > 0.01;
    });
    if (!hit) break;
    core.x = round1(core.x + 8);
    if (state.plate) Object.assign(core, clampCore(core, state.plate));
  }
  state.cores.push(state.plate ? clampCore(core, state.plate) : core);
  state.coreIndex = state.cores.length - 1;
  syncCore();
  state.selection = { type: "core", index: state.coreIndex };
  if (state.plate) rebuildLayout();
  emit();
}

export function buildingOfCore(core) {
  if (!core || core.buildingId == null) return null;
  return state.buildings.find((b) => b.id === core.buildingId) || null;
}

export function coreLabel(core, index) {
  if (!core) return `코어 ${index + 1}`;
  if (core.kind === "stair") {
    const stairIndex = state.cores.filter((c, i) => i <= index && c.kind === "stair").length;
    return `계단 ${stairIndex}`;
  }
  const building = buildingOfCore(core);
  if (building) return `${building.name} 코어`;
  return `코어 ${index + 1}`;
}

export function updateCoreArea(area) {
  const core = state.cores[state.coreIndex];
  if (!core || !Number.isFinite(area) || area <= 0) return;
  const current = core.w * core.d;
  if (current <= 0) return;
  const scale = Math.sqrt(area / current);
  updateCore({ w: core.w * scale, d: core.d * scale });
}

export function placeOpening(kind, edge, t) {
  if (state.entranceMode === "integrated") return;
  const opening = clampOpening({
    id: state.nextId++,
    kind,
    edge,
    t,
    width: state.entranceWidth,
  }, state.plate);
  state.openings.push(opening);
  state.selection = { type: "opening", id: opening.id };
  rebuildLayout();
  emit();
}

export function moveOpening(id, edge, t) {
  const index = state.openings.findIndex((item) => item.id === id);
  if (index < 0) return;
  const current = state.openings[index];
  if (current.linkedRamp) return;
  state.openings[index] = clampOpening({ ...current, edge, t }, state.plate);
  state.selection = { type: "opening", id };
  rebuildLayout();
  emit();
}

// (2026-11-30) 기둥·코어 고정 모드: 직선 램프는 변을 따라 기둥 칸(차로가 들어가는 틈) 가운데로 맞춤 — 램프 입구가 차로 줄에 바로 이어지게
function snapRampT(edge, t) {
  try {
    if (state.gridOnly === false || !state.plate) return t;
    const form = state.rampForm || "auto";
    if (!["auto", "straight"].includes(form)) return t;
    const g = coreGridLines(state.plate);
    const lines = edge === "s" || edge === "n" ? g.gx : g.gy;
    const col = Math.max(state.plate.columnWidth || 0.5, state.plate.columnDepth || 0.5);
    let best = t; let bd = Infinity;
    for (let i = 0; i + 1 < lines.length; i += 1) {
      if (lines[i + 1] - lines[i] < 6 + col + 0.1) continue;
      const c = (lines[i] + lines[i + 1]) / 2;
      if (Math.abs(c - t) < bd) { bd = Math.abs(c - t); best = c; }
    }
    // 대지 끝에 딱 붙이는 자리(모서리 램프)도 후보 — 벽 칸이 좁아 칸 가운데 후보만 있으면 끝에 못 붙었음
    const along = edge === "s" || edge === "n" ? state.plate.width : state.plate.depth;
    const half = (Number(state.rampWidth) || 6) / 2;
    [half, along - half].forEach((c) => {
      if (Math.abs(c - t) <= bd + 0.01 || Math.abs(c - t) < half + 1) { if (Math.abs(c - t) < bd || Math.abs(c - t) < half + 1) { bd = Math.abs(c - t); best = c; } }
    });
    return Math.round(best * 100) / 100;
  } catch (e) { return t; }
}

export function placeRamp(edge, t) {
  t = snapRampT(edge, t);
  const length = defaultRampLength(state.plate, edge);
  state.rampLength = length;
  const ramp = clampOpening({
    id: state.nextId++,
    edge,
    t,
    width: state.rampWidth,
    length,
    placement: state.rampPlacement,
  }, state.plate);
  ramp.placement = state.rampPlacement;
  fitExternalRampForm(ramp);
  state.ramps.push(ensureModules(ramp, state.plate));
  if (state.entranceMode === "integrated") syncIntegrated(state.ramps[state.ramps.length - 1]);
  state.selection = { type: "ramp", id: ramp.id };
  rebuildLayout();
  emit();
}

export function moveRamp(id, edge, t) {
  t = snapRampT(edge, t);
  pinLowerRampOverrides();
  const index = state.ramps.findIndex((item) => item.id === id);
  if (index < 0) return;
  // 사슬 램프(이미 모듈 편집됨)는 예전 edge 끌기가 아니라 시작점 평행 이동으로 바꾼다(프롬프트 4).
  const cur = state.ramps[index];
  if (cur.modules && cur.legacy && !isLegacyEquivalent(cur, state.plate)) {
    // 변 끌기는 아직 legacy 동기화만: edge/t를 바꾼 뒤 다시 migrate
    const base = { ...cur.legacy, edge, t, width: cur.width, length: cur.length, placement: state.rampPlacement };
    state.ramps[index] = ensureModules(base, state.plate);
  } else {
    const next = clampOpening({
      ...(cur.legacy || {}),
      ...cur,
      edge,
      t,
      // 사슬로 바뀐 램프는 길이·형태가 legacy에만 있음 → 살려야 '자동'(직선/90°)이 다시 고름
      length: Math.max(Number(cur.length ?? cur.legacy?.length) || 0, defaultRampLength(state.plate, edge)),
      form: cur.form ?? cur.legacy?.form ?? state.rampForm ?? "auto",
      placement: state.rampPlacement,
    }, state.plate);
    next.placement = state.rampPlacement;
    fitExternalRampForm(next);
    // edge/t가 바뀌면 사슬을 legacy에서 다시 만든다(외부 «직선+90°»로 방금 짠 사슬은 그대로)
    if (next.modules && !(next.autoForm && next.modules.length)) {
      delete next.modules;
      delete next.x;
      delete next.y;
      delete next.heading;
    }
    delete next.legacy;
    // 내부 직선+90°(자동 포함)가 이 자리에서 안 들어가면 가까운 옆벽 쪽으로 당겨 들어가는 자리를 찾음
    if (next.placement !== "external") {
      try {
        if (rampShape(next, state.plate).ok === false) {
          const along = edge === "n" || edge === "s" ? state.plate.width : state.plate.depth;
          const half = Math.max(6.5, next.width || 6) / 2;
          const cands = [half, along - half].sort((a, b) => Math.abs(a - t) - Math.abs(b - t));
          for (const c of cands) if (rampShape({ ...next, t: c }, state.plate).ok !== false) { next.t = c; break; }
        }
      } catch (e) { /* 그대로 */ }
    }
    state.ramps[index] = ensureModules(next, state.plate);
  }
  if (state.entranceMode === "integrated") syncIntegrated(state.ramps[index]);
  state.selection = { type: "ramp", id };
  rebuildLayout();
  emit();
}

/**
 * 출입 램프를 바꾸기 전에 현재 층간 위치를 고정한다.
 * (덮어쓰기가 없으면 파생 위치를 스냅샷 → 이후 출입 변경에 끌려가지 않음)
 */
export function pinLowerRampOverrides() {
  if (!state.plate || !(state.ramps && state.ramps.length)) return;
  const mode = "same";
  // 같은 자리: 층간은 출입을 따라감(고정하지 않음)
  if (mode === "same") return;
  const form = state.lowerRampForm || "auto";
  const plate = {
    ...state.plate,
    lowerRampForm: form,
    lowerRampMode: mode,
    lowerRampOverrides: state.lowerRampOverrides || {},
  };
  const next = { ...(state.lowerRampOverrides || {}) };
  for (const g of state.ramps) {
    if (next[g.id] || next[String(g.id)]) continue;
    const low = lowerFloorRamp(g, plate, mode, form, null);
    if (!low) continue;
    next[g.id] = {
      edge: low.edge,
      t: low.t,
      placement: low.placement || "internal",
    };
  }
  state.lowerRampOverrides = next;
}

/** 층간 램프(B2↓) 위치 덮어쓰기 — 출입과 독립 조정. */
export function moveLowerRamp(groundId, edge, t, { live = false, uDir = null } = {}) {
  if (!state.plate) return;
  const along = edge === "n" || edge === "s" ? state.plate.width : state.plate.depth;
  const nextT = Math.max(3, Math.min(along - 3, Number(t) || along / 2));
  state.lowerRampOverrides = {
    ...(state.lowerRampOverrides || {}),
    [groundId]: {
      ...(state.lowerRampOverrides?.[groundId] || {}),
      edge,
      t: round1(nextT),
      ...(uDir === 1 || uDir === -1 ? { uDir } : {}),
    },
  };
  state.selection = { type: "lowerRamp", id: groundId };
  syncPlateMeta();
  if (live) emit();
  else {
    rebuildLayout();
    emit();
  }
}

/** 사슬 시작점 평행 이동(0.5m 맞춤). live면 배치 엔진은 돌리지 않고 화면만 갱신.
 *  건축선~이격 사이(대지 여유)까지 허용. 외곽 회전이 밖으로 나가면 외부형으로 맞춘다.
 */
export function moveRampFree(id, x, y, { live = false } = {}) {
  if (!live) pinLowerRampOverrides();
  else if (!(state.lowerRampOverrides && Object.keys(state.lowerRampOverrides).length)) {
    pinLowerRampOverrides();
  }
  const index = state.ramps.findIndex((item) => item.id === id);
  if (index < 0 || !state.plate) return;
  let cur = ensureModules(state.ramps[index], state.plate);
  // 외부 회전형(옛 형태, 모듈 없음): 도로 변을 따라 위치만 옮김
  if (!Array.isArray(cur.modules) || !cur.modules.length) {
    const edge = cur.edge || state.roadEdge || "s";
    moveRamp(id, edge, edge === "s" || edge === "n" ? x : y);
    return;
  }
  const m = siteMarginsOf(state.plate);
  const W = state.plate.width;
  const D = state.plate.depth;
  const nx = Math.max(-m.w, Math.min(W + m.e, x));
  const ny = Math.max(-m.s, Math.min(D + m.n, y));
  cur = chainMoveRamp(cur, nx, ny);
  // 외곽 회전·시작점이 건축선 밖이면 외부형으로 — 이격 띠에 램프가 남게
  const form = cur.form || state.rampForm || "auto";
  const outsidePlate = nx < -0.05 || ny < -0.05 || nx > W + 0.05 || ny > D + 0.05;
  if (outsidePlate || form === "spiral") {
    if (outsidePlate) {
      cur = { ...cur, placement: "external" };
      state.rampPlacement = "external";
    }
  }
  const legal = Number(state.plate.legalStalls) || Number(state.demand?.required) || 0;
  const { ramp: synced } = applyPlateMeta(cur, state.plate, { legalStalls: legal });
  state.ramps[index] = synced;
  if (state.entranceMode === "integrated") syncIntegrated(synced);
  state.selection = { type: "ramp", id, module: state.selection?.module };
  if (live) emit();
  else {
    rebuildLayout();
    emit();
  }
}

/** (r533) 사슬 램프 시작점을 0.5m 눈금 없이 그대로 옮김(결과 화면 미세 이동용). live면 그리기만 */
export function setRampStartExact(id, x, y, { live = true } = {}) {
  const idx = state.ramps.findIndex((r) => r.id === id);
  if (idx < 0 || !state.plate) return;
  const cur = ensureModules(state.ramps[idx], state.plate);
  if (!Array.isArray(cur.modules) || !cur.modules.length) return;
  const legal = Number(state.plate.legalStalls) || Number(state.demand?.required) || 0;
  const { ramp: synced } = applyPlateMeta({ ...cur, x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 }, state.plate, { legalStalls: legal });
  state.ramps[idx] = synced;
  if (state.entranceMode === "integrated") syncIntegrated(synced);
  if (live) emit();
}

/**
 * (r533) 결과 «평면 편집»에서 램프를 조금 옮기기 — 칸·기둥 배치가 그대로일 때만 받아들임(차로·접근 차로만 새 램프 자리에 맞춰짐).
 * orig: 끌기 전 램프(되돌리기용). 반환 { ok, reason }
 */
export function shiftRampKeepLayout(id, x, y, orig) {
  const idx = state.ramps.findIndex((r) => r.id === id);
  if (idx < 0 || !state.plate) return { ok: false, reason: "램프를 찾지 못했어요." };
  const revert = (reason) => { state.ramps[idx] = orig; emit(); return { ok: false, reason }; };
  setRampStartExact(id, x, y, { live: false });
  const cur = state.variants?.[state.variantIndex] || null;
  let vs = [];
  try {
    vs = fixedGridVariants({
      plate: { ...state.plate, gridOnly: true }, cores: state.cores, openings: alignedOpenings(), ramps: state.ramps, rampPlacement: state.rampPlacement,
      entranceMode: state.entranceMode, circulation: state.circulation, lockRamp: true, lockCores: true,
    }) || [];
  } catch (e) { vs = []; }
  const pick = (cur && vs.find((v) => v.name === cur.name)) || vs.find((v) => v.axis === state.axis) || null;
  if (!pick || !pick.metrics || !pick.metrics.valid) return revert("거기로 옮기면 차로가 끊겨요.");
  const key = (st) => `${st.x.toFixed(2)},${st.y.toFixed(2)},${st.w.toFixed(2)},${st.d.toFixed(2)}`;
  const was = new Set((state.allStalls || state.stalls || []).map(key));
  const now = (pick.stalls || []).map(key);
  const sameStalls = now.length === was.size && now.every((k) => was.has(k));
  const colsWas = cur && cur.columns ? cur.columns.length : (state.columns || []).length;
  if (!sameStalls || (pick.columns || []).length !== colsWas) return revert("거기로 옮기면 칸 배치가 바뀌어요. 배치가 그대로인 범위까지만 옮길 수 있어요.");
  const keepRemoved = state.removedStalls;
  adopt(pick, true);
  state.removedStalls = keepRemoved;
  if (cur) state.variants[state.variantIndex] = { ...pick, recommended: cur.recommended, ramps: state.ramps.map((r) => ({ ...r })) };
  emit();
  return { ok: true };
}

export function rotateSelectedRamp(quarter = 1) {
  const selected = selectedRamp();
  if (!selected || !state.plate) return;
  const index = state.ramps.findIndex((item) => item.id === selected.id);
  let cur = ensureModules(selected, state.plate);
  if (!Array.isArray(cur.modules) || !cur.modules.length) return;   // 외부 회전형은 돌리기 없음
  cur = chainRotateRamp(cur, quarter);
  const legal = Number(state.plate.legalStalls) || 0;
  const { ramp: synced } = applyPlateMeta(cur, state.plate, { legalStalls: legal });
  state.ramps[index] = synced;
  if (state.entranceMode === "integrated") syncIntegrated(synced);
  rebuildLayout();
  emit();
}

export function editRampModules(action, payload = {}) {
  const selected = selectedRamp();
  if (!selected || !state.plate) return;
  const index = state.ramps.findIndex((item) => item.id === selected.id);
  let cur = ensureModules(selected, state.plate);
  if (!Array.isArray(cur.modules) || !cur.modules.length) return;   // 외부 회전형은 모듈 편집 없음
  const after = state.selection?.module != null ? state.selection.module : null;
  if (action === "addStraight") cur = chainAddModule(cur, "straight", null, after);
  else if (action === "addTurnL") cur = chainAddModule(cur, "turn", "L", after);
  else if (action === "addTurnR") cur = chainAddModule(cur, "turn", "R", after);
  else if (action === "remove") {
    const mi = after != null ? after : (cur.modules.length - 1);
    cur = chainRemoveModule(cur, mi);
    if (state.selection) state.selection = { ...state.selection, module: null };
  } else if (action === "setLength" && after != null) {
    cur = chainSetLength(cur, after, payload.length);
  } else if (action === "autoFit") {
    const legal = Number(state.plate.legalStalls) || Number(state.demand?.required) || 0;
    const fit = chainAutoFit(cur, { floorHeight: state.floorHeight || state.plate.floorHeight || 3.2, legalStalls: legal });
    cur = fit.ramp;
  } else if (action === "setWidth") {
    cur = { ...cur, width: Number(payload.width) || cur.width };
  } else if (action === "setRadius") {
    cur = {
      ...cur,
      innerRadius: Number(payload.radius) || cur.innerRadius || 6,
      modules: (cur.modules || []).map((m) => (m.type === "turn" ? { ...m, radius: Number(payload.radius) || m.radius } : m)),
    };
  } else if (action === "setLevels") {
    cur = { ...cur, levels: Math.max(1, Number(payload.levels) || 1) };
  } else if (action === "setMode") {
    cur = { ...cur, mode: payload.mode === "spiral" ? "spiral" : "repeat" };
  } else return;
  const legal = Number(state.plate.legalStalls) || Number(state.demand?.required) || 0;
  const { ramp: synced } = applyPlateMeta(cur, state.plate, { legalStalls: legal });
  state.ramps[index] = synced;
  if (state.entranceMode === "integrated") syncIntegrated(synced);
  rebuildLayout();
  emit();
}

export function rampModuleInfo(ramp = selectedRamp()) {
  if (!ramp || !state.plate) return null;
  const cur = ensureModules(ramp, state.plate);
  if (!Array.isArray(cur.modules) || !cur.modules.length) return null;   // 외부 회전형(옛 형태): 모듈 정보 없음
  const legal = Number(state.plate.legalStalls) || Number(state.demand?.required) || 0;
  const opts = { floorHeight: state.floorHeight || state.plate.floorHeight || 3.2, legalStalls: legal };
  const plan = slopePlan(cur, opts);
  const site = analyzeOnPlate(cur, state.plate, { ...opts, blocks: state.plate.blockRects || [] });
  const chain = buildChain(cur);
  return { ramp: cur, plan, site, chain, legacyEq: isLegacyEquivalent(cur, state.plate) };
}

/** (2026-11-29) 외부 U자·180° 램프: 들어가는 다리·나오는 다리 입구 위치(변 따라 t). 없으면 null. */
function outerMouthT(ramp, kind) {
  if (!ramp || !state.plate) return null;
  const form = ramp.form || state.rampForm;
  if ((ramp.placement || state.rampPlacement) !== "external" || !["outer9090", "outer180"].includes(form)) return null;
  if (Array.isArray(ramp.modules) && ramp.modules.length) return null;
  let sh = null;
  try { sh = rampShape({ ...ramp, form, level: "ground" }, { ...state.plate, rampForm: form }); } catch (e) { return null; }
  // (2026-11-29 사용자 요청) 출입구 표시는 지상 쪽 다리(경로 시작, h=0)에만 — 지하1층 쪽 다리에는 두지 않음
  const want = "in";
  const m = (sh && sh.mouths || []).find((mm) => mm.role === want && mm.lip);
  if (!m) return null;
  const ns = ramp.edge === "s" || ramp.edge === "n";
  return Math.round((ns ? m.lip.x + m.lip.w / 2 : m.lip.y + m.lip.d / 2) * 1000) / 1000;
}

/** (2026-11-29) 외부 U자·180° 램프가 붙은 벽 길이 밖으로 삐져나가지 않게 t를 당긴다. */
function clampOuterRamps() {
  if (!state.plate) return;
  state.ramps.forEach((ramp, i) => {
    const form = ramp.form || state.rampForm;
    if ((ramp.placement || state.rampPlacement) !== "external" || !["outer9090", "outer180"].includes(form)) return;
    if (Array.isArray(ramp.modules) && ramp.modules.length) return;
    let sh = null;
    try { sh = rampShape({ ...ramp, form, level: "ground" }, { ...state.plate, rampForm: form }); } catch (e) { return; }
    const pcs = (sh && sh.pieces && sh.pieces.length ? sh.pieces : [sh && sh.footprint]).filter(Boolean);
    if (!pcs.length) return;
    const ns = ramp.edge === "s" || ramp.edge === "n";
    const lo = Math.min(...pcs.map((p) => (ns ? p.x : p.y)));
    const hi = Math.max(...pcs.map((p) => (ns ? p.x + p.w : p.y + p.d)));
    const along = ns ? state.plate.width : state.plate.depth;
    let shift = 0;
    if (hi - lo <= along) { if (lo < 0) shift = -lo; else if (hi > along) shift = along - hi; }
    else shift = along / 2 - (lo + hi) / 2;   // 벽보다 넓으면 가운데에
    // t는 엔진이 안에서 한 번 더 제한하므로, 실제로 그려진 램프의 가운데를 기준으로 옮긴다
    if (Math.abs(shift) > 0.01) state.ramps[i] = { ...ramp, t: Math.round(((lo + hi) / 2 + shift) * 1000) / 1000 };
  });
}

/** 램프에 붙은 출입구를 실제 입구 다리에 맞춰 둔다(state.openings를 고쳐서 돌려줌). */
function alignedOpenings() {
  clampOuterRamps();
  state.openings.forEach((op, i) => {
    if (!op.linkedRamp) return;
    const ramp = state.ramps.find((r) => r.id === op.linkedRamp);
    const t = outerMouthT(ramp, op.kind);
    if (t != null && Math.abs((op.t ?? 0) - t) > 0.01) state.openings[i] = { ...op, edge: ramp.edge, t };
  });
  return state.openings;
}

function syncIntegrated(ramp) {
  const width = ramp.width;
  const existing = state.openings.filter((opening) => opening.linkedRamp === ramp.id);
  if (existing.length >= 2) {
    existing.forEach((opening) => {
      opening.edge = ramp.edge;
      opening.t = outerMouthT(ramp, opening.kind) ?? ramp.t;
      opening.width = width;
    });
    return;
  }
  state.openings = state.openings.filter((opening) => !opening.linkedRamp);
  state.openings.push(
    clampOpening({ id: state.nextId++, kind: "in", edge: ramp.edge, t: outerMouthT(ramp, "in") ?? ramp.t, width, linkedRamp: ramp.id }, state.plate),
    clampOpening({ id: state.nextId++, kind: "out", edge: ramp.edge, t: outerMouthT(ramp, "out") ?? ramp.t, width, linkedRamp: ramp.id }, state.plate),
  );
}

export function updateEntranceWidth(width) {
  state.entranceWidth = width;
  const selected = selectedOpening();
  if (selected && !selected.linkedRamp) {
    const index = state.openings.findIndex((item) => item.id === selected.id);
    state.openings[index] = clampOpening({ ...selected, width }, state.plate);
    rebuildLayout();
  }
  if (state.entranceMode === "integrated" && state.ramps[0]) {
    updateRampSize({ width });
    return;
  }
  emit();
}

export function updateRampSize(partial) {
  if (partial.width != null) state.rampWidth = partial.width;
  if (partial.length != null) state.rampLength = partial.length;
  const selected = selectedRamp() || state.ramps[0];
  if (selected) {
    const index = state.ramps.findIndex((item) => item.id === selected.id);
    const merged = clampOpening({ ...selected, ...partial, placement: state.rampPlacement }, state.plate);
    merged.placement = state.rampPlacement;
    if (partial.length != null || partial.width != null) {
      // 길이·폭 변경 시 legacy 기준으로 사슬을 다시 맞춘다
      const base = { ...(merged.legacy || merged), ...partial, edge: merged.edge, t: merged.t, placement: merged.placement };
      delete base.modules;
      state.ramps[index] = ensureModules(base, state.plate);
    } else {
      state.ramps[index] = ensureModules(merged, state.plate);
    }
    state.rampLength = state.ramps[index].length || state.ramps[index].modules?.[0]?.length || state.rampLength;
    if (state.entranceMode === "integrated") syncIntegrated(state.ramps[index]);
    rebuildLayout();
  }
  emit();
}

export function selectItem(selection) {
  state.selection = selection;
  if (selection?.type === "core" && Number.isInteger(selection.index)) {
    state.coreIndex = selection.index;
    syncCore();
  }
  emit();
}

export function removeSelection() {
  if (!state.selection) return;
  if (state.selection.type === "opening") {
    const opening = state.openings.find((item) => item.id === state.selection.id);
    if (opening?.linkedRamp) return;
    state.openings = state.openings.filter((item) => item.id !== state.selection.id);
  }
  if (state.selection.type === "ramp") {
    const id = state.selection.id;
    state.ramps = state.ramps.filter((item) => item.id !== id);
    state.openings = state.openings.filter((item) => item.linkedRamp !== id);
  }
  if (state.selection.type === "core") {
    const core = state.cores[state.coreIndex];
    if (core && core.kind === "stair") {
      state.cores.splice(state.coreIndex, 1);
      state.coreIndex = 0;
      syncCore();
    } else {
      const buildingCores = state.cores.filter((c) => (c.kind || "building") !== "stair");
      if (buildingCores.length > 1) {
        if (core && core.buildingId != null) {
          state.buildings = state.buildings.filter((b) => b.id !== core.buildingId);
        }
        state.cores.splice(state.coreIndex, 1);
        state.coreIndex = 0;
        syncCore();
      }
    }
  }
  state.selection = null;
  rebuildLayout();
  emit();
}

export function placeSplitExample() {
  if (!state.plate) return;
  state.entranceMode = "separate";
  state.openings = [];
  const width = state.plate.width;
  state.openings.push(
    clampOpening({ id: state.nextId++, kind: "in", edge: "s", t: width * 0.32, width: state.entranceWidth }, state.plate),
    clampOpening({ id: state.nextId++, kind: "out", edge: "s", t: width * 0.68, width: state.entranceWidth }, state.plate),
  );
  state.selection = null;
  rebuildLayout();
  emit();
}

export function placeOverlapExample() {
  if (!state.plate || !state.ramps.length) return;
  state.entranceMode = "integrated";
  syncIntegrated(state.ramps[0]);
  state.selection = null;
  rebuildLayout();
  emit();
}

export function setTool(tool) {
  state.tool = tool;
  emit();
}

export function selectedOpening() {
  if (!state.selection || state.selection.type !== "opening") return null;
  return state.openings.find((item) => item.id === state.selection.id) || null;
}

export function selectedRamp() {
  if (!state.selection || state.selection.type !== "ramp") return null;
  return state.ramps.find((item) => item.id === state.selection.id) || null;
}

function accessLabel() {
  const ins = state.openings.filter((item) => item.kind === "in");
  const outs = state.openings.filter((item) => item.kind === "out");
  if (!ins.length && !outs.length) return "미지정";
  if (state.entranceMode === "integrated") return "램프 일체";
  if (!ins.length || !outs.length) return "겸용";
  const overlapped = ins.some((entry) => outs.some((exit) => intervalsOverlap(entry, exit)));
  return overlapped ? "겹침" : "분리";
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

/** (r536) 손으로 칸을 넣거나 옮길 때 피해야 할 것들(skip = 옮기는 그 칸은 빼고) */
function manualBlocks(skip) {
  const P = state.plate;
  const clr = P && P.minClear != null ? Number(P.minClear) : 0.05;
  const skipSet = new Set(Array.isArray(skip) ? skip : [skip]);
  const blocks = (state.allStalls || state.stalls || []).filter((st) => !skipSet.has(st))
    .concat((state.aisles || []).filter((a) => a && a.w > 0 && a.d > 0))
    .concat((state.columns || []).map((c) => ({ x: c.x - clr, y: c.y - clr, w: c.w + 2 * clr, d: c.d + 2 * clr })))
    .concat(state.cores || []);
  // (r564) 출입구→램프 1층 통로(passage)는 칸을 막지 않음 — 지하층에선 1층 통로 밑 빈 땅
  try { (rampKeepOut(state.ramps, P) || []).forEach((b) => { if (!b.passage) blocks.push(b); }); } catch (e) { /* 없음 */ }
  try {
    const mode = state.lowerRampMode || P.lowerRampMode || "alternate";
    [0, 1].forEach((lv) => rampsForLevel(state.ramps, P, lv, mode, state.lowerRampOverrides).forEach((r) => {
      // (r565) 곡선·꺾인 모듈 램프는 바깥 상자(곡선 안쪽·옆 빈 땅까지 덮음) 말고 실제 램프 조각만 막음
      if (Array.isArray(r.modules) && r.modules.length) {
        const rects = moduleRectsL(r);
        if (rects.length) { rects.forEach((q) => blocks.push(q)); return; }
      }
      let f = null; try { f = rampFootprintL(r, P); } catch (e) { f = null; }
      if (f) blocks.push(f);
    }));
  } catch (e) { /* 없음 */ }
  return blocks;
}

/** (r536) 칸 자리 검사: 평면 안·아무것도 안 겹침·칸 앞(긴 변 쪽이 아니라 짧은 변 쪽)이 차로에 닿음 → { ok, face } */
export function stallSpotCheck(rect, skip = null) {
  const P = state.plate;
  if (!P || !rect) return { ok: false };
  if (rect.x < -0.01 || rect.y < -0.01 || rect.x + rect.w > P.width + 0.01 || rect.y + rect.d > P.depth + 0.01) return { ok: false, why: "평면 밖" };
  const ov = (a, b) => a.x < b.x + b.w - 0.02 && b.x < a.x + a.w - 0.02 && a.y < b.y + b.d - 0.02 && b.y < a.y + a.d - 0.02;
  if (manualBlocks(skip).some((b) => b && ov(rect, b))) return { ok: false, why: "겹침" };
  const aisles = (state.aisles || []).filter((a) => a && a.w > 0 && a.d > 0);
  const long = rect.d >= rect.w;   // 세로로 긴 칸이면 앞은 위(n) 또는 아래(s)
  const fronts = long
    ? [["s", { x: rect.x, y: rect.y - 0.4, w: rect.w, d: 0.4 }], ["n", { x: rect.x, y: rect.y + rect.d, w: rect.w, d: 0.4 }]]
    : [["w", { x: rect.x - 0.4, y: rect.y, w: 0.4, d: rect.d }], ["e", { x: rect.x + rect.w, y: rect.y, w: 0.4, d: rect.d }]];
  const area = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y));
  let best = null;
  fronts.forEach(([face, f]) => {
    const cov = aisles.reduce((t, a) => t + area(f, a), 0) / (f.w * f.d);
    if (cov >= 0.7 && (!best || cov > best.cov)) best = { face, cov };
  });
  if (!best) return { ok: false, why: "앞이 차로에 안 닿음" };
  return { ok: true, face: best.face };
}

/**
 * (r538) 여러 칸 한꺼번에 옮기기: list(칸 객체들)를 (dx, dy)만큼. 모두 자리가 맞을 때만 옮김.
 * 서로는 장애물로 안 봄(같이 움직이니까).
 */
export function moveStallsBy(list, dx, dy) {
  const all = state.allStalls || state.stalls || [];
  const group = (list || []).filter((st) => all.includes(st));
  if (!group.length) return { ok: false, why: "고른 칸이 없음" };
  const r3 = (v) => Math.round(v * 1000) / 1000;
  const moved = [];
  for (const st of group) {
    const rect = { x: r3(st.x + dx), y: r3(st.y + dy), w: st.w, d: st.d };
    const chk = stallSpotCheck(rect, group);
    if (!chk.ok) return { ok: false, why: chk.why };
    moved.push({ ...st, ...rect, aisle: chk.face, manual: true, phase: "manual" });
  }
  // 옮긴 칸끼리도 겹치면 안 됨(이동량이 같아서 원래 안 겹쳤으면 안 겹침)
  const gset = new Set(group);
  const hid = group.filter((st) => !st.manual).map((st) => stallKey(st));
  state.hiddenStalls = (state.hiddenStalls || []).concat(hid);
  state.addedStalls = (state.addedStalls || []).filter((m) => !group.some((st) => st.manual && Math.abs(m.x - st.x) < 0.01 && Math.abs(m.y - st.y) < 0.01)).concat(moved);
  state.allStalls = all.filter((q) => !gset.has(q)).concat(moved);
  const rm = new Set(state.removedStalls || []);
  state.stalls = state.allStalls.filter((q) => !rm.has(stallKey(q)));
  restoreLostColumns();
  emit();
  return { ok: true, moved };
}

/**
 * (r538) 빠진 고정 기둥 자리(주의의 빨간 점)가 비면(칸·차로·코어·램프와 안 겹치면) 기둥을 다시 세우고 점을 지움.
 */
export function restoreLostColumns() {
  const P = state.plate;
  if (!P || !(state.issues || []).some((it) => it && it.marks && it.marks.length)) return 0;
  const cw = Number(P.columnWidth) || 0.5; const cd = Number(P.columnDepth) || cw;
  const clr = P.minClear != null ? Number(P.minClear) : 0.05;
  const ov = (a, b) => a.x < b.x + b.w - 1e-4 && b.x < a.x + a.w - 1e-4 && a.y < b.y + b.d - 1e-4 && b.y < a.y + a.d - 1e-4;
  // 칸과는 맞닿아도 됨(엔진도 기둥을 칸 끝에 바로 붙여 둠) — 겹치지만 않으면
  void clr;
  // (r550) 기둥 격자가 우선: 칸은 막는 것으로 안 봄(기둥을 세우고 겹친 칸을 뺌). 차로·코어·램프만 막음
  const blocks = ((state.aisles || []).filter(Boolean)).concat(state.cores || []);
  try { (rampKeepOut(state.ramps, P) || []).forEach((b) => blocks.push(b)); } catch (e) { /* 없음 */ }
  const dropStalls = [];
  let added = 0;
  state.issues = (state.issues || []).map((it) => {
    if (!it || !it.marks || !it.marks.length) return it;
    const left = [];
    it.marks.forEach((m) => {
      const col = { x: Math.round((m.x - cw / 2) * 1000) / 1000, y: Math.round((m.y - cd / 2) * 1000) / 1000, w: cw, d: cd, phase: "column", restored: true };
      const exists = (state.columns || []).some((c) => Math.abs(c.x + c.w / 2 - m.x) < 0.05 && Math.abs(c.y + c.d / 2 - m.y) < 0.05);
      if (exists || !blocks.some((b) => b && ov(col, b))) {
        if (!exists) {
          state.columns = (state.columns || []).concat([col]); added += 1;
          (state.allStalls || state.stalls || []).forEach((q) => { if (ov(col, q) && !dropStalls.includes(q)) dropStalls.push(q); });
        }
      } else left.push(m);
    });
    if (!left.length) return null;
    return { ...it, marks: left, label: it.label.replace(/고정 기둥 \d+개/, `고정 기둥 ${left.length}개`) };
  }).filter(Boolean);
  if (dropStalls.length) {
    const man = dropStalls.filter((q) => q.manual);
    state.addedStalls = (state.addedStalls || []).filter((m) => !man.some((q) => Math.abs(m.x - q.x) < 0.01 && Math.abs(m.y - q.y) < 0.01));
    state.hiddenStalls = (state.hiddenStalls || []).concat(dropStalls.filter((q) => !q.manual).map((q) => stallKey(q)));
    const ds = new Set(dropStalls);
    state.allStalls = (state.allStalls || state.stalls || []).filter((q) => !ds.has(q));
    const rm = new Set(state.removedStalls || []);
    state.stalls = state.allStalls.filter((q) => !rm.has(stallKey(q)));
  }
  return added;
}

/** (r536) 칸 옮기기: pt에 있는 칸을 (nx, ny)로. 자리가 맞으면 옮기고 true */
export function moveStallTo(pt, nx, ny) {
  const all = state.allStalls || state.stalls || [];
  const inside = (st) => pt.x >= st.x && pt.x <= st.x + st.w && pt.y >= st.y && pt.y <= st.y + st.d;
  const st = all.find(inside);
  if (!st) return { ok: false, why: "칸이 없음" };
  const r3 = (v) => Math.round(v * 1000) / 1000;
  const rect = { x: r3(nx), y: r3(ny), w: st.w, d: st.d };
  const chk = stallSpotCheck(rect, st);
  if (!chk.ok) return chk;
  const moved = { ...st, ...rect, aisle: { s: "s", n: "n", w: "w", e: "e" }[chk.face] && ({ s: "s", n: "n", w: "w", e: "e" })[chk.face], manual: true, phase: "manual" };
  // 칸의 aisle 값 = 칸에서 본 차로 쪽(엔진 표기와 같게: 앞이 아래면 "s")
  moved.aisle = chk.face;
  if (st.manual) state.addedStalls = (state.addedStalls || []).filter((m) => m !== st && !(Math.abs(m.x - st.x) < 0.01 && Math.abs(m.y - st.y) < 0.01));
  else state.hiddenStalls = (state.hiddenStalls || []).concat([stallKey(st)]);
  state.addedStalls = (state.addedStalls || []).concat([moved]);
  state.allStalls = all.filter((q) => q !== st).concat([moved]);
  const rm = new Set(state.removedStalls || []);
  state.stalls = state.allStalls.filter((q) => !rm.has(stallKey(q)));
  restoreLostColumns();
  emit();
  return { ok: true };
}

/**
 * (r534) 결과 평면: 끌어서 그린 사각형 안에 칸 넣기. 차로 긴 변 옆 5m 띠에서, 사각형 안에 중심이 오는 자리만
 * (칸·차로·기둥(+이격)·코어·램프와 안 겹치게, 칸 앞이 그 차로에 닿게). 넣은 칸 수를 돌려줌.
 */
export function addStallsInRect(rect) {
  const P = state.plate;
  if (!P || !rect || rect.w < 0.5 || rect.d < 0.5) return 0;
  const SW = 2.5; const SD = stallDepthNow();   // (r568) 엔진과 같은 깊이(확장형 대상이면 5.2)
  const ov = (a, b) => a.x < b.x + b.w - 0.02 && b.x < a.x + a.w - 0.02 && a.y < b.y + b.d - 0.02 && b.y < a.y + a.d - 0.02;
  const aisles = (state.aisles || []).filter((a) => a && a.w > 0 && a.d > 0);
  const blocks = manualBlocks(null);
  const inRect = (st) => { const cx = st.x + st.w / 2; const cy = st.y + st.d / 2; return cx >= rect.x && cx <= rect.x + rect.w && cy >= rect.y && cy <= rect.y + rect.d; };
  const out = [];
  aisles.forEach((a) => {
    const alongX = a.w >= a.d;
    (alongX ? ["s", "n"] : ["w", "e"]).forEach((side) => {
      const strip = side === "s" ? { x: a.x, y: a.y - SD, w: a.w, d: SD } : side === "n" ? { x: a.x, y: a.y + a.d, w: a.w, d: SD }
        : side === "w" ? { x: a.x - SD, y: a.y, w: SD, d: a.d } : { x: a.x + a.w, y: a.y, w: SD, d: a.d };
      if (strip.x < -0.01 || strip.y < -0.01 || strip.x + strip.w > P.width + 0.01 || strip.y + strip.d > P.depth + 0.01) return;
      // 띠 중 사각형과 겹치는 구간만
      const lo = Math.max(alongX ? strip.x : strip.y, alongX ? rect.x : rect.y);
      const hi = Math.min(alongX ? strip.x + strip.w : strip.y + strip.d, alongX ? rect.x + rect.w : rect.y + rect.d);
      if (hi - lo < SW - 0.01) return;
      let u = lo;
      while (u + SW <= hi + 1e-6) {
        const st = alongX ? { x: u, y: strip.y, w: SW, d: SD } : { x: strip.x, y: u, w: SD, d: SW };
        const hitB = blocks.concat(out).find((b) => b && ov(st, b));
        if (!hitB && inRect(st)) {
          out.push({ ...st, type: "general", manual: true, phase: "manual", aisle: { s: "n", n: "s", w: "e", e: "w" }[side], along: alongX ? "x" : "y" });
          u += SW;
        } else if (hitB) {
          // 막힌 것 끝까지 건너뜀
          const end = alongX ? hitB.x + hitB.w : hitB.y + hitB.d;
          u = Math.max(u + 0.05, Math.round(end * 100) / 100);
        } else u += 0.1;
      }
    });
  });
  if (!out.length) return 0;
  const r2 = (v) => Math.round(v * 1000) / 1000;
  const add = out.map((st) => ({ ...st, x: r2(st.x), y: r2(st.y) }));
  state.addedStalls = (state.addedStalls || []).concat(add);
  state.allStalls = (state.allStalls || state.stalls || []).concat(add);
  const rm = new Set(state.removedStalls || []);
  state.stalls = state.allStalls.filter((st) => !rm.has(stallKey(st)));
  emit();
  return add.length;
}

/**
 * (r545) 결과 «평면 편집»: 코어 크기를 기둥선에 맞춰 바꿈(다시 배치하지 않음).
 * 새 코어 자리에 걸린 칸은 숨기고, 코어 안쪽에 들어간 기둥은 뺌(코어 벽이 받음). 줄여서 빈 기둥선 교점엔 기둥을 다시 세움.
 * 차로·램프 구역·다른 코어와 겹치면 안 바꾸고 { ok:false, why }.
 */
export function resizeCoreResult(index, rect) {
  const P = state.plate; const c = state.cores[index];
  if (!P || !c || !rect) return { ok: false, why: "코어 없음" };
  const ov = (a, b, e = 0.05) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > e && Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y) > e;
  if ((state.aisles || []).some((a) => a && ov(rect, a))) return { ok: false, why: "차로와 겹쳐요" };
  let keep = [];
  try { keep = rampKeepOut(state.ramps, P) || []; } catch (e) { keep = []; }
  if (keep.some((b) => b && ov(rect, b))) return { ok: false, why: "램프·진입 구역과 겹쳐요" };
  if (state.cores.some((o, j) => j !== index && ov(rect, o))) return { ok: false, why: "다른 코어와 겹쳐요" };
  // (r571) 다각형 평면: 외곽선 밖(잘려 나간 땅)으로는 못 감
  if (Array.isArray(P.polygon) && P.polygon.length >= 3) {
    const pg = P.polygon;
    const pin = (px, py) => { let ins = false; for (let i = 0, j = pg.length - 1; i < pg.length; j = i, i += 1) { const a = pg[i]; const b = pg[j]; if ((a.y > py) !== (b.y > py) && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) ins = !ins; } return ins; };
    const r = rect;
    if (![[r.x + 0.05, r.y + 0.05], [r.x + r.w - 0.05, r.y + 0.05], [r.x + 0.05, r.y + r.d - 0.05], [r.x + r.w - 0.05, r.y + r.d - 0.05]].every(([px, py]) => pin(px, py))) return { ok: false, why: "평면 밖이에요" };
  }
  // (r558) 손으로 고칠 때는 차로와의 거리 제한 없음 — 차로·램프 구역·다른 코어와만 안 겹치면 어디든(자동 추천은 그대로)
  const old = { x: c.x, y: c.y, w: c.w, d: c.d };
  const next = { ...c, x: rect.x, y: rect.y, w: rect.w, d: rect.d, manualSize: true, grid: true };
  if (!c.interiorEdit) delete next.interior;   // 안쪽(계단·승강기)은 새 크기로 다시 그림
  state.cores = state.cores.map((o, j) => (j === index ? clampCore(next, P) : o));
  const nc = state.cores[index];
  // 전에 코어 키울 때 숨긴 칸 중 이제 비는 자리는 되살림
  if ((state.coreHidden || []).length) {
    const blocksR = (state.allStalls || state.stalls || []).concat(state.aisles || [], state.cores || [], state.columns || [], keep);
    const back = []; const stay = [];
    state.coreHidden.forEach((q) => (blocksR.some((b) => b && ov(q, b, 0.02)) ? stay : back).push(q));
    if (back.length) {
      const keys = new Set(back.filter((q) => !q.manual).map((q) => stallKey(q)));
      state.hiddenStalls = (state.hiddenStalls || []).filter((k) => !keys.has(k));
      state.addedStalls = (state.addedStalls || []).concat(back.filter((q) => q.manual));
      state.allStalls = (state.allStalls || state.stalls || []).concat(back);
    }
    state.coreHidden = stay;
  }
  // 걸린 칸 숨기기
  const all = state.allStalls || state.stalls || [];
  const hit = all.filter((q) => ov(q, nc, 0.02));
  if (hit.length) {
    const man = hit.filter((q) => q.manual);
    state.addedStalls = (state.addedStalls || []).filter((m) => !man.some((q) => Math.abs(m.x - q.x) < 0.01 && Math.abs(m.y - q.y) < 0.01));
    state.hiddenStalls = (state.hiddenStalls || []).concat(hit.filter((q) => !q.manual).map((q) => stallKey(q)));
    state.coreHidden = (state.coreHidden || []).concat(hit);
    const hs = new Set(hit);
    state.allStalls = all.filter((q) => !hs.has(q));
    const rm = new Set(state.removedStalls || []);
    state.stalls = state.allStalls.filter((q) => !rm.has(stallKey(q)));
  }
  // 코어 안쪽(변 위 제외) 기둥 빼기
  const inside = (cx, cy, r) => cx > r.x + 0.05 && cx < r.x + r.w - 0.05 && cy > r.y + 0.05 && cy < r.y + r.d - 0.05;
  const cols = state.columns || [];
  let removed = 0;
  state.columns = cols.filter((q) => { const k = inside(q.x + q.w / 2, q.y + q.d / 2, nc); if (k) removed += 1; return !k; });
  // 줄여서 비게 된 자리: 기둥선 교점에 기둥 다시 세우기(칸·차로·코어와 안 겹칠 때)
  let added = 0;
  const grp = (vals) => { const out = []; vals.slice().sort((a, b) => a - b).forEach((v) => { if (!out.length || Math.abs(v - out[out.length - 1]) > 0.03) out.push(v); }); return out; };
  const xs = grp(state.columns.map((q) => q.x + q.w / 2)); const ys = grp(state.columns.map((q) => q.y + q.d / 2));
  const cw = Number(P.columnWidth) || 0.5; const cd = Number(P.columnDepth) || cw;
  const blocks = (state.stalls || []).concat(state.aisles || [], state.cores || [], keep);
  xs.forEach((x) => ys.forEach((y) => {
    if (!inside(x, y, old) || inside(x, y, nc)) return;
    if (state.columns.some((q) => Math.abs(q.x + q.w / 2 - x) < 0.05 && Math.abs(q.y + q.d / 2 - y) < 0.05)) return;
    const col = { x: Math.round((x - cw / 2) * 1000) / 1000, y: Math.round((y - cd / 2) * 1000) / 1000, w: cw, d: cd, phase: "column", restored: true };
    if (blocks.some((b) => b && ov(col, b, 1e-4) && !(b === nc))) return;
    state.columns = state.columns.concat([col]); added += 1;
  }));
  { const rm = new Set(state.removedStalls || []); state.stalls = (state.allStalls || []).filter((q) => !rm.has(stallKey(q))); }
  // (r564) 코어가 떠나서 빈 자리(옛 코어 자리 − 새 코어 자리)에 일반 칸 채우기 — 차로 옆 5m 띠에서 들어가는 만큼
  let filled = 0;
  try {
    const ovA = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y));
    const pts = [];
    for (let x = old.x + 0.6; x <= old.x + old.w; x += 1.25) for (let y = old.y + 0.6; y <= old.y + old.d; y += 1.25) pts.push({ x, y });
    for (let guard = 0; guard < 40; guard += 1) {
      let got = null;
      const B = manualBlocks(null);
      for (const pt of pts) {
        const st = stallSpotNear(pt, B, 3.5);
        if (!st) continue;
        if (ovA(st, nc) > 0.01) continue;
        if (ovA(st, old) < st.w * st.d * 0.5) continue;   // 반 이상이 옛 코어 자리여야(다른 데 칸을 새로 만들지 않게)
        got = st; break;
      }
      if (!got) break;
      const r3 = (v) => Math.round(v * 1000) / 1000;
      const add = { ...got, x: r3(got.x), y: r3(got.y), phase: "coreFill" };
      state.addedStalls = (state.addedStalls || []).concat([add]);
      state.allStalls = (state.allStalls || state.stalls || []).concat([add]);
      filled += 1;
    }
    if (filled) { const rm = new Set(state.removedStalls || []); state.stalls = state.allStalls.filter((q) => !rm.has(stallKey(q))); }
  } catch (e) { /* 채우기 실패해도 코어 변경은 그대로 */ }
  restoreLostColumns();
  emit();
  return { ok: true, hidden: hit.length, removedCols: removed, addedCols: added, filled };
}

/** (r541) 칸 하나 넣기용: 지금 장애물 목록(마우스 따라다니는 미리보기에서 매번 다시 안 만들려고) */
export function stallBlocks() { return manualBlocks(null); }

/**
 * (r541) pt 가까이에 일반 칸(2.5×5) 하나 들어갈 자리 찾기. 차로 긴 변 옆 5m 띠 안에서,
 * 아무것도 안 겹치고 평면 안. 옆 칸·기둥에 딱 붙는 자리를 조금 더 좋아함. → 칸 사각형(+aisle) 또는 null
 */
export function stallSpotNear(pt, blocks = null, maxDist = 6) {
  const P = state.plate;
  if (!P || !pt) return null;
  const SW = 2.5; const SD = stallDepthNow();   // (r568) 엔진과 같은 깊이(확장형 대상이면 5.2)
  const B = blocks || manualBlocks(null);
  const ov = (a, b) => a.x < b.x + b.w - 0.02 && b.x < a.x + a.w - 0.02 && a.y < b.y + b.d - 0.02 && b.y < a.y + a.d - 0.02;
  const aisles = (state.aisles || []).filter((a) => a && a.w > 0 && a.d > 0 && Math.min(a.w, a.d) >= 3);
  let best = null;
  aisles.forEach((a) => {
    const alongX = a.w >= a.d;
    (alongX ? ["s", "n"] : ["w", "e"]).forEach((side) => {
      const strip = side === "s" ? { x: a.x, y: a.y - SD, w: a.w, d: SD } : side === "n" ? { x: a.x, y: a.y + a.d, w: a.w, d: SD }
        : side === "w" ? { x: a.x - SD, y: a.y, w: SD, d: a.d } : { x: a.x + a.w, y: a.y, w: SD, d: a.d };
      if ((alongX ? strip.y : strip.x) < -0.01 || (alongX ? strip.y + strip.d > P.depth + 0.01 : strip.x + strip.w > P.width + 0.01)) return;
      // 띠 가운데선과 마우스 거리(가로 방향)가 너무 멀면 건너뜀
      const cross = alongX ? Math.abs(pt.y - (strip.y + SD / 2)) : Math.abs(pt.x - (strip.x + SD / 2));
      if (cross > maxDist) return;
      // 칸 앞의 70% 이상만 차로에 닿으면 됨(차로 끝을 조금 넘어가는 칸도 허용 — 엔진 칸도 그렇게 놓임)
      const lo = (alongX ? strip.x : strip.y) - 0.3 * SW; const hi = (alongX ? strip.x + strip.w : strip.y + strip.d) - 0.7 * SW;
      if (hi < lo - 1e-6) return;
      const want = (alongX ? pt.x : pt.y) - SW / 2;
      const us = new Set();
      for (let k = -60; k <= 60; k += 1) us.add(Math.round((want + k * 0.1) * 100) / 100);
      const near = B.filter((b) => b && ov(b, { x: strip.x - SW, y: strip.y - SW, w: strip.w + 2 * SW, d: strip.d + 2 * SW }));
      const flushU = new Set();
      near.forEach((b) => {
        const e1 = Math.round((alongX ? b.x + b.w : b.y + b.d) * 1000) / 1000; const e0 = Math.round(((alongX ? b.x : b.y) - SW) * 1000) / 1000;
        us.add(e1); us.add(e0); flushU.add(e1); flushU.add(e0);
      });
      us.add(Math.round(lo * 1000) / 1000); us.add(Math.round(hi * 1000) / 1000);
      us.forEach((u) => {
        if (u < lo - 1e-6 || u > hi + 1e-6) return;
        const st = alongX ? { x: u, y: strip.y, w: SW, d: SD } : { x: strip.x, y: u, w: SD, d: SW };
        if (st.x < -0.01 || st.y < -0.01 || st.x + st.w > P.width + 0.01 || st.y + st.d > P.depth + 0.01) return;
        const dist = Math.hypot(st.x + st.w / 2 - pt.x, st.y + st.d / 2 - pt.y);
        if (dist > maxDist) return;
        if (B.some((b) => b && ov(st, b))) return;
        const score = dist - (flushU.has(u) ? 0.6 : 0);
        if (!best || score < best.score) best = { score, st: { ...st, type: "general", manual: true, phase: "manual", aisle: { s: "n", n: "s", w: "e", e: "w" }[side], along: alongX ? "x" : "y" } };
      });
    });
  });
  return best ? best.st : null;
}

/** (r541) 칸 하나 넣기(stallSpotNear가 준 자리) */
export function addOneStall(st) {
  if (!st) return null;
  const r3 = (v) => Math.round(v * 1000) / 1000;
  const add = { ...st, x: r3(st.x), y: r3(st.y) };
  state.addedStalls = (state.addedStalls || []).concat([add]);
  state.allStalls = (state.allStalls || state.stalls || []).concat([add]);
  const rm = new Set(state.removedStalls || []);
  state.stalls = state.allStalls.filter((q) => !rm.has(stallKey(q)));
  emit();
  return add;
}

/** (r541) 고른 칸들 지우기: 손으로 넣은 칸은 목록에서 빼고, 자동 칸은 숨김(다시 배치해도 안 나옴) */
export function deleteStalls(list) {
  const all = state.allStalls || state.stalls || [];
  const group = (list || []).filter((q) => all.includes(q));
  if (!group.length) return 0;
  const gset = new Set(group);
  const man = group.filter((q) => q.manual);
  state.addedStalls = (state.addedStalls || []).filter((m) => !man.some((q) => Math.abs(m.x - q.x) < 0.01 && Math.abs(m.y - q.y) < 0.01));
  state.hiddenStalls = (state.hiddenStalls || []).concat(group.filter((q) => !q.manual).map((q) => stallKey(q)));
  state.allStalls = all.filter((q) => !gset.has(q));
  const rm = new Set(state.removedStalls || []);
  state.stalls = state.allStalls.filter((q) => !rm.has(stallKey(q)));
  restoreLostColumns();
  emit();
  return group.length;
}

/** (2026-11-30) 결과 단계 수동 수정: 칸을 빼거나(칸 위 Shift+클릭) 뺀 칸을 되살림(빈 자리 Shift+클릭) */
export function toggleStallAt(pt) {
  const all = state.allStalls || state.stalls || [];
  const inside = (st) => pt.x >= st.x && pt.x <= st.x + st.w && pt.y >= st.y && pt.y <= st.y + st.d;
  const hitSt = all.find(inside);
  if (!hitSt) return null;
  // (r534) 손으로 넣은 칸은 Shift+클릭하면 아예 지움
  if (hitSt.manual) {
    state.addedStalls = (state.addedStalls || []).filter((m) => !(Math.abs(m.x - hitSt.x) < 0.01 && Math.abs(m.y - hitSt.y) < 0.01));
    state.allStalls = all.filter((st) => st !== hitSt);
    const rm0 = new Set(state.removedStalls || []);
    state.stalls = state.allStalls.filter((st) => !rm0.has(stallKey(st)));
    restoreLostColumns();
    emit();
    return "deleted";
  }
  const key = stallKey(hitSt);
  const list = (state.removedStalls || []).slice();
  const i = list.indexOf(key);
  if (i >= 0) list.splice(i, 1); else list.push(key);
  state.removedStalls = list;
  const rm = new Set(list);
  state.stalls = all.filter((st) => !rm.has(stallKey(st)));
  restoreLostColumns();
  emit();
  return i >= 0 ? "restored" : "removed";
}

/**
 * (2026-11-30) 기둥·코어 고정 모드의 자동 코어 자리: 아무 칸이 아니라
 * ① 벽에 붙은 칸(사이드·모서리) ② 평면이 충분히 크면 정중앙 칸만 후보로 두고,
 * 실제 고정 엔진으로 대수를 세어 가장 많은(막다른 차로 없는) 자리를 고른다.
 * 램프 구역과 겹치는 후보는 뺀다. 코어 크기는 그대로(칸과 0.5m 안쪽 차이면 칸 크기에 맞춤).
 */
/** (r499) 단지형 동 코어끼리 최소 띄움 거리(m) — 기둥 2칸 정도 */
const DONG_GAP = 16;
export function autoCoreCells(onlyIndex = null) {
  if (!state.plate || !(state.cores || []).length) return false;
  const plate = { ...state.plate, gridOnly: true };
  const { gx, gy } = coreGridLines(plate);
  if (gx.length < 3 || gy.length < 3) return false;
  const keep = rampKeepOut(state.ramps, plate);
  const ov = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.05 && Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y) > 0.05;
  const fitSize = (size, lines) => {
    for (let i = 0; i + 1 < lines.length; i += 1) {
      const c = lines[i + 1] - lines[i];
      if (Math.abs(c - size) <= 0.5) return Math.round(c * 1000) / 1000;
    }
    return size;
  };
  const x0 = gx[0]; const x1 = gx[gx.length - 1]; const y0 = gy[0]; const y1 = gy[gy.length - 1];
  const posOf = (lines, size, lo, hi) => {
    const set = new Set();
    lines.forEach((v) => { if (v + size <= hi + 0.01) set.add(Math.round(v * 1000) / 1000); });
    set.add(Math.round((hi - size) * 1000) / 1000);
    return [...set].filter((v) => v >= lo - 0.01);
  };
  const t0 = Date.now();
  const poly = Array.isArray(plate.polygon) && plate.polygon.length >= 3 ? plate.polygon : null;
  const polyIn = poly ? (px, py) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
      const a = poly[i]; const b = poly[j];
      if ((a.y > py) !== (b.y > py) && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  } : null;
  const prevN = globalThis.__fxN;
  globalThis.__fxN = 4;
  const placed = [];
  let noLoop = false;
  try {
    state.cores.forEach((core, k) => {
      if (onlyIndex != null && k !== onlyIndex) { placed[k] = core; return; }
      const w0 = core.w; const d0 = core.d;
      const spans = (lines, size0) => {
        const out = [];
        for (let i = 0; i < lines.length; i += 1) for (let k = 1; k <= 3 && i + k < lines.length; k += 1) {
          const sp = lines[i + k] - lines[i];
          // (2026-12-01) 벽 쪽 좁은 띠 칸(4m 안팎)도 후보 — 코어는 늘 칸에 꽉 맞춤(삐져나오지 않게)
          if (sp >= Math.max(3.5, size0 * 0.6) - 1e-6 && sp <= size0 * 1.4 + 1e-6) out.push({ p: lines[i], s: Math.round(sp * 1000) / 1000 });
        }
        return out.length ? out : posOf(lines, fitSize(size0, lines), lines[0], lines[lines.length - 1]).map((p) => ({ p, s: fitSize(size0, lines) }));
      };
      const sx = spans(gx, w0); const sy = spans(gy, d0);
      const bigEnough = (x1 - x0) >= w0 + 2 * 16 && (y1 - y0) >= d0 + 2 * 16;
      const cx = (x0 + x1) / 2; const cy = (y0 + y1) / 2;
      let center = null;
      const cands = [];
      sx.forEach(({ p: x, s: w }) => sy.forEach(({ p: y, s: d }) => {
        const c = { ...core, x, y, w, d };
        if (keep.some((r) => ov(c, r)) || placed.some((r) => ov(c, r))) return;
        // (r571) ㄱ·ㄷ자 등 다각형 평면: 코어 네 모서리가 외곽선 안이어야(잘려 나간 빈 땅에 코어가 놓이던 것)
        if (polyIn && ![[x + 0.05, y + 0.05], [x + w - 0.05, y + 0.05], [x + 0.05, y + d - 0.05], [x + w - 0.05, y + d - 0.05], [x + w / 2, y + d / 2]].every(([px, py]) => polyIn(px, py))) return;
        // (r499) 단지형: 다른 동 코어와는 DONG_GAP(m) 이상 띄움(동끼리 붙지 않게)
        if (state.siteType === "complex" && placed.some((r) => r && ov(c, { x: r.x - DONG_GAP, y: r.y - DONG_GAP, w: r.w + 2 * DONG_GAP, d: r.d + 2 * DONG_GAP }))) return;
        const side = x <= x0 + 0.05 || x + w >= x1 - 0.05 || y <= y0 + 0.05 || y + d >= y1 - 0.05;
        if (side) cands.push(c);
        const dist = Math.hypot(x + w / 2 - cx, y + d / 2 - cy);
        if (!center || dist < center.dist) center = { c, dist };
      }));
      if (bigEnough && center) cands.push(center.c);
      // (r502) 격자 탐색 때 엔진이 고른 코어 자리(가장 가까운 격자 칸)도 후보 — 사이드·가운데만 보면 그 격자 점수만큼 안 나옴
      {
        const hint = state.gridOptions && state.gridOptions[state.gridChosen] && state.gridOptions[state.gridChosen].cores && state.gridOptions[state.gridChosen].cores[k];
        if (hint && sx.length && sy.length) {
          const hx = hint.x + hint.w / 2; const hy = hint.y + hint.d / 2;
          const bxs = sx.slice().sort((a, b) => Math.abs(a.p + a.s / 2 - hx) - Math.abs(b.p + b.s / 2 - hx))[0];
          const bys = sy.slice().sort((a, b) => Math.abs(a.p + a.s / 2 - hy) - Math.abs(b.p + b.s / 2 - hy))[0];
          const c = { ...core, x: bxs.p, y: bys.p, w: bxs.s, d: bys.s };
          const tooNear = state.siteType === "complex" && placed.some((r) => r && ov(c, { x: r.x - DONG_GAP, y: r.y - DONG_GAP, w: r.w + 2 * DONG_GAP, d: r.d + 2 * DONG_GAP }));
          if (!tooNear && !keep.some((r) => ov(c, r)) && !placed.some((r) => r && ov(c, r)) && !cands.some((q) => q.x === c.x && q.y === c.y)) cands.unshift(c);
        }
      }
      // (r559) 두 번 거르기 — 배치 엔진은 그대로, 코어 자리 고르는 순서만 바뀜
      //  ① 후보 순서를 평면 전체에 고르게 퍼지게(이미 고른 후보와 가장 먼 것부터) — 큰 평면에서 8초 안에 한쪽 벽만 보던 문제
      {
        const cen = (q) => [q.x + q.w / 2, q.y + q.d / 2];
        const rest = cands.slice(); const order = rest.length ? [rest.shift()] : [];
        while (rest.length) {
          let bi = 0; let bd = -1;
          rest.forEach((q, i) => {
            const [qx, qy] = cen(q);
            const md = Math.min(...order.map((o) => { const [ox, oy] = cen(o); return Math.hypot(qx - ox, qy - oy); }));
            if (md > bd) { bd = md; bi = i; }
          });
          order.push(rest.splice(bi, 1)[0]);
        }
        cands.length = 0; order.forEach((q) => cands.push(q));
      }
      const corner = (c) => (((c.x <= x0 + 0.05 || c.x + c.w >= x1 - 0.05) && (c.y <= y0 + 0.05 || c.y + c.d >= y1 - 0.05)) ? 0.5 : 0);
      const evalAt = (c) => {
        const cores = state.cores.map((o, j) => (j === k ? c : (placed[j] || o)));
        let v = [];
        try {
          v = fixedGridVariants({
            plate, cores, openings: alignedOpenings(), ramps: state.ramps, rampPlacement: state.rampPlacement,
            entranceMode: state.entranceMode, circulation: state.circulation, lockRamp: Boolean(state.rampStartSet), lockCores: true,
          }) || [];
        } catch (e) { v = []; }
        const ok = v.filter((r) => r.metrics && r.metrics.valid && !r.metrics.deadEnds);
        return ok.length ? Math.max(...ok.map((r) => r.metrics.stalls || 0)) : -1;
      };
      // ① 약식(차로 후보 4개)으로 훑기 — 8초 상한
      const scored = [];
      const tA = Date.now();
      cands.forEach((c) => {
        if (Date.now() - tA > 8000 && scored.length) return;
        const n = evalAt(c);
        scored.push({ c, n, score: n + corner(c) });   // 같으면 모서리(두 벽에 붙음) 우선
      });
      scored.sort((u, v) => v.score - u.score);
      let best = scored[0] || null;
      // ② 상위 3개만 실제 추천과 같은 계산(차로 후보 24개)으로 다시 — 8초 상한, 단 2개는 꼭 비교
      const top = scored.filter((q) => q.n >= 0).slice(0, 3);
      if (top.length >= 2) {
        globalThis.__fxN = prevN;
        const tB = Date.now();
        let best2 = null;
        top.forEach((q, i) => {
          if (i >= 2 && Date.now() - tB > 8000) return;
          const n = evalAt(q.c);
          const sc = n + corner(q.c);
          if (n >= 0 && (!best2 || sc > best2.score)) best2 = { c: q.c, n, score: sc };
        });
        globalThis.__fxN = 4;
        if (best2) best = best2;
      }
      if (!best || best.n < 0) noLoop = true;
      placed[k] = best && best.n >= 0 ? best.c : core;
    });
  } finally {
    globalThis.__fxN = prevN;
  }
  state.cores = state.cores.map((c, k) => ({ ...c, x: placed[k].x, y: placed[k].y, w: placed[k].w, d: placed[k].d }));
  state.coreNoLoop = noLoop;
  syncCore();
  return true;
}

/** (2026-11-30) 외부 직선 램프가 대지 이격보다 길면 끝이 평면 안으로 들어와(내부 취급) 한 줄을 먹는다
 *  → 형태가 자동/직선일 때만 바깥에서 꺾는 «90·직선·90»으로 바꿔 판 밖에 둔다. 사용자가 고른 형태는 그대로. */
function fitExternalRampForm(ramp) {
  if (!ramp) return;
  // 외부일 때 자동으로 짠 사슬은 내부로 돌리면 원래(자동)로 되돌림
  if (ramp.autoForm && state.rampPlacement !== "external") {
    ramp.form = "auto";
    delete ramp.autoForm;
    ["modules", "x", "y", "heading", "legacy", "mixed"].forEach((k) => delete ramp[k]);
    return;
  }
  if (state.rampPlacement !== "external" || !state.plate) return;
  // (2026-12-01) 외부형 출입 램프: 출입구(지상 시작점)는 항상 대지 이격선 위. 거기서 외벽 쪽으로 곧장 직선.
  //  · 이격이 필요한 길이보다 길면: 이격선→외벽 직선(완만해짐)
  //  · 짧으면: 직선 그대로 평면 안까지 이어서 내려감, 평면 깊이가 모자라면 안에서 90° 꺾음
  const plate = state.plate;
  let base = null;
  try {
    const probe = { ...ramp, form: "auto", placement: "external" };
    ["modules", "x", "y", "heading", "legacy", "mixed", "autoForm"].forEach((k) => delete probe[k]);
    base = ensureModules(probe, plate);
  } catch (e) { base = null; }
  if (!base) return;
  const Lneed = (base.modules || []).reduce((a, m) => a + (m.type === "straight" ? Number(m.length) || 0 : 0), 0) || 21.4;
  const W = plate.width; const D = plate.depth;
  const edge = ramp.edge || base.edge || "w";
  const t = Number(ramp.t ?? base.t ?? 0);
  const hin = { w: 0, e: 180, s: 90, n: 270 }[edge] ?? 0;
  const rad = (h) => (h * Math.PI) / 180;
  const u = { x: Math.round(Math.cos(rad(hin))), y: Math.round(Math.sin(rad(hin))) };
  const P = { w: { x: 0, y: t }, e: { x: W, y: t }, s: { x: t, y: 0 }, n: { x: t, y: D } }[edge];
  const margins = siteMarginsOf({ ...plate, siteMargin: plate.siteMargin ?? state.siteMargin, siteMargins: { ...(plate.siteMargins || {}), ...(state.siteMargins || {}) } });
  const mEdge = Math.max(0, Number(margins[edge]) || 0);
  const start = { x: Math.round((P.x - u.x * mEdge) * 1000) / 1000, y: Math.round((P.y - u.y * mEdge) * 1000) / 1000 };
  const depthIn = edge === "w" || edge === "e" ? W : D;     // 외벽에서 안쪽으로 들어갈 수 있는 깊이
  const along = edge === "w" || edge === "e" ? D : W;
  const ZONE_IN = 6;   // 램프 끝 도착 구역
  let width = Math.max(Number(base.width) || 6, 6);
  const ir = Number(base.innerRadius) || 6;
  let modules;
  if (Lneed <= mEdge + 0.01) {
    modules = [{ type: "straight", length: Math.round(mEdge * 10) / 10 }];
  } else if (Lneed - mEdge + ZONE_IN <= depthIn) {
    modules = [{ type: "straight", length: Math.round(Lneed * 10) / 10 }];
  } else {
    width = Math.max(width, 6.5);
    const Rc = ir + width / 2;
    const arc = (Math.PI / 2) * Rc;
    const a = Math.max(0, Math.round((depthIn - Rc - width / 2 - 0.5) * 10) / 10);   // 안에서 꺾기 전 직선
    const L1 = Math.round((mEdge + a) * 10) / 10;
    const L2 = Math.max(3, Math.round((Lneed - L1 - arc * (0.14 / 0.17) + 1) * 10) / 10);
    // 꺾는 쪽: 변을 따라 남은 길이가 긴 쪽
    const roomPlus = along - t; const roomMinus = t;
    const dirPlus = { w: "L", e: "R", s: "R", n: "L" }[edge];      // +t 방향으로 꺾는 회전
    const dir = roomPlus >= roomMinus ? dirPlus : (dirPlus === "L" ? "R" : "L");
    modules = [{ type: "straight", length: L1 }, { type: "turn", dir, radius: ir }, { type: "straight", length: L2 }];
  }
  const cand = { ...base, width, innerRadius: ir, form: "auto", placement: "external", x: start.x, y: start.y, heading: hin, modules };
  delete cand.legacy; delete cand.mixed;
  let m = null;
  try { m = ensureModules(cand, plate); } catch (e) { m = null; }
  if (!m) return;
  Object.keys(ramp).forEach((k) => { if (!(k in m)) delete ramp[k]; });
  Object.assign(ramp, m);
  ramp.edge = edge; ramp.t = t;
  ramp.autoForm = true;
}

/** 배치(내부/외부)를 바꾼 뒤 모든 램프 형태를 다시 맞춤 */
export function refitRampForms() {
  (state.ramps || []).forEach((r) => fitExternalRampForm(r));
}
