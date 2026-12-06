import { assignStallTypes, tallyStallTypes, stallRuleTargets, trimExtendedTo } from "./stallTypes.js?v=571";
import {
  externalBend9090Shape,
  externalCurve90Shape,
  externalUTurn180Shape,
  lowerFloorRamp,
  occupancyRamps,
  rampFormOf,
  rampsForLevel,
  spiralRampShape,
} from "./rampForms.js?v=571";
import { layoutComplex, layoutLoopFirst } from "./complexLayout.js?v=571";
import {
  analyzeOnPlate,
  slopePlan,
  usesModuleLayout,
  buildChain,
} from "./rampModules.js?v=571";
import {
  polygonFromPlate,
  rectPolygon,
  rectInsidePolygon,
  outsideBlockRects,
  isRectangularPlate,
  insetPolygon,
  pointInPolygon,
} from "./polygon.js?v=571";

export {
  lowerFloorRamp,
  occupancyRamps,
  rampFormOf,
  rampsForLevel,
  spiralRampShape,
  externalBend9090Shape,
  externalUTurn180Shape,
} from "./rampForms.js?v=571";
export { layoutComplex, layoutLoopFirst } from "./complexLayout.js?v=571";

/** 모듈 사슬 램프의 평면 분석(legacy 동등이면 null). */
function moduleSiteOf(ramp, plate, blocks = []) {
  if (!ramp || !plate) return null;
  let shape = null;
  if (ramp.legacy) {
    try { shape = rampShape(ramp.legacy, plate); } catch (e) { shape = null; }
  }
  if (!usesModuleLayout(ramp, plate, shape)) {
    // (r518) «예전 직선 램프와 같다»로 봐도 rampShape가 조각 없이 바깥 상자만 주면(모듈 사슬) 실제 사슬 모양으로 — 차로가 램프를 지나가거나 도착이 차로와 안 이어지던 것
    let pcs = null; try { pcs = rampShape(ramp, plate).pieces; } catch (e) { pcs = null; }
    if (pcs && pcs.length) return null;
  }
  const legal = Number(plate.legalStalls) || Number(plate.stallRules?.legalStalls) || 0;
  return analyzeOnPlate(ramp, plate, { legalStalls: legal, blocks });
}

/**
 * 주차장법 시행규칙 제3조·제6조. 확인 2026-11-08. law.go.kr
 * 주차단위구획 2.5×5.0m, 직각 차로 6m, 직선 램프 17% 이하.
 * 기둥 기본 단면 0.5×0.5m. 중심 간격과 주차 간격(2.5m)은 따로 계산한다.
 */
export const STALL_W = 2.5;
// 주차칸 깊이. 확장형(2.6×5.2m)이 의무인 50대 이상이면 모든 줄을 5.2m로 짠다(layoutParking에서 정함).
export let STALL_D = 5;
export const STALL_D_GENERAL = 5;
export const STALL_D_EXTENDED = 5.2;
/** (r502) 확장형 칸 폭(주차장법 시행규칙: 확장형 2.6×5.2m 이상) */
export const STALL_W_EXTENDED = 2.6;
export const AISLE = 6;
// 차로가 이어지는 부분도 전 구간 6m 이상이어야 연결로 본다 (기존 5.5m 허용 → 6m, 수정 2026-11-10).
// 0.02m는 좌표 반올림 오차만 허용하는 값.
const AISLE_MIN = AISLE - 0.02;
export const COLUMN = 0.5;
export const FLOOR_H = 3.2;
// 층고는 화면에서 입력한다(plate.floorHeight). 입력이 없으면 FLOOR_H. (수정 2026-11-10)
// 유효높이 = 층고 − 슬래브 두께. 차로 유효높이는 2.3m 이상 (주차장법 시행규칙 제6조①5가·①7).
export const SLAB_T = 0.28;
export function floorHeightOf(plate) {
  const value = Number(plate && plate.floorHeight);
  return value > 0 ? value : FLOOR_H;
}
export function clearHeightOf(floorHeight) {
  return Math.round((floorHeight - SLAB_T) * 100) / 100;
}
export const CLEAR_HEIGHT = 2.3;
// 공동주택 지하주차장: 각 동으로 지상 차량 접근(지상주차장 차로·단지 안 도로)이 없으면 차로 높이 2.7m 이상
// (주택건설기준 등에 관한 규칙 제6조의2제2호. 지하가 여러 층이면 동 출입구로 이어지는 층 하나만 해당).
export const CLEAR_HEIGHT_PARK_APT = 2.7;
export function requiredClearHeight(opts) {
  return opts && opts.apartment && opts.noGroundAccess ? CLEAR_HEIGHT_PARK_APT : CLEAR_HEIGHT;
}
export const RAMP_SLOPE_STRAIGHT = 0.17;
export const RAMP_SLOPE_CURVE = 0.14;
export const CURB_H = 0.15;
export const CURB_W = 0.3;
export const LINE_W = 0.1;
export const WALL_T = 0.2;
export const CORE_GAP = 0.5;

/**
 * 첨부 지하 1층 도면에서 읽은 값과, 잘린 이미지라 확정하지 못한 값.
 * 확정: 기둥 중심 간격 8100(도면에 반복 표기).
 * 추정(불확실): 가로 9모듈=72.9m, 세로 7모듈=56.7m. 첨부 범위 밖으로 치수 합계가 잘려 있다.
 * 추정(불확실): 코어 2개, 각 기둥 격자 2×1칸(15.7×7.6m), 평면 안쪽 아래·위.
 * 추정(불확실): 서쪽 외부 램프 폭 6m. 길이 21.4m는 층고 3.2m를 윗부분 3m·아랫부분 2m(8.5%) + 나머지 17%로 역산(도면에 램프 길이 없음).
 * 추정(불확실): 대지 여유 24m. 도면에 대지경계 치수가 없어 램프가 대지 안에 남도록 둔 값.
 * 추정(불확실): 램프 중심 t=28m. 아래쪽 코어 옆으로 읽음.
 */
export const referenceCase = {
  projectName: "대학 건물 지하 1층",
  // 외곽 기둥을 대지 안에 넣으므로(기둥 0.5m) 기둥 중심 격자 72.9×56.7 + 양쪽 0.5m = 외벽선 73.9×57.7.
  width: 73.9,
  depth: 57.7,
  spacing: 8.1,
  columnWidth: 0.5,
  columnDepth: 0.5,
  minClear: 0,
  siteMargin: 24,
  rampPlacement: "external",
  entranceMode: "integrated",
  circulation: "ccw",
  // 길이 21.4m = 윗부분 3m(도로변 완경사·완화구간 8.5%) + 본 경사 16.4m(17% 이하) + 아랫부분 완화구간 2m(8.5%)로 층고 3.2m.
  // 법정 112대(100대 이상)라 별표 1의 오목형 2m가 붙는다. 이전 18.9m는 17% 단일 경사 역산값.
  ramp: { edge: "w", t: 28.5, width: 6, length: 21.4 },
  cores: [
    // 기둥 격자 맞춤 2×1칸(15.7×7.6m). 도면에 코어 치수가 없어 모듈에 맞춘 추정값.
    { x: 25.05, y: 16.95, w: 15.7, d: 7.6, grid: true, nx: 2, ny: 1 },
    { x: 25.05, y: 33.15, w: 15.7, d: 7.6, grid: true, nx: 2, ny: 1 },
  ],
  notes: [
    "기둥 중심 간격 8.1m는 도면의 8100 표기다.",
    "기둥 격자 72.9×56.7m는 8.1m 모듈 9×7로 읽은 추정값이고, 외곽 기둥 두께를 더해 평면은 73.9×57.7m로 둔다. 첨부 도면은 외곽 치수 합계가 잘려 있다.",
    "코어 크기·위치, 램프 길이 21.4m(도로변 3m·완화구간 포함), 대지 여유 24m, 램프 위치 28m는 도면에 수치가 없어 모듈에 맞춘 추정이다.",
    "램프는 도면의 왼쪽 램프처럼 건축선 밖 외부형이고, 출입구는 그 개구부에 붙인다.",
  ],
};

/**
 * 주차장법 시행규칙 제6조①5바: 오르막 경사로 중 도로와 접하는 부분부터 3m 이내는
 * 직선 8.5%·곡선 7% 이하. 이 구간을 지난 뒤부터 직선 17%를 쓴다. (추가 2026-11-10)
 */
export const GENTLE_LEN = 3;
export const GENTLE_SLOPE = 0.085;

/**
 * 경사로 완화구간 (주차장법 시행규칙 [별표 1], 개정 2024.9.20) — 법정 주차대수 기준
 * - 50대 이상: 볼록형 부분(램프 윗부분, 경사→평지) 1.7m
 * - 100대 이상: 볼록형 1.7m + 오목형 부분(램프 아랫부분, 평지→경사) 2m
 * - 완화구간 경사는 최대 경사의 1/2 이하: 직선 8.5%, 곡선 7%
 * 도로변 3m 8.5%(제6조①5 바목, 오르막 경사로가 도로와 접하는 부분)는 선택이 아니라 필수다.
 * - level "ground"(지상→B1, 도로와 이어지는 램프): 윗부분 = max(3m, 1.7m)
 * - level "lower"(B1→B2 등 지하층 사이): 도로와 안 닿으므로 별표 1 완화구간만
 * 모든 층의 램프는 같은 위치·같은 길이로 쌓이므로 길이는 가장 엄한 지상 램프 기준으로 정한다.
 */
export const CREST_LEN = 1.7;
export const SAG_LEN = 2;

/** 이번 조건에서 램프 윗부분·아랫부분에 둘 완경사(8.5% 이하) 길이 */
export function rampTransitions(plate, level = "ground") {
  const legal = Number(plate && plate.legalStalls) || 0;
  const gentle = level !== "lower";
  return {
    top: Math.max(gentle ? GENTLE_LEN : 0, legal >= 50 ? CREST_LEN : 0),
    bottom: legal >= 100 ? SAG_LEN : 0,
    gentle,
    legal,
  };
}

// 예전 호출(true/false = 도로변 3m 완경사 켬/끔)도 받는다.
function transOf(arg) {
  if (arg == null || typeof arg === "boolean") return { top: arg === false ? 0 : GENTLE_LEN, bottom: 0 };
  return { top: Number(arg.top) || 0, bottom: Number(arg.bottom) || 0 };
}

/** 층고를 내려가는 데 필요한 최소 직선 램프 길이. 윗부분·아랫부분 완경사(8.5%) + 나머지 17%. */
export function minStraightRampLength(floorHeight = FLOOR_H, trans = true) {
  const { top, bottom } = transOf(trans);
  const easeDrop = (top + bottom) * GENTLE_SLOPE;
  const length = floorHeight <= easeDrop
    ? floorHeight / GENTLE_SLOPE
    : top + bottom + (floorHeight - easeDrop) / RAMP_SLOPE_STRAIGHT;
  return Math.ceil(length * 10) / 10;
}

/** 길이 length인 직선 램프의 본 경사(윗부분·아랫부분 완경사를 뺀 나머지 구간의 경사) */
export function rampMainSlope(length, trans = true, floorHeight = FLOOR_H) {
  const { top, bottom } = transOf(trans);
  if (!(length > 0)) return Infinity;
  const main = length - top - bottom;
  if (main <= 0) return Infinity;
  return Math.max(0, floorHeight - (top + bottom) * GENTLE_SLOPE) / main;
}

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function basementCount(required, stallsPerFloor) {
  if (stallsPerFloor <= 0) return 0;
  return Math.max(1, Math.ceil(required / stallsPerFloor));
}

/** 순간격 = 중심 간격 − 기둥 폭. 한 칸 대수 = floor((순간격 − 2×최소 이격) / 2.5). */
export function stallsPerBay(spacing, columnWidth = COLUMN, minClear = 0.05) {
  const module = Number(spacing) || 0;
  const width = Number(columnWidth) || 0;
  const clear = module - width;
  const count = Math.max(0, Math.floor((clear - 2 * minClear + 1e-9) / STALL_W));
  const gap = count > 0 ? (clear - count * STALL_W) / 2 : 0;
  return {
    count,
    gap: round3(gap),
    clear: round3(clear),
  };
}

/** 주차칸 사각형과 기둥 사각형이 겹치거나 간격이 최소 이격보다 작은 쌍의 수. */
export function stallColumnHits(stalls, columns, minClear = 0.05) {
  let hits = 0;
  (stalls || []).forEach((stall) => {
    (columns || []).forEach((column) => {
      if (tooClose(stall, column, minClear)) hits += 1;
    });
  });
  return hits;
}

export function ringInset() {
  return STALL_D + AISLE;
}

export function defaultCore(plate) {
  // 기둥 격자에 맞춘 추천 크기를 가운데에 둔다.
  if (plate.spacing > 0) {
    const rec = recommendCoreCells(plate);
    const core = snapCore({ x: plate.width / 2 - rec.w / 2, y: plate.depth / 2 - rec.d / 2, w: rec.w, d: rec.d, nx: rec.nx, ny: rec.ny, grid: true, kind: "building" }, plate);
    if (core && core.w <= plate.width && core.d <= plate.depth) return clampCore(core, plate);
  }
  return { ...freeCore(plate), kind: "building" };
}

/**
 * 단지형: 동 코어(kind "building") n개를 순환 차로 안쪽 격자에 고르게 둔다.
 * n=1이면 defaultCore와 같은 위치·크기(+ kind "building").
 * 평면이 좁으면 추천 칸 수를 줄여 코어끼리 6m+ 틈과 순환 차로 안쪽을 지킨다.
 */
export function defaultCores(plate, n, cells) {
  const count = Math.max(1, Math.floor(Number(n) || 1));
  if (count === 1) {
    const one = defaultCore(plate);
    return [{ ...one, kind: one.kind || "building" }];
  }
  // 동 외곽(blockUnder)을 쓸 때는 코어 간격이 아니라 타워 footprint 기준으로 띄운다.
  // 그렇지 않으면 큰 타워가 서로 겹쳐 주차·차로가 조각난다.
  const inset = edgeGap(plate) + STALL_D + AISLE;
  let rec = cells || recommendCoreCells(plate);
  const expectW = Number(plate.expectTowerW) || 0;
  const expectD = Number(plate.expectTowerD) || 0;
  const minGap = Math.max(
    AISLE + 2 * STALL_D,
    expectW > 0 ? Math.max(0, expectW - rec.w) + AISLE : 0,
  );
  const rowGap = Math.max(
    AISLE + 2 * STALL_D,
    expectD > 0 ? Math.max(0, expectD - rec.d) + AISLE : 0,
  );
  // 좁은 평면에 큰 코어를 억지로 넣으면 clamp가 크기를 잘라 격자·간격이 깨진다 → 칸 수를 줄인다.
  for (let shrink = 0; shrink < 4; shrink += 1) {
    const needW = count * rec.w + (count - 1) * minGap + inset * 2;
    const needD1 = rec.d + inset * 2;
    const needD2 = 2 * rec.d + rowGap + inset * 2;
    const fits1 = needW <= plate.width + 0.05 && needD1 <= plate.depth + 0.05;
    const fits2 = (Math.ceil(count / 2) * rec.w + (Math.ceil(count / 2) - 1) * minGap + inset * 2) <= plate.width + 0.05
      && needD2 <= plate.depth + 0.05;
    if (fits1 || fits2 || (rec.nx <= 1 && rec.ny <= 1)) break;
    if (rec.nx >= rec.ny && rec.nx > 1) {
      const nx = rec.nx - 1;
      const w = round3(nx * plate.spacing - (plate.columnWidth || COLUMN));
      rec = { nx, ny: rec.ny, w, d: rec.d };
    } else if (rec.ny > 1) {
      const ny = rec.ny - 1;
      const d = round3(ny * plate.spacing - (plate.columnDepth || plate.columnWidth || COLUMN));
      rec = { nx: rec.nx, ny, w: rec.w, d };
    } else break;
  }
  const innerW = Math.max(rec.w, plate.width - inset * 2);
  const innerD = Math.max(rec.d, plate.depth - inset * 2);
  // 1열로 넣을 수 있으면 1열, 아니면 2열.
  const pitch = rec.w + minGap;
  const cols1 = Math.max(1, Math.floor((innerW - rec.w) / pitch) + 1);
  const rows = count <= cols1 ? 1 : 2;
  const perRow = Math.ceil(count / rows);
  const rowPitch = rows > 1 ? Math.max(rec.d + rowGap, (innerD - rec.d) / Math.max(1, rows - 1)) : 0;
  const cores = [];
  for (let i = 0; i < count; i += 1) {
    const row = Math.floor(i / perRow);
    const col = i % perRow;
    const inRow = Math.min(perRow, count - row * perRow);
    const colPitch = inRow > 1 ? Math.max(pitch, (innerW - rec.w) / (inRow - 1)) : 0;
    const x = inset + col * colPitch;
    const y = inset + (rows > 1 ? row * rowPitch : (innerD - rec.d) / 2);
    const raw = {
      x, y, w: rec.w, d: rec.d, nx: rec.nx, ny: rec.ny, grid: true, kind: "building",
    };
    const snapped = snapCore(raw, plate) || raw;
    cores.push(clampCore(snapped, plate));
  }
  return cores;
}

/** 피난계단 코어(6×4m, grid false). near는 중심점 또는 생략(평면 가운데). */
export function stairCore(plate, near) {
  const cx = near && Number.isFinite(near.x) ? near.x : plate.width / 2;
  const cy = near && Number.isFinite(near.y) ? near.y : plate.depth / 2;
  return clampCore({
    w: 6,
    d: 4,
    x: cx - 3,
    y: cy - 2,
    grid: false,
    kind: "stair",
  }, plate);
}

/** blockUnder 동 외곽을 평면에 맞춰 자른 사각형 목록(주차·차로 금지). */
export function towerBlockRects(buildings, cores, plate) {
  const out = [];
  for (const building of buildings || []) {
    if (!building || !building.blockUnder || !building.tower) continue;
    const core = (cores || []).find((c) => c && c.buildingId === building.id && (c.kind || "building") !== "stair");
    if (!core) continue;
    const tw = building.tower;
    const raw = { x: core.x + (tw.dx || 0), y: core.y + (tw.dy || 0), w: tw.w, d: tw.d };
    const x0 = Math.max(0, raw.x);
    const y0 = Math.max(0, raw.y);
    const x1 = Math.min(plate.width, raw.x + raw.w);
    const y1 = Math.min(plate.depth, raw.y + raw.d);
    if (x1 - x0 > 0.1 && y1 - y0 > 0.1) {
      out.push({ x: x0, y: y0, w: x1 - x0, d: y1 - y0, buildingId: building.id });
    }
  }
  return out;
}

/** blockUnder가 꺼진 동만: 동 외곽 안(코어 제외) 지하 기둥 수 → 전이 구조 안내. */
export function towerTransferNotes(buildings, cores, columns) {
  const notes = [];
  for (const building of buildings || []) {
    if (!building || building.blockUnder || !building.tower) continue;
    const core = (cores || []).find((c) => c && c.buildingId === building.id && (c.kind || "building") !== "stair");
    if (!core) continue;
    const tw = building.tower;
    const tower = { x: core.x + (tw.dx || 0), y: core.y + (tw.dy || 0), w: tw.w, d: tw.d };
    let count = 0;
    for (const col of columns || []) {
      const cx = col.x + col.w / 2;
      const cy = col.y + col.d / 2;
      if (cx < tower.x || cx > tower.x + tower.w || cy < tower.y || cy > tower.y + tower.d) continue;
      if (cx >= core.x && cx <= core.x + core.w && cy >= core.y && cy <= core.y + core.d) continue;
      count += 1;
    }
    notes.push({
      buildingId: building.id,
      columns: count,
      label: `${building.name || "동"} 아래 기둥 ${count}개 — 전이 구조 검토`,
    });
  }
  return notes;
}

/** 기본 동 외곽: 코어가 가운데 오도록 dx/dy. (너무 크면 동끼리 겹쳐 주차·차로가 조각난다) */
export function defaultTower(coreW, coreD, towerW = 22, towerD = 14) {
  return {
    w: towerW,
    d: towerD,
    dx: -(towerW - coreW) / 2,
    dy: -(towerD - coreD) / 2,
  };
}

/** 동 외곽(blockUnder)끼리 겹치거나 차로 폭 미만으로 붙으면 코어를 밀어 간격을 확보한다. */
/**
 * 코어·타워가 램프 점유·도착 구역과 겹치면 옆으로 민다.
 * 램프 주위에 6m 차로 띠를 남기도록 상자를 키워, 코어 네 면에 차로가 붙을 자리를 확보한다.
 */
/** 사용자가 옮긴 코어용 램프 상자: 조각들 + 첫 조각 진입 끝·마지막 조각 도착 끝 앞 차로(6m). */
/** 램프 실제 조각들: 모듈 사슬(곡선+직선 등)이면 사슬 조각, 아니면 rampShape 조각/외곽 */
export function rampPiecesOf(ramp, plate) {
  if (!ramp || !plate) return [];
  try {
    if (Array.isArray(ramp.modules) && ramp.modules.length && Number.isFinite(ramp.x) && Number.isFinite(ramp.y) && usesModuleLayout(ramp, plate)) {
      const chain = buildChain(ramp);
      const rects = (chain.modules || []).flatMap((m) => m.rects || []).filter((r) => r && r.w > 0.05 && r.d > 0.05);
      if (rects.length) return rects.map((r) => ({ x: r.x, y: r.y, w: r.w, d: r.d }));
    }
  } catch (e) { /* 아래로 */ }
  try {
    const sh = rampShape(ramp, plate);
    if (sh && Array.isArray(sh.pieces) && sh.pieces.length) return sh.pieces.filter((p) => p && p.w > 0.05 && p.d > 0.05);
    if (sh && sh.footprint) return [sh.footprint];
    if (sh && Number.isFinite(sh.x) && sh.w > 0.05) return [{ x: sh.x, y: sh.y, w: sh.w, d: sh.d }];
  } catch (e) { /* 없음 */ }
  return [];
}
/** 내부 램프가 평면(바깥 사각) 밖으로 튀어나오는지 */
export function rampOutsidePlate(ramp, plate, tol = 0.15) {
  return rampPiecesOf(ramp, plate).some((r) => r.x < -tol || r.y < -tol || r.x + r.w > plate.width + tol || r.y + r.d > plate.depth + tol);
}

function freeRampBoxes(ramps, plate) {
  const out = [];
  for (const ramp of ramps || []) {
    // 모듈 사슬: 조각별 + 사슬 시작(진입)·끝(도착) 앞 6m
    try {
      if (Array.isArray(ramp.modules) && ramp.modules.length && Number.isFinite(ramp.x) && Number.isFinite(ramp.y) && usesModuleLayout(ramp, plate)) {
        const chain = buildChain(ramp);
        const mods = chain.modules || [];
        const rects = mods.flatMap((m) => m.rects || []).filter((r) => r && r.w > 0.05 && r.d > 0.05);
        if (rects.length) {
          rects.forEach((r) => out.push({ x: r.x, y: r.y, w: r.w, d: r.d }));
          const zone = (pose, fwd) => {
            const h = (pose.h || 0) * Math.PI / 180;
            const dx = Math.cos(h) * (fwd ? 1 : -1); const dy = Math.sin(h) * (fwd ? 1 : -1);
            const nx = -Math.sin(h); const ny = Math.cos(h); const half = (ramp.width || AISLE) / 2;
            const pts = [[pose.x + nx * half, pose.y + ny * half], [pose.x - nx * half, pose.y - ny * half],
              [pose.x + dx * AISLE + nx * half, pose.y + dy * AISLE + ny * half], [pose.x + dx * AISLE - nx * half, pose.y + dy * AISLE - ny * half]];
            const xs = pts.map((q) => q[0]); const ys = pts.map((q) => q[1]);
            return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), d: Math.max(...ys) - Math.min(...ys) };
          };
          if (mods[0] && mods[0].start) out.push(zone(mods[0].start, false));
          const last = mods[mods.length - 1];
          if (last && last.end) out.push(zone(last.end, true));
          continue;
        }
      }
    } catch (e) { /* 아래 방식으로 */ }
    let pieces = [];
    try { pieces = (rampShape(ramp, plate).pieces || []).filter((p) => p && p.w > 0.05 && p.d > 0.05); } catch (e) { pieces = []; }
    if (!pieces.length) return null;
    pieces.forEach((p) => out.push({ ...p }));
    // (r556) 출입구(벽) → 램프 시작까지의 1층 통로: 코어는 모든 층을 관통하므로 이 통로 위에 오면 안 됨
    try {
      if (ramp.placement !== "external" && ramp.edge && Number.isFinite(ramp.t) && plate) {
        const W = Number(ramp.width) || AISLE; const half = W / 2; const t = ramp.t;
        const minX = Math.min(...pieces.map((q) => q.x)); const maxX = Math.max(...pieces.map((q) => q.x + q.w));
        const minY = Math.min(...pieces.map((q) => q.y)); const maxY = Math.max(...pieces.map((q) => q.y + q.d));
        let g = null;
        if (ramp.edge === "w" && minX > 0.3) g = { x: 0, y: t - half, w: minX, d: W };
        else if (ramp.edge === "e" && maxX < plate.width - 0.3) g = { x: maxX, y: t - half, w: plate.width - maxX, d: W };
        else if (ramp.edge === "s" && minY > 0.3) g = { x: t - half, y: 0, w: W, d: minY };
        else if (ramp.edge === "n" && maxY < plate.depth - 0.3) g = { x: t - half, y: maxY, w: W, d: plate.depth - maxY };
        if (g && Math.max(g.w, g.d) < 30) out.push({ ...g, passage: true });   // (r564) passage: 코어만 막음(칸은 1층 통로 밑이라 괜찮음)
      }
    } catch (e) { /* 없음 */ }
    const cen = (r) => ({ x: r.x + r.w / 2, y: r.y + r.d / 2 });
    const awayFrom = (p, q) => {   // q 반대쪽 끝 앞 6m
      const a = cen(p); const b = cen(q);
      const dx = a.x - b.x; const dy = a.y - b.y;
      if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? { x: p.x + p.w, y: p.y, w: AISLE, d: p.d } : { x: p.x - AISLE, y: p.y, w: AISLE, d: p.d };
      return dy > 0 ? { x: p.x, y: p.y + p.d, w: p.w, d: AISLE } : { x: p.x, y: p.y - AISLE, w: p.w, d: AISLE };
    };
    if (pieces.length === 1) {
      const p = pieces[0];
      if (p.w >= p.d) { out.push({ x: p.x - AISLE, y: p.y, w: AISLE, d: p.d }, { x: p.x + p.w, y: p.y, w: AISLE, d: p.d }); }
      else { out.push({ x: p.x, y: p.y - AISLE, w: p.w, d: AISLE }, { x: p.x, y: p.y + p.d, w: p.w, d: AISLE }); }
    } else {
      out.push(awayFrom(pieces[0], pieces[1]), awayFrom(pieces[pieces.length - 1], pieces[pieces.length - 2]));
    }
  }
  return out.length ? out : null;
}

/** 코어가 들어가면 안 되는 램프 구역(조각 + 진입·도착 6m) */
export function rampKeepOut(ramps, plate) {
  return freeRampBoxes(ramps, plate) || [];
}

/**
 * 코어를 기둥 격자 칸에 맞춘다: 코어 네 변이 기둥 줄(격자선) 위에 오게.
 * 가로·세로 각각 1~3칸을 묶어 6.5~12.5m가 되는 칸 범위 중, 지금 자리에서 가장 가깝고
 * 램프 구역과 안 겹치는 자리를 고른다. 맞는 칸이 없으면 그대로 둔다.
 */
export function snapCoreToCells(core, plate, keepOut = [], others = [], opts = {}) {
  if (!core || !plate) return core;
  const { gx, gy } = coreGridLines(plate);
  // (2026-12-02) 사용자가 손잡이로 크기를 정한 코어: 크기는 그대로, 변이 기둥 줄 가까이(1.5m)면 그 줄에 붙임
  if (core.manualSize && !opts.all) {
    const snap1 = (lines, p, size, max) => {
      let best = null;
      // (r524) 거리 제한 없이 늘 가장 가까운 기둥 줄에 변을 붙임 — 코어는 격자에서 격자로만 움직임
      lines.forEach((l) => [l, l - size].forEach((c) => { if (c >= -0.01 && c + size <= max + 0.01 && (best == null || Math.abs(c - p) < Math.abs(best - p))) best = c; }));
      return best == null ? p : best;
    };
    const r2 = (v) => Math.round(v * 100) / 100;
    return { ...core, x: r2(snap1(gx, core.x, core.w, plate.width)), y: r2(snap1(gy, core.y, core.d, plate.depth)), grid: true };
  }
  // 한 방향 후보: ① 칸을 꽉 채움(칸 크기가 코어와 ±1.5m) ② 코어 크기 그대로 한쪽 변을 기둥 줄에 붙임
  // 코어 크기는 사용자가 정한 그대로(2026-11-28) — 위치만 한쪽 변이 기둥 줄에 오게
  const spansOf = (lines, size0) => {
    const out = [];
    // (2026-12-01) 기둥·코어 고정 모드: 코어는 격자 칸을 꽉 채우는 덩어리(칸 1~3개, 원래 크기의 0.7~1.6배)
    // (2026-12-01) 코어가 격자 밖으로 삐져나오지 않게: 원래 크기와 달라도 늘 칸 경계에 꽉 맞춤(벽 쪽 좁은 띠 칸이면 그 폭으로)
    if (plate.gridOnly) {
      const lo = Math.max(3.5, size0 * 0.5); const hi = size0 * 1.6;
      for (let i = 0; i < lines.length; i += 1) {
        let near = null;
        for (let k = 1; k <= 4 && i + k < lines.length; k += 1) {
          const sp = lines[i + k] - lines[i];
          if (sp >= lo - 1e-6 && sp <= hi + 1e-6) out.push({ pos: lines[i], size: sp });
          if (sp >= 3.5 - 1e-6 && (!near || Math.abs(sp - size0) < Math.abs(near.size - size0))) near = { pos: lines[i], size: sp };
        }
        if (near && !out.some((o) => o.pos === near.pos && o.size === near.size)) out.push(near);
      }
      return out;
    }
    for (let i = 0; i < lines.length; i += 1) {
      out.push({ pos: lines[i], size: size0 });
      out.push({ pos: lines[i] - size0, size: size0 });
    }
    return out;
  };
  const xs = spansOf(gx, core.w); const ys = spansOf(gy, core.d);
  if (!xs.length || !ys.length) return core;
  const cx0 = core.x + core.w / 2; const cy0 = core.y + core.d / 2;
  let best = null;
  const ranked = [];
  xs.forEach((X) => ys.forEach((Y) => {
    const cand = { x: X.pos, y: Y.pos, w: X.size, d: Y.size };
    if (cand.x < -0.01 || cand.y < -0.01 || cand.x + cand.w > plate.width + 0.01 || cand.y + cand.d > plate.depth + 0.01) return;
    if (keepOut.some((b) => overlapArea(cand, b) > 0.01)) return;
    if (others.some((o) => o && overlapArea(cand, o) > 0.01)) return;
    // 지금 자리와 가까울수록, 크기가 원래와 비슷할수록(너무 큰 칸은 피함)
    const score = Math.hypot(cand.x + cand.w / 2 - cx0, cand.y + cand.d / 2 - cy0)
      + Math.abs(cand.w - core.w) * 0.6 + Math.abs(cand.d - core.d) * 0.6;
    if (opts.all) ranked.push({ cand, score });
    if (!best || score < best.score) best = { cand, score };
  }));
  const r2 = (v) => Math.round(v * 100) / 100;
  const make = (b) => ({ ...core, x: r2(b.cand.x), y: r2(b.cand.y), w: r2(b.cand.w), d: r2(b.cand.d), grid: true });
  if (opts.all) {
    ranked.sort((p, q) => p.score - q.score);
    const seen = new Set();
    return ranked.filter((r) => { const k = `${r2(r.cand.x)}|${r2(r.cand.y)}|${r2(r.cand.w)}|${r2(r.cand.d)}`; if (seen.has(k)) return false; seen.add(k); return true; })
      .slice(0, opts.all).map(make);
  }
  if (!best) return core;
  return make(best);
}

export function nudgeCoresClearOfRamps(cores, ramps, plate, buildings, opts = {}) {
  // opts.free: 사용자가 직접 옮긴 코어 — 격자 칸으로 튀지 않고 램프 면에 바짝 붙인다
  const free = Boolean(opts.free);
  if (!plate || !(cores || []).length || !(ramps || []).length) {
    return (cores || []).map((c) => ({ ...c }));
  }
  // full: 사방 6m 비움(자동 배치 기본). ends: 램프 진행 방향 양 끝만 6m, 옆면은 0.3m
  // → 사용자가 코어를 램프 옆면에 붙여 놓으면(0.6m 안) 그 코어는 ends 기준으로만 밀어 옆에 붙은 채 둔다.
  const SIDE = free ? 0 : 0.3;
  const inflate = (r, mode) => {
    if (!r || !(r.w > 0.05) || !(r.d > 0.05)) return null;
    const alongX = r.w >= r.d;
    const ex = mode === "ends" ? (alongX ? AISLE : SIDE) : AISLE;
    const ey = mode === "ends" ? (alongX ? SIDE : AISLE) : AISLE;
    return { x: r.x - ex, y: r.y - ey, w: r.w + 2 * ex, d: r.d + 2 * ey };
  };
  const raws = [];
  for (const ramp of ramps) {
    if (!ramp) continue;
    try {
      const shape = rampShape(ramp, plate);
      const pieces = (shape && shape.pieces) || [];
      if (pieces.length) pieces.forEach((p) => raws.push(p));
      else if (shape && shape.footprint) raws.push(shape.footprint);
      if (free && pieces.length) continue;   // 실제 램프 조각 기준으로만 붙임(점유 상자가 조각보다 두꺼워 틈이 생김)
    } catch (e) { /* ignore shape errors */ }
    const fp = rampFootprint(ramp, plate);
    if (fp && fp.w > 0.05 && fp.d > 0.05) raws.push(withArrivalZone(fp, ramp, plate) || fp);
  }
  const boxesFor = (mode) => raws.map((r) => inflate(r, mode)).filter(Boolean);
  const fullBoxes = boxesFor("full");
  // free: 램프 조각 자체 + 사슬의 진짜 양 끝(진입·도착) 앞 6m만 비운다. 곡선 조각 옆면까지 6m 키우지 않음.
  const endBoxes = free ? freeRampBoxes(ramps, plate) || boxesFor("ends") : boxesFor("ends");
  if (!fullBoxes.length) return cores.map((c) => ({ ...c }));
  const attached = (c) => raws.some((r) => {
    if (overlapArea(c, r) > 0.01) return false;
    const gx = Math.max(r.x - (c.x + c.w), c.x - (r.x + r.w));
    const gy = Math.max(r.y - (c.y + c.d), c.y - (r.y + r.d));
    const ox = Math.min(c.x + c.w, r.x + r.w) - Math.max(c.x, r.x);
    const oy = Math.min(c.y + c.d, r.y + r.d) - Math.max(c.y, r.y);
    return (gx >= -0.01 && gx <= 0.6 && oy >= 1) || (gy >= -0.01 && gy <= 0.6 && ox >= 1);
  });

  const lines = plate.spacing > 0 ? coreGridLines(plate) : null;
  const list = cores.map((c) => ({ ...c }));
  if (free) {
    // 사용자가 끈 코어: 램프(조각·진입/도착 6m)와 안 겹치는 자리 중 끈 자리에서 가장 가까운 곳에 멈춘다(부딪히면 그 면에 붙음).
    const hits = (c) => endBoxes.some((bx) => overlapArea(c, bx) > 0.01);
    return list.map((core0) => {
      let core = clampCore(core0, plate);
      if (hits(core)) {
        const xs = new Set([core.x]); const ys = new Set([core.y]);
        endBoxes.forEach((bx) => { xs.add(bx.x - core.w); xs.add(bx.x + bx.w); ys.add(bx.y - core.d); ys.add(bx.y + bx.d); });
        let best = null;
        xs.forEach((x) => ys.forEach((y) => {
          if (x < -1e-6 || y < -1e-6 || x + core.w > plate.width + 1e-6 || y + core.d > plate.depth + 1e-6) return;
          const c = { ...core, x, y };
          if (hits(c)) return;
          const dist = Math.hypot(x - core0.x, y - core0.y);
          if (!best || dist < best.dist - 1e-9) best = { c, dist };
        }));
        if (best) core = clampCore(best.c, plate);
      }
      // 램프 면과 3m 안으로 떨어져 있으면 바짝 붙인다(붙인 자리가 램프와 겹치면 그대로). 격자 맞춤 중이면 안 붙임.
      if (!opts.keepGrid) for (const r of endBoxes.slice(0, raws.length ? endBoxes.length : 0)) {
        const oy = Math.min(core.y + core.d, r.y + r.d) - Math.max(core.y, r.y);
        const ox = Math.min(core.x + core.w, r.x + r.w) - Math.max(core.x, r.x);
        const tries = [];
        if (oy >= 1) { tries.push(["x", -(core.x - (r.x + r.w))], ["x", r.x - (core.x + core.w)]); }
        if (ox >= 1) { tries.push(["y", -(core.y - (r.y + r.d))], ["y", r.y - (core.y + core.d)]); }
        for (const [axis, mv] of tries) {
          if (!(Math.abs(mv) > 0.01 && Math.abs(mv) < AISLE / 2)) continue;
          // mv 부호: 램프 쪽으로 다가가는 방향만
          const cand = clampCore({ ...core, [axis]: core[axis] + mv }, plate);
          if (!hits(cand)) core = cand;
        }
      }
      return core;
    });
  }
  for (let pass = 0; pass < 2; pass += 1) {
    for (let i = 0; i < list.length; i += 1) {
      let core = list[i];
      const others = list.filter((_, j) => j !== i);
      // 타워 footprint가 있으면 그 기준으로도 램프 이격 검사
      const building = (buildings || []).find((b) => b && b.id === core.buildingId);
      const hasTower = Boolean(building && building.blockUnder !== false && building.tower);
      const boxes = endBoxes;
      for (const box of boxes) {
        // 코어가 앞 상자에서 밀렸으면 probe도 새 자리 기준(예전엔 처음 자리로 다시 밀어 엉뚱하게 튐)
        const probe = hasTower
          ? { x: core.x + (building.tower.dx || 0), y: core.y + (building.tower.dy || 0), w: building.tower.w, d: building.tower.d }
          : core;
        if (overlapArea(probe, box) < 0.01 && overlapArea(core, box) < 0.01) continue;
        // probe(타워) 기준으로 밀기 위해 임시 코어를 probe 크기로 옮긴 뒤 다시 코어 좌표로 환산
        if (probe !== core && overlapArea(probe, box) >= 0.01) {
          const pushed = pushOutOf({ ...core, x: probe.x, y: probe.y, w: probe.w, d: probe.d, grid: false }, box, plate, null, others);
          const dx = pushed.x - probe.x;
          const dy = pushed.y - probe.y;
          core = clampCore({ ...core, x: core.x + dx, y: core.y + dy }, plate);
        } else if (overlapArea(core, box) >= 0.01) {
          if (free) {
            const g = core.grid;
            core = { ...pushOutOf({ ...core, grid: false }, box, plate, null, others, true) };
            if (g != null) core.grid = g;
          } else core = pushOutOf(core, box, plate, lines, others);
        }
      }
      // 옆면 틈이 0.6~6m면 차가 못 지나가는 좁은 틈 → 6m로 벌리거나(안 되면) 옆면에 붙임
      for (const r of raws) {
        const oy = Math.min(core.y + core.d, r.y + r.d) - Math.max(core.y, r.y);
        const ox = Math.min(core.x + core.w, r.x + r.w) - Math.max(core.x, r.x);
        const gR = core.x - (r.x + r.w); const gL = r.x - (core.x + core.w);
        const gT = core.y - (r.y + r.d); const gB = r.y - (core.y + core.d);
        const fix = (gap, axis, sign) => {
          if (!(gap > (free ? 0.01 : 0.6) && gap < AISLE - 0.01)) return;
          if (free) {
            // 사용자가 둔 코어: 3m 안이면 바짝 붙이고, 아니면 6m로 벌림 — 단 옮긴 자리가 램프(곡선 조각 포함)와 겹치면 그대로 둔다
            const cand = clampCore({ ...core, [axis]: core[axis] + (gap < AISLE / 2 ? -sign * gap : sign * (AISLE - gap)) }, plate);
            if (!endBoxes.some((bx) => overlapArea(cand, bx) > 0.01)) core = cand;
            return;
          }
          const away = clampCore({ ...core, [axis]: core[axis] + sign * (AISLE - gap) }, plate);
          const movedAway = Math.abs(away[axis] - core[axis] - sign * (AISLE - gap)) < 0.05;
          core = movedAway ? away : clampCore({ ...core, [axis]: core[axis] - sign * (gap - SIDE) }, plate);
        };
        if (oy >= 1) { fix(gR, "x", 1); fix(gL, "x", -1); }
        if (ox >= 1) { fix(gT, "y", 1); fix(gB, "y", -1); }
      }
      list[i] = clampCore(core, plate);
    }
  }
  return list;
}

export function spaceCoresForTowers(cores, buildings, plate, gap = AISLE) {
  const list = (cores || []).map((c) => ({ ...c }));
  const buildingCores = () => list.filter((c) => (c.kind || "building") !== "stair");
  for (let pass = 0; pass < 8; pass += 1) {
    let moved = false;
    const bcores = buildingCores();
    for (let i = 0; i < bcores.length; i += 1) {
      for (let j = i + 1; j < bcores.length; j += 1) {
        const a = bcores[i];
        const b = bcores[j];
        const ba = (buildings || []).find((x) => x.id === a.buildingId);
        const bb = (buildings || []).find((x) => x.id === b.buildingId);
        if (!ba?.tower || !bb?.tower) continue;
        if (ba.blockUnder === false || bb.blockUnder === false) continue;
        const ta = { x: a.x + (ba.tower.dx || 0), y: a.y + (ba.tower.dy || 0), w: ba.tower.w, d: ba.tower.d };
        const tb = { x: b.x + (bb.tower.dx || 0), y: b.y + (bb.tower.dy || 0), w: bb.tower.w, d: bb.tower.d };
        const overlapX = Math.min(ta.x + ta.w, tb.x + tb.w) - Math.max(ta.x, tb.x);
        const overlapY = Math.min(ta.y + ta.d, tb.y + tb.d) - Math.max(ta.y, tb.y);
        const sepX = -overlapX;
        const sepY = -overlapY;
        // 겹침이거나 간격 < gap
        const needPush = (overlapX > 0 && overlapY > 0) || (overlapX > -gap && overlapY > 0) || (overlapY > -gap && overlapX > 0);
        if (!needPush) continue;
        const pushX = overlapX > 0 ? (overlapX + gap) / 2 : (gap + overlapX) / 2;
        const pushY = overlapY > 0 ? (overlapY + gap) / 2 : (gap + overlapY) / 2;
        // 더 적게 움직이는 축으로 민다.
        if (Math.abs(pushX) <= Math.abs(pushY) || sepY >= gap) {
          const dir = (ta.x + ta.w / 2) <= (tb.x + tb.w / 2) ? -1 : 1;
          a.x += dir * pushX;
          b.x -= dir * pushX;
        } else {
          const dir = (ta.y + ta.d / 2) <= (tb.y + tb.d / 2) ? -1 : 1;
          a.y += dir * pushY;
          b.y -= dir * pushY;
        }
        moved = true;
      }
    }
    for (let i = 0; i < list.length; i += 1) {
      if ((list[i].kind || "building") === "stair") continue;
      list[i] = clampCore(list[i], plate);
    }
    if (!moved) break;
  }
  return list;
}

function freeCore(plate) {
  const inset = ringInset();
  const innerW = Math.max(4, plate.width - inset * 2);
  const innerD = Math.max(4, plate.depth - inset * 2);
  const area = Math.min(80, innerW * innerD * 0.16);
  const aspect = innerW / innerD;
  let w = Math.sqrt(Math.max(area, 16) * aspect);
  let d = Math.max(area, 16) / w;
  w = clamp(w, 4, innerW);
  d = clamp(d, 4, innerD);
  return clampCore({
    x: inset + (innerW - w) / 2,
    y: inset + (innerD - d) / 2,
    w,
    d,
  }, plate);
}

/**
 * 램프 모양 (직선 / 90° 곡선 / 원형).
 * 근거: 주차장법 시행규칙 제6조①5 (나: 내변반경 6m, 다: 곡선 2차로 6.5m, 라: 직선 17%·곡선 14%, 바: 도로변 3m).
 * form: auto|straight|curve90|spiral (ramp.form 또는 plate.rampForm).
 *
 * 반환: { kind: "straight" | "curved" | "spiral", ok, reason, pieces, polygons, path, segments, total, ... }
 */
export const RAMP_R_IN = 6;
export const RAMP_CURVE_W = 6.5;

export function rampShape(ramp, plate) {
  // 사슬로 바뀐 램프는 길이가 legacy·모듈에만 있음 → 그대로 두면 길이 없이 곡선으로 그려져 추천(직선)과 달라짐
  if (ramp && !(Number(ramp.length) > 0)) {
    const L = Number(ramp.legacy && ramp.legacy.length)
      || (Array.isArray(ramp.modules) && ramp.modules.length === 1 && ramp.modules[0].type === "straight" ? Number(ramp.modules[0].length) : 0);
    if (L > 0) ramp = { ...ramp, length: L };
  }
  // (2026-11-30) 같은 램프·평면이면 결과 재사용(곡선 형상 계산이 무거워 검사마다 다시 하면 느림). 결과는 복사해서 돌려줌.
  let key = null;
  try {
    key = JSON.stringify([ramp, plate && [plate.width, plate.depth, plate.inner, plate.siteMargin, plate.siteMargins, plate.floorHeight,
      plate.legalStalls, plate.rampForm, plate.lowerRampForm, plate.columnWidth, plate.columnDepth, plate.minClear, plate.spacing,
      plate.polygon, plate.stallRules && plate.stallRules.legalStalls]]);
  } catch (e) { key = null; }
  if (key && SHAPE_CACHE.has(key)) return structuredCloneSafe(SHAPE_CACHE.get(key));
  const res = withGap(ramp, plate, rampShapeRaw);
  if (key) {
    if (SHAPE_CACHE.size > 400) SHAPE_CACHE.clear();
    SHAPE_CACHE.set(key, structuredCloneSafe(res));
  }
  return res;
}
const SHAPE_CACHE = new Map();
function structuredCloneSafe(v) {
  try { return typeof structuredClone === "function" ? structuredClone(v) : JSON.parse(JSON.stringify(v)); } catch (e) { return v; }
}
function rampShapeRaw(ramp, plate) {
  const form = rampFormOf(ramp, plate && plate.rampForm);
  // 외부형 «외곽 회전»은 아래 90·직선·90 / 180 진입으로 처리(주차선 밖에서 돌아 들어옴).
  if (form === "spiral" && (ramp.placement || "internal") !== "external") {
    const spiral = spiralRampShape(ramp, plate);
    // 내부 외곽 회전: 평면 안 가장자리만
    const pathOut = (spiral.path || []).some((pt) => (
      pt.x < -0.05 || pt.y < -0.05
      || pt.x > plate.width + 0.05 || pt.y > plate.depth + 0.05
    ));
    const piecesOut = (spiral.pieces || []).some((box) => (
      box.x < -0.6 || box.y < -0.6
      || box.x + box.w > plate.width + 0.6
      || box.y + box.d > plate.depth + 0.6
    ));
    const outside = pathOut || piecesOut;
    if (spiral.ok && !outside) return spiral;
    // 직선/90°로 대체해 끼어 든 팬 메시를 막는다
    let alt = rampShapeRaw({ ...ramp, form: "auto" }, { ...plate, rampForm: "auto" });
    if (!alt.ok) {
      const vertical = ramp.edge === "n" || ramp.edge === "s";
      const across = vertical ? plate.depth : plate.width;
      const maxL = Math.max(6, across - insetOf(ramp) - 6);
      alt = rampShapeRaw(
        { ...ramp, form: "straight", length: Math.min(Number(ramp.length) || maxL, maxL) },
        { ...plate, rampForm: "straight" },
      );
    }
    return {
      ...alt,
      ok: true,
      reason: spiral.reason || (outside
        ? "외곽 회전 경로가 평면을 벗어나 자동 형태로 대체했습니다"
        : "외곽 회전 램프를 이 평면에 둘 수 없어 자동 형태로 대체했습니다"),
      fallbackFrom: "spiral",
    };
  }

  const box = rampFootprint(ramp, plate);
  const H = floorHeightOf(plate);
  const tr = rampTransitions(plate, ramp.level === "lower" ? "lower" : "ground");
  const toLocal = localFrame(ramp.edge, plate);
  const straight = {
    kind: "straight", ok: true, reason: "",
    pieces: [box],
    polygons: [rectPoly(box)],
    path: [],
    segments: [],
    total: ramp.length,
    approach: null,
    lip: null,
  };

  const external = (ramp.placement || "internal") === "external";
  const helpers = { localFrame, arcSectors, straightDrop, straightSegments, rectPoly };
  // (2026-12-01) 평면 안 층간 U자: 바깥 U 모양을 안쪽으로 옮겨 곡선 끝이 외벽에 닿게
  if (ramp.insideU && form === "outer9090") return externalBend9090Shape(ramp, plate, helpers);
  // 외부형: 직선+90°(출입) / 90·직선·90(U) / 180° 나선 / 구 spiral→180 나선
  if (external && (form === "curve90" || form === "outer9090" || form === "outer180" || form === "spiral")) {
    if (form === "outer180" || form === "spiral") {
      const u = externalUTurn180Shape(ramp, plate, helpers);
      if (u.ok) return u;
      const bend = externalBend9090Shape(ramp, plate, helpers);
      if (bend.ok) return { ...bend, fallbackFrom: form };
      return { ...externalCurve90Shape(ramp, plate, helpers), fallbackFrom: form };
    }
    if (form === "outer9090") {
      const bend = externalBend9090Shape(ramp, plate, helpers);
      if (bend.ok) return bend;
      const u = externalUTurn180Shape(ramp, plate, helpers);
      if (u.ok) return { ...u, reason: bend.reason || u.reason, fallbackFrom: form };
      return { ...externalCurve90Shape(ramp, plate, helpers), fallbackFrom: form };
    }
    // curve90 = 직선 후 90° (출입 참조)
    return externalCurve90Shape(ramp, plate, helpers);
  }
  if (external) {
    const L = ramp.length;
    // (2026-11-29) 이격보다 길면 시작점을 이격선 안(0.3m)에 두고 남는 길이(over)는 건물 안으로 이어진다
    const mEdge = siteMarginsOf(plate)[ramp.edge] ?? 20;
    const out = Math.min(L, Math.max(3, mEdge - 0.3));
    const over = round3(L - out);
    const segs = straightSegments(L, tr, H);
    let acc = 0;
    let dropAcc = 0;
    straight.path = [{ ...toLocal.pt(ramp.t, -out, 0), h: 0 }];
    segs.forEach((seg) => {
      acc += seg.length;
      dropAcc += seg.drop;
      straight.path.push({ ...toLocal.pt(ramp.t, -out + acc, acc), h: round3(Math.min(H, dropAcc)) });
    });
    straight.segments = segs;
    if (over > 0.05) {
      const half = (ramp.width || AISLE) / 2;
      const outside = toLocal.rect({ u0: ramp.t - half, u1: ramp.t + half, v0: -out, v1: 0 });
      const inner = toLocal.rect({ u0: ramp.t - half, u1: ramp.t + half, v0: 0, v1: over });
      const all = toLocal.rect({ u0: ramp.t - half, u1: ramp.t + half, v0: -out, v1: over });
      straight.pieces = [outside, inner];
      straight.polygons = [rectPoly(all)];
      straight.footprint = all;
      straight.inside = over;
      // 건물 안으로 들어온 부분은 칸·차로를 비움(엔진: mouths lip)
      straight.mouths = [{ u: ramp.t, lip: inner, role: "in" }];
      straight.externalCurve = true;
    }
    return straight;
  }

  const vertical = ramp.edge === "n" || ramp.edge === "s";
  const across = vertical ? plate.depth : plate.width;
  const along = vertical ? plate.width : plate.depth;
  const need = minStraightRampLength(H, tr);
  const v0 = insetOf(ramp);                             // 경사 시작 (외벽에서 11m, 도로 쪽 벽 줄 없는 안은 6m)
  // 직선 램프는 반대쪽 벽 앞 6m(도착 후 꺾는 자리)까지 쓸 수 있다. 그 자리는 반대쪽 순환 차로와 이어지고,
  // 램프 줄에 걸린 반대쪽 주차칸 몇 칸만 빠진다. 곡선으로 꺾는 것보다 버리는 면적이 훨씬 적다.
  const maxStraight = across - v0 - AISLE;
  const wantStraight = form === "straight" || (form === "auto" && Math.max(ramp.length, need) <= maxStraight + 1e-6);
  if (wantStraight && form !== "curve90") {
    const L = ramp.length;
    const segs = straightSegments(L, tr, H);
    let acc = 0;
    let dropAcc = 0;
    straight.path = [{ ...toLocal.pt(ramp.t, v0, 0), h: 0 }];
    segs.forEach((seg) => {
      acc += seg.length;
      dropAcc += seg.drop;
      straight.path.push({ ...toLocal.pt(ramp.t, v0 + acc, acc), h: round3(Math.min(H, dropAcc)) });
    });
    straight.segments = segs;
    if (form === "straight" && Math.max(ramp.length, need) > maxStraight + 1e-6) {
      straight.ok = false;
      straight.reason = "직선 램프 길이가 평면 깊이를 넘습니다(곡선·원형을 선택하세요)";
    }
    return straight;
  }

  const W = Math.max(AISLE, ramp.width || AISLE, RAMP_CURVE_W);   // 곡선 포함 램프는 전 구간 6.5m
  const Wc = W;
  const Ri = RAMP_R_IN;
  const sgn = ramp.t <= along / 2 ? 1 : -1;           // 가운데 쪽으로 꺾는다
  const Rc = Ri + W / 2;                                // 직선 중심선 ~ 곡선 중심
  // 곡선 뒤 직선(도착 차선)을 반대쪽 벽에 붙인다 → 첫 직선이 세로 길이를 끝까지 쓰고 모서리를 버리지 않는다.
  const farCenter = across - Wc / 2;
  const s1 = round1(farCenter - Rc - v0);               // 첫 직선 길이
  const uc = ramp.t + sgn * Rc;
  const vc = v0 + s1;
  const arcR = Ri + Wc / 2;
  const arc = (Math.PI / 2) * arcR;
  const drop1Max = straightDrop(s1, tr.top);
  const dropArcMax = arc * RAMP_SLOPE_CURVE;
  const bottomDrop = Math.min(H, tr.bottom * GENTLE_SLOPE);     // 아랫부분 완화구간(오목형)에서 내려가는 높이
  const rest = Math.max(0, H - bottomDrop - drop1Max - dropArcMax);
  // 직선+곡선만으로 더 내려갈 수 있으면 그만큼 완만하게 만든다(경사를 같은 비율로 낮춤).
  const ease = rest > 0 ? 1 : Math.max(0, H - bottomDrop) / (drop1Max + dropArcMax);
  const dropArc = dropArcMax * ease;
  const s2main = rest > 0 ? Math.ceil((rest / RAMP_SLOPE_STRAIGHT) * 10) / 10 : 0;
  const s2 = round1(s2main + tr.bottom);                    // 곡선 뒤 직선 = 본 경사 + 아랫부분 완화구간
  const uEnd = uc + sgn * s2;
  const laneV0 = vc + Ri;
  const laneV1 = vc + Ri + W;

  let reason = "";
  if (s1 < tr.top + 1) reason = "주차장 깊이가 짧아 곡선 램프를 둘 수 없습니다";
  const exitFar = uEnd + sgn * AISLE;
  if (!reason && (exitFar < STALL_D - 1e-6 || exitFar > along - STALL_D + 1e-6)) reason = "곡선 뒤 직선 램프가 들어갈 길이가 부족합니다";

  const piecesLocal = [
    { u0: ramp.t - W / 2, u1: ramp.t + W / 2, v0, v1: v0 + s1 },
    ...arcSectors(uc, vc, Ri, Ri + Wc, sgn, 3),
  ];
  if (s2 > 0) piecesLocal.push({ u0: Math.min(uc, uEnd), u1: Math.max(uc, uEnd), v0: laneV0, v1: laneV1 });
  const pieces = piecesLocal.map(toLocal.rect);

  const arcPoly = [];
  const steps = 16;
  for (let i = 0; i <= steps; i += 1) {
    const th = Math.PI - (i / steps) * (Math.PI / 2);
    arcPoly.push(toLocal.pt(uc + sgn * (Ri + Wc) * Math.cos(th), vc + (Ri + Wc) * Math.sin(th)));
  }
  for (let i = steps; i >= 0; i -= 1) {
    const th = Math.PI - (i / steps) * (Math.PI / 2);
    arcPoly.push(toLocal.pt(uc + sgn * Ri * Math.cos(th), vc + Ri * Math.sin(th)));
  }
  const polygons = [rectPoly(pieces[0]), arcPoly];
  if (s2 > 0) polygons.push(rectPoly(pieces[pieces.length - 1]));

  // 중심선 (3D 경사면용). s = 출발점부터 누적 길이, h = 누적 하강 높이
  const at = (p, h) => ({ ...p, h: round3(h) });
  const path = [at(toLocal.pt(ramp.t, v0, 0), 0)];
  if (tr.top > 0 && s1 > tr.top) path.push(at(toLocal.pt(ramp.t, v0 + tr.top, tr.top), straightDrop(tr.top, tr.top) * ease));
  path.push(at(toLocal.pt(ramp.t, v0 + s1, s1), drop1Max * ease));
  for (let i = 1; i <= steps; i += 1) {
    const th = Math.PI - (i / steps) * (Math.PI / 2);
    path.push(at(toLocal.pt(uc + sgn * Rc * Math.cos(th), vc + Rc * Math.sin(th), s1 + arc * (i / steps)), (drop1Max + dropArcMax * (i / steps)) * ease));
  }
  if (s2main > 0) path.push(at(toLocal.pt(uc + sgn * s2main, vc + Rc, s1 + arc + s2main), H - bottomDrop));
  if (s2 > 0) path.push(at(toLocal.pt(uEnd, vc + Rc, s1 + arc + s2), H));

  // 도착 자리: 차선 끝에서 차로 폭만큼, 반대쪽 순환 차로부터 벽까지 터서 순환 차로로 이어 준다.
  const farStart = across - (STALL_D + AISLE);
  const approach = toLocal.rect({ u0: Math.min(uEnd, exitFar), u1: Math.max(uEnd, exitFar), v0: Math.min(farStart, laneV0), v1: Math.max(across, laneV1) });
  const lipU = sgn > 0 ? [uEnd - 0.2, uEnd + 1.0] : [uEnd - 1.0, uEnd + 0.2];
  const lip = toLocal.rect({ u0: lipU[0], u1: lipU[1], v0: laneV0, v1: laneV1 });
  const segments = straightSegments(s1, { ...tr, bottom: 0 }, H)
    .map((seg) => ({ ...seg, drop: round3(seg.drop * ease) }))
    .concat([{ name: "곡선", length: round1(arc), drop: round3(dropArc) }]);
  segments.forEach((seg) => { seg.slope = seg.length ? round3(seg.drop / seg.length) : 0; });
  if (s2main > 0) segments.push({ name: "곡선 뒤 직선", length: s2main, drop: round3(rest), slope: round3(rest / s2main) });
  if (tr.bottom > 0) segments.push({ name: "완화구간(오목형)", length: tr.bottom, drop: round3(bottomDrop), slope: round3(bottomDrop / tr.bottom) });

  return {
    kind: "curved", ok: !reason, reason,
    pieces, polygons, path, segments,
    total: round1(s1 + arc + s2),
    approach, lip, turn: sgn,
  };
}

/** 처음 top m는 8.5%, 나머지는 17%로 length m를 갈 때 내려가는 높이 */
function straightDrop(length, top) {
  const g = Math.min(length, top);
  return g * GENTLE_SLOPE + Math.max(0, length - top) * RAMP_SLOPE_STRAIGHT;
}

/** 직선 램프 구간: 윗부분 완화(8.5%) → 본 경사 → 아랫부분 완화(8.5%) */
function straightSegments(length, trans, H = FLOOR_H) {
  const { top, bottom } = transOf(trans);
  const gentle = trans && typeof trans === "object" ? trans.gentle !== false : trans !== false;
  length = Math.max(0, length);
  const t = Math.min(length, top);
  const b = Math.min(Math.max(0, length - t), bottom);
  const main = Math.max(0, length - t - b);
  const easeDrop = (t + b) * GENTLE_SLOPE;
  const out = [];
  if (t > 0) {
    const name = gentle && top >= GENTLE_LEN ? "도로변 완경사·완화(볼록형)" : "완화구간(볼록형)";
    out.push({ name, length: round1(t), drop: round3(t * GENTLE_SLOPE) });
  }
  if (main > 0) out.push({ name: "직선", length: round1(main), drop: round3(Math.min(Math.max(0, H - easeDrop), main * RAMP_SLOPE_STRAIGHT)) });
  if (b > 0) out.push({ name: "완화구간(오목형)", length: round1(b), drop: round3(b * GENTLE_SLOPE) });
  return out;
}

/** 1/4 원환을 각도 구간별 사각형 여러 개로 덮는다 (사각형 기반 충돌 검사용). */
function arcSectors(uc, vc, r0, r1, sgn, count) {
  const out = [];
  for (let k = 0; k < count; k += 1) {
    const a0 = Math.PI - (k / count) * (Math.PI / 2);
    const a1 = Math.PI - ((k + 1) / count) * (Math.PI / 2);
    const us = [];
    const vs = [];
    for (let i = 0; i <= 4; i += 1) {
      const th = a0 + (a1 - a0) * (i / 4);
      [r0, r1].forEach((r) => {
        us.push(uc + sgn * r * Math.cos(th));
        vs.push(vc + r * Math.sin(th));
      });
    }
    out.push({ u0: Math.min(...us), u1: Math.max(...us), v0: Math.min(...vs), v1: Math.max(...vs) });
  }
  return out;
}

/** 램프 변 기준 좌표(u: 변을 따라, v: 변에서 안쪽으로) → 평면 좌표 */
function localFrame(edge, plate) {
  const pt = (u, v, s) => {
    const p = edge === "s" ? { x: u, y: v }
      : edge === "n" ? { x: u, y: plate.depth - v }
        : edge === "w" ? { x: v, y: u }
          : { x: plate.width - v, y: u };
    if (s != null) p.s = s;
    return p;
  };
  const rect = ({ u0, u1, v0, v1 }) => {
    const a = pt(u0, v0);
    const b = pt(u1, v1);
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    return { x: round3(x), y: round3(y), w: round3(Math.abs(a.x - b.x)), d: round3(Math.abs(a.y - b.y)) };
  };
  return { pt, rect };
}

function rectPoly(r) {
  return [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.d }, { x: r.x, y: r.y + r.d }];
}

/**
 * 내부형 램프의 경사는 외벽이 아니라 외곽 주차줄 + 순환 차로(11m) 안쪽에서 시작한다. (수정 2026-11-10)
 * 모든 지하층에서 램프가 같은 자리에 겹치므로, 아래층에 도착한 차가 순환 차로를 한 바퀴 돌아
 * 모서리에서 같은 위치의 램프 입구로 들어갈 수 있게 하기 위해서다. 지상에서는 도로에서 이 11m를 평지로 진입한다.
 */
export let RAMP_INSET = STALL_D + AISLE;
// 램프 경사 시작 위치(벽에서): 기본은 벽 쪽 줄 + 순환 차로 뒤. 도로 쪽 벽 줄을 뺀 안은 ramp.inset(= 차로 폭)으로 기록.
function insetOf(ramp) {
  return ramp && ramp.inset != null ? ramp.inset : RAMP_INSET;
}   // 줄 깊이(STALL_D)가 바뀌면 layoutParking에서 다시 맞춘다

export function rampFootprint(ramp, plate) {
  return withGap(ramp, plate, rampFootprintRaw);
}

/** 모듈 사슬 AABB — length/t가 비어도 좌표가 NaN이 되지 않게. */
export function moduleRects(ramp) {
  try {
    return (buildChain(ramp).modules || []).flatMap((m) => m.rects || []).filter((r) => (
      Number.isFinite(r?.x) && Number.isFinite(r?.y) && r.w > 0.05 && r.d > 0.05
    )).map((r) => ({ x: round3(r.x), y: round3(r.y), w: round3(r.w), d: round3(r.d) }));
  } catch (e) { return []; }
}
function moduleFootprintAabb(ramp) {
  if (!ramp?.modules?.length) return null;
  try {
    const chain = buildChain(ramp);
    const rects = (chain.modules || []).flatMap((m) => m.rects || []).filter((r) => (
      Number.isFinite(r?.x) && Number.isFinite(r?.y) && Number.isFinite(r?.w) && Number.isFinite(r?.d)
    ));
    if (!rects.length) return null;
    const x0 = Math.min(...rects.map((r) => r.x));
    const y0 = Math.min(...rects.map((r) => r.y));
    const x1 = Math.max(...rects.map((r) => r.x + r.w));
    const y1 = Math.max(...rects.map((r) => r.y + r.d));
    return { x: round3(x0), y: round3(y0), w: round3(x1 - x0), d: round3(y1 - y0) };
  } catch (e) {
    return null;
  }
}

function rampFootprintRaw(ramp, plate) {
  const form = rampFormOf(ramp, plate && plate.rampForm);
  const external = (ramp.placement || "internal") === "external";
  // 외곽·외부 곡선은 shape.footprint를 우선(직선 모듈 AABB가 180° 자리를 가로채지 않게)
  if (form === "spiral" || form === "outer180" || form === "outer9090" || (external && form === "curve90")) {
    try {
      const shape = rampShapeRaw(ramp, plate);
      if (shape?.footprint && shape.footprint.w > 0.05 && shape.footprint.d > 0.05) {
        return shape.footprint;
      }
      const ps = shape?.pieces || [];
      if (ps.length) {
        const x0 = Math.min(...ps.map((p) => p.x));
        const y0 = Math.min(...ps.map((p) => p.y));
        const x1 = Math.max(...ps.map((p) => p.x + p.w));
        const y1 = Math.max(...ps.map((p) => p.y + p.d));
        if (Number.isFinite(x0) && Number.isFinite(y0) && x1 > x0 && y1 > y0) {
          return { x: x0, y: y0, w: x1 - x0, d: y1 - y0 };
        }
      }
    } catch (e) { /* 직선 footprint로 하락 */ }
  }

  // 모듈 사슬이 있으면 AABB를 우선 (length 누락 시 NaN 방지)
  const modBox = moduleFootprintAabb(ramp);
  if (modBox && modBox.w > 0.05 && modBox.d > 0.05) return modBox;

  if (form === "spiral") {
    const shape = spiralRampShape(ramp, plate);
    if (shape.ok) return shape.footprint || shape.pieces[0];
    // 실패 시 직선 footprint로 (깨진 외곽 AABB가 주차 영역을 삼키지 않게)
  }
  if (external && form === "curve90") {
    const shape = externalCurve90Shape(ramp, plate, {
      localFrame, arcSectors, straightDrop, straightSegments, rectPoly,
    });
    if (shape.footprint) return shape.footprint;
    // pieces 전체 AABB
    const ps = shape.pieces || [];
    if (ps.length) {
      const x0 = Math.min(...ps.map((p) => p.x));
      const y0 = Math.min(...ps.map((p) => p.y));
      const x1 = Math.max(...ps.map((p) => p.x + p.w));
      const y1 = Math.max(...ps.map((p) => p.y + p.d));
      return { x: x0, y: y0, w: x1 - x0, d: y1 - y0 };
    }
  }
  const edge = ramp.edge || "w";
  const width = Number(ramp.width) || AISLE;
  const length = Number(ramp.length)
    || (Array.isArray(ramp.modules) ? ramp.modules.reduce((s, m) => s + (Number(m.length) || 0), 0) : 0)
    || defaultRampLength(plate, edge);
  const t = Number.isFinite(Number(ramp.t)) ? Number(ramp.t) : (edge === "n" || edge === "s" ? plate.width : plate.depth) / 2;
  const k = insetOf(ramp);
  if (edge === "s") return { x: t - width / 2, y: external ? -length : k, w: width, d: length };
  if (edge === "n") return { x: t - width / 2, y: external ? plate.depth : plate.depth - k - length, w: width, d: length };
  if (edge === "w") return { x: external ? -length : k, y: t - width / 2, w: length, d: width };
  return { x: external ? plate.width : plate.width - k - length, y: t - width / 2, w: length, d: width };
}

/** 내부형 램프 입구(경사 시작) 쪽 경계. 아래층에서 차가 들어오는 곳이다. */
export function rampTopLip(ramp, plate) {
  return withGap(ramp, plate, rampTopLipRaw);
}
function rampTopLipRaw(ramp, plate) {
  if (rampFormOf(ramp, plate && plate.rampForm) === "spiral") {
    const shape = spiralRampShape(ramp, plate);
    if (shape.lip) return shape.lip;
    const box = shape.footprint || rampFootprint(ramp, plate);
    // 외곽 띠 안쪽(평면 중심 쪽)에 진입 띠.
    const cx = plate.width / 2;
    const cy = plate.depth / 2;
    const midX = box.x + box.w / 2;
    const midY = box.y + box.d / 2;
    if (Math.abs(cx - midX) >= Math.abs(cy - midY)) {
      const right = cx > midX;
      return {
        x: right ? box.x + box.w - 0.2 : box.x - 1.0,
        y: box.y + Math.max(0, box.d * 0.2),
        w: 1.2,
        d: Math.max(6, box.d * 0.6),
      };
    }
    const up = cy > midY;
    return {
      x: box.x + Math.max(0, box.w * 0.2),
      y: up ? box.y + box.d - 0.2 : box.y - 1.0,
      w: Math.max(6, box.w * 0.6),
      d: 1.2,
    };
  }
  const k = insetOf(ramp);
  const half = ramp.width / 2;
  if (ramp.edge === "w") return { x: k - 1.0, y: ramp.t - half, w: 1.2, d: ramp.width };
  if (ramp.edge === "e") return { x: plate.width - k - 0.2, y: ramp.t - half, w: 1.2, d: ramp.width };
  if (ramp.edge === "s") return { x: ramp.t - half, y: k - 1.0, w: ramp.width, d: 1.2 };
  return { x: ramp.t - half, y: plate.depth - k - 0.2, w: ramp.width, d: 1.2 };
}

export function defaultRampLength(plate, edge) {
  const span = edge === "n" || edge === "s" ? plate.depth : plate.width;
  // 램프 길이는 층고와 법정 경사(직선 17%·완화구간)로 정한 최소 길이로 고정한다. 깊이가 모자라면 곡선(14%)으로 꺾는다.
  void span;
  return round1(Math.max(AISLE, minStraightRampLength(floorHeightOf(plate), rampTransitions(plate))));
}

/** 코어가 램프와 겹치면 가장 적게 움직이는 방향으로 램프 옆에 붙인다. */
function withArrivalZone(box, ramp, plate) {
  if (rampShape(ramp, plate).kind !== "straight") return box;
  const z = AISLE;
  const out = { ...box };
  if (ramp.edge === "w") out.w = Math.min(plate.width - box.x, box.w + z);
  else if (ramp.edge === "e") { out.x = Math.max(0, box.x - z); out.w = box.x + box.w - out.x; }
  else if (ramp.edge === "s") out.d = Math.min(plate.depth - box.y, box.d + z);
  else { out.y = Math.max(0, box.y - z); out.d = box.y + box.d - out.y; }
  return out;
}

/** 다른 코어와 겹치거나 차로 폭(AISLE) 미만으로 붙으면 true. others가 비면 false. */
function conflictsOthers(c, others) {
  if (!others || !others.length) return false;
  return others.some((o) => overlapArea(c, o) > 0.01 || rectGap(c, o) < AISLE);
}

/**
 * 램프 박스가 없어도(외부 램프 등) 다른 코어와 겹치거나 6m 미만이면
 * 격자 칸 중 충돌 없는 자리로 옮긴다.
 */
function pushAwayFromOthers(core, plate, lines, others) {
  if (!conflictsOthers(core, others)) return core;
  if (!(lines && core.grid !== false && plate.spacing > 0)) return core;
  const ring = STALL_D + AISLE;
  const nx = core.nx || 1;
  const ny = core.ny || 1;
  let best = null;
  for (let i = 0; i + nx < lines.gx.length; i += 1) {
    for (let j = 0; j + ny < lines.gy.length; j += 1) {
      const c = {
        ...core,
        x: lines.gx[i],
        y: lines.gy[j],
        w: round3(lines.gx[i + nx] - lines.gx[i]),
        d: round3(lines.gy[j + ny] - lines.gy[j]),
      };
      if (c.w < nx * plate.spacing * 0.75 || c.d < ny * plate.spacing * 0.75) continue;
      if (conflictsOthers(c, others)) continue;
      if (c.x < ring - 0.3 || c.y < ring - 0.3 || c.x + c.w > plate.width - ring + 0.3 || c.y + c.d > plate.depth - ring + 0.3) continue;
      const dist = Math.hypot(c.x - core.x, c.y - core.y);
      if (!best || dist < best.dist) best = { c, dist };
    }
  }
  return best ? best.c : core;
}

function pushOutOf(core, box, plate, lines, others, freeMode = false) {
  if (overlapArea(core, box) < 0.01) return core;
  // 실제 격자가 주어지면: 램프와 안 겹치고 순환 차로 안쪽에 들어가는 격자 칸 중 원래 자리에서 가장 가까운 칸
  if (lines && core.grid !== false && plate.spacing > 0) {
    const ring = STALL_D + AISLE;
    const nx = core.nx || 1;
    const ny = core.ny || 1;
    let best = null;
    for (let i = 0; i + nx < lines.gx.length; i += 1) for (let j = 0; j + ny < lines.gy.length; j += 1) {
      const c = { ...core, x: lines.gx[i], y: lines.gy[j], w: round3(lines.gx[i + nx] - lines.gx[i]), d: round3(lines.gy[j + ny] - lines.gy[j]) };
      if (c.w < nx * plate.spacing * 0.75 || c.d < ny * plate.spacing * 0.75) continue;
      if (overlapArea(c, box) > 0.01) continue;
      if (conflictsOthers(c, others)) continue;
      if (c.x < ring - 0.3 || c.y < ring - 0.3 || c.x + c.w > plate.width - ring + 0.3 || c.y + c.d > plate.depth - ring + 0.3) continue;
      const dist = Math.hypot(c.x - core.x, c.y - core.y);
      if (!best || dist < best.dist) best = { c, dist };
    }
    if (best) return best.c;
  }
  // 격자 맞춤 코어는 밀어낸 뒤에도 기둥 면에 맞춘다.
  const colW = plate.columnWidth || COLUMN;
  const colD = plate.columnDepth || colW;
  const { gx, gy } = lines || coreGridLines(plate);
  // 격자 맞춤 코어는 격자선(기둥 중심선)에 맞춘다(코어 1칸 = 기둥 간격).
  const facesX = gx;
  const facesY = gy;
  const snapUp = (faces, min) => faces.filter((f) => f >= min - 1e-6).sort((p, q) => p - q)[0];
  const snapDown = (faces, maxStart) => faces.filter((f) => f <= maxStart + 1e-6).sort((p, q) => q - p)[0];
  const grid = core.grid !== false && plate.spacing > 0;
  // 램프에 바로 붙인 자리(raw)와 기둥 면에 맞춘 자리(snap)를 둘 다 후보로 둔다. 격자 자리를 조금 더 선호.
  const raw = [
    { x: box.x - core.w, y: core.y },
    { x: box.x + box.w, y: core.y },
    { x: core.x, y: box.y - core.d },
    { x: core.x, y: box.y + box.d },
  ].map((m) => ({ ...m, off: grid ? 60 : 0 }));   // 격자 맞춤 코어는 격자 자리를 훨씬 우선
  const snapped = grid ? [
    { x: snapDown(facesX, box.x - core.w), y: core.y },
    { x: snapUp(facesX, box.x + box.w), y: core.y },
    { x: core.x, y: snapDown(facesY, box.y - core.d) },
    { x: core.x, y: snapUp(facesY, box.y + box.d) },
  ].map((m) => ({ ...m, off: 0 })) : [];
  const moves = raw.concat(snapped).filter((m) => Number.isFinite(m.x) && Number.isFinite(m.y)
    && m.x >= -1e-6 && m.y >= -1e-6 && m.x + core.w <= plate.width + 1e-6 && m.y + core.d <= plate.depth + 1e-6
    && !conflictsOthers({ ...core, x: m.x, y: m.y }, others));
  if (!moves.length) return core;
  // 순환 차로(외벽에서 주차 줄 + 차로) 안쪽에 들어가는 자리를 먼저 고른다. 차로를 끊으면 바깥 줄이 통째로 빠진다.
  const ring = STALL_D + AISLE;
  const inside = (m) => m.x >= ring - 0.3 && m.y >= ring - 0.3 && m.x + core.w <= plate.width - ring + 0.3 && m.y + core.d <= plate.depth - ring + 0.3;
  const cost = (m) => (freeMode || inside(m) ? 0 : 1000) + m.off + Math.abs(m.x - core.x) + Math.abs(m.y - core.y);
  moves.sort((a, b) => cost(a) - cost(b));
  const r2 = (v) => Math.round(v * 100) / 100;
  const best = moves[0];
  return { ...core, x: r2(best.x), y: r2(best.y) };
}

export function clampCore(core, plate) {
  // 코어는 평면 안 어디든(외벽·램프 옆에 붙여도) 둘 수 있다. 램프와 겹치면 레이아웃에서 램프 옆으로 밀어낸다.
  const inset = 0;
  const maxW = Math.max(3, plate.width - inset * 2);
  const maxD = Math.max(3, plate.depth - inset * 2);
  const w = clamp(core.w, 3, maxW);
  const d = clamp(core.d, 3, maxD);
  const r2 = (v) => Math.round(v * 100) / 100;   // 격자 맞춤(기둥 면 = 격자선 ± 0.25)이 깨지지 않게 0.01m 단위
  const out = {
    w: r2(w),
    d: r2(d),
    x: r2(clamp(core.x, inset, plate.width - inset - w)),
    y: r2(clamp(core.y, inset, plate.depth - inset - d)),
  };
  if (core.grid != null) out.grid = core.grid;
  if (core.nx) out.nx = core.nx;
  if (core.ny) out.ny = core.ny;
  if (core.kind) out.kind = core.kind;
  if (core.buildingId != null) out.buildingId = core.buildingId;
  if (core.doorSide) out.doorSide = core.doorSide;
  if (core.interior) out.interior = core.interior;
  if (core.interiorEdit) out.interiorEdit = core.interiorEdit;
  if (core.spec) out.spec = core.spec;   // 사용자가 정한 승강기·계단 크기
  if (core.manualSize) out.manualSize = true;   // 손잡이로 크기를 정한 코어(격자 칸으로 다시 늘리지 않음)
  return out;
}

/**
 * 코어 출입문 면 고르기: 이미 차로가 닿는 면 우선, 없으면 긴 면의 바깥(남/동).
 */
export function pickCoreDoorSide(core, aisles, blockRects) {
  if (!core) return "s";
  if (core.interiorEdit && core.interiorEdit.door && core.interiorEdit.door.side) return core.interiorEdit.door.side;   // 사용자가 옮긴 문
  if (core.kind === "stair") return core.doorSide || "s";
  if (core.walkDoor) return core.walkDoor;   // 보행 통로로 이어진 문
  // (2026-11-29 버그 수정) buildingId가 둘 다 없을 때(일반 코어·램프 조각) 엉뚱한 사각형을 고르던 것 — 동 코어일 때만 동 외곽으로
  const face = (core.buildingId != null && (blockRects || []).find((b) => b && b.buildingId === core.buildingId)) || core;
  const order = face.w >= face.d - 0.05 ? ["s", "n", "e", "w"] : ["e", "w", "s", "n"];
  const touched = order.filter((dir) => (aisles || []).some((a) => coreSideTouched(face, a, dir)));
  // (2026-11-29) 일반 코어: 차로에 닿는 면 중 승강기·계단이 실제로 들어가는 면을 먼저 — 최소 크기 코어는 한 방향으로만 맞아서
  // 엉뚱한 면에 문이 나면 안이 찌그러졌다
  if (face === core) {
    const fits = (dir) => { try { return coreSpecFit(core, dir).ok; } catch (e) { return true; } };
    const good = touched.filter(fits);
    if (good.length) return good[0];
    if (!touched.length) { const any = order.filter(fits); if (any.length) return any[0]; }
  }
  if (touched.length) return touched[0];
  return order[0];
}

/**
 * 코어 안 승강기·계단 크기(사용자가 정한 core.spec, 없으면 코어 크기로 자동).
 * elevW: 승강기 폭(문 벽 방향), elevD: 깊이, stairW: 계단 폭, stairD: 계단 길이(깊이 방향)
 */
export function coreSpecOf(core, side = "s") {
  const sp = (core && core.spec) || {};
  const m = Math.min(core.w, core.d);
  const along = (side === "n" || side === "s") ? core.w : core.d;
  const elevW = sp.elevW > 0 ? sp.elevW : Math.min(2.1, Math.max(1.6, m * 0.28));
  const elevD = sp.elevD > 0 ? sp.elevD : Math.min(2.4, Math.max(1.8, elevW + 0.2));
  const stairW = sp.stairW > 0 ? sp.stairW : Math.min(2.6, Math.max(1.8, m * 0.32));
  const stairD = sp.stairD > 0 ? sp.stairD : stairW * 1.6;
  void along;
  // 기본: 승강기 1대 · 계단 1개 (2026-11-29 사용자 요청, 코어를 눌러 바꿀 수 있음)
  const elevCount = Number.isFinite(sp.elevCount) ? Math.max(0, Math.min(4, Math.round(sp.elevCount))) : 1;
  const stairCount = Number.isFinite(sp.stairCount) ? Math.max(0, Math.min(3, Math.round(sp.stairCount))) : 1;
  return { elevCount, elevW, elevD, stairW, stairD, stairCount };
}
/** 정한 승강기·계단이 코어 안에 들어가는지 — 부족하면 필요한 길이 */
export function coreSpecFit(core, side = "s") {
  const sp = coreSpecOf(core, side);
  const pad = WALL_T + 0.15;
  const along = (side === "n" || side === "s") ? core.w : core.d;
  const depth = (side === "n" || side === "s") ? core.d : core.w;
  const lobbyDepth = Math.min(2.2, Math.max(1.4, depth * 0.28));
  const needAlong = pad * 2 + sp.elevCount * sp.elevW + Math.max(0, sp.elevCount - 1) * 0.25 + 0.35 + sp.stairCount * sp.stairW + Math.max(0, sp.stairCount - 1) * 0.25;
  const needDepth = pad * 2 + lobbyDepth + Math.max(sp.elevCount ? sp.elevD : 0, sp.stairCount ? sp.stairD : 0);
  const oneRow = needAlong <= along + 0.01 && needDepth <= depth + 0.01;
  if (oneRow) return { ok: true, needAlong, needDepth, along, depth };
  // 한 줄은 안 돼도 두 줄로 접으면 들어가는지
  const base = coreInteriorBase(core, side);
  const folded = !!(base && !base.overflow && base.rows > 1);
  return { ok: folded, folded, needAlong, needDepth, along, depth };
}

/**
 * 코어 내부: 출입 전실 + 승강기(1~2대) + 피난계단.
 * doorClear는 문 밖 차로 쪽 금지 구역(주차칸이 문을 막지 않게).
 */
function coreInteriorBase(core, doorSide = "s") {
  if (!core) return null;
  const side = doorSide || "s";
  const wall = WALL_T;
  const doorW = Math.min(1.5, Math.max(1.0, Math.min(core.w, core.d) * 0.28));
  const sp = coreSpecOf(core, side);
  const elevW = sp.elevW;
  const elevD = sp.elevD;
  const stairW = sp.stairW;
  const stairL = sp.stairD;
  const pad = wall + 0.15;
  const r3 = (v) => Math.round(v * 1000) / 1000;

  // 출입문이 있는 벽을 기준으로 전실 → 승강기 → 계단 순으로 깊이를 나눈다.
  const along = (side === "n" || side === "s") ? core.w : core.d;
  const depth = (side === "n" || side === "s") ? core.d : core.w;
  const lobbyDepth = Math.min(2.2, Math.max(1.4, depth * 0.28));
  const elevCount = sp.elevCount;
  const stairCount = sp.stairCount;

  const door = (() => {
    if (side === "s") return { x: core.x + (core.w - doorW) / 2, y: core.y, w: doorW, d: wall };
    if (side === "n") return { x: core.x + (core.w - doorW) / 2, y: core.y + core.d - wall, w: doorW, d: wall };
    if (side === "w") return { x: core.x, y: core.y + (core.d - doorW) / 2, w: wall, d: doorW };
    return { x: core.x + core.w - wall, y: core.y + (core.d - doorW) / 2, w: wall, d: doorW };
  })();

  // 문 밖 6m×(문폭+여유) 금지 — 주차칸이 출입을 막지 않게
  const clearW = Math.min(along, Math.max(doorW + 2.0, 4.0));
  const doorClear = (() => {
    if (side === "s") {
      return {
        x: r3(core.x + (core.w - clearW) / 2),
        y: r3(core.y - AISLE),
        w: r3(clearW),
        d: r3(AISLE),
        role: "core-door",
        doorSide: side,
      };
    }
    if (side === "n") {
      return {
        x: r3(core.x + (core.w - clearW) / 2),
        y: r3(core.y + core.d),
        w: r3(clearW),
        d: r3(AISLE),
        role: "core-door",
        doorSide: side,
      };
    }
    if (side === "w") {
      return {
        x: r3(core.x - AISLE),
        y: r3(core.y + (core.d - clearW) / 2),
        w: r3(AISLE),
        d: r3(clearW),
        role: "core-door",
        doorSide: side,
      };
    }
    return {
      x: r3(core.x + core.w),
      y: r3(core.y + (core.d - clearW) / 2),
      w: r3(AISLE),
      d: r3(clearW),
      role: "core-door",
      doorSide: side,
    };
  })();

  const lobby = (() => {
    if (side === "s") {
      return { x: r3(core.x + pad), y: r3(core.y + wall), w: r3(core.w - pad * 2), d: r3(lobbyDepth) };
    }
    if (side === "n") {
      return {
        x: r3(core.x + pad),
        y: r3(core.y + core.d - wall - lobbyDepth),
        w: r3(core.w - pad * 2),
        d: r3(lobbyDepth),
      };
    }
    if (side === "w") {
      return { x: r3(core.x + wall), y: r3(core.y + pad), w: r3(lobbyDepth), d: r3(core.d - pad * 2) };
    }
    return {
      x: r3(core.x + core.w - wall - lobbyDepth),
      y: r3(core.y + pad),
      w: r3(lobbyDepth),
      d: r3(core.d - pad * 2),
    };
  })();

  // 승강기·계단은 출입 반대쪽 벽에 붙인다. (2026-11-29) 한 줄에 안 들어가면 문 쪽으로 줄을 접고,
  // 그래도 안 되면 코어 안에 맞게 줄이고 overflow 표시 — 예전엔 코어 밖으로 삐져나가 글자·칸이 겹쳤다.
  const availU = along - pad * 2;
  const availV = Math.max(1.0, depth - pad * 2 - Math.max(1.0, Math.min(lobbyDepth, depth * 0.25)));
  const items = [];
  for (let i = 0; i < elevCount; i += 1) items.push({ kind: "el", u: elevW, v: elevD, label: `EL${i + 1}` });
  for (let k = 0; k < stairCount; k += 1) items.push({ kind: "st", u: stairW, v: stairL, label: k ? `ST${k + 1}` : "ST" });
  const gapAfter = (it, nx) => (nx ? (it.kind === "el" && nx.kind === "st" ? 0.35 : 0.25) : 0);
  const rowSpan = (row) => row.reduce((t, it, i) => t + it.u + gapAfter(it, row[i + 1]), 0);
  // 한 줄 우선(예전과 같은 자리), 넘치면 앞에서부터 채워 여러 줄
  let rows = [items];
  let overflow = false;
  if (items.length && rowSpan(items) > availU + 0.01) {
    rows = [];
    let cur = [];
    items.forEach((it) => {
      if (cur.length && rowSpan(cur.concat(it)) > availU + 0.01) { rows.push(cur); cur = []; }
      cur.push(it);
    });
    if (cur.length) rows.push(cur);
    const depthNeed = rows.reduce((t, r) => t + Math.max(...r.map((it) => it.v)), 0) + (rows.length - 1) * 0.25;
    if (depthNeed > availV + 0.01 || rows.some((r) => rowSpan(r) > availU + 0.01)) {
      // 접어도 안 됨 → 한 줄로 두고 비율대로 줄임
      rows = [items];
      overflow = true;
    }
  }
  const placed = [];
  let vOff = 0;
  rows.forEach((row) => {
    const span = rowSpan(row);
    const k = span > availU ? availU / span : 1;
    let u = Math.max(pad, (along - span * k) / 2);
    const rowV = Math.max(...row.map((it) => it.v));
    const vLeft = Math.max(0.6, depth - pad * 2 - vOff - (overflow || rows.length > 1 ? Math.min(lobbyDepth, 1.4) : lobbyDepth));
    row.forEach((it, i) => {
      const iu = it.u * k;
      const iv = Math.min(it.v, vLeft);
      placed.push({ ...it, pu: u, pv: vOff, iu, iv });
      u += iu + gapAfter(it, row[i + 1]) * k;
    });
    vOff += rowV + 0.25;
  });
  const toRect = (it) => {
    let r;
    if (side === "s") r = { x: core.x + it.pu, y: core.y + core.d - pad - it.pv - it.iv, w: it.iu, d: it.iv };
    else if (side === "n") r = { x: core.x + it.pu, y: core.y + pad + it.pv, w: it.iu, d: it.iv };
    else if (side === "w") r = { x: core.x + core.w - pad - it.pv - it.iv, y: core.y + it.pu, w: it.iv, d: it.iu };
    else r = { x: core.x + pad + it.pv, y: core.y + it.pu, w: it.iv, d: it.iu };
    return { x: r3(r.x), y: r3(r.y), w: r3(r.w), d: r3(r.d), label: it.label };
  };
  const elevators = placed.filter((it) => it.kind === "el").map(toRect);
  const stairs = placed.filter((it) => it.kind === "st").map(toRect);
  return { doorSide: side, door, doorClear, lobby, elevators, stair: stairs[0] || null, stairs, overflow, rows: rows.length };
}

/** 피난 전용 계단 코어 내부(계단만). */
function stairCoreInteriorBase(core, doorSide = "s") {
  if (!core) return null;
  const side = doorSide || "s";
  const wall = WALL_T;
  const doorW = Math.min(1.2, Math.min(core.w, core.d) * 0.4);
  const door = side === "s" ? { x: core.x + (core.w - doorW) / 2, y: core.y, w: doorW, d: wall }
    : side === "n" ? { x: core.x + (core.w - doorW) / 2, y: core.y + core.d - wall, w: doorW, d: wall }
      : side === "w" ? { x: core.x, y: core.y + (core.d - doorW) / 2, w: wall, d: doorW }
        : { x: core.x + core.w - wall, y: core.y + (core.d - doorW) / 2, w: wall, d: doorW };
  const clearW = Math.min(Math.max(core.w, core.d), Math.max(doorW + 1.5, 3.5));
  const doorClear = side === "s"
    ? { x: core.x + (core.w - clearW) / 2, y: core.y - AISLE, w: clearW, d: AISLE, role: "core-door", doorSide: side }
    : side === "n"
      ? { x: core.x + (core.w - clearW) / 2, y: core.y + core.d, w: clearW, d: AISLE, role: "core-door", doorSide: side }
      : side === "w"
        ? { x: core.x - AISLE, y: core.y + (core.d - clearW) / 2, w: AISLE, d: clearW, role: "core-door", doorSide: side }
        : { x: core.x + core.w, y: core.y + (core.d - clearW) / 2, w: AISLE, d: clearW, role: "core-door", doorSide: side };
  const stair = {
    x: core.x + wall + 0.2,
    y: core.y + wall + 0.2,
    w: Math.max(1.5, core.w - wall * 2 - 0.4),
    d: Math.max(1.5, core.d - wall * 2 - 0.4),
    label: "ST",
  };
  return { doorSide: side, door, doorClear, lobby: null, elevators: [], stair };
}

/**
 * 코어에 출입문·내부 배치를 붙이고, 문 앞 keepClear·출입면 차로를 보강한다.
 */
/** 코어 내부(문·승강기·계단) — 사용자가 끌어 옮긴 자리(core.interiorEdit)를 반영. */
export function coreInterior(core, doorSide = "s") {
  return applyInteriorEdit(core, coreInteriorBase(core, doorSide));
}
export function stairCoreInterior(core, doorSide = "s") {
  return applyInteriorEdit(core, stairCoreInteriorBase(core, doorSide));
}
/** 그릴 때 쓰는 코어 내부: 저장된 interior(옛 자리일 수 있음) 대신 지금 코어 기준으로 다시 계산 */
export function coreInteriorOf(core, aisles, blockRects) {
  if (!core) return null;
  const side = (core.interiorEdit && core.interiorEdit.door && core.interiorEdit.door.side)
    || core.doorSide || pickCoreDoorSide(core, aisles, blockRects);
  return core.kind === "stair" ? stairCoreInterior(core, side) : coreInterior(core, side);
}
function applyInteriorEdit(core, it) {
  const ed = core && core.interiorEdit;
  if (!it || !ed) return it;
  const out = { ...it, elevators: (it.elevators || []).map((e) => ({ ...e })), stair: it.stair ? { ...it.stair } : null, stairs: (it.stairs || (it.stair ? [it.stair] : [])).map((e) => ({ ...e })) };
  const r3 = (v) => Math.round(v * 1000) / 1000;
  const cl = (v, a, b) => Math.max(a, Math.min(b, v));
  const W = WALL_T;
  // 문: 같은 면 위에서 u(0~1) 위치로
  if (ed.door && Number.isFinite(ed.door.u) && out.door && (!ed.door.side || ed.door.side === out.doorSide)) {
    const side = out.doorSide;
    const horiz = side === "s" || side === "n";
    const d = { ...out.door };
    if (horiz) d.x = r3(cl(core.x + ed.door.u * core.w - d.w / 2, core.x + W, core.x + core.w - W - d.w));
    else d.y = r3(cl(core.y + ed.door.u * core.d - d.d / 2, core.y + W, core.y + core.d - W - d.d));
    out.door = d;
    if (out.doorClear) {
      const c = { ...out.doorClear };
      if (horiz) c.x = r3(d.x + d.w / 2 - c.w / 2);
      else c.y = r3(d.y + d.d / 2 - c.d / 2);
      out.doorClear = c;
    }
  }
  // 승강기·계단: 코어 왼쪽 아래 기준 상대 위치(rx, ry)로, 코어 벽 안쪽에 가둠
  const place = (item) => {
    const m = ed.items && ed.items[item.label];
    if (!m) return item;
    if (m.rot) item = { ...item, w: item.d, d: item.w };   // 90° 회전
    if (!Number.isFinite(m.rx) || !Number.isFinite(m.ry)) {
      return { ...item, x: r3(cl(item.x, core.x + W, core.x + core.w - W - item.w)), y: r3(cl(item.y, core.y + W, core.y + core.d - W - item.d)) };
    }
    return {
      ...item,
      x: r3(cl(core.x + m.rx, core.x + W, core.x + core.w - W - item.w)),
      y: r3(cl(core.y + m.ry, core.y + W, core.y + core.d - W - item.d)),
    };
  };
  out.elevators = out.elevators.map(place);
  out.stairs = out.stairs.map(place);
  out.stair = out.stairs[0] || null;
  return out;
}

export function applyCoreInteriors(cores, aisles, plate, blockers, keepClear) {
  const list = (cores || []).map((c) => ({ ...c }));
  let nextAisles = aisles || [];
  const clears = keepClear || [];
  list.forEach((core, i) => {
    const face = coreFaceOf(core, blockers) || core;
    const foreign = coreForeignBlockers(core, face, blockers);
    const doorSide = pickCoreDoorSide(core, nextAisles, (blockers || []).filter((b) => b && b.buildingId != null));
    // 출입면에는 반드시 차로
    nextAisles = addCoreSideAisle(nextAisles, face, plate, foreign, doorSide);
    const interior = (core.kind === "stair")
      ? stairCoreInterior(core, doorSide)
      : coreInterior(core, doorSide);
    if (!interior) return;
    // 문 앞 금지 구역을 평면 안으로 클립
    const dc = interior.doorClear;
    if (dc && plate) {
      const x0 = Math.max(0, dc.x);
      const y0 = Math.max(0, dc.y);
      const x1 = Math.min(plate.width, dc.x + dc.w);
      const y1 = Math.min(plate.depth, dc.y + dc.d);
      if (x1 - x0 > 0.5 && y1 - y0 > 0.5) {
        clears.push({
          ...dc,
          x: round3(x0),
          y: round3(y0),
          w: round3(x1 - x0),
          d: round3(y1 - y0),
          role: "core-door",
        });
      }
    }
    list[i] = { ...core, doorSide, interior };
  });
  return { cores: list, aisles: nextAisles, keepClear: clears };
}

// ── 코어 격자 맞춤 ───────────────────────────────────────────
// 코어 테두리를 기둥 면에 맞춘다: 가로 nx칸 × 세로 ny칸, 크기 = 칸 간격 합 − 기둥 단면.
// 그러면 코어 옆 주차 줄이 기둥 베이와 같은 선에서 끊겨 빈칸·짧은 줄이 덜 생긴다.
export function coreGridLines(plate) {
  const c = edgeGap(plate);
  const depth = plate.depth - 2 * c;
  // 기본 배치(가로 베이)의 모듈 격자와 같게: 세로 방향은 첫 안쪽 줄 앞선 + 기둥 반 두께에서 8.2m 간격
  const gy = plate.moduleGrid === false || plate.spansY
    ? gridLinesFrom(depth, plate.spansY, plate.spacing)
    : moduleLines(depth, moduleSpan(), STALL_D + AISLE + (plate.columnDepth || COLUMN) / 2);
  return {
    gx: gridLinesFrom(plate.width - 2 * c, plate.spansX, plate.spacing).map((v) => round3(v + c)),
    gy: gy.map((v) => round3(v + c)),
  };
}

// 코어는 격자선(기둥 중심선)에서 격자선까지 — 1칸 = 기둥 간격(8.1×8.1m). 코어 칸에는 기둥을 두지 않는다(코어 벽이 받음).
function snapAxis(lines, start, cells, colW) {
  const half = 0;
  let best = null;
  for (let i = 0; i + cells < lines.length; i += 1) {
    const a = lines[i] + half;
    const b = lines[i + cells] - half;
    const score = Math.abs(a - start);
    if (!best || score < best.score) best = { pos: a, size: b - a, score };
  }
  return best;
}

export function snapCore(core, plate) {
  if (!core || core.grid === false) return core;
  const { gx, gy } = coreGridLines(plate);
  const colW = plate.columnWidth || COLUMN;
  const colD = plate.columnDepth || colW;
  const step = plate.spacing || 8.1;
  const maxX = Math.max(1, gx.length - 1);
  const maxY = Math.max(1, gy.length - 1);
  const nx = clamp(core.nx || Math.max(1, Math.round(core.w / step)), 1, maxX);
  const ny = clamp(core.ny || Math.max(1, Math.round(core.d / step)), 1, maxY);
  const sx = snapAxis(gx, core.x, nx, colW);
  const sy = snapAxis(gy, core.y, ny, colD);
  if (!sx || !sy) return core;
  const r2 = (v) => Math.round(v * 100) / 100;
  return { ...core, x: r2(sx.pos), w: r2(sx.size), y: r2(sy.pos), d: r2(sy.size), nx, ny, grid: true };
}

/**
 * 기둥 간격으로 코어 칸 수 추천.
 * 기준: 아파트 1개 동 코어(계단 + 승강기 2대 + 전실) 대략 50㎡ 이상이 들어가는 가장 작은 칸 수.
 * 기둥 8.1m면 1칸 = 8.1×8.1m(66㎡, 격자선~격자선) → 1×1칸.
 */
export const CORE_TARGET_AREA = 50;
export function recommendCoreCells(plate) {
  const colW = plate.columnWidth || COLUMN;
  const colD = plate.columnDepth || colW;
  const step = plate.spacing || 8.1;
  const options = [[1, 1], [2, 1], [1, 2], [2, 2], [3, 1], [3, 2]];
  for (const [nx, ny] of options) {
    const w = nx * step;
    const d = ny * step;
    if (w * d >= CORE_TARGET_AREA && Math.min(w, d) >= 5) return { nx, ny, w, d };
  }
  return { nx: 2, ny: 2, w: 2 * step, d: 2 * step };
}

export function clampOpening(item, plate) {
  if (!item) return item;
  const along = item.edge === "n" || item.edge === "s" ? plate.width : plate.depth;
  const across = item.edge === "n" || item.edge === "s" ? plate.depth : plate.width;
  const width = clamp(item.width, 3, Math.max(3, along - 0.4));
  const t = clamp(item.t, width / 2, along - width / 2);
  const next = { ...item, width: round1(width), t: round1(t) };
  if (item.length != null) {
    const limit = (item.placement || "internal") === "external"
      ? 40
      : Math.max(AISLE, across * 0.85);
    next.length = round1(clamp(item.length, AISLE, limit));
  }
  return next;
}

export function edgePoint(edge, t, plate) {
  if (edge === "s") return { x: t, y: 0 };
  if (edge === "n") return { x: t, y: plate.depth };
  if (edge === "w") return { x: 0, y: t };
  return { x: plate.width, y: t };
}

export function pickEdge(point, plate) {
  const options = [
    { edge: "s", dist: Math.abs(point.y), t: point.x, len: plate.width },
    { edge: "n", dist: Math.abs(point.y - plate.depth), t: point.x, len: plate.width },
    { edge: "w", dist: Math.abs(point.x), t: point.y, len: plate.depth },
    { edge: "e", dist: Math.abs(point.x - plate.width), t: point.y, len: plate.depth },
  ];
  options.sort((a, b) => a.dist - b.dist);
  const nearest = options[0];
  // 이격 띠(건축선 밖)에서도 변을 고를 수 있게 — 외곽 회전·외부 램프 드래그용
  const m = siteMarginsOf(plate);
  const marginHit = (
    (nearest.edge === "w" && point.x >= -m.w - 0.5 && point.x <= 1.5)
    || (nearest.edge === "e" && point.x >= plate.width - 1.5 && point.x <= plate.width + m.e + 0.5)
    || (nearest.edge === "s" && point.y >= -m.s - 0.5 && point.y <= 1.5)
    || (nearest.edge === "n" && point.y >= plate.depth - 1.5 && point.y <= plate.depth + m.n + 0.5)
  );
  const limit = Math.max(2.5, Math.min(plate.width, plate.depth) * 0.18);
  if (nearest.dist > limit && !marginHit) return null;
  return nearest;
}

export function intervalsOverlap(a, b) {
  if (!a || !b || a.edge !== b.edge) return false;
  return Math.abs(a.t - b.t) < (a.width + b.width) / 2 - 0.25;
}

// 배치안 4가지: 안쪽 줄 방향(가로/세로) · 채우는 시작 쪽 · 안쪽 줄 수. 램프 형식(내부/외부)과 위치는 조건 단계에서 고른 대로 둔다.
// (예전 V5 "램프 반대쪽 + 내부↔외부 바꾸기"는 고르지 않은 램프 형식이 나와 대지 밖 탈락이 잦아 뺐다. 2026-11-11)
export function variantSpecs(basePlacement = "external") {
  return [
    { axis: "x", dir: "ccw", packFrom: "start", bayMode: "max", rampShift: 0, rampPlacement: basePlacement, entranceMode: "follow" },
    { axis: "y", dir: "ccw", packFrom: "start", bayMode: "max", rampShift: 0, rampPlacement: basePlacement, entranceMode: "follow" },
    { axis: "x", dir: "ccw", packFrom: "end", bayMode: "max", rampShift: 0, rampPlacement: basePlacement, entranceMode: "follow" },
    { axis: "x", dir: "ccw", packFrom: "start", bayMode: "minus1", rampShift: 0, rampPlacement: basePlacement, entranceMode: "follow" },
  ];
}

/**
 * 램프 위치(도로변 안)와 코어 위치(기둥 격자 칸)를 함께 돌려 보고 대수가 가장 많은 조합을 고른다.
 * - 코어 후보: 코어가 들어가는 모든 격자 자리(기둥 면에 맞춤) 중 램프와 겹치지 않는 곳.
 * - 빠르게 거르기 위해 배치안 두 개(가로 베이·세로 베이)만 짜 보고 점수를 낸다.
 * - 코어가 하나이고 격자 맞춤일 때만 코어를 옮긴다.
 */
export function searchPlacement(input, positions) {
  const raw = input.plate;
  const plate = normalizePlate(raw);
  STALL_D = extendedRequired(raw) ? STALL_D_EXTENDED : STALL_D_GENERAL;
  RAMP_INSET = STALL_D + AISLE;
  const placement = input.rampPlacement || input.ramps?.[0]?.placement || "internal";
  const specs = (input.searchSpecs || [0]).map((k) => variantSpecs(placement)[k]);
  const allSpecs = variantSpecs(placement);
  let shallow = false;   // 얕은 평면(순환 차로 안쪽 칸 없음): 배치안 전부로 점수를 매긴다
  const cores = input.cores || [];
  const movable = cores.length === 1 && cores[0].grid !== false && plate.spacing > 0;
  const score = (inp) => (shallow ? allSpecs : specs).reduce((best, spec) => {
    const r = layoutParking({ ...inp, spec });
    return Math.max(best, (r.metrics.valid ? 100000 : 0) + r.metrics.stalls);
  }, -1);
  const coreCandidates = (ramp) => {
    if (!movable) return [cores];
    const core = cores[0];
    const { gx, gy } = coreGridLines(plate);
    const nx = core.nx || 1;
    const ny = core.ny || 1;
    const box = rampFootprint({ ...ramp, width: Math.max(AISLE, ramp.width || AISLE) }, plate);
    const collect = (roadRing) => {
      const list = [];
      for (let i = 0; i + nx < gx.length; i += 1) {
        for (let j = 0; j + ny < gy.length; j += 1) {
          const c = snapCore({ ...core, x: gx[i], y: gy[j], nx, ny, grid: true }, plate);
          if (Math.abs(c.w - core.w) > 0.3 || Math.abs(c.d - core.d) > 0.3) continue;   // 가장자리 짜투리 칸은 크기가 달라 제외(8.1/8.2 모듈 차이는 허용)
          if (overlapArea(c, box) > 0.01) continue;
          // 순환 차로를 물면 차로가 코어를 돌아 ㄷ자로 꺾인다 → 순환 차로 안쪽 칸만 후보
          const ring = edgeGap(plate) + STALL_D + AISLE;
          const r = (side) => (roadRing === -100 ? -100 : side === ramp.edge && roadRing != null ? roadRing : ring);
          if (c.x < r("w") - 0.3 || c.y < r("s") - 0.3 || c.x + c.w > plate.width - r("e") + 0.3 || c.y + c.d > plate.depth - r("n") + 0.3) continue;
          list.push([c]);
        }
      }
      return list;
    };
    let list = collect(null);
    // 깊이가 짧아 순환 차로 안쪽 칸이 없으면(도로 쪽 벽 줄 없는 안이 쓰일 평면) 모든 칸을 돌려 보고 대수로 고른다
    if (!list.length) { list = collect(-100); shallow = true; }
    return [cores].concat(list);   // 지금 자리도 후보
  };
  let best = null;
  (positions && positions.length ? positions : [null]).forEach((pos) => {
    const ramps = (input.ramps || []).map((r, k) => (k === 0 && pos ? { ...r, pos } : r));
    const ramp0 = ramps[0] || defaultRamp(plate, placement);
    // 1차: 막다른 차로 정리를 끄고(15배 빠름) 모든 후보를 거른다. 2차: 상위 3개만 정리까지 해서 비교.
    const quick = { ...raw, trimDeadEnds: false };
    const ranked = coreCandidates(ramp0)
      .map((cand) => ({ cand, value: score({ ...input, plate: quick, ramps, cores: cand }) }))
      .sort((p, q) => q.value - p.value)
      .slice(0, 3);
    ranked.forEach(({ cand }) => {
      const value = score({ ...input, ramps, cores: cand });
      if (!best || value > best.value) best = { value, pos, cores: cand };
    });
  });
  return best;
}

/**
 * 도로변 안 램프 위치(start/mid/end)마다 램프가 들어가는지 빠르게 확인한다(조건 단계 선택칸 표시용).
 * 막다른 차로 정리를 끄고 배치안 하나만 짜서 경사·대지 기준만 본다.
 */
export function rampPositionCheck(plate, placement, floorHeight) {
  const legal = plate.legalStalls || 0;
  const length = minStraightRampLength(floorHeight || plate.floorHeight || 3.2, rampTransitions({ legalStalls: legal }));
  const quick = { ...plate, trimDeadEnds: false };
  const edge = plate.roadEdge || "w";
  const out = {};
  ["start", "mid", "end"].forEach((pos) => {
    const r = layoutParking({
      plate: quick,
      cores: [defaultCore(quick)],
      ramps: [{ id: 1, edge, t: 0, pos, width: AISLE, length, placement }],
      openings: [],
      rampPlacement: placement,
      entranceMode: "integrated",
      spec: variantSpecs(placement)[0],
    });
    const m = r.metrics;
    out[pos] = m.slopeOk === false ? "경사 초과" : m.siteOk === false ? "대지 밖" : null;
  });
  return out;
}

/** 동이 1개 이상이면 단지형 차로 먼저 엔진을 쓴다(코어가 가장자리인 최적 구획 모듈 포함). */
export function complexMode(input) {
  const plate = input?.plate || {};
  const blocks = plate.blockRects || [];
  const buildings = plate.buildings || [];
  const towers = input.towers || [];
  const hasTowers = blocks.length > 0 || buildings.length > 0 || towers.length > 0;
  return hasTowers;
}

function complexInputOf(input) {
  const plate = input.plate || {};
  const towers = (input.towers && input.towers.length)
    ? input.towers
    : (plate.blockRects && plate.blockRects.length)
      ? plate.blockRects
      : towerBlockRects(plate.buildings || [], input.cores || [], plate);
  const ramp0 = (input.ramps || [])[0];
  const site = moduleSiteOf(ramp0, plate, towers);
  const obstacles = site ? (site.block || []).slice() : [];
  const keepClear = site ? (site.keepClear || []).slice() : (plate.keepClear || []).slice();
  let ramps = input.ramps || [];
  let openings = input.openings || [];
  const placement0 = ramp0?.placement || input.rampPlacement || "internal";
  // 내부·걸침 모듈은 외벽 연결점(또는 도로변)으로 진입 스텁을 만들어 loopFirst가 진입로를 잡게 한다.
  if (site && site.placement !== "external") {
    const op = (site.openings && site.openings[0])
      || { edge: plate.roadEdge || ramp0?.edge || "w", t: ramp0?.t || 10, width: ramp0?.width || 6 };
    const stub = {
      id: ramp0?.id || 1,
      edge: op.edge,
      t: op.t,
      width: Math.max(op.width || 6, 6),
      length: Math.max(Number(ramp0?.length) || 21.5, 12),
      placement: "external",
      modules: ramp0?.modules,
      legacy: ramp0?.legacy,
      mixed: site.placement === "mixed" || undefined,
    };
    ramps = [stub];
    openings = site.openings || openings;
  } else if (site && site.placement === "external") {
    // 모듈 외부형: placement·edge·t를 명시해 loopFirst가 null로 빠지지 않게 한다.
    const op = (site.openings && site.openings[0]) || {};
    ramps = (input.ramps || []).map((r) => ({
      ...r,
      placement: "external",
      edge: r.edge ?? op.edge ?? plate.roadEdge ?? "w",
      t: r.t ?? op.t ?? 10,
      width: r.width || 6,
      length: r.length || (r.modules && r.modules[0] && r.modules[0].length) || 21.5,
    }));
  } else if (placement0 !== "external" && ramp0) {
    // 내부형(레거시)도 단지형 엔진용 진입 스텁 — 가장자리 코어 구획 모듈을 쓰게 한다.
    ramps = [{
      ...ramp0,
      placement: "external",
      edge: ramp0.edge || plate.roadEdge || "w",
      t: ramp0.t != null ? ramp0.t : 10,
      width: ramp0.width || 6,
      length: Math.max(Number(ramp0.length) || 21.5, 12),
    }];
  }
  return {
    plate: { ...plate, blockRects: towers, keepClear },
    towers,
    cores: input.cores || [],
    ramps,
    openings,
    obstacles,
    keepClear,
    moduleSite: site || null,
    allowInternalModule: Boolean(site && site.placement !== "external") || placement0 !== "external",
  };
}

/**
 * 차로 먼저 엔진 결과를 state.adopt / 비교 카드가 쓰는 형태로 맞춘다.
 */
export function loopFirstResult(input, c) {
  if (!c || !c.metrics) return null;
  const plate = normalizePlate(input.plate || c.plate);
  const ramp0 = (input.ramps || [])[0] || c.ramp;
  const ramp = ramp0 ? { ...ramp0, placement: ramp0.placement || "external" } : defaultRamp(plate, "external");
  const cores = (c.cores && c.cores.length ? c.cores : input.cores || []).map((core) => ({ ...core }));
  const openings = buildOpenings(
    { ...input, entranceMode: "integrated", rampPlacement: "external" },
    plate,
    ramp,
    "integrated",
  );
  const aisles = (c.aisles || []).map((a) => ({
    ...a,
    phase: a.phase || (a.role === "link" ? "bypass" : "loop"),
    portals: [],
  }));
  // 입구·램프 포털을 차로에 찍어 portalIssues/buildArrows가 기존 엔진과 같게 동작하게 한다.
  stampPortals(aisles, openings, ramp, plate);
  const stalls = (c.stalls || []).map((s, i) => ({ ...s, no: i + 1 }));
  const columns = (c.columns || []).map((col) => ({ ...col }));
  const drives = buildArrows(plate, aisles, openings, ramp, "ccw", false);
  const route = drives.map((seg) => ({ x: seg.x1, y: seg.y1 }))
    .concat(drives.length ? [{ x: drives[drives.length - 1].x2, y: drives[drives.length - 1].y2 }] : []);

  const modSite = input.moduleSite || null;
  const keepClear = (input.keepClear || c.keepClear || plate.keepClear || []).slice();
  // keepClear 안 칸 제거(엔진 어댑터 누락 대비)
  let filteredStalls = stalls;
  if (keepClear.length) {
    filteredStalls = stalls.filter((s) => !keepClear.some((z) => overlapArea(s, z) > 0.05));
  }
  const issues = [];
  if (modSite) {
    issues.push(...modulePortalIssues(aisles, keepClear, modSite));
    issues.push(...moduleSlopeIssues(ramp, plate));
    issues.push(...moduleSiteIssues(ramp, plate));
    (modSite.issues || []).filter((i) => i.level === "error").forEach((i) => {
      issues.push({ type: "ramp", label: i.text });
    });
  } else {
    issues.push(...portalIssues(aisles, openings, [ramp], plate));
    issues.push(...siteIssues([ramp], plate));
  }
  issues.push(...roadIssues([ramp], plate));
  const blockRects = plate.blockRects || c.towers || [];
  issues.push(...coreAccessIssues(cores, aisles, blockRects, plate));
  (c.metrics.coreAccess || []).forEach((ok, i) => {
    if (ok) return;
    const t = (c.towers || blockRects)[i];
    const name = (t && t.name) || (plate.buildings && plate.buildings[i] && plate.buildings[i].name) || `동${i + 1}`;
    if (!issues.some((x) => x.label && x.label.includes(name))) {
      issues.push({ type: "network", label: `${name} 코어에 닿는 차로가 없습니다.` });
    }
  });
  const columnHits = stallColumnHits(filteredStalls, columns, plate.minClear == null ? 0.05 : plate.minClear);
  if (columnHits > 0) issues.push({ type: "column", label: `주차칸-기둥 충돌 ${columnHits}건` });
  const rampBlocks = modSite ? (modSite.block || []) : [];
  const overlapCount = countOverlaps({ stalls: filteredStalls, aisles, columns }, cores, rampBlocks, plate);
  if (overlapCount > 0) issues.push({ type: "overlap", label: `주차칸·차로·기둥·코어·램프가 겹치는 곳 ${overlapCount}곳` });
  const types = c.metrics.stallTypes || tallyStallTypes(filteredStalls, c.metrics.stallTargets || stallRuleTargets(plate.stallRules)).counts;
  const targets = c.metrics.stallTargets || stallRuleTargets({ ...(plate.stallRules || {}), placedStalls: filteredStalls.length });
  const shortages = c.metrics.shortages || tallyStallTypes(filteredStalls, targets).shortages;
  shortages.forEach((label) => issues.push({ type: "stallType", label }));
  if ((c.metrics.longSpans || 0) > 0) {
    issues.push({ type: "span", label: `기둥 간격 12m 초과 ${c.metrics.longSpans}곳` });
  }
  if ((c.metrics.deadEnds || 0) > 0) {
    issues.push({ type: "notice", label: `막다른 차로 끝 ${c.metrics.deadEnds}곳` });
  }
  if (!filteredStalls.length) issues.push({ type: "empty", label: "주차칸이 하나도 들어가지 않습니다." });

  const connected = !issues.some((issue) => issue.type === "opening" || issue.type === "ramp" || issue.type === "network")
    && (c.metrics.connected !== false);
  const slopeOk = !issues.some((issue) => issue.type === "slope");
  const siteOk = !issues.some((issue) => issue.type === "site");
  const plateArea = plate.width * plate.depth;
  const aisleRatio = c.metrics.aisleRatio != null
    ? c.metrics.aisleRatio
    : (plateArea ? round3(aisles.reduce((s, a) => s + a.w * a.d, 0) / plateArea) : 0);
  const valid = Boolean(c.metrics.valid) && connected && columnHits === 0 && overlapCount === 0 && filteredStalls.length > 0 && siteOk && slopeOk;
  const axis = (c.spec && c.spec.axis) || "x";
  const gridX = [...new Set(columns.map((col) => round3(col.x + col.w / 2)))].sort((a, b) => a - b);
  const gridY = [...new Set(columns.map((col) => round3(col.y + col.d / 2)))].sort((a, b) => a - b);
  const spec = { ...(c.spec || {}), engine: "loopFirst", axis };
  const outRamp = (input.ramps && input.ramps[0]) || ramp;

  return {
    stalls: filteredStalls.map((s, i) => ({ ...s, no: i + 1 })),
    aisles,
    columns,
    drives,
    route,
    issues,
    connected,
    axis,
    fixedAlong: axis === "x" ? "가로" : "세로",
    flexAlong: axis === "x" ? "세로" : "가로",
    gridX,
    gridY,
    cores,
    openings,
    ramps: [outRamp],
    plate: { ...plate, blockRects, keepClear },
    keepClear,
    moduleSite: modSite,
    spec,
    bay: null,
    columnConflicts: [],
    clearance: clearanceMark(filteredStalls, columns),
    complex: true,
    loopFirst: true,
    metrics: {
      stalls: filteredStalls.length,
      areaPerStall: filteredStalls.length ? round3(plateArea / filteredStalls.length) : 0,
      aisleRatio,
      connected,
      columnHits,
      deadEnds: c.metrics.deadEnds || 0,
      similarity: 0,
      overlapCount,
      isolatedAisles: c.metrics.isolatedAisles || 0,
      slopeOk,
      siteOk,
      valid,
      stallTypes: types,
      stallTargets: targets,
      zoneTouch: c.metrics.zoneTouch || [],
      rejected: valid ? null : (c.metrics.rejected || rejectReason({
        connected, aisleWidthOk: true, columnHits, slopeOk, siteOk, overlapCount,
      })),
      coreAccess: c.metrics.coreAccess,
      links: c.metrics.links || 0,
      loopsClosed: c.metrics.loopsClosed || 0,
      longSpans: c.metrics.longSpans || 0,
      shortages,
    },
  };
}

function modulePortalIssues(aisles, keepClear, modSite) {
  const groups = componentGroups(aisles);
  const main = groups.slice().sort((a, b) => b.length - a.length)[0] || [];
  const mainAisles = main.map((i) => aisles[i]);
  const issues = [];
  const roleLabel = { arrival: "도착", top: "진입", landing: "착지" };
  (keepClear || []).forEach((z) => {
    const ok = mainAisles.some((a) => overlapArea(a, z) > 0.4);
    if (ok) return;
    issues.push({
      type: "ramp",
      label: `램프 ${roleLabel[z.role] || z.role || ""} 구역이 차로와 이어지지 않습니다`.replace("  ", " "),
    });
  });
  return issues;
}

function moduleSlopeIssues(ramp, plate) {
  if (!ramp?.modules?.length) return [];
  const H = floorHeightOf(plate);
  const legal = Number(plate.legalStalls) || Number(plate.stallRules?.legalStalls) || 0;
  const plan = slopePlan(ramp, { floorHeight: H, legalStalls: legal });
  const issues = [];
  (plan.levels || []).forEach((lv) => {
    if (lv.ok) return;
    const text = lv.fix?.text ? ` — ${lv.fix.text}` : "";
    issues.push({ type: "slope", id: ramp.id, label: `${lv.name} 램프 길이가 층고에 모자랍니다(${lv.shortfall}m)${text}` });
  });
  return issues;
}

function moduleSiteIssues(ramp, plate) {
  if (!ramp?.modules?.length) return [];
  const chain = buildChain(ramp);
  const boxes = chain.modules.flatMap((m) => m.rects || []);
  if (!boxes.length) return [];
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.d));
  const m = siteMarginsOf(plate);
  const outside = x0 < -m.w - 0.05 || y0 < -m.s - 0.05
    || x1 > plate.width + m.e + 0.05 || y1 > plate.depth + m.n + 0.05;
  if (outside) return [{ type: "site", id: ramp.id, label: "램프가 대지 여유 밖으로 나갑니다." }];
  // (2026-11-29) 다각형(ㄱ·ㄷ자 등) 평면: 내부 램프 조각이 외곽선 안에 있어야 — 예전엔 사각 테두리만 봐서 파인 곳으로 나가도 통과
  const poly = plate.polygon?.length >= 3 ? plate.polygon : null;
  if (poly && (ramp.placement || "internal") !== "external" && !isRectangularPlate(poly, plate.width, plate.depth)) {
    const shrink = (b) => ({ x: b.x + 0.05, y: b.y + 0.05, w: Math.max(0.01, b.w - 0.1), d: Math.max(0.01, b.d - 0.1) });
    if (boxes.some((b) => !rectInsidePolygon(shrink(b), poly))) {
      return [{ type: "site", id: ramp.id, label: "램프가 주차장 외곽선 밖으로 나갑니다(다각형 평면) — 램프를 외곽선 안쪽으로 옮기세요." }];
    }
  }
  return [];
}

/**
 * 배치 한 안 — 코어 진입 차로(문 쪽 면) 때문에만 탈락하면 예전 규칙(코어 모든 면에 차로)으로 다시 짜서 통과하는 쪽.
 * 기본 안·파생 안(장애인 코어 인접·방향 통일) 모두 이걸로 짠다.
 */
function layoutWithCoreFallback(inp) {
  const coreAccessFail = (r) => (r.issues || []).some((i) => i.type === "network" && /모서리/.test(i.label || ""));
  let result = layoutParking(inp);
  if (coreAccessFail(result) && !globalThis.__allCoreSides) {
    const prevFlag = globalThis.__allCoreSides;
    globalThis.__allCoreSides = true;   // (평면 정규화 때 plate 속성이 빠져서 전역으로 잠깐 켬)
    let again;
    try { again = layoutParking(inp); } finally { globalThis.__allCoreSides = prevFlag; }
    if (!coreAccessFail(again) || again.metrics.valid) result = again;
  }
  return result;
}

/**
 * (2026-12-02 r497) 단지형도 단일 건물과 같은 «기둥·코어 고정» 엔진으로 배치한다.
 * 동 외곽(동 아래 주차 금지)을 그 동 코어와 합쳐 «큰 코어» 하나로 넘긴다
 * → 칸·차로는 동 외곽을 피하고, 코어 접근 차로는 동 외곽 변까지만 낸다. 결과의 코어는 원래 코어로 되돌린다.
 */
function complexFixedVariants(input) {
  const plate = input.plate || {};
  const blocks = plate.blockRects || [];
  const cores = (input.cores || []).filter(Boolean);
  const used = new Set();
  const bigCores = cores.map((c) => {
    const b = blocks.find((r) => r && c.buildingId != null && r.buildingId === c.buildingId);
    if (!b) return c;
    used.add(b);
    const x0 = Math.min(c.x, b.x); const y0 = Math.min(c.y, b.y);
    const x1 = Math.max(c.x + c.w, b.x + b.w); const y1 = Math.max(c.y + c.d, b.y + b.d);
    return { ...c, x: round3(x0), y: round3(y0), w: round3(x1 - x0), d: round3(y1 - y0), tower: true };
  });
  const rest = blocks.filter((b) => b && !used.has(b));
  // 두 방식으로 돌려 같이 비교(추천은 막다른 차로 없는 안 → 대수 순):
  //  ① 동 외곽 = 큰 코어: 차로가 동을 가로지르지 못함 → 막다른 차로가 잘 안 생김(대수는 적을 수 있음)
  //  ② 동 외곽 = 주차 금지 구역: 차로가 동 앞에서 끊겨도 됨 → 대수 많음(막다른 차로가 생길 수 있음)
  const modes = [
    { key: "core", label: "동 외곽을 코어처럼", plate: { ...plate, gridOnly: true, blockRects: rest }, cores: bigCores },
    { key: "block", label: "동 외곽을 주차 금지 구역으로", plate: { ...plate, gridOnly: true }, cores },
  ];
  const list = [];
  (blocks.length ? modes : modes.slice(0, 1)).forEach((md) => {
    let r = [];
    try {
      r = fixedGridVariants({ ...input, plate: md.plate, cores: md.cores, lockCores: true, lockRamp: input.lockRamp !== false }) || [];
    } catch (e) { r = []; }
    r.forEach((g) => list.push({ ...g, towerMode: md.key, towerLabel: md.label }));
  });
  // 램프 진입 차로가 동 외곽에 걸리면 «겹침» 대신 무엇을 옮겨야 하는지 알려 준다
  const nameOf = (c) => ((plate.buildings || []).find((b) => b && b.id === c.buildingId) || {}).name || "동";
  const hit = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.05 && Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y) > 0.05;
  list.forEach((g) => {
    const near = (g.aisles || []).filter((a) => a && (a.role === "approach" || a.role === "entry"));
    bigCores.filter((c) => c.tower && near.some((a) => hit(a, c))).forEach((c) => {
      g.issues = (g.issues || []).concat([{ type: "ramp", label: `램프 진입 차로가 ${nameOf(c)} 외곽(동 아래 주차 금지)과 겹칩니다 — 램프나 동을 옮겨 주세요.` }]);
    });
  });
  const out = list.map((g, i) => ({
    ...g,
    cores: cores.map((c) => ({ ...c })),
    id: `V${i + 1}`,
    name: blocks.length
      ? `단지형 · ${g.spec?.axis === "y" ? "세로 줄" : "가로 줄"} (${g.towerLabel})`
      : `단지형 · 기둥·코어 고정 · ${g.spec?.axis === "y" ? "세로 줄" : "가로 줄"}`,
    recommended: false,
    maxStalls: false,
    complex: true,
    gridFirst: true,
    gridAligned: true,
    gridPref: true,
  }));
  const ok = out.filter((v) => v.metrics && v.metrics.valid);
  const top = Math.max(-1, ...ok.map((v) => v.metrics.stalls || 0));
  ok.forEach((v) => { v.maxStalls = (v.metrics.stalls || 0) === top; });
  const best = out.slice().sort((a, b) => compareVariants(a, b)).find((v) => v.metrics.valid);
  if (best) best.recommended = true;
  return out;
}

export function generateVariants(input) {
  // (r497) 단지형: 기둥·코어 고정 엔진을 먼저 — 안이 나오면 예전 «차로 먼저» 엔진(느림)은 돌리지 않는다
  if (complexMode(input) && !input.quick && !globalThis.__noGF && (input.plate || {}).gridOnly !== false) {
    let fx = [];
    try { fx = complexFixedVariants(input); } catch (e) { fx = []; }
    if (fx.length) return fx;
  }
  const placement = input.rampPlacement || input.ramps?.[0]?.placement || "internal";
  let specs = variantSpecs(placement);
  // 단지형에서는 기존 엔진을 가로·세로 최고안 두 개만 돌려 속도를 맞춘다.
  if (Array.isArray(input.onlySpecs) && input.onlySpecs.length) specs = specs.filter((s, i) => input.onlySpecs.includes(i));
  if (complexMode(input)) {
    specs = specs.filter((s, i) => i < 2);
  } else if (input.fitPlanner !== false && !input.quick && !globalThis.__noFit) {
    // 새 줄 배치(코어·램프 자리에 맞춰 줄 순서를 고름) — 가로·세로 두 안을 기존 안과 함께 비교
    specs = specs.concat([{ ...specs[0], planner: "fit" }, { ...specs[1], planner: "fit" }, { ...specs[0], planner: "fitAll" }, { ...specs[1], planner: "fitAll" }]);
    // (2026-11-29) 격자 고정 안: 기둥 격자 교점마다 기둥 — 차로가 기둥 줄을 피함
    if (globalThis.__gridLock) specs = specs.concat([{ ...specs[0], planner: "fitAll", gridLock: true }, { ...specs[1], planner: "fitAll", gridLock: true }]);
    // (2026-11-30) 격자 우선: 칸 줄 방향 기둥 줄을 먼저 고정 → 가로지르는 차로는 기둥 칸 안에, 깊이 방향은 칸·차로 모듈 선
    if (globalThis.__gridFirst) specs = specs.concat([{ ...specs[0], planner: "fitAll", gridFirst: true }, { ...specs[1], planner: "fitAll", gridFirst: true }]);
  }
  const variants = specs.map((spec, index) => {
    const result = layoutWithCoreFallback({ ...input, spec });
    return {
      ...result,
      id: `V${index + 1}`,
      name: variantName(spec, input),
      spec,
    };
  });

  // 단지형: 차로 먼저 엔진 안을 같은 비교 목록에 넣는다.
  if (complexMode(input)) {
    try {
      const { best, loop } = layoutComplex(complexInputOf(input), { quick: Boolean(input.quick) });
      const add = (raw, label) => {
        const converted = loopFirstResult(input, raw);
        if (!converted) return;
        // 같은 평면(대수·막다른·축)이면 하나만
        const dup = variants.some((v) => (
          v.loopFirst
          && v.metrics.stalls === converted.metrics.stalls
          && v.metrics.deadEnds === converted.metrics.deadEnds
          && v.spec?.axis === converted.spec?.axis
        ));
        if (dup) return;
        const axisLabel = converted.spec?.axis === "y" ? "세로 줄" : "가로 줄";
        variants.push({
          ...converted,
          id: `V${variants.length + 1}`,
          name: `단지형 차로 먼저 · ${label} (${axisLabel})`,
          recommended: false,
          maxStalls: false,
          complex: true,
          loopFirst: true,
        });
      };
      if (best) add(best, "대수 우선");
      if (loop && loop !== best) add(loop, "순환 우선");
      else if (loop && best && (
        loop.metrics.stalls !== best.metrics.stalls
        || loop.metrics.deadEnds !== best.metrics.deadEnds
      )) add(loop, "순환 우선");
    } catch (e) {
      // 단지형 엔진 실패 시 기존 안만 유지
    }
  }

  // (2026-11-30) 격자 우선 엔진: 기둥 격자를 먼저 고정하고 칸·차로를 그 위에 — 기본 추천 엔진
  const oldCount = variants.length;
  variants.forEach((v) => { if (v && v.name && !/기존 엔진/.test(v.name)) v.name = `${v.name} · 기존 엔진`; });
  if (!complexMode(input) && !input.quick && !globalThis.__noGF) {
    try {
      // 「기둥 격자 반듯한 안 우선」이면 화면의 기둥 격자·코어를 고정하고 차로·칸만 배치(기둥·코어 고정). 통과 안이 없으면 격자 자동
      let fixedList = [];
      if ((input.plate || {}).gridOnly) { try { fixedList = fixedGridVariants(input).filter((g) => g.metrics.valid); } catch (e) { fixedList = []; } }
      (fixedList.length ? fixedList : gridFirstVariants(input)).forEach((g) => {
        if (!g.metrics.valid) return;   // 동선이 안 이어지는 격자 우선 안은 목록에 안 올림(기존 안으로 대체)
        const fixed = Boolean(g.spec && g.spec.fixedGrid);
        variants.push({
          ...g,
          id: `V${variants.length + 1}`,
          name: fixed
            ? `기둥·코어 고정 · ${g.spec?.axis === "y" ? "세로 줄" : "가로 줄"} (입력한 기둥 격자 그대로)`
            : `격자 우선 · ${g.spec?.axis === "y" ? "세로 줄" : "가로 줄"} (기둥 격자 먼저)`,
          recommended: false,
          maxStalls: false,
          gridFirst: true,
          gridAligned: true,
          gridPref: Boolean((input.plate || {}).gridOnly),
        });
      });
    } catch (e) { /* 격자 우선 실패 시 기존 안만 */ }
  }
  const ranked = variants.map((variant, index) => ({ variant, index }));
  ranked.sort((a, b) => compareVariants(a.variant, b.variant));
  const best = ranked.find((item) => item.variant.metrics.valid);
  const bestOld = ranked.find((item) => item.index < oldCount && item.variant.metrics.valid);
  variants.forEach((variant, index) => {
    variant.recommended = Boolean(best && best.index === index);
    variant.maxStalls = false;
  });
  // 최대 주차칸 표시: 통과한 안 중 대수가 가장 많은 안
  const valid = variants.filter((v) => v.metrics.valid);
  const top = Math.max(-1, ...valid.map((v) => v.metrics.stalls));
  valid.forEach((v) => { v.maxStalls = v.metrics.stalls === top; });
  // 빠른 모드(quick)·noUniform에서는 부가 안(코어 인접·방향 통일·램프 인접)을 생략한다.
  if (!input.noUniform && !input.quick) {
    // 부가 안(코어 인접·방향 통일·램프 인접)은 기존 엔진 최고안 기준
    const baseIndex = bestOld ? bestOld.index : 0;
    const baseSpec = variants[baseIndex].spec;
    // 장애인 코어 인접 안: 추천안과 같은 설정으로, 코어 옆에 차로를 뚫어 장애인 칸을 코어에 붙인다(대수가 줄 수 있음).
    const side = layoutWithCoreFallback({ ...input, spec: { ...baseSpec, coreAisle: true } });
    const ok = side.metrics && side.metrics.coreAisle;
    variants.push({
      ...side,
      id: `V${variants.length + 1}`,
      name: ok ? `장애인 코어 인접 (${variants[baseIndex].id} 기준) · 코어 옆 차로` : `장애인 코어 인접 (${variants[baseIndex].id} 기준) · 코어 옆에 차로 낼 자리 없음`,
      spec: { ...baseSpec, coreAisle: true },
      recommended: false,
      maxStalls: side.metrics.valid && side.metrics.stalls === top,
      coreSide: true,
    });
    // 방향 통일 안: 추천안과 같은 설정으로, 정해진 줄과 방향이 다른 빈자리 칸을 같은 방향으로 바꾼 안
    const uniform = layoutWithCoreFallback({ ...input, spec: { ...baseSpec, uniform: true } });
    variants.push({
      ...uniform,
      id: `V${variants.length + 1}`,
      name: `방향 통일 (${variants[baseIndex].id} 기준) · 빈자리 칸을 줄 방향에 맞춤`,
      spec: { ...baseSpec, uniform: true },
      recommended: false,
      maxStalls: uniform.metrics.valid && uniform.metrics.stalls === top,
      uniform: true,
    });
    // 코어 램프 인접 안: 추천안과 같은 설정으로, 코어를 램프 옆면에 붙인 자리 중 대수가 가장 많은 곳(대수가 줄 수 있음).
    if ((input.cores || []).length === 1 && (input.ramps || []).length) {
      const base = variants[baseIndex];
      const near = coreBesideRamp(input, base);
      if (near) {
        variants.push({
          ...near,
          id: `V${variants.length + 1}`,
          name: `코어 램프 인접 (${base.id} 기준) · 램프 옆면에 코어`,
          spec: base.spec,
          recommended: false,
          maxStalls: near.metrics.valid && near.metrics.stalls === top,
          coreRamp: true,
        });
      }
    }
  }
  return variants;
}

// 램프(각 조각) 옆면에 코어가 맞닿는 자리를 몇 곳 만들어 보고, 정상 배치 중 대수가 가장 많은 안을 돌려준다.
function coreBesideRamp(input, base) {
  const ramp = base.ramps && base.ramps[0];
  const plate = base.plate || input.plate;
  if (!ramp || !plate) return null;
  if ((ramp.placement || input.rampPlacement || "internal") === "external") return null;
  let pieces;
  try { pieces = rampShape(ramp, plate).pieces || []; } catch (e) { return null; }
  if (!pieces.length) return null;
  const core = input.cores[0];
  const W = core.w;
  const D = core.d;
  const seen = new Set();
  const cands = [];
  const add = (x, y) => {
    const k = `${round1(x)},${round1(y)}`;
    if (seen.has(k)) return;
    seen.add(k);
    if (x < 0 || y < 0 || x + W > plate.width || y + D > plate.depth) return;
    cands.push({ x, y });
  };
  pieces.forEach((p) => {
    const xs = [p.x, p.x + p.w - W, p.x + (p.w - W) / 2];
    const ys = [p.y, p.y + p.d - D, p.y + (p.d - D) / 2];
    // 긴 변(램프 옆면)에만 붙인다. 짧은 변은 입구·도착 쪽이라 막으면 안 된다.
    if (p.w >= p.d) xs.forEach((x) => { add(x, p.y - D); add(x, p.y + p.d); });
    else ys.forEach((y) => { add(p.x - W, y); add(p.x + p.w, y); });
  });
  let best = null;
  for (const c of cands) {
    const r = layoutParking({ ...input, spec: base.spec, cores: [{ ...core, x: c.x, y: c.y, grid: false }], noCoreRescue: true });
    if (!r.metrics.valid) continue;
    const rc = r.cores && r.cores[0];
    if (!rc) continue;
    const touch = pieces.some((p) => rectGap(rc, p) < 0.3);
    if (!touch) continue;
    if (!best || r.metrics.stalls > best.metrics.stalls) best = r;
  }
  return best;
}

// 내부 직선 램프 자리 두 가지를 모두 짜 보고 대수가 많은 쪽을 고른다(자동 배치일 때만).
//  - 벽에 붙임: 벽 → 램프 → 주차칸 → 순환 차로 (wallStrip). 램프 폭만큼 나머지가 안쪽으로 밀린다.
//  - 순환 차로 줄: 램프가 순환 차로 자리를 쓰고 바깥 주차 줄은 램프를 보게 되어 빠진다.
//  어느 쪽이 나은지는 주차장 크기(안쪽 줄 수)에 따라 달라진다.
export function layoutParking(input) {
  // ramp.inset은 결과값(도로 쪽 벽 줄 없는 안의 램프 시작 위치)이다. 화면이 결과 램프를 다시 넣어도
  // 매번 처음부터 계산하도록 지운다(안 지우면 다시 그릴 때마다 5.2m씩 벽 쪽으로 밀려 대지 밖으로 나감).
  if (input.ramps && input.ramps.some((r) => r && r.inset != null)) {
    input = { ...input, ramps: input.ramps.map((r) => { if (!r || r.inset == null) return r; const { inset, ...rest } = r; return rest; }) };
  }
  if (input.spec && input.spec.engine === "loopFirst" && complexMode(input)) {
    const cin = complexInputOf(input);
    const raw = layoutLoopFirst(cin, input.spec);
    const converted = loopFirstResult({ ...input, moduleSite: cin.moduleSite, keepClear: cin.keepClear }, raw);
    if (converted) return converted;
  }
  // 단지형 + 모듈 사슬이면 loopFirst를 기본으로 시도(스펙에 engine이 없어도).
  if (complexMode(input) && !(input.spec && input.spec.engine) && moduleSiteOf((input.ramps || [])[0], input.plate || {}, input.towers || input.plate?.blockRects || [])) {
    const cin = complexInputOf(input);
    const raw = layoutLoopFirst(cin, { ...(input.spec || {}), axis: (input.spec && input.spec.axis) || "x" });
    const converted = loopFirstResult({ ...input, moduleSite: cin.moduleSite, keepClear: cin.keepClear }, raw);
    if (converted) return converted;
  }
  const res = layoutWithGap(input);
  if (res.metrics.valid || input.noCoreRescue || input.lockCores) return res;
  return rescueCore(input, res) || res;
}

// 코어를 끌어다 놓은 자리 때문에만 배치가 불가한 경우(예: 얕은 평면에서 코어가 곡선 램프 도착 자리를 막음),
// 가까운 격자 칸부터 코어를 옮겨 보고 정상 배치가 나오면 그 안을 쓴다(노란 안내).
function rescueCore(input, res) {
  const cores = input.cores || [];
  if (cores.length !== 1 || cores[0].grid === false || !input.plate) return null;
  if ((res.metrics.issues || res.issues || []).some((i) => i.type === "site")) return null;
  const raw = input.plate;
  STALL_D = extendedRequired(raw) ? STALL_D_EXTENDED : STALL_D_GENERAL;
  RAMP_INSET = STALL_D + AISLE;
  const plate = normalizePlate(raw);
  if (!(plate.spacing > 0)) return null;
  const core = cores[0];
  const { gx, gy } = coreGridLines(plate);
  const nx = core.nx || 1;
  const ny = core.ny || 1;
  const cx = core.x + core.w / 2;
  const cy = core.y + core.d / 2;
  const seen = new Set();
  const cands = [];
  for (let i = 0; i + nx < gx.length; i += 1) {
    for (let j = 0; j + ny < gy.length; j += 1) {
      const c = snapCore({ ...core, x: gx[i], y: gy[j], nx, ny, grid: true }, plate);
      if (Math.abs(c.w - core.w) > 0.3 || Math.abs(c.d - core.d) > 0.3) continue;
      const key = `${c.x},${c.y}`;
      if (seen.has(key)) continue;
      seen.add(key);
      cands.push({ c, dist: Math.hypot(c.x + c.w / 2 - cx, c.y + c.d / 2 - cy) });
    }
  }
  cands.sort((a, b) => a.dist - b.dist);
  let best = null;
  for (const { c, dist } of cands.slice(0, 10)) {
    if (dist < 0.5) continue;
    const r = layoutWithGap({ ...input, cores: [c], noCoreRescue: true });
    if (!r.metrics.valid) continue;
    // 가까운 자리를 우선하되, 대수가 3대 이상 많으면 그쪽
    if (!best || r.metrics.stalls >= best.r.metrics.stalls + 3) best = { r, dist };
  }
  if (!best) return null;
  const r = best.r;
  const label = `코어 자리에서는 배치가 안 돼 코어를 가까운 칸으로 ${round1(best.dist)}m 옮겼습니다.`;
  if (r.metrics.issues) r.metrics.issues = r.metrics.issues.concat([{ type: "notice", label }]);
  else if (r.issues) r.issues = r.issues.concat([{ type: "notice", label }]);
  r.coreRescued = true;
  return r;
}

function layoutParkingInner(input) {
  // 주차장법 시행규칙 제11조④ → 제6조①14: 50대 이상 부설주차장은 확장형 30% 이상.
  // 확장형 깊이가 5.2m라서 이때는 모든 주차 줄 깊이를 5.2m로 짠다(일반형도 5.0m 이상이면 되므로 문제없음).
  const raw = input.plate || input;
  STALL_D = extendedRequired(raw) ? STALL_D_EXTENDED : STALL_D_GENERAL;
  RAMP_INSET = STALL_D + AISLE;
  // 모듈 격자(기둥선 정렬)를 기본으로 쓰되, 그 때문에 칸이 많이(5%·3대 이상) 줄면 예전 격자(벽에서 8.1m)를 쓴다.
  // 예) 세로 베이 안은 위·아래 벽 줄이 모듈 격자로 나뉘며 칸을 잃음.
  const normal = layoutGridChoice(input);
  // 도로 쪽 벽 줄 없는 안: 깊이가 짧아 램프가 안 들어가면(배치 불가), 도로 쪽 벽을 따라 순환 차로를 바로 붙이고
  // 램프를 차로 바로 뒤(벽에서 6m)에서 시작한다. 실제 설계에서 흔한 형태(입구 → 벽 따라 차로 → 램프).
  if (normal.metrics.valid || input.noRoadless) return normal;
  const r0 = (input.ramps || [])[0];
  if (!r0 || (r0.placement || input.rampPlacement || "internal") === "external") return normal;
  const alt = layoutRoadless(input, r0.edge);
  if (!alt) return normal;
  const score = (r) => (r.metrics.valid ? 100000 : 0) + r.metrics.stalls;
  return score(alt) > score(normal) ? alt : normal;
}

function layoutGridChoice(input) {
  const raw = input.plate || input;
  if (raw.moduleGrid === false) return layoutRampChoice(input);
  const aligned = layoutRampChoice(input);
  if (!aligned.moduleGrid) return aligned;
  const plain = layoutRampChoice({ ...input, plate: { ...raw, moduleGrid: false } });
  const score = (r) => (r.metrics.valid ? 100000 : 0) + r.metrics.stalls;
  // 기둥선 정렬을 우선: 예전 격자가 5% 이상(최소 3대) 많을 때만 예전 격자
  const margin = Math.max(3, Math.ceil(aligned.metrics.stalls * 0.05));
  if (score(plain) >= score(aligned) + margin) return plain;
  return aligned;
}

// 도로 쪽 벽 바깥에 가상의 벽 줄(칸 깊이)을 붙인 큰 판에서 배치하고, 가상 부분을 잘라 낸다.
// → 순환 차로가 도로 쪽 벽에 바로 붙고, 램프는 벽에서 차로 폭(6m) 뒤에서 시작한다(엔진의 나머지 규칙은 그대로).
function layoutRoadless(input, edge) {
  const raw = input.plate || input;
  const ext = STALL_D;
  const vertical = edge === "n" || edge === "s";
  const dx = edge === "w" ? ext : 0;
  const dy = edge === "s" ? ext : 0;
  const vplate = { ...raw, width: vertical ? raw.width : raw.width + ext, depth: vertical ? raw.depth + ext : raw.depth };
  // 가상 벽 줄 자리에는 칸을 두지 않게 막는다(장애인·전기차 칸이 잘려 나가지 않도록)
  const vb = edge === "s" ? { x: 0, y: 0, w: vplate.width, d: ext } : edge === "n" ? { x: 0, y: raw.depth, w: vplate.width, d: ext }
    : edge === "w" ? { x: 0, y: 0, w: ext, d: vplate.depth } : { x: raw.width, y: 0, w: ext, d: vplate.depth };
  // 가상 줄은 순환 차로와 이어진 차로로 둔다(가로 방향은 양옆 순환 차로까지만)
  // 가상 줄 + 순환 차로를 한 차로(폭 칸 깊이 + 6m)로 묶어 폭 검사에 걸리지 않게
  const band = ext + AISLE;
  const inner = edge === "s" ? { x: STALL_D, y: 0, w: vplate.width - 2 * STALL_D, d: band }
    : edge === "n" ? { x: STALL_D, y: vplate.depth - band, w: vplate.width - 2 * STALL_D, d: band }
    : edge === "w" ? { x: 0, y: STALL_D, w: band, d: vplate.depth - 2 * STALL_D }
    : { x: vplate.width - band, y: STALL_D, w: band, d: vplate.depth - 2 * STALL_D };
  vplate.extraAisles = (raw.extraAisles || []).concat([inner]);
  // 기둥 간격을 직접 준 경우: 앞에 붙인 가상 줄만큼 첫 칸을 끼워 넣어 실제 평면 기준 기둥 줄이 그대로 오게(코어 격자와 일치)
  if (dx > 0 && Array.isArray(raw.spansX) && raw.spansX.length) vplate.spansX = [dx].concat(raw.spansX);
  if (dy > 0 && Array.isArray(raw.spansY) && raw.spansY.length) vplate.spansY = [dy].concat(raw.spansY);
  const mv = (r, sx, sy) => (r ? { ...r, x: r.x + sx, y: r.y + sy } : r);
  if (Array.isArray(raw.blockRects) && raw.blockRects.length) {
    vplate.blockRects = raw.blockRects.map((b) => mv(b, dx, dy)).filter(Boolean);
  }
  const vin = {
    ...input,
    plate: vplate,
    cores: (input.cores || []).map((c) => mv(c, dx, dy)),
  };
  let res;
  try { res = layoutGridChoice(vin); } catch (error) { return null; }
  const W = raw.width;
  const D = raw.depth;
  const back = (r) => shiftDeep(r, -dx, -dy);
  const clip = (r) => {
    const x0 = Math.max(0, r.x);
    const y0 = Math.max(0, r.y);
    const x1 = Math.min(W, r.x + r.w);
    const y1 = Math.min(D, r.y + r.d);
    return x1 - x0 > 0.05 && y1 - y0 > 0.05 ? { ...r, x: round3(x0), y: round3(y0), w: round3(x1 - x0), d: round3(y1 - y0) } : null;
  };
  const inside = (r) => r.x >= -0.01 && r.y >= -0.01 && r.x + r.w <= W + 0.01 && r.y + r.d <= D + 0.01;
  let stalls = back(res.stalls).filter(inside);
  const columns = back(res.columns).filter((c) => c.x >= -0.6 && c.y >= -0.6 && c.x + c.w <= W + 0.6 && c.y + c.d <= D + 0.6);
  let aisles = back(res.aisles).map(clip).filter(Boolean);
  const outerBlocks = Array.isArray(raw.blockRects) ? raw.blockRects.slice() : [];
  if (outerBlocks.length) {
    stalls = stalls.filter((s) => !outerBlocks.some((b) => overlapArea(s, b) > 0.05));
    aisles = outerBlocks.reduce((list, b) => cutAislesByBlock(list, b), aisles);
  }
  const dropped = res.stalls.length - stalls.length;
  const typed = tallyStallTypes(stalls, stallRuleTargets(raw.stallRules));
  stalls.forEach((stall, i) => { stall.no = i + 1; });
  const ramps = (res.ramps || []).map((r) => ({ ...r, inset: round3(insetOf(r) - ext) }));
  const f = (W * D) / (vplate.width * vplate.depth);
  const outPlate = { ...res.plate, width: W, depth: D, blockRects: outerBlocks.length ? outerBlocks : (res.plate.blockRects || []).map((b) => back(b)).filter(Boolean) };
  const out = {
    ...res,
    plate: outPlate,
    stalls,
    columns,
    aisles,
    cores: back(res.cores),
    drives: back(res.drives || []),
    route: back(res.route || []),
    ramps,
    gridX: (res.gridX || []).map((v) => round3(v - dx)).filter((v) => v >= -0.01 && v <= W + 0.01),
    gridY: (res.gridY || []).map((v) => round3(v - dy)).filter((v) => v >= -0.01 && v <= D + 0.01),
    roadless: edge,
    metrics: {
      ...res.metrics,
      stalls: stalls.length,
      stallTypes: typed.counts,
      stallTargets: typed.targets,
      areaPerStall: stalls.length ? round2m((W * D) / stalls.length) : 0,
      aisleRatio: round3((res.metrics.aisleRatio || 0) / f),
      overlapCount: countOverlaps({ stalls, aisles, columns }, back(res.cores), [], outPlate),
    },
    issues: (res.issues || []).concat([{ type: "roadless", label: `${{ n: "북측", s: "남측", e: "동측", w: "서측" }[edge]} 벽 쪽 주차줄 없이 순환 차로를 벽에 붙여 램프를 넣었습니다(깊이 부족).` }]),
  };
  if (out.metrics.overlapCount > 0) out.metrics.valid = false;
  if (dropped) out.metrics.droppedVirtual = dropped;
  return out;
}

export function extendedRequired(plate) {
  const legal = Number(plate && plate.legalStalls) || Number(plate && plate.stallRules && plate.stallRules.legalStalls) || 0;
  return legal >= 50;
}

function layoutScore(res) {
  // 장애인 코어 인접 안은 코어 옆 차로를 낸 쪽을 대수보다 먼저 고른다.
  const coreSide = res.spec && res.spec.coreAisle && res.metrics.coreAisle ? 50000 : 0;
  return (res.metrics.valid ? 100000 : 0) + coreSide + res.stalls.length * 10 - (Number(res.spec && res.spec.offset) || 0) * 0.01;
}

function layoutRampChoice(input) {
  const pick = (a, b) => (layoutScore(b) > layoutScore(a) ? b : a);
  // 램프 줄 재배치(spec.strip)를 켠 것/끈 것 둘 다 짜 보고 나은 쪽 (코어 위치에 따라 달라진다).
  const withStrip = (inp) => {
    const on = layoutCore({ ...inp, spec: { ...(inp.spec || {}), strip: "auto" } });
    if (!on.strip) return on;
    return pick(on, layoutCore({ ...inp, spec: { ...(inp.spec || {}), strip: "off" } }));
  };
  const base = withStrip(input);
  if (input.lockRamp) return base;
  const r = base.ramps && base.ramps[0];
  if (!r || r.placement === "external" || r.pos === "mid") return base;   // 가운데로 정했으면 끝으로 옮기지 않는다
  const vertical = r.edge === "n" || r.edge === "s";
  const along = vertical ? base.plate.width : base.plate.depth;
  const half = r.width / 2;
  const low = r.t < along / 2;
  const wallT = low ? half : along - half;
  const ringT = low ? STALL_D + AISLE / 2 : along - STALL_D - AISLE / 2;
  const altT = Math.abs(r.t - wallT) < 0.01 ? ringT : wallT;
  const { strip, ...specRest } = base.spec || {};
  const alt = withStrip({ ...input, ramps: [{ ...r, t: altT }], lockRamp: true, spec: specRest });
  return pick(base, alt);
}

function layoutCore(input) {
  const plate = normalizePlate(input.plate || input);
  // legalStalls가 비어 있으면 배치 후 kept 개수로 다시 잡는다(아래 assign 직전).
  let typeRules = stallRuleTargets(plate.stallRules);
  let spec = {
    axis: "x",
    dir: "ccw",   // 순환 방향은 고르지 않는다: 외부 램프는 반시계(우측통행), 내부 램프는 buildArrows에서 램프 방향을 따른다.
    packFrom: "start",
    bayMode: "max",
    rampShift: 0,
    rampPlacement: input.rampPlacement || "internal",
    entranceMode: "follow",
    ...(input.spec || {}),
  };
  if (spec.dir === "both") spec.dir = "ccw";
  const baseRamps = (input.ramps || []).map((ramp) => ({ ...ramp }));
  const ramp0 = baseRamps[0] || defaultRamp(plate, spec.rampPlacement);
  const roadEdge = plate.roadEdge || ramp0.edge || "w";
  const pos = ramp0.pos || (plate.rampPos && plate.rampPos !== "auto" ? plate.rampPos : undefined);
  const placed = {
    ...ramp0,
    edge: ramp0.edge || roadEdge,
    placement: spec.rampPlacement || ramp0.placement || "internal",
    ...(pos ? { pos } : {}),
  };
  const shifted = input.lockRamp
    ? placed
    : placed.placement === "internal"
      ? snapRamp(placed, plate, spec)
      : snapRamp(shiftRamp(placed, spec, plate), plate, spec);
  // 내부형 램프는 지하에서 램프 자체가 유일한 출입구(2차로 양방향)다. 벽에 따로 입구·출구를 뚫지 않는다.
  const entranceMode = spec.rampPlacement === "external"
    ? resolveEntrance(spec.entranceMode, input.entranceMode || "separate")
    : "integrated";
  const ramp = clampOpening({
    ...shifted,
    placement: spec.rampPlacement,
    width: Math.max(AISLE, shifted.width || AISLE),
    length: shifted.length || defaultRampLength(plate, shifted.edge || "w"),
  }, plate);
  ramp.placement = spec.rampPlacement;
  ramp.form = rampFormOf(ramp, plate.rampForm || input.rampForm || "auto");
  // 입력한 램프 길이가 직선으로 쓸 수 있는 길이보다 길어도, 법정 최소 길이가 들어가면 직선으로 줄여 쓴다
  // (길게 입력했다는 이유로 곡선이 되어 모서리 공간을 버리지 않게). 단 curve90·spiral은 유지.
  if (ramp.placement !== "external" && ramp.form === "auto") {
    const vertical = ramp.edge === "n" || ramp.edge === "s";
    const across = vertical ? plate.depth : plate.width;
    const maxStraight = across - insetOf(ramp) - AISLE;
    const need = minStraightRampLength(floorHeightOf(plate), rampTransitions(plate));
    if (need <= maxStraight + 1e-6 && ramp.length > maxStraight) ramp.length = round1(Math.floor(maxStraight * 10) / 10);
  }
  // 곡선·원형이 섞이면 곡선 2차로 6.5m에 맞춰 폭을 올린다.
  if (ramp.form === "spiral" || ramp.form === "curve90"
    || (ramp.placement !== "external" && rampShape({ ...ramp, width: AISLE }, plate).kind !== "straight")) {
    ramp.width = Math.max(ramp.width, RAMP_CURVE_W);
  } else if (ramp.width === RAMP_CURVE_W) {
    ramp.width = AISLE;
  }
  // 벽 가까이 둔 직선 램프는 벽에 딱 붙인다(틈 없이 램프 줄을 만든다).
  let strip = spec.strip === "off" ? null : wallStrip(ramp, plate);
  if (strip) {
    const vertical = ramp.edge === "n" || ramp.edge === "s";
    const along = vertical ? plate.width : plate.depth;
    const low = strip.side === "w" || strip.side === "s";
    ramp.t = low ? ramp.width / 2 : along - ramp.width / 2;
    strip = { ...strip, k: ramp.width };
  }
  const openings = buildOpenings(input, plate, ramp, entranceMode);
  // 모듈 사슬(예전과 다른 모양)이면 analyzeOnPlate로 장애물·비울 구역을 잡는다.
  const earlyBlocks = plate.blockRects || [];
  const modSite = moduleSiteOf(ramp, plate, earlyBlocks);
  if (modSite) {
    plate.keepClear = (plate.keepClear || []).concat(modSite.keepClear || []);
    if (modSite.placement === "mixed") {
      ramp.placement = "internal";
      ramp.mixed = true;
    } else if (modSite.placement) {
      ramp.placement = modSite.placement;
    }
    if (modSite.openings && modSite.openings[0]) {
      ramp.edge = modSite.openings[0].edge;
      ramp.t = modSite.openings[0].t;
    }
  }
  const keepClear = (plate.keepClear || []).slice();
  // (2026-11-29) 모듈 사슬 램프의 곧은 조각이 벽을 따라 주차 줄(5.2m)보다 깊게 붙어 있으면, 그 벽 쪽을 «램프 줄»로 빼고
  // 나머지를 안쪽에 깐다(직선 램프의 wallStrip과 같은 방식). 안 하면 순환 차로가 램프를 0.5m쯤 물어 겹침으로 탈락.
  if (modSite && (ramp.placement || "internal") === "internal" && spec.strip !== "off" && spec.chainStrip !== false) {
    const pcs = rampPiecesOf(ramp, plate) || [];
    const cand = [];
    const longX = (p) => p.w >= 8; const longY = (p) => p.d >= 8;
    const n = pcs.filter((p) => longX(p) && p.y + p.d >= plate.depth - 0.6); if (n.length) cand.push({ side: "n", k: plate.depth - Math.min(...n.map((p) => p.y)) });
    const so = pcs.filter((p) => longX(p) && p.y <= 0.6); if (so.length) cand.push({ side: "s", k: Math.max(...so.map((p) => p.y + p.d)) });
    const e = pcs.filter((p) => longY(p) && p.x + p.w >= plate.width - 0.6); if (e.length) cand.push({ side: "e", k: plate.width - Math.min(...e.map((p) => p.x)) });
    const w = pcs.filter((p) => longY(p) && p.x <= 0.6); if (w.length) cand.push({ side: "w", k: Math.max(...w.map((p) => p.x + p.w)) });
    if (strip) {
      // 이미 램프 줄(벽 쪽)로 잡혔으면 깊이를 실제 램프 조각 깊이로(사슬 램프는 ramp.width가 실제 깊이와 다름)
      const same = cand.find((c) => c.side === strip.side);
      if (same && same.k > 0.5) strip = { ...strip, k: Math.max(same.k, STALL_D) };
    } else {
      const deep = cand.filter((c) => c.k > STALL_D + 0.05 && c.k < STALL_D + AISLE);
      if (deep.length) strip = deep.sort((p, q) => q.k - p.k)[0];
    }
  }
  // 램프 도착 쪽 끝 앞 6m(차로 폭)도 비워 둔다: 코어가 바로 앞을 막으면 도착한 차가 나갈 길이 없다(동선 끊김).
  // 모듈 경로면 keepClear가 도착·진입 구역을 대신한다.
  const rampBox = modSite
    ? (keepClear.find((z) => z.role === "arrival") || keepClear[0] || null)
    : ((ramp.placement || "internal") === "internal" ? withArrivalZone(rampFootprint(ramp, plate), ramp, plate) : null);
  // 배치 틀(줄·차로)과 기둥 격자를 먼저 정하고, 격자 맞춤 코어를 실제 격자 칸에 맞춘다(코어가 기둥 격자 안에).
  if (spec.planner === "fit" || spec.planner === "fitAll") {
    // 새 줄 배치용 장애물: 코어·램프 조각(차로도 못 지나감) / 램프 진입·도착 등 비울 구역(칸만 못 놓음)
    const hardObs = (input.cores || []).filter(Boolean).map((c) => ({ x: c.x, y: c.y, w: c.w, d: c.d, core: true, door: (c.interiorEdit && c.interiorEdit.door && c.interiorEdit.door.side) || null }))   // 사용자가 정한 문만(엔진이 예전에 붙인 doorSide는 무시)
      .concat(((ramp.placement || "internal") === "internal" ? (rampPiecesOf(ramp, plate) || []) : []).map((r) => ({ x: r.x, y: r.y, w: r.w, d: r.d })));
    const softObs = keepClear.concat(rampBox ? [rampBox] : []).filter((r) => r && r.w > 0 && r.d > 0).map((r) => ({ x: r.x, y: r.y, w: r.w, d: r.d }));
    spec = { ...spec, obstacles: { hard: hardObs, soft: softObs } };
    // (2026-11-29) 격자 고정 안: 사용자 기둥 격자(가로·세로)를 그대로 쓰고 차로가 기둥 줄을 피하게
    if (spec.gridLock) spec = { ...spec, lockLines: { gx: gridLinesFrom(plate.width, plate.spansX, plate.spacing), gy: gridLinesFrom(plate.depth, plate.spansY, plate.spacing) } };
    // 격자 우선: 칸 줄 방향 선만 고정(깊이 방향은 엔진이 칸·차로 모듈로 정함)
    if (spec.gridFirst) {
      const gxL = gridLinesFrom(plate.width, plate.spansX, plate.spacing); const gyL = gridLinesFrom(plate.depth, plate.spansY, plate.spacing);
      spec = { ...spec, lockLines: spec.axis === "y" ? { gx: [], gy: gyL } : { gx: gxL, gy: [] } };
    }
  }
  const geo = layoutGeometry(plate, spec, strip);
  const bands = geo.bands;
  // 기둥 줄: 가로·세로 간격 목록을 따로 넣으면 그것을, 없으면 기둥 간격 하나로 (추가 2026-11-10)
  let gridX = gridLinesFrom(plate.width, plate.spansX, plate.spacing);
  let gridY = gridLinesFrom(plate.depth, plate.spansY, plate.spacing);
  // 모듈 격자(2026-11-12): 차로를 가로지르는 방향은 주차 모듈 반(칸 깊이 + 차로/2 = 8.2m)으로,
  // 안쪽 주차줄 앞선(차로 가장자리 안쪽 기둥 반 두께)에 맞춘다 → 기둥선이 차로 위에 오지 않고 8.1 × 8.2m로 일정.
  // 외벽 쪽은 첫 기둥선이 벽에서 떨어질 수 있음(외벽까지는 외벽·캔틸레버로 받음).
  let moduleUsed = false;
  {
    const cross = spec.gridLock ? null : moduleCrossLines(bands, plate, spec);
    if (cross) {
      moduleUsed = true;
      if (cross.axis === "y") gridY = cross.lines;
      else gridX = cross.lines;
    }
  }
  const gridLines = { gx: gridX, gy: gridY };
  const coresIn = (input.cores || (input.core ? [input.core] : [])).filter(Boolean).map((core) => clampCore(core, plate));
  // 코어를 순서대로 확정: 이미 둔 코어(others)와 겹치거나 6m 미만으로 붙는 후보는 건너뛴다.
  // 외부 램프(rampBox 없음)에서도 코어끼리 겹치면 pushAwayFromOthers로 간격을 확보한다.
  const cores = [];
  if (input.lockCores) coresIn.forEach((core) => cores.push({ ...core }));   // 사용자가 놓은 코어: 격자·밀기 없이 그 자리
  else coresIn.forEach((core) => {
    const snapped = snapToLines(core, gridLines, plate);
    if (!rampBox) {
      const apart = pushAwayFromOthers(snapped, plate, gridLines, cores);
      cores.push(!conflictsOthers(apart, cores) ? apart : snapped);
      return;
    }
    const pushed = pushOutOf(snapped, rampBox, plate, gridLines, cores);
    const again = snapToLines(pushed, gridLines, plate);
    let placed = overlapArea(again, rampBox) < 0.01 && !conflictsOthers(again, cores) ? again : pushed;
    if (conflictsOthers(placed, cores)) {
      placed = pushAwayFromOthers(placed, plate, gridLines, cores);
    }
    cores.push(placed);
  });
  // AABB·도착 구역·6m 이격까지 포함해 코어가 램프 동선 위에 남지 않게 한다.
  {
    const cleared = nudgeCoresClearOfRamps(cores, [ramp], plate, plate.buildings || [], { free: Boolean(input.lockCores), keepGrid: Boolean(input.lockCores) });
    cleared.forEach((c, i) => { cores[i] = c; });
  }
  // 실제로 램프 상자에서 밀린 코어 vs 격자 맞춤으로만 옮긴 코어를 구분한다.
  const rampMovedCores = [];
  const snapMovedCores = [];
  cores.forEach((core, i) => {
    const dx = Math.abs(core.x - coresIn[i].x);
    const dy = Math.abs(core.y - coresIn[i].y);
    if (dx <= 0.05 && dy <= 0.05) return;
    const movedByRamp = rampBox && overlapArea(coresIn[i], rampBox) > 0.01;
    if (movedByRamp) rampMovedCores.push(i);
    else snapMovedCores.push({ i, dist: round1(Math.hypot(dx, dy)) });
  });

  const bay = stallsPerBay(plate.spacing, plate.columnWidth, plate.minClear);
  const bayStats = { total: 0, triple: 0 };
  const shape = modSite ? { kind: "module", pieces: modSite.block || [], ok: true } : rampShape(ramp, plate);
  // 외곽 회전이 실패한 경우 form을 실제 쓴 형태로 낮춰, 이후 층간·점유 계산이 깨진 spiral을 다시 쓰지 않게 한다.
  if (shape.fallbackFrom === "spiral") {
    ramp.form = shape.kind === "curved" ? "curve90" : "straight";
  }
  // 외부 외곽 회전은 건축선 밖 띠라 평면 안 차로를 통째로 자르지 않는다(진입 lip만 막음).
  const spiralExternal = shape.kind === "spiral" && (shape.external || (ramp.placement || "internal") === "external");
  const internal = modSite
    ? (modSite.placement !== "external" && (modSite.block || []).length > 0)
    : ((ramp.placement || "internal") === "internal"
      || (shape.kind === "spiral" && !spiralExternal)
      || shape.externalCurve);
  // 지하 2층+ 다른 경로(alternate)면 층간 램프 자리도 평면에 비워 둔다.
  const lowerMode = plate.lowerRampMode || input.lowerRampMode || "alternate";
  const occRamps = modSite ? [ramp].concat(occupancyRamps([ramp], plate, lowerMode).slice(1)) : occupancyRamps([ramp], plate, lowerMode);
  const rampPieces = [];
  if (modSite) (modSite.block || []).forEach((p) => rampPieces.push(p));
  {
    occRamps.filter((r) => !modSite || r !== ramp).forEach((r) => {
      const sh = rampShape(r, plate);
      // (2026-12-01) 평면 안 층간 U자: 몸통 전체를 비움
      if (sh.insideU) { (sh.pieces || []).forEach((p) => rampPieces.push(p)); return; }
      // U·180·직선+90: 입·출구 lip만 비워 차로를 과도하게 자르지 않음
      if (sh.mouths && sh.mouths.length) {
        sh.mouths.forEach((m) => {
          if (m.exterior || !m.lip) return;
          if (m.lip.w > 0.5 && m.lip.d > 0.5) rampPieces.push(m.lip);
        });
        // 나선형(원형): 원이 벽 안으로 걸친 부분도 비움
        (sh.insideBlocks || []).forEach((b) => { if (b && b.w > 0.3 && b.d > 0.3) rampPieces.push({ ...b, lens: true }); });
        return;
      }
      const inside = (sh.pieces || []).filter((p) => (
        p.x + p.w > 0.05 && p.y + p.d > 0.05
        && p.x < plate.width - 0.05 && p.y < plate.depth - 0.05
      ));
      inside.forEach((p) => rampPieces.push(p));
    });
    if (!modSite && !rampPieces.length && internal) (shape.pieces || []).forEach((p) => rampPieces.push(p));
  }
  // 도로 쪽 벽 줄 없는 안(layoutRoadless): 가상 벽 줄 자리는 차로로 → 순환 차로가 실제 벽에 붙고 출입구와 이어짐
  let aisles = geo.aisles.concat((plate.extraAisles || []).map((a) => ({ ...a, role: "ring", phase: "loop", portals: [] })));
  if (internal || (modSite && (modSite.block || []).length) || rampPieces.length) {
    aisles = aisles.flatMap((aisle) => rampPieces.reduce((parts, piece) => parts.flatMap((part) => cutBlock(part, piece, "internal")), [aisle]));
  }
  // 출입·층간 램프 입·출구마다 접근 차로를 붙여 차량 동선 확보
  const approaches = modSite
    ? keepClear.map((z) => ({ ...z, role: "approach", phase: "loop", portals: [] }))
      .concat(occRamps.filter((r) => r !== ramp).flatMap((r) => [].concat(approachAisle(r, plate) || [], rampEntryAisle(r, plate) || [])))
    : occRamps.flatMap((r) => [].concat(approachAisle(r, plate) || [], rampEntryAisle(r, plate) || []));
  // 도착 자리 안에 완전히 들어가는 차로 조각은 도착 자리와 같은 공간이므로 지운다.
  aisles = aisles.filter((aisle) => !approaches.some((approach) => aisle.x >= approach.x - 0.01 && aisle.y >= approach.y - 0.01
    && aisle.x + aisle.w <= approach.x + approach.w + 0.01 && aisle.y + aisle.d <= approach.y + approach.d + 0.01));
  aisles.push(...approaches);
  openings.forEach((opening) => {
    if (sharesRamp(opening, ramp)) return;
    aisles.push(entryAisle(opening, plate));
  });
  // 코어가 램프에서 밀린 뒤 동 외곽(blockUnder)을 다시 계산한다.
  let blockRects = plate.blockRects || [];
  if (plate.buildings && plate.buildings.length) {
    blockRects = towerBlockRects(plate.buildings, cores, plate);
    plate.blockRects = blockRects;
  }
  // 접근 차로가 순환 차로와 안 닿으면 짧은 연결 띠를 보강
  approaches.forEach((ap) => {
    aisles = ensureBlockAccess(aisles, ap, plate, cores.concat(blockRects));
  });
  // 격자 맞춤으로 동 외곽 밖으로 나온 코어는 동 안쪽으로 다시 넣는다.
  cores.forEach((core, i) => {
    if ((core.kind || "building") === "stair" || core.buildingId == null) return;
    const block = blockRects.find((b) => b.buildingId === core.buildingId);
    if (!block) return;
    const next = clampRectInside(core, block);
    if (next) cores[i] = next;
  });
  // 우회로는 다른 코어·동과 겹치지 않게 막는다.
  cores.forEach((core, i) => {
    const others = cores.filter((_, j) => j !== i).concat(blockRects);
    aisles = applyCore(aisles, core, plate, internal ? rampPieces : [rampFootprint(ramp, plate)], others);
  });
  // 동 아래 금지 구역: 차로를 자르되 코어와 같이 U턴 우회로를 붙여 순환이 끊기지 않게 한다.
  // (자르기만 하면 타워가 주 동선을 가로지를 때 동선 끊김이 난다.)
  const rampBoxesForDetour = internal ? rampPieces : [rampFootprint(ramp, plate)].filter(Boolean);
  blockRects.forEach((b) => {
    const others = cores.concat(blockRects.filter((x) => x !== b));
    aisles = applyCore(aisles, b, plate, rampBoxesForDetour, others);
  });
  const blockers = cores.slice().concat(blockRects);
  if (internal) blockers.push(...rampPieces);
  aisles = repairNetwork(aisles.filter((aisle) => aisle.w >= 1 && aisle.d >= 1), plate, blockers);
  aisles = extendDeadEnds(aisles, blockers, plate);
  blockRects.forEach((b) => {
    aisles = ensureBlockAccess(aisles, b, plate, blockers);
  });
  // 원형·U자 입구도 차로와 닿게 접근 띠를 붙인다.
  if (shape.kind === "spiral" || shape.outerKind === "outer9090" || shape.outerKind === "outer180") {
    rampPieces.forEach((b) => {
      if (b.lens) return;
      aisles = ensureBlockAccess(aisles, b, plate, blockers);
    });
  }
  // 이어서 생긴 차로가 블록을 침범하면 자르기만 한다(우회 재작성은 코어 앞 차로를 밀어낼 수 있음).
  blockRects.forEach((b) => {
    aisles = cutAislesByBlock(aisles, b);
  });
  aisles = repairNetwork(aisles.filter((aisle) => aisle.w >= 1 && aisle.d >= 1), plate, blockers);
  // 코어·타워 네 면·모서리에 6m 차로 — 섬처럼 사방이 동선과 접하게 한다.
  const coreFrontZones = [];
  cores.forEach((core) => {
    const before = aisles.length;
    aisles = ensureCoreFrontAisle(aisles, core, plate, blockers);
    aisles.slice(before).forEach((added) => {
      if (added && added.role === "core-front") coreFrontZones.push({ ...added, role: "core-front" });
    });
  });
  coreFrontZones.forEach((z) => {
    keepClear.push({ ...z, role: "core-front" });
  });
  blockRects.forEach((b) => {
    aisles = ensureBlockAccess(aisles, b, plate, blockers);
  });
  // 코어 내부(승강기·계단·전실) + 출입문 면 차로 + 문 앞 주차 금지
  {
    const applied = applyCoreInteriors(cores, aisles, plate, blockers, keepClear);
    applied.cores.forEach((c, i) => { cores[i] = c; });
    aisles = applied.aisles;
    // keepClear는 applied가 같은 배열을 밀어 넣음
  }
  const lowerExtras = occRamps.filter((r) => r && r !== ramp && (r.level === "lower" || Number(r.id) > 1000));
  stampPortals(aisles, openings, ramp, plate, lowerExtras);

  const fixedBlocks = cores.concat(internal || (modSite && rampPieces.length) ? rampPieces : [], blockRects);
  let stallBlocks = [];
  const stalls = [];
  const offBands = new Set();   // 시험으로 끈 주차 줄(빈자리 채우기와 겹치는 짧은 줄)
  const fillStalls = () => {
    // keepClear: 칸·코어 금지, 차로는 허용 → 칸 장애물에만 넣는다
    stallBlocks = aisles.concat(fixedBlocks, keepClear);
    stalls.length = 0;
    bayStats.total = 0;
    bayStats.triple = 0;
    bands.forEach((band, bandIndex) => fillBand(band, bandIndex, plate, band.along === "x" ? gridX : gridY, plate.columnWidth, plate.minClear, stallBlocks, stalls, bayStats, offBands));
    // 빈자리 채우기: 코어·램프 때문에 정해진 줄이 끊겨 비는 곳에, 어느 차로든 바로 옆 5m가 비어 있으면
    // 그 차로를 보고 주차칸을 넣는다(기둥 간격 안에서만).
    // 정해진 줄에서 차로와 안 닿는 칸은 먼저 빼서, 빈자리 채우기가 그 자리를 쓸 수 있게 한다.
    // (판정은 최종과 같은 기준: 칸 앞 폭 대부분이 차로여야 함. 느슨하게 남기면 빈자리를 막고 마지막에 빠져 흰 땅이 된다)
    const servedNow = stalls.filter((stall) => stallReachable(stall, aisles));
    stalls.length = 0;
    stalls.push(...servedNow);
    const before = stalls.length;
    // 기둥 자리(정해진 줄 뒤쪽 기둥)를 먼저 잡아, 빈자리 칸이 기둥에 걸리지 않게 한다.
    const cols = placeColumns((moduleUsed ? crossSegments(bands, plate, gridX, gridY) : frontSegments(bands, plate)), gridX, gridY, plate, stallBlocks.concat(openings.map((opening) => mouthRect(opening, plate))))
      .map((c) => ({ x: c.x - plate.minClear, y: c.y - plate.minClear, w: c.w + 2 * plate.minClear, d: c.d + 2 * plate.minClear }));
    const gapObstacles = stallBlocks.concat(cols);
    gapBands(aisles).forEach((band, k) => fillBand(band, bands.length + k, plate, band.along === "x" ? gridX : gridY, plate.columnWidth, plate.minClear, gapObstacles, stalls, bayStats, offBands));
    // 빈자리 칸은 앞쪽 6m(차로 폭)가 실제로 차로로 덮여 있을 때만 인정한다.
    const added = harmonizeFill(stalls.splice(before).filter((stall) => frontIsAisle(stall, aisles)), stalls.slice(0, before), gapObstacles, aisles, plate);
    // 방향 통일: 정해진 줄(외벽·베이 줄)과 방향이 다른 빈자리 칸이 그 줄 연장선에 끼면 빼고,
    // 그 자리를 줄과 같은 방향으로 다시 채운다.
    // - 방향 통일 안(spec.uniform): 칸 수가 줄어도 통일.
    // - 다른 안: 칸 수가 같거나 늘 때만 통일(예: 외벽 줄 모서리 세로 2칸 → 가로 2칸).
    const regular = stalls.slice(0, before);
    const strips = uniformStrips(regular, plate);
    const kept = added.filter((stall) => !strips.some((strip) => strip.along !== stall.along
      && overlapArea(stall, strip) > 0.5 * stall.w * stall.d));
    const trial = regular.concat(kept);
    strips.forEach((strip, k) => fillGapBand(strip, 9000 + k, plate, gapObstacles, trial, null));
    const uniformAll = regular.concat(kept, trial.slice(regular.length + kept.length).filter((stall) => frontIsAisle(stall, aisles)));
    stalls.length = 0;
    if (spec.uniform || uniformAll.length >= before + added.length) stalls.push(...uniformAll);
    else stalls.push(...regular, ...added);
  };
  fillStalls();

  // 막다른 차로 정리 + 진입 불가 칸 제외 (추가 2026-11-10)
  // 1) 한쪽만 이어진 차로 중 출입구·램프가 없고, 그 차로를 앞에 둔 주차칸도 없는 것은 지운다.
  //    지운 자리에 주차칸이 들어갈 수 있으면 다시 채운다. 바뀌는 게 없을 때까지 반복.
  // 2) 앞에 차로가 없는 칸(예: 경사로 쪽을 보는 칸)은 차가 들어갈 수 없으므로 뺀다.
  let trimmedAisles = 0;
  let unreachable = 0;
  let coreAisleAdded = false;
  if (plate.trimDeadEnds) {
    for (let pass = 0; pass < 6; pass += 1) {
      const adjNow = buildGraph(aisles);
      const removable = aisles.filter((aisle, index) => {
        // 램프 접근·코어 앞 차로는 엘리베이터·계단 진입용 — 막다른길로 지우지 않음
        if (aisle.role === "approach" || aisle.role === "core-front" || aisle.role === "core-side") return false;
        return !(aisle.portals || []).length
          && adjNow[index].length <= 1
          && !stalls.some((stall) => servedBy(stall, aisle));
      });
      if (!removable.length) break;
      aisles = aisles.filter((aisle) => !removable.includes(aisle));
      trimmedAisles += removable.length;
      fillStalls();
    }
    // 시험 삭제: 짧은 차로 조각을 하나씩 빼 보고, 동선이 끊기지 않으면서 주차 대수가 늘면 뺀다.
    // (예: 램프에 잘려 남은 모서리 차로 → 빼고 옆 주차 줄을 벽까지 이어 붙임)
    // 시험 판정용 대수: 차로와 닿고, 최종 기둥 위치와도 부딪히지 않는 칸만 센다(최종 결과와 같은 기준).
    const served = () => {
      const cols = placeColumns((spec.gridLock ? [] : moduleUsed ? crossSegments(bands, plate, gridX, gridY) : frontSegments(bands, plate)), gridX, gridY, plate, stallBlocks.concat(openings.map((opening) => mouthRect(opening, plate))));
      return stalls.filter((stall) => aisles.some((aisle) => servedBy(stall, aisle))
        && !cols.some((column) => tooClose(stall, column, plate.minClear))).length;
    };
    const parts = (list) => {
      const g = buildGraph(list);
      const seen = new Set();
      let n = 0;
      list.forEach((_, i) => {
        if (seen.has(i)) return;
        n += 1;
        const stack = [i];
        seen.add(i);
        while (stack.length) g[stack.pop()].forEach((j) => { if (!seen.has(j)) { seen.add(j); stack.push(j); } });
      });
      return n;
    };
    let best = served();
    const portalCount = () => portalIssues(aisles, openings, [ramp], plate).length;
    // 막다른 차로(연결 1곳 이하) 수: 시험 삭제로 새 막다른 차로가 생기면 안 된다(순환이 끊기므로).
    const deadEnds = (list) => {
      const g = buildGraph(list);
      return list.filter((a, i) => (
        a.role !== "approach" && a.role !== "core-front" && a.role !== "core-side"
        && g[i].length <= 1
      )).length;
    };
    for (let pass = 0; pass < 3; pass += 1) {
      let improved = false;
      const base = parts(aisles);
      const baseIssues = portalCount();
      const baseDead = deadEnds(aisles);
      const candidates = aisles.filter((a) => (
        a.role !== "approach" && a.role !== "core-front" && a.role !== "core-side"
        && Math.max(a.w, a.d) <= 16
      ));
      for (const cand of candidates) {
        const saved = aisles;
        aisles = aisles.filter((a) => a !== cand);
        stampPortals(aisles, openings, ramp, plate);
        if (aisles.length && parts(aisles) <= base && portalCount() <= baseIssues && deadEnds(aisles) <= baseDead) {
          fillStalls();
          const count = served();
          if (count > best) { best = count; trimmedAisles += 1; improved = true; continue; }
        }
        aisles = saved;
        stampPortals(aisles, openings, ramp, plate);
      }
      fillStalls();
      if (!improved) break;
    }
    // 시험 끄기: 칸이 1~2개뿐인 기둥 칸(bay)을 하나씩 꺼 보고, 그 자리를 다른 방향 칸으로 채워 대수가 늘면 끈다.
    // (예: 램프 아래 줄 끝의 가로 1칸 → 끄고 세로 2칸)
    for (let pass = 0; pass < 2; pass += 1) {
      const counts = {};
      stalls.forEach((stall) => { if (stall.bay) counts[stall.bay] = (counts[stall.bay] || 0) + 1; });
      const small = Object.keys(counts).filter((k) => counts[k] <= 2);
      let improved = false;
      for (const key of small) {
        offBands.add(key);
        fillStalls();
        const count = served();
        if (count > best) { best = count; improved = true; continue; }
        offBands.delete(key);
      }
      fillStalls();
      if (!improved) break;
    }
    // 시험 추가: 코어 바로 옆에 차로(6m)를 새로 뚫어 위·아래(또는 좌·우) 차로를 잇는다. 코어 옆에 칸 줄이
    // 생기고(장애인 칸을 코어에 붙일 자리), 가운데 비는 땅을 쓰게 된다.
    // - 보통 안: 대수가 같거나 늘 때만 둔다.
    // - 장애인 코어 인접 안(spec.coreAisle): 대수가 줄어도 후보 중 가장 많은 것을 둔다.
    {
      const solids = fixedBlocks;
      const candidates = [];
      cores.forEach((core) => {
        // 세로 차로(코어 동·서 면): 아래쪽 가장 가까운 차로 윗변 ~ 위쪽 가장 가까운 차로 아랫변
        [core.x + core.w, core.x - AISLE].forEach((x0) => {
          const spans = (a) => a.x <= x0 + 1e-6 && a.x + a.w >= x0 + AISLE - 1e-6;
          const below = aisles.filter((a) => spans(a) && a.y + a.d <= core.y + 1e-6).sort((p, q) => (q.y + q.d) - (p.y + p.d))[0];
          const above = aisles.filter((a) => spans(a) && a.y >= core.y + core.d - 1e-6).sort((p, q) => p.y - q.y)[0];
          if (below && above) candidates.push({ x: x0, y: below.y + below.d, w: AISLE, d: above.y - (below.y + below.d) });
        });
        // 가로 차로(코어 남·북 면)
        [core.y + core.d, core.y - AISLE].forEach((y0) => {
          const spans = (a) => a.y <= y0 + 1e-6 && a.y + a.d >= y0 + AISLE - 1e-6;
          const left = aisles.filter((a) => spans(a) && a.x + a.w <= core.x + 1e-6).sort((p, q) => (q.x + q.w) - (p.x + p.w))[0];
          const right = aisles.filter((a) => spans(a) && a.x >= core.x + core.w - 1e-6).sort((p, q) => p.x - q.x)[0];
          if (left && right) candidates.push({ x: left.x + left.w, y: y0, w: right.x - (left.x + left.w), d: AISLE });
        });
      });
      const usable = candidates.filter((cand) => cand.w >= AISLE - 1e-6 && cand.d >= AISLE - 1e-6
        && cand.x >= -1e-6 && cand.y >= -1e-6 && cand.x + cand.w <= plate.width + 1e-6 && cand.y + cand.d <= plate.depth + 1e-6
        && !solids.some((b) => overlapArea(cand, b) > 0.03)
        && !aisles.some((a) => overlapArea(cand, a) > 0.5 * cand.w * cand.d));
      const baseParts = parts(aisles);
      const baseIssuesAll = portalCount();
      const saved = aisles;
      let pick = null;
      usable.forEach((cand) => {
        aisles = saved.concat({ ...cand, role: "core-side", phase: "loop" });
        stampPortals(aisles, openings, ramp, plate);
        fillStalls();
        const count = served();
        if (parts(aisles) <= baseParts && portalCount() <= baseIssuesAll && (!pick || count > pick.count)) pick = { cand, count };
      });
      aisles = saved;
      if (pick && (spec.coreAisle || pick.count >= best)) {
        aisles = saved.concat({ ...pick.cand, role: "core-side", phase: "loop" });
        best = pick.count;
        coreAisleAdded = true;
      }
      // 후보 다리가 없어도 코어 네 면·모서리 6m는 반드시 확보(참조 도면)
      cores.forEach((core) => {
        const before = aisles.length;
        aisles = ensureCoreFrontAisle(aisles, core, plate, solids);
        if (aisles.length > before) {
          coreAisleAdded = true;
          aisles.slice(before).forEach((a) => {
            if (a.role === "core-front") keepClear.push({ ...a, role: "core-front" });
          });
        }
      });
      stampPortals(aisles, openings, ramp, plate);
      fillStalls();
    }
    const reachable = stalls.filter((stall) => stallReachable(stall, aisles));
    unreachable = stalls.length - reachable.length;
    stalls.length = 0;
    stalls.push(...reachable);
    // 외톨이 칸 열 맞추기: 빈자리 채우기로 혼자 들어간 칸이 바로 옆 같은 방향 줄과 열이 어긋나 있으면
    // 그 줄의 열로 옮긴다. 옮긴 칸 앞이 차로가 아니면 앞쪽 빈 곳에 짧은 차로를 이어 준다.
    const cols = placeColumns((moduleUsed ? crossSegments(bands, plate, gridX, gridY) : frontSegments(bands, plate)), gridX, gridY, plate, stallBlocks.concat(openings.map((opening) => mouthRect(opening, plate))));
    aisles = alignLoneStalls(stalls, aisles, stallBlocks, cols, plate);
  }

  const backs = (spec.gridLock ? [] : moduleUsed ? crossSegments(bands, plate, gridX, gridY) : frontSegments(bands, plate));
  const columnObstacles = stallBlocks.concat(openings.map((opening) => mouthRect(opening, plate)));
  const columns = placeColumns(backs, gridX, gridY, plate, columnObstacles);
  // 칸 뒤에 벽·장애물까지 빈 띠가 남으면 칸을 뒤로 붙이고, 앞 차로를 그만큼 넓혀 칸 앞이 계속 차로에 닿게 한다.
  // 주 동선(램프·출입구가 붙은 차로 덩어리)과 끊긴 차로 조각은 지우고, 그 조각만 보고 있던 칸도 뺀다.
  // (코어·램프를 끌어 옮기면 차로가 섬처럼 끊기는 경우가 있음 → 그 칸은 실제로 들어갈 수 없는 칸)
  let prunedAisles = 0;
  let prunedStalls = 0;
  {
    const groups = componentGroups(aisles);
    if (groups.length > 1) {
      const portalsOf = (group) => group.reduce((sum, i) => sum + (aisles[i].portals || []).length, 0);
      // 램프 접근·코어 앞 차로가 있는 덩어리를 우선
      const approachBonus = (group) => group.reduce((sum, i) => {
        const r = aisles[i].role;
        return sum + (r === "approach" || r === "core-front" ? 3 : 0);
      }, 0);
      groups.sort((a, b) => (portalsOf(b) + approachBonus(b)) - (portalsOf(a) + approachBonus(a)) || b.length - a.length);
      const keep = new Set(groups[0]);
      // 다른 덩어리의 approach·core-front는 버리지 않고 주 동선에 다시 붙임
      const orphanApproaches = [];
      groups.slice(1).forEach((group) => {
        group.forEach((i) => {
          const r = aisles[i].role;
          if (r === "approach" || r === "core-front") orphanApproaches.push({ ...aisles[i] });
        });
      });
      const before = aisles.length;
      aisles = aisles.filter((_, i) => keep.has(i));
      orphanApproaches.forEach((ap) => {
        aisles.push(ap);
        aisles = ensureBlockAccess(aisles, ap, plate, cores.concat(blockRects || []));
      });
      prunedAisles = Math.max(0, before - aisles.length);
      const served = stalls.filter((stall) => stallReachable(stall, aisles));
      prunedStalls = stalls.length - served.length;
      stalls.length = 0;
      stalls.push(...served);
    }
  }
  // 주 동선 정리 후에도 코어·타워 앞 차로가 없으면 최후에 다시 붙인다.
  // (램프 조각도 막는 것으로 넘김 — 안 넘기면 램프 위로 코어 앞 차로를 깔아 «겹침»이 생김)
  const rampNoAisle = internal || (modSite && rampPieces.length) ? rampPieces : [];
  cores.forEach((core) => {
    aisles = ensureCoreFrontAisle(aisles, core, plate, cores.concat(blockRects || []), rampNoAisle);
  });
  // 최종 차로 기준으로 출입문 면·내부 배치를 다시 맞추고, 문 앞 금지 구역을 갱신한다.
  {
    for (let i = keepClear.length - 1; i >= 0; i -= 1) {
      if (keepClear[i] && keepClear[i].role === "core-door") keepClear.splice(i, 1);
    }
    const applied = applyCoreInteriors(cores, aisles, plate, cores.concat(blockRects || [], internal || (modSite && rampPieces.length) ? rampPieces : []), keepClear);
    applied.cores.forEach((c, i) => { cores[i] = c; });
    aisles = applied.aisles;
    // 문 앞과 겹친 칸 제거
    for (let i = stalls.length - 1; i >= 0; i -= 1) {
      if (keepClear.some((z) => z.role === "core-door" && overlapArea(stalls[i], z) > 0.05)) {
        stalls.splice(i, 1);
      }
    }
  }
  pushStallsBack(stalls, aisles, columns.concat(fixedBlocks, openings.map((opening) => mouthRect(opening, plate))), plate);
  // (2026-11-29) 코어 문 앞 차로가 바로 옆(2m 안) 평행 차로와 겹쳐 깔리면 → 문 앞 차로 대신 칸 한 줄 + 보행 통로
  let walkways = [];
  if (!globalThis.__noWalkway) {
    const obst = columns.concat(fixedBlocks, cores, keepClear.filter((z) => z && z.role !== "core-door" && z.role !== "core-front"), internal || (modSite && rampPieces.length) ? rampPieces : [], openings.map((opening) => mouthRect(opening, plate)));
    const res = coreFrontToWalkway(aisles, stalls, cores, obst, plate);
    if (res) {
      aisles = res.aisles; walkways = res.walkways; res.cores.forEach((c, i) => { cores[i] = c; });
      // 없앤 문 앞 차로·문 앞 금지 구역 표시도 지움(보행 통로가 대신함)
      for (let i = keepClear.length - 1; i >= 0; i -= 1) {
        const z = keepClear[i];
        if (!z) continue;
        if ((z.role === "core-front" && res.removed.some((r) => overlapArea(z, r) > 0.5))
          || (z.role === "core-door" && walkways.some((w) => rectGap(z, w) < 0.05))) keepClear.splice(i, 1);
      }
    }
  }
  // 기둥 격자 채우기: 주차줄 뒤에만 서던 기둥에 더해, 격자선 교점 중 빈 곳(차로·칸·코어·램프·출입구 앞이 아닌 곳)에도 기둥을 세운다.
  // gridDropped = 칸에 걸려 못 세운 교점 수.
  let gridDropped = 0;
  if (plate.fullGrid !== false) {
    // 코어 모서리·변 위 교점의 기둥은 코어 벽에 반쯤 묻힌 기둥으로 세운다(코어를 기둥 반 두께만큼 줄여서 검사).
    const coreCore = cores.map((core) => shrinkRect(core, plate.columnWidth / 2 + 0.01, plate.columnDepth / 2 + 0.01));
    const blocks = aisles.concat(coreCore, walkways, internal ? rampPieces : [], openings.map((opening) => mouthRect(opening, plate)));
    const cw = plate.columnWidth;
    const cd = plate.columnDepth;
    gridX.forEach((gx) => gridY.forEach((gy) => {
      let x = gx - cw / 2;
      let y = gy - cd / 2;
      const onOuter = gx <= 0.01 || gx >= plate.width - 0.01 || gy <= 0.01 || gy >= plate.depth - 0.01;
      if (onOuter && plate.wallColumns === "front") return;   // 외곽 기둥을 안쪽으로 당긴 경우 외벽선 위 기둥은 두지 않음(외벽이 받음)
      if (gx <= 0.01) x = -cw; else if (gx >= plate.width - 0.01) x = plate.width;      // 외곽선 위는 벽 쪽 0.5m 띠 안에
      if (gy <= 0.01) y = -cd; else if (gy >= plate.depth - 0.01) y = plate.depth;
      let rect = { x: round3(x), y: round3(y), w: cw, d: cd, phase: "column" };
      const cx = rect.x + cw / 2;
      const cy = rect.y + cd / 2;
      if (columns.some((c) => Math.hypot(c.x + c.w / 2 - cx, c.y + c.d / 2 - cy) < 0.6)) return;
      if (blocks.some((b) => overlapArea(rect, b) > 0.001 || tooClose(rect, b, plate.minClear))) return;
      // 주차줄 구역(줄 뒤 선 포함) 안의 교점은 건너뜀 — 그 줄의 기둥은 앞선에 이미 섰다.
      // (같이 세우면 차로 가로 방향 기둥 간격이 4~6m로 들쭉날쭉해짐)
      if (!spec.gridLock && bands.some((band) => cx > band.x - 0.3 && cx < band.x + band.w + 0.3 && cy > band.y - 0.3 && cy < band.y + band.d + 0.3)) return;
      // 코어 변 위 교점에서 옆 칸에 걸리면 기둥을 코어 안쪽(모서리)으로 넣어 본다.
      const hits = (r) => stalls.some((stall) => tooClose(stall, r, plate.minClear));
      if (hits(rect)) {
        const host = cores.find((core) => cx >= core.x - 0.01 && cx <= core.x + core.w + 0.01 && cy >= core.y - 0.01 && cy <= core.y + core.d + 0.01);
        if (host) {
          const inside = { ...rect, x: round3(clamp(rect.x, host.x, host.x + host.w - cw)), y: round3(clamp(rect.y, host.y, host.y + host.d - cd)) };
          if (!hits(inside)) rect = inside;
        }
      }
      // 칸과 겹치는 교점은 세우지 않는다(칸을 빼면 기준 사례 142→132대처럼 손해가 커서). 빈 교점만 채움.
      if (hits(rect)) { gridDropped += 1; return; }
      columns.push(rect);
    }));
  }
  // 코어에 붙거나 0.3m 안에 있는 기둥(코어 모서리·변 위 기둥 포함)은 뺀다 — 코어 벽이 하중을 받음.
  // 외곽 기둥을 안쪽으로 당긴 경우, 외벽에 붙은 기둥(줄 앞선 끝 등)도 뺀다 — 외벽이 받음.
  {
    const touchesWall = (col) => plate.wallColumns === "front"
      && (col.x <= 0.3 || col.y <= 0.3 || col.x + col.w >= plate.width - 0.3 || col.y + col.d >= plate.depth - 0.3);
    const keep = columns.filter((col) => !cores.some((core) => rectGap(col, core) < 0.3) && !touchesWall(col));
    columns.length = 0;
    columns.push(...keep);
  }
  let unsupported = 0;
  const columnConflicts = [];
  const keptStalls = [];
  stalls.forEach((stall) => {
    if (columns.some((column) => tooClose(stall, column, plate.minClear))) columnConflicts.push({ ...stall, conflict: true });
    else keptStalls.push(stall);
  });
  // 자투리 직각 칸: 차로 긴 변 바깥에 칸 깊이만큼 빈 띠가 남아 있으면(줄이 빠진 자리 등) 평행보다 먼저 직각 칸을 채운다.
  {
    const arrival = internal ? [withArrivalZone(rampFootprint(ramp, plate), ramp, plate)] : [];
    const blocks = keptStalls.concat(columns, aisles, fixedBlocks, arrival, openings.map((opening) => mouthRect(opening, plate)));
    const extra = parallelStalls(aisles, blocks, plate, { d: STALL_D, l: STALL_W, type: "general", phase: "filler", center: false });
    extra.forEach((stall) => keptStalls.push(stall));
  }
  // (2026-11-29) 램프 진입·도착 구역(approach)만 바라보는 칸은 뺀다 — 램프로 오가는 차 앞으로 바로 후진해 나오게 됨
  if (!globalThis.__keepApproachStalls) {
    const appr = aisles.filter((a) => a.role === "approach");
    const main = aisles.filter((a) => a.role !== "approach");
    if (appr.length) {
      const front = (st) => {
        const g = 1.0;
        if (st.aisle === "n") return { x: st.x, y: st.y + st.d, w: st.w, d: g };
        if (st.aisle === "s") return { x: st.x, y: st.y - g, w: st.w, d: g };
        if (st.aisle === "e") return { x: st.x + st.w, y: st.y, w: g, d: st.d };
        if (st.aisle === "w") return { x: st.x - g, y: st.y, w: g, d: st.d };
        return null;
      };
      const keep = keptStalls.filter((st) => {
        const f = front(st);
        if (!f) return true;
        const area = f.w * f.d;
        const onAppr = appr.reduce((t, a) => t + overlapArea(f, a), 0);
        const onMain = main.reduce((t, a) => t + overlapArea(f, a), 0);
        return !(onAppr > area * 0.5 && onMain < area * 0.3);
      });
      if (keep.length !== keptStalls.length) { keptStalls.length = 0; keptStalls.push(...keep); }
    }
  }
  // 조각 칸 정리(2026-11-28): 같은 줄에서 옆 칸과 이어지지 않는 1~2대짜리 직각 칸 조각은 뺀다(줄에서 떨어져 섬처럼 놓인 칸)
  if (plate.pruneFragments !== false && !globalThis.__noPrune) {
    const pruned = pruneStallFragments(keptStalls, 3, 0.8, plate, cores.concat(rampPiecesOf(ramp, plate) || []));
    keptStalls.length = 0;
    keptStalls.push(...pruned);
  }
  // (2026-11-29) 막힌 빈 땅 채우기: 차로가 안 닿는 빈 땅(40㎡↑)으로 가까운 차로에서 6m 차로를 뚫고 양옆에 칸을 깐다.
  // 길목에서 빼는 칸보다 새 칸이 2대 이상 많을 때만 바꾼다.
  if (!input.quick && plate.fillPockets !== false && !globalThis.__noPocketFill && !(spec.gridFirst && globalThis.__gfNoPost)) {
    try {
      const obs = cores.concat(internal ? rampPieces : [], keepClear, blockRects, walkways,
        openings.map((opening) => mouthRect(opening, plate)));
      const res = fillPockets(keptStalls, aisles, columns, obs, plate);
      if (res && res.added > 0) {
        keptStalls.length = 0; keptStalls.push(...res.stalls);
        aisles = res.aisles;
      }
    } catch (e) { /* 실패 시 그대로 */ }
  }
  // (2026-11-30) 기둥 없는 칸 줄 보강: 칸이 기둥 틈 없이 10.4m 넘게 붙어 있는 줄(주로 가운데 섬)은
  // 격자선 자리에 기둥 틈을 내고 칸을 다시 깐다(대수가 조금 줄어도 구조상 필요).
  if (!input.quick && plate.supportRuns !== false && !globalThis.__noSupportRuns && !(spec.gridFirst && globalThis.__gfNoPost)) {
    try {
      const obs = cores.concat(internal ? rampPieces : [], keepClear, blockRects, walkways, aisles);
      const res = supportStallRuns(keptStalls, columns, plate, obs, aisles);
      if (res) {
        keptStalls.length = 0; keptStalls.push(...res.stalls);
        columns.length = 0; columns.push(...res.columns);
      }
    } catch (e) { /* 실패 시 그대로 */ }
  }
  typeRules = stallRuleTargets({
    ...(plate.stallRules || {}),
    placedStalls: keptStalls.length,
  });
  const typed = assignStallTypes(keptStalls, typeRules, {
    plate, columns, blocks: stallBlocks, cores, ramp, openings, gridX, gridY,
    ecoAnchor: ecoAnchorOf(ramp, plate),
    reach: plate.trimDeadEnds ? (rect) => stallReachable(rect, aisles) : null,   // 넓히거나 다시 나눠도 앞이 차로여야 함
  });
  // 자투리 평행주차(2.0×6.0m): 직각 칸이 못 들어간 차로 옆 빈 띠에 차로와 나란히 넣는다.
  // 장애인·전기차 비율이 총 대수로 올라 모자라게 되면 평행 칸을 하나씩 뺀다(법 기준 우선).
  let typedStalls = typed.stalls;
  if (plate.stallRules && plate.stallRules.parallel !== false) {
    const arrival = internal ? [withArrivalZone(rampFootprint(ramp, plate), ramp, plate)] : [];
    const blocks = typedStalls.concat(columns, aisles, fixedBlocks, arrival, openings.map((opening) => mouthRect(opening, plate)));
    const extra = parallelStalls(aisles, blocks, plate);
    while (extra.length) {
      const check = tallyStallTypes(typedStalls.concat(extra), typeRules);
      if (check.counts.disabled >= check.targets.disabled && check.counts.eco >= check.targets.eco) break;
      extra.pop();
    }
    typedStalls = typedStalls.concat(extra);
  }
  // 법정 비율(장애인·확장형·친환경)은 평행 칸까지 포함한 «전체 대수» 기준 → 평행 칸을 더했으면 목표를 다시 잡고 유형 재배정
  if (typedStalls.length !== keptStalls.length) {
    const fullRules = stallRuleTargets({ ...(plate.stallRules || {}), placedStalls: typedStalls.length });
    const chk = tallyStallTypes(typedStalls, fullRules);
    if (chk.shortages && chk.shortages.length) {
      const re = assignStallTypes(
        typedStalls.map((st) => ({ ...st, type: st.parallel || st.type === "parallel" ? "parallel" : "general", nearCore: undefined })),
        fullRules,
        {
          plate, columns, blocks: stallBlocks, cores, ramp, openings, gridX, gridY,
          ecoAnchor: ecoAnchorOf(ramp, plate),
          reach: plate.trimDeadEnds ? (rect) => stallReachable(rect, aisles) : null,
        },
      );
      typedStalls = re.stalls;
      typeRules = fullRules;
      typed.counts = re.counts;
      typed.targets = re.targets;
      typed.shortages = re.shortages;
    }
  }
  // keepClear·동 아래 금지 구역과 겹치는 칸은 최종에서 제거
  const beforeClear = typedStalls.length;
  if (keepClear.length) {
    typedStalls = typedStalls.filter((stall) => !keepClear.some((z) => overlapArea(stall, z) > 0.05));
  }
  if (blockRects.length) {
    typedStalls = typedStalls.filter((stall) => !blockRects.some((b) => overlapArea(stall, b) > 0.05));
  }
  // 빠진 칸이 있으면(코어 문 앞 비움 구역 등에 걸린 장애인 칸 포함) 남은 칸으로 유형을 다시 붙인다.
  if (typedStalls.length !== beforeClear) {
    // 막은 구역에 걸린 장애인 칸이 빠지면 동별 분배가 깨지므로, 남은 칸으로 유형을 다시 붙인다.
      const retargetRules = stallRuleTargets({
        ...(plate.stallRules || {}),
        placedStalls: typedStalls.length,
      });
      const retarget = assignStallTypes(
        typedStalls.map((s) => ({ ...s, type: s.parallel || s.type === "parallel" ? "parallel" : "general", nearCore: undefined })),
        retargetRules,
        {
          plate, columns, blocks: stallBlocks, cores, ramp, openings, gridX, gridY,
          ecoAnchor: ecoAnchorOf(ramp, plate),
          reach: plate.trimDeadEnds ? (rect) => stallReachable(rect, aisles) : null,
          blockRects,
        },
      );
      typeRules = retargetRules;
    typedStalls = retarget.stalls;
    typed.counts = retarget.counts;
    typed.targets = retarget.targets;
    typed.shortages = retarget.shortages;
  }
  // 다각형 평면(비사각형): 칸·기둥·차로·코어가 완전 포함될 때만 남긴다
  const platePoly = plate.polygon?.length >= 3 ? plate.polygon : null;
  const polyActive = platePoly && !isRectangularPlate(platePoly, plate.width, plate.depth);
  if (polyActive) {
    typedStalls = typedStalls.filter((stall) => rectInsidePolygon(stall, platePoly));
    for (let i = columns.length - 1; i >= 0; i -= 1) {
      if (!rectInsidePolygon(columns[i], platePoly)) columns.splice(i, 1);
    }
    aisles = aisles.filter((a) => rectInsidePolygon(a, platePoly));
    for (let i = cores.length - 1; i >= 0; i -= 1) {
      if (!rectInsidePolygon(cores[i], platePoly)) cores.splice(i, 1);
    }
  }
  // 최종 칸 수 기준으로 목표를 다시 잡고(앞에서 빠진 칸이 있으면 목표가 실제보다 큼), 모자라면 유형을 다시 붙인다
  {
    const finalRules = stallRuleTargets({ ...(plate.stallRules || {}), placedStalls: typedStalls.length });
    let tally = tallyStallTypes(typedStalls, finalRules);
    if (tally.shortages && tally.shortages.length) {
      const re = assignStallTypes(
        typedStalls.map((st) => ({ ...st, type: st.parallel || st.type === "parallel" ? "parallel" : "general", nearCore: undefined })),
        finalRules,
        {
          plate, columns, blocks: stallBlocks, cores, ramp, openings, gridX, gridY,
          ecoAnchor: ecoAnchorOf(ramp, plate),
          reach: plate.trimDeadEnds ? (rect) => stallReachable(rect, aisles) : null,
        },
      );
      const t2 = tallyStallTypes(re.stalls, finalRules);
      if (t2.shortages.length <= tally.shortages.length) { typedStalls = re.stalls; tally = t2; }
    }
    typeRules = finalRules;
    typed.counts = tally.counts;
    typed.targets = tally.targets;
    typed.shortages = tally.shortages;
  }
  stalls.length = 0;
  typedStalls.forEach((stall, index) => {
    stall.no = index + 1;
    stalls.push(stall);
  });
  // (이식) 칸 줄 앞선 맞추기 + 차로 가장자리 한 줄로: 0.05~0.6m 어긋난 칸 앞선·차로 가장자리를 한 선으로
  try {
    const solids = columns.concat(internal ? rampPieces : [], openings.map((opening) => mouthRect(opening, plate)));
    const before = stalls.map((st) => ({ st, x: st.x, y: st.y }));
    const movedRows = alignStallRows(stalls, aisles, cores, solids, plate);
    const straight = straightenAisleEdges(aisles, stalls, cores, solids, plate);
    if (movedRows.length && movedRows.some((st) => !stallReachable(st, straight))) {
      before.forEach((b) => { b.st.x = b.x; b.st.y = b.y; });
      aisles = straightenAisleEdges(aisles, stalls, cores, solids, plate);
    } else aisles = straight;
  } catch (e) { /* 맞춤 실패 시 그대로 */ }
  // (2026-11-29) 램프 조각과 0.6m 이하로 살짝 겹친 차로는 그만큼 잘라 냄(진입·순환 차로가 램프 끝을 0.5m 물던 것)
  if (internal && rampPieces.length) aisles = trimRampSlivers(aisles, rampPieces, cores.concat(stalls, columns));
  const adj = buildGraph(aisles);
  const issues = [];
  if (modSite) {
    issues.push(...modulePortalIssues(aisles, keepClear, modSite));
    issues.push(...moduleSlopeIssues(ramp, plate));
    issues.push(...moduleSiteIssues(ramp, plate));
    (modSite.issues || []).filter((i) => i.level === "error").forEach((i) => {
      issues.push({ type: "ramp", label: i.text });
    });
  } else {
    issues.push(...portalIssues(aisles, openings, occRamps, plate));
    issues.push(...slopeIssues(occRamps, plate));
    issues.push(...siteIssues(occRamps, plate));
  }
  // 모든 차로가 하나로 이어져야 한다: 주 동선(가장 큰 덩어리)과 끊긴 차로 조각이 있으면 오류.
  const aisleGroups = componentGroups(aisles).sort((a, b) => b.length - a.length);
  const isolatedAisles = aisleGroups.slice(1).reduce((sum, group) => sum + group.length, 0);
  if (isolatedAisles > 0) issues.push({ type: "network", label: `주 동선과 이어지지 않는 차로 ${isolatedAisles}곳이 있습니다.` });
  if (prunedAisles > 0) issues.push({ type: "notice", label: `주 동선과 끊긴 차로 ${prunedAisles}곳${prunedStalls ? `과 그 차로만 보던 주차칸 ${prunedStalls}대` : ""}를 뺐습니다(들어갈 수 없는 자리).` });
  issues.push(...roadIssues([ramp], plate));
  if (shape.fallbackFrom === "spiral" && shape.reason) {
    issues.push({ type: "notice", label: shape.reason });
  }
  // 코어끼리 간격이 0보다 크고 AISLE(6m) 미만이면 차로가 끊김 → overlap 오류.
  for (let i = 0; i < cores.length; i += 1) {
    for (let j = i + 1; j < cores.length; j += 1) {
      const gap = rectGap(cores[i], cores[j]);
      if (gap > 0 && gap < AISLE) {
        issues.push({ type: "overlap", label: `코어 ${i + 1}·${j + 1} 사이가 6m 미만이라 차가 지나갈 수 없습니다.` });
      }
    }
  }
  // 코어(또는 막은 동 외곽)가 차로와 닿는지.
  issues.push(...coreAccessIssues(cores, aisles, blockRects.concat(internal || (modSite && rampPieces.length) ? rampPieces : []), plate));   // 램프로 막힌 면은 검사에서 뺌
  const drives = buildArrows(plate, aisles, openings, ramp, "ccw", false);
  const route = drives.map((seg) => ({ x: seg.x1, y: seg.y1 })).concat(drives.length ? [{ x: drives[drives.length - 1].x2, y: drives[drives.length - 1].y2 }] : []);
  // (2026-11-29) 격자 정렬 안: 칸 줄 사이 기둥을 한 격자선에 맞춰 다시 깐다(대수가 줄 수 있음)
  if (spec.gridAlign) {
    try {
      const fixedObs = aisles.concat(cores, internal ? rampPieces : [], walkways, keepClear.filter((k) => k.role !== "core-front"));
      const ga = alignColumnGrid(stalls, columns, plate, fixedObs);
      if (ga) {
        stalls.splice(0, stalls.length, ...ga.stalls);
        columns.splice(0, columns.length, ...ga.columns);
        gridX = ga.gridX; gridY = ga.gridY;
      }
    } catch (e) { /* 정렬 실패 시 그대로 */ }
  }
  const columnHits = stallColumnHits(stalls, columns, plate.minClear);
  if (columnHits > 0) issues.push({ type: "column", label: `주차칸-기둥 충돌 ${columnHits}건` });
  typed.shortages.forEach((label) => issues.push({ type: "stallType", label }));
  // 진행 방향에 수직인 폭으로 잰다. 짧은 토막의 min(w,d)를 폭으로 오인하지 않음.
  // (2026-11-29) 기둥 없는 구간: 1m 점마다 가장 가까운 지지(기둥·외벽·코어 벽·램프 벽)까지 6m 넘는 면적(㎡).
  // 빈 바닥(차로·칸·코어·램프·통로가 아닌 곳)에는 기둥을 채워 그 구간을 줄인다 — 줄이 없는 곳에 기둥이 안 서던 것.
  {
    const LIM = 6.0;
    const rampSup = internal || (modSite && rampPieces.length) ? rampPieces : [];
    const dist = (px, py, r) => Math.hypot(Math.max(r.x - px, 0, px - (r.x + r.w)), Math.max(r.y - py, 0, py - (r.y + r.d)));
    const skip = cores.concat(rampSup);
    // (2026-11-29) 보 길이 기준: 지점마다 좌우·위아래로 가장 가까운 지지(기둥·코어·램프·외벽) 사이 거리를 재서
    // 짧은 쪽이 12.5m를 넘으면 기둥 없는 구간. 같은 줄로 칠 폭 = 기둥 중심에서 ±4m.
    const SPAN = 12.5; const BAND = 4;
    const apprA = aisles.filter((a) => a.role === "approach");
    const pts = [];
    for (let px = 0.5; px < plate.width; px += 1) {
      for (let py = 0.5; py < plate.depth; py += 1) {
        if (skip.some((r) => px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.d)) continue;
        if (apprA.some((a) => px >= a.x && px <= a.x + a.w && py >= a.y && py <= a.y + a.d)) continue;   // 램프 진입부는 원래 기둥 못 둠
        pts.push([px, py]);
      }
    }
    const spanBad = (px, py, sups) => {
      let L = 0; let R = plate.width; let B = 0; let T = plate.depth;
      for (const r of sups) {
        if (py >= r.y - BAND && py <= r.y + r.d + BAND) {
          if (r.x + r.w <= px) L = Math.max(L, r.x + r.w); else if (r.x >= px) R = Math.min(R, r.x); else { L = R = px; }
        }
        if (px >= r.x - BAND && px <= r.x + r.w + BAND) {
          if (r.y + r.d <= py) B = Math.max(B, r.y + r.d); else if (r.y >= py) T = Math.min(T, r.y); else { B = T = py; }
        }
      }
      return Math.min(R - L, T - B) > SPAN;
    };
    const supNow = () => columns.concat(cores, rampSup);
    let U = pts.filter(([px, py]) => spanBad(px, py, supNow()));
    if (U.length && !globalThis.__noVoidCols && !input.quick && !(Array.isArray(input.onlySpecs) && input.onlySpecs.length)) {
      const cw = plate.columnWidth; const cd = plate.columnDepth;
      const wideWalk = walkways.filter((w) => Math.min(w.w, w.d) >= 3.0);
      const solid = aisles.concat(stalls, cores, rampSup, walkways.filter((w) => !wideWalk.includes(w)), keepClear, openings.map((opening) => mouthRect(opening, plate)));
      // 넓은 보행 통로(3m 이상)는 긴 변에 붙여서만 기둥 허용 — 나머지 폭으로 사람이 지나감
      const hugsEdge = (r, w) => (w.w >= w.d
        ? (Math.abs(r.y - w.y) < 0.6 || Math.abs(r.y + r.d - (w.y + w.d)) < 0.6)
        : (Math.abs(r.x - w.x) < 0.6 || Math.abs(r.x + r.w - (w.x + w.w)) < 0.6));
      const okAt = (x, y) => {
        const r = { x: x - cw / 2, y: y - cd / 2, w: cw, d: cd };
        if (r.x < 0 || r.y < 0 || r.x + cw > plate.width || r.y + cd > plate.depth) return null;
        if (solid.some((b) => b && (overlapArea(r, b) > 0.001 || tooClose(r, b, plate.minClear)))) return null;
        if (wideWalk.some((w) => overlapArea(r, w) > 0.001 && !hugsEdge(r, w))) return null;
        return r;
      };
      for (let it = 0; it < 15 && U.length; it += 1) {
        const xs = U.map((u) => u[0]); const ys = U.map((u) => u[1]);
        const x0 = Math.max(0.3, Math.min(...xs) - LIM); const x1 = Math.min(plate.width - 0.3, Math.max(...xs) + LIM);
        const y0 = Math.max(0.3, Math.min(...ys) - LIM); const y1 = Math.min(plate.depth - 0.3, Math.max(...ys) + LIM);
        let best = null;
        const R2 = (LIM - 0.3) * (LIM - 0.3);
        const cands = [];
        // 기존 기둥 줄(기둥 중심 x·y, 격자선)이 만나는 자리만 — 아무 데나 세우면 칸 사이에 기둥이 떠 보인다
        const uniq = (arr) => [...new Set(arr.map((v) => Math.round(v * 20) / 20))];
        const lineX = uniq((spec.gridAlign ? [] : columns.map((c) => c.x + c.w / 2)).concat(gridX || [])).filter((v) => v >= x0 && v <= x1);
        const lineY = uniq((spec.gridAlign ? [] : columns.map((c) => c.y + c.d / 2)).concat(gridY || [])).filter((v) => v >= y0 && v <= y1);
        for (const x of lineX) {
          const near = U.filter((u) => Math.abs(u[0] - x) <= LIM);
          if (near.length < 3) continue;
          for (const y of lineY) {
            if (columns.some((c) => Math.hypot(c.x + c.w / 2 - x, c.y + c.d / 2 - y) < 2.5)) continue;
            let gain = 0;
            for (const u of near) { const dx = u[0] - x; const dy = u[1] - y; if (dx * dx + dy * dy <= R2) gain += 1; }
            if (gain >= 3) cands.push([gain, x, y]);
          }
        }
        cands.sort((p, q) => q[0] - p[0]);
        for (let ci = 0; ci < cands.length && ci < 400; ci += 1) {
          const r = okAt(cands[ci][1], cands[ci][2]);
          if (r && !stalls.some((st) => rectGap(r, st) < 0.3)) { best = { gain: cands[ci][0], r }; break; }   // 칸에 딱 붙은 틈 기둥은 빼기
        }
        if (!best && !spec.gridAlign) {
          // 차선: 한 방향 줄에만 맞추되 칸에서 0.5m 넘게 떨어진 빈 땅(칸 사이 좁은 틈 제외)
          const roomy = (r) => !stalls.some((st) => rectGap(r, st) < 0.5);
          const c2 = [];
          const push = (x, y) => {
            if (columns.some((c) => Math.hypot(c.x + c.w / 2 - x, c.y + c.d / 2 - y) < 2.5)) return;
            let gain = 0;
            for (const u of U) { const dx = u[0] - x; const dy = u[1] - y; if (dx * dx + dy * dy <= R2) gain += 1; }
            if (gain >= 3) c2.push([gain, x, y]);
          };
          for (const x of lineX) for (let y = y0; y <= y1; y += 0.5) push(x, y);
          for (const y of lineY) for (let x = x0; x <= x1; x += 0.5) push(x, y);
          c2.sort((p, q) => q[0] - p[0]);
          for (let ci = 0; ci < c2.length && ci < 400; ci += 1) {
            const r = okAt(c2[ci][1], c2[ci][2]);
            if (r && roomy(r)) { best = { gain: c2[ci][0], r }; break; }
          }
        }
        if (!best) break;
        const col = { x: round3(best.r.x), y: round3(best.r.y), w: cw, d: cd, phase: "column", filler: true };
        columns.push(col);
        U = U.filter(([px, py]) => spanBad(px, py, supNow()));
      }
    }
    unsupported = U.length;
  }
  const widthAisles = aisles.filter((a) => a.role !== "approach" && a.role !== "entry" && a.role !== "trim");
  const minAisleWidth = widthAisles.length ? Math.min(...widthAisles.map(aisleTravelWidth)) : 0;
  if (widthAisles.length && minAisleWidth < AISLE_MIN) {
    issues.push({ type: "aisleWidth", label: `차로 폭 ${round1(minAisleWidth)}m 구간이 있습니다 (6m 이상 필요).` });
  }
  const deadEnds = deadEndCount(aisles, adj);
  const overlapCount = countOverlaps({ stalls, aisles, columns }, cores, internal ? rampPieces : [], plate);
  if (overlapCount > 0) issues.push({ type: "overlap", label: `주차칸·차로·기둥·코어·램프가 겹치는 곳 ${overlapCount}곳` });
  if (unsupported >= 20) issues.push({ type: "structure", label: `기둥 없는 넓은 구간 약 ${unsupported}㎡ — 가장 가까운 기둥·벽까지 6m가 넘습니다(보가 너무 길어짐).` });
  // (2026-11-29) 빈 땅: 칸·차로·통로·코어·램프 어디에도 안 쓰인 땅 중 20㎡ 넘게 뭉친 곳의 넓이(추천 순위 감점용)
  let voidArea = 0;
  if (!input.quick) {
    try {
      const g = 0.5;
      const nx = Math.max(1, Math.ceil(plate.width / g)); const ny = Math.max(1, Math.ceil(plate.depth / g));
      const occ = new Uint8Array(nx * ny);
      const mark = (r) => {
        if (!r || !(r.w > 0) || !(r.d > 0)) return;
        const x0 = Math.max(0, Math.floor(r.x / g)); const y0 = Math.max(0, Math.floor(r.y / g));
        const x1 = Math.min(nx, Math.ceil((r.x + r.w) / g)); const y1 = Math.min(ny, Math.ceil((r.y + r.d) / g));
        for (let a = x0; a < x1; a += 1) for (let b = y0; b < y1; b += 1) occ[a * ny + b] = 1;
      };
      stalls.forEach(mark); aisles.forEach(mark); (walkways || []).forEach(mark); cores.forEach(mark);
      (internal ? rampPieces : []).forEach(mark); keepClear.forEach(mark); (plate.blockRects || []).forEach(mark);
      // 다각형 평면이면 바깥 칸은 쓴 것으로
      if (polyActive) {
        for (let a = 0; a < nx; a += 1) for (let b = 0; b < ny; b += 1) {
          if (!pointInPolygon({ x: (a + 0.5) * g, y: (b + 0.5) * g }, platePoly)) occ[a * ny + b] = 1;
        }
      }
      const seen = new Uint8Array(nx * ny);
      const stack = [];
      for (let i0 = 0; i0 < nx * ny; i0 += 1) {
        if (occ[i0] || seen[i0]) continue;
        seen[i0] = 1; stack.push(i0); let n = 0;
        while (stack.length) {
          const i = stack.pop(); n += 1;
          const a = Math.floor(i / ny); const b = i % ny;
          const nb = [a > 0 ? i - ny : -1, a < nx - 1 ? i + ny : -1, b > 0 ? i - 1 : -1, b < ny - 1 ? i + 1 : -1];
          nb.forEach((j) => { if (j >= 0 && !occ[j] && !seen[j]) { seen[j] = 1; stack.push(j); } });
        }
        if (n * g * g >= 20) voidArea += n * g * g;
      }
      voidArea = Math.round(voidArea);
    } catch (e) { voidArea = 0; }
  }
  if (!stalls.length) issues.push({ type: "empty", label: "주차칸이 하나도 들어가지 않습니다(평면이 너무 작거나 코어·램프가 자리를 다 차지함)." });
  rampMovedCores.forEach((i) => {
    issues.push({ type: "notice", label: `${cores.length > 1 ? `코어 ${i + 1}` : "코어"}가 램프(도착 앞 6m 포함)와 겹쳐 옆으로 옮겼습니다.` });
  });
  snapMovedCores.forEach(({ i, dist }) => {
    issues.push({ type: "notice", label: `${cores.length > 1 ? `코어 ${i + 1}` : "코어"}을 기둥 격자에 맞춰 ${dist}m 옮김.` });
  });
  const aisleWidthOk = !issues.some((issue) => issue.type === "aisleWidth");
  const connected = !issues.some((issue) => issue.type === "opening" || issue.type === "ramp" || issue.type === "network");
  const slopeOk = !issues.some((issue) => issue.type === "slope");
  const siteOk = !issues.some((issue) => issue.type === "site");
  const plateArea = plate.width * plate.depth;
  const aisleRatio = plateArea ? round3(aisleArea(aisles, plate) / plateArea) : 0;
  const perimeterRatio = stalls.length ? stalls.filter((stall) => stall.phase === "perimeter").length / stalls.length : 0;
  const tripleRatio = bayStats.total ? bayStats.triple / bayStats.total : 0;
  const hasLoop = ["s", "n", "w", "e"].every((side) => aisles.some((aisle) => aisle.role === "ring" && aisle.side === side));
  const similarity = Math.round(clamp(perimeterRatio, 0, 1) * 40 + (hasLoop ? 30 : 0) + clamp(tripleRatio, 0, 1) * 30);
  const valid = connected && aisleWidthOk && columnHits === 0 && slopeOk && overlapCount === 0 && stalls.length > 0;
  const rejected = valid ? null : rejectReason({ connected, aisleWidthOk, columnHits, slopeOk, siteOk, overlapCount });
  return {
    moduleGrid: moduleUsed,
    stalls,
    aisles,
    walkways,
    columns,
    drives,
    route,
    issues,
    connected,
    axis: spec.axis,
    fixedAlong: spec.axis === "x" ? "가로" : "세로",
    flexAlong: spec.axis === "x" ? "세로" : "가로",
    gridX,
    gridY,
    cores,
    openings,
    ramps: [ramp],
    plate,
    spec,
    strip,
    bay,
    columnConflicts,
    clearance: clearanceMark(stalls, columns),
    metrics: {
      stalls: stalls.length,
      areaPerStall: stalls.length ? round3(plateArea / stalls.length) : 0,
      aisleRatio,
      connected,
      columnHits,
      deadEnds,
      similarity,
      overlapCount,
      isolatedAisles,
      gridDropped,
      unsupported,
      voidArea,
      slopeOk,
      siteOk,
      valid: valid && siteOk,
      perimeterRatio: round3(perimeterRatio),
      tripleRatio: round3(tripleRatio),
      hasLoop,
      stallTypes: typed.counts,
      stallTargets: typed.targets,
      trimmedAisles,
      minAisleWidth: round3(minAisleWidth),
      unreachable,
      coreAisle: coreAisleAdded,
      rampKind: shape.kind,
      rampTotal: shape.total,
      rampSegments: shape.segments,
      rampLowerSlope: shape.kind === "straight" && ramp ? rampMainSlope(ramp.length, rampTransitions(plate, "lower"), floorHeightOf(plate)) : null,
      rejected: valid && siteOk ? null : (rejected || (siteOk ? null : "램프가 대지 밖")),
    },
  };
}

function rejectReason(flags) {
  const reasons = [];
  if (!flags.connected) reasons.push("동선 끊김");
  if (flags.aisleWidthOk === false) reasons.push("차로 폭 부족");
  if (flags.columnHits > 0 || flags.overlapCount > 0) reasons.push("충돌");
  if (!flags.slopeOk) reasons.push("경사 초과");
  if (!flags.siteOk) reasons.push("대지 밖");
  return reasons.join(" · ") || "조건 미달";
}

function variantName(spec, input) {
  const axis = spec.axis === "x" ? "가로 베이" : "세로 베이";
  if (spec.planner === "fit") return `${axis} · 코어·램프 맞춤 줄 배치 · ${spec.rampPlacement === "external" ? "외부 램프" : "내부 램프"}`;
  if (spec.planner === "fitAll") return `${axis} · 새 엔진(벽부터 줄 배치) · ${spec.rampPlacement === "external" ? "외부 램프" : "내부 램프"}`;
  const pack = spec.packFrom === "end" ? "루프 반대 정렬" : "루프 기준";
  const bay = spec.bayMode === "minus1" ? "내부 베이 -1" : "내부 최대";
  const placement = spec.rampPlacement === "external" ? "외부 램프" : "내부 램프";
  const entrance = spec.rampPlacement === "external" ? resolveEntrance(spec.entranceMode, input.entranceMode || "separate") : "integrated";
  const door = entrance === "integrated" ? "램프 출입(양방향)" : "분리 출입";
  return `${axis} · ${pack} · ${bay} · ${placement} · ${door}`;
}

function resolveEntrance(mode, current) {
  if (mode === "opposite") return current === "integrated" ? "separate" : "integrated";
  if (mode === "integrated" || mode === "separate") return mode;
  return current === "integrated" ? "integrated" : "separate";
}

export function normalizePlate(plate) {
  const polygon = plate.polygon?.length >= 3 ? plate.polygon : polygonFromPlate(plate);
  let blockRects = plate.blockRects ? plate.blockRects.slice() : [];
  // 다각형이 사각형이 아니면 밖 영역을 blockRects에 합친다(이미 있으면 중복 추가 방지)
  const isRect = isRectangularPlate(polygon, plate.width, plate.depth);
  if (!isRect && polygon.length >= 3 && !blockRects.some((b) => b.role === "outside")) {
    blockRects = blockRects.concat(outsideBlockRects(polygon, 2));
  }
  return {
    inner: !!plate.inner,
    moduleGrid: plate.moduleGrid,
    blockRects,
    polygon,
    buildings: plate.buildings || null,
    extraAisles: plate.extraAisles,
    wallColumns: plate.wallColumns,
    roadEdge: plate.roadEdge || null,
    clearRequired: plate.clearRequired || CLEAR_HEIGHT,
    width: plate.width,
    depth: plate.depth,
    spacing: plate.spacing || 8.1,
    columnWidth: plate.columnWidth || COLUMN,
    columnDepth: plate.columnDepth || plate.columnWidth || COLUMN,
    minClear: plate.minClear == null ? 0.05 : plate.minClear,
    siteMargin: plate.siteMargin == null ? 20 : plate.siteMargin,
    siteMargins: plate.siteMargins || null,
    stallRules: plate.stallRules || null,
    spansX: Array.isArray(plate.spansX) ? plate.spansX : null,
    spansY: Array.isArray(plate.spansY) ? plate.spansY : null,
    trimDeadEnds: plate.trimDeadEnds !== false,
    floorHeight: floorHeightOf(plate),
    legalStalls: Number(plate.legalStalls) || (plate.stallRules && Number(plate.stallRules.legalStalls)) || 0,
    keepClear: plate.keepClear || null,
    // 지상 진입·지하2층↓ 형태/경로 — 떨어뜨리면 층간 램프가 항상 auto로 줄어든다
    rampForm: plate.rampForm || "auto",
    lowerRampForm: plate.lowerRampForm || "auto",
    lowerRampMode: plate.lowerRampMode || "alternate",
    // (r525) 층간 램프 따로 옮긴 자리 — 떨어뜨리면 엔진이 원래 자리(출입과 같은 변)에 층간 램프가 있다고 보고 칸을 비움
    lowerRampOverrides: plate.lowerRampOverrides || null,
    rampPos: plate.rampPos || null,
    rampPlacement: plate.rampPlacement || null,
    stallWidth: Number(plate.stallWidth) > 0 ? Number(plate.stallWidth) : null,
    gridOnly: plate.gridOnly,
    removedCols: Array.isArray(plate.removedCols) ? plate.removedCols : null,
  };
}

function defaultRamp(plate, placement) {
  return {
    id: 1,
    edge: "w",
    t: round1(plate.depth / 2),
    width: 6,
    length: minStraightRampLength(floorHeightOf(plate), rampTransitions(plate)),
    placement,
  };
}

function shiftRamp(ramp, spec, plate) {
  if (ramp.pos) return ramp;   // 사용자가 도로변 위치를 정했으면 옮기지 않는다
  const along = ramp.edge === "n" || ramp.edge === "s" ? plate.width : plate.depth;
  const delta = spec.rampShift ? along * 0.22 : 0;
  return { ...ramp, t: ramp.t + delta };
}

function buildOpenings(input, plate, ramp, entranceMode) {
  if (entranceMode === "integrated") {
    const width = ramp.width;
    // (2026-11-29) 외부 U자·180°: 들어가는 다리(in)·나오는 다리(out) 입구에 각각 — 예전엔 둘 다 램프 가운데라 입구가 안 맞았다
    let mouths = [];
    if ((ramp.placement || "internal") === "external" && !(ramp.modules && ramp.modules.length)) {
      try { mouths = (rampShape({ ...ramp, level: ramp.level || "ground" }, plate).mouths || []).filter((m) => m && m.lip && !m.exterior); } catch (e) { mouths = []; }
    }
    const tOf = (kind) => {
      const m = mouths.find((mm) => mm.role === "in");   // 출입구는 지상 쪽 다리(경로 시작)에만(사용자 요청)
      if (!m) return ramp.t;
      return ramp.edge === "s" || ramp.edge === "n" ? round3(m.lip.x + m.lip.w / 2) : round3(m.lip.y + m.lip.d / 2);
    };
    return ["in", "out"].map((kind, index) => clampOpening({
      id: 100 + index,
      kind,
      edge: ramp.edge,
      t: tOf(kind),
      width,
      linkedRamp: ramp.id,
    }, plate));
  }
  const custom = (input.openings || []).filter((opening) => !opening.linkedRamp);
  if (custom.length) return custom.map((opening) => clampOpening(opening, plate));
  return autoSeparate(plate, ramp);
}

function snapRamp(ramp, plate, spec) {
  const width = Math.max(AISLE, ramp.width || AISLE);
  const next = { ...ramp, width };
  const alongLen = next.edge === "w" || next.edge === "e" ? plate.depth : plate.width;
  // 도로변 위치(pos): start = 서쪽/남쪽 끝, mid = 가운데, end = 동쪽/북쪽 끝
  if (next.pos === "mid") next.t = alongLen / 2;
  if ((next.placement || "internal") !== "internal") {
    if (next.pos === "start") next.t = width / 2;
    if (next.pos === "end") next.t = alongLen - width / 2;
    next.t = clampExternalT(next, plate);
    return next;
  }
  if (next.pos === "mid") return next;
  const along = next.edge === "w" || next.edge === "e" ? plate.depth : plate.width;
  // 직선으로 들어가면 벽에 붙인다(램프 → 주차칸 → 순환 차로, wallStrip 참고). 곡선이면 순환 차로 줄에 둔다.
  const half = next.width / 2;
  const straight = rampShape({ ...next, t: half }, plate).kind === "straight";
  const centers = straight
    ? [half, along - half]
    : [STALL_D + AISLE / 2, along - STALL_D - AISLE / 2];
  const ordered = centers.slice().sort((a, b) => Math.abs(a - next.t) - Math.abs(b - next.t));
  if (next.pos === "start" || next.pos === "end") {
    next.t = next.pos === "start" ? Math.min(...centers) : Math.max(...centers);
    return next;
  }
  next.t = spec.rampShift ? ordered[ordered.length - 1] : ordered[0];
  return next;
}

function clampExternalT(ramp, plate) {
  const half = Math.max(ramp.width, AISLE) / 2;
  const along = ramp.edge === "n" || ramp.edge === "s" ? plate.width : plate.depth;
  const rings = ramp.edge === "w" || ramp.edge === "e"
    ? [[STALL_D, STALL_D + AISLE], [plate.depth - STALL_D - AISLE, plate.depth - STALL_D]]
    : [[STALL_D, STALL_D + AISLE], [plate.width - STALL_D - AISLE, plate.width - STALL_D]];
  let t = clamp(ramp.t, half, along - half);
  rings.forEach(([start, end]) => {
    const overlap = Math.min(t + half, end) - Math.max(t - half, start);
    if (overlap > 0.2 && overlap < end - start - 0.2) {
      const mid = (start + end) / 2;
      t = t < mid ? start - half - 1 : end + half + 1;
    }
  });
  return clamp(t, half, along - half);
}

function autoSeparate(plate, ramp) {
  const horizontal = ramp.edge === "w" || ramp.edge === "e";
  const low = ramp.t < (horizontal ? plate.depth : plate.width) / 2;
  let edge = "s";
  if (horizontal) edge = low ? "n" : "s";
  else edge = ramp.edge === "s" ? "e" : "w";
  const along = edge === "n" || edge === "s" ? plate.width : plate.depth;
  return [0.28, 0.72].map((ratio, index) => clampOpening({
    id: 201 + index,
    kind: index === 0 ? "in" : "out",
    edge,
    t: along * ratio,
    width: AISLE,
  }, plate));
}

function sharesRamp(opening, ramp) {
  return opening.edge === ramp.edge && Math.abs(opening.t - ramp.t) < 0.4 && Math.abs(opening.width - ramp.width) < 0.4;
}

/**
 * 벽에 붙은 내부 직선 램프 → 그 벽 쪽을 "램프 줄"로 떼어 내고 나머지를 순환형으로 다시 짠다.
 *   벽 → 램프 → 주차칸 5m → 순환 차로 6m → …
 * 램프 옆에 차로를 두면 차로 한쪽이 놀기 때문에, 램프 옆에는 주차칸을 붙인다(칸은 안쪽 차로에서 진입).
 * 램프 시작·끝과 만나는 순환 차로(램프와 직각인 두 줄)는 벽까지 늘려 램프와 이어 준다.
 */
function wallStrip(ramp, plate) {
  if ((ramp.placement || "internal") === "external") return null;
  const vertical = ramp.edge === "n" || ramp.edge === "s";
  const along = vertical ? plate.width : plate.depth;
  const lo = ramp.t - ramp.width / 2;
  const hi = ramp.t + ramp.width / 2;
  if (lo < STALL_D - 0.5) return { side: vertical ? "w" : "s", k: hi };
  if (hi > along - STALL_D + 0.5) return { side: vertical ? "e" : "n", k: along - lo };
  return null;
}

/** 새 엔진: 램프 진입·도착 구역 바로 앞에서 끝나는 차로를 그 구역까지 늘려 이어 준다(안 이어지면 «진입 구역이 차로와 이어지지 않음») */
function reachSoftZones(geo, spec) {
  const zones = (spec.obstacles && spec.obstacles.soft) || [];
  if (!zones.length) return geo;
  const aisles = geo.aisles.map((a) => ({ ...a }));
  const ovl = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);
  zones.forEach((z) => {
    const linked = aisles.some((a) => ovl(a.x, a.x + a.w, z.x, z.x + z.w) >= 2 && ovl(a.y, a.y + a.d, z.y, z.y + z.d) >= 2);
    if (linked) return;
    let best = null;
    aisles.forEach((a, k) => {
      const vert = a.d >= a.w;
      if (vert && ovl(a.x, a.x + a.w, z.x, z.x + z.w) >= 3) {
        const up = z.y - (a.y + a.d); const down = a.y - (z.y + z.d);
        if (up > -2 && up < AISLE + 0.5) { const g = Math.max(0, up); if (!best || g < best.g) best = { k, g, dir: "up" }; }
        if (down > -2 && down < AISLE + 0.5) { const g = Math.max(0, down); if (!best || g < best.g) best = { k, g, dir: "down" }; }
      } else if (!vert && ovl(a.y, a.y + a.d, z.y, z.y + z.d) >= 3) {
        const right = z.x - (a.x + a.w); const left = a.x - (z.x + z.w);
        if (right > -2 && right < AISLE + 0.5) { const g = Math.max(0, right); if (!best || g < best.g) best = { k, g, dir: "right" }; }
        if (left > -2 && left < AISLE + 0.5) { const g = Math.max(0, left); if (!best || g < best.g) best = { k, g, dir: "left" }; }
      }
    });
    if (!best) return;
    const a = aisles[best.k];
    const reach = 3;   // 구역 안으로 3m 들어가게
    if (best.dir === "up") a.d = Math.max(a.d, z.y + Math.min(z.d, reach) - a.y);
    else if (best.dir === "down") { const top = a.y + a.d; a.y = Math.min(a.y, z.y + z.d - Math.min(z.d, reach)); a.d = top - a.y; }
    else if (best.dir === "right") a.w = Math.max(a.w, z.x + Math.min(z.w, reach) - a.x);
    else { const right = a.x + a.w; a.x = Math.min(a.x, z.x + z.w - Math.min(z.w, reach)); a.w = right - a.x; }
  });
  return { ...geo, aisles };
}

function layoutGeometry(plate, spec, strip) {
  if (!strip && spec.planner === "fitAll" && spec.obstacles) {
    const g = fitAllGeometry(plate, spec);
    if (g) return reachSoftZones(g, spec);
  }
  if (!strip) {
    return {
      aisles: loopAisles(plate).concat(innerAisles(plate, spec)),
      bands: perimeterBands(plate).concat(innerStallBands(plate, spec)),
    };
  }
  const { side, k } = strip;
  const horiz = side === "w" || side === "e";
  const sub = horiz ? { ...plate, width: plate.width - k } : { ...plate, depth: plate.depth - k };
  const dx = side === "w" ? k : 0;
  const dy = side === "s" ? k : 0;
  const mv = (r) => ({ ...r, x: r.x + dx, y: r.y + dy });
  const toWall = (r) => {
    if (horiz) {
      if (side === "w") return { ...r, w: r.x + r.w, x: 0 };
      return { ...r, w: plate.width - r.x };
    }
    if (side === "s") return { ...r, d: r.y + r.d, y: 0 };
    return { ...r, d: plate.depth - r.y };
  };
  const rings = loopAisles(sub).map(mv).map((r) => {
    const cross = horiz ? r.side === "s" || r.side === "n" : r.side === "w" || r.side === "e";
    return cross ? toWall(r) : r;
  });
  const perim = perimeterBands(sub).map(mv).map((b) => (horiz && b.along === "x" ? toWall(b) : b));
  const unmv = (r) => ({ ...r, x: r.x - dx, y: r.y - dy });
  const subSpec = spec.obstacles ? { ...spec, obstacles: { hard: spec.obstacles.hard.map(unmv), soft: spec.obstacles.soft.map(unmv) } } : spec;   // core·door 표시는 ...r로 그대로
  // (2026-11-29) 램프 띠가 있어도 전체 줄 배치(fitAll)·격자 고정을 쓸 수 있게: 띠를 뺀 평면에서 짜고 옮김
  if (spec.planner === "fitAll" && spec.obstacles && (spec.gridLock || spec.gridFirst || globalThis.__fitAllStrip)) {
    const lockSub = spec.lockLines ? { gx: (spec.lockLines.gx || []).map((v) => round3(v - dx)), gy: (spec.lockLines.gy || []).map((v) => round3(v - dy)) } : null;
    const g = fitAllGeometry(sub, { ...subSpec, lockLines: lockSub });
    if (g) {
      const out = { aisles: g.aisles.map(mv), bands: g.bands.map(mv) };
      // 띠 쪽으로 순환 차로를 벽(띠)까지 늘려 램프와 잇는다
      out.aisles = out.aisles.map((r) => {
        if (r.role !== "ring") return r;
        const cross = horiz ? r.side === "s" || r.side === "n" : r.side === "w" || r.side === "e";
        return cross ? toWall(r) : r;
      });
      return reachSoftZones(out, spec);
    }
  }
  return {
    aisles: rings.concat(innerAisles(sub, subSpec).map(mv)),
    bands: perim.concat(innerStallBands(sub, subSpec).map(mv)),
  };
}

/**
 * 새 줄 배치(전체, 2026-11-28): 벽에서 벽까지 칸 줄·차로 순서를 새 엔진이 정한다(위아래 순환 차로도 고정 안 함).
 * 줄과 나란한 차로들은 양쪽 끝 세로 차로 2개로 이어 한 바퀴 동선을 만든다. axis y는 가로·세로를 바꿔 계산.
 */
function fitAllGeometry(plate, spec) {
  const T = spec.axis === "y";
  const sw = (r) => (r ? { ...r, x: r.y, y: r.x, w: r.d, d: r.w } : r);
  const P = T ? { ...plate, width: plate.depth, depth: plate.width } : plate;
  const doorT = { s: "w", n: "e", w: "s", e: "n" };   // 가로·세로를 바꾸면 문 방향도 바뀜
  const swH = (r) => (T ? { ...sw(r), ...(r.door ? { door: doorT[r.door] } : {}) } : r);
  const obs = spec.obstacles ? { hard: spec.obstacles.hard.map(swH), soft: spec.obstacles.soft.map((r) => (T ? sw(r) : r)) } : { hard: [], soft: [] };
  const lock = spec.lockLines ? (T ? { gx: spec.lockLines.gy, gy: spec.lockLines.gx } : spec.lockLines) : null;
  const res = fitPieces(P, { ...spec, axis: "x", obstacles: obs, lockLines: lock }, { full: true });
  const seq = (res && res.seq) || [];
  const aisleEv = seq.filter((e) => e.kind === "aisle");
  if (!aisleEv.length) return null;
  const W = P.width; const D = P.depth;
  const yMin = aisleEv[0].p; const yMax = aisleEv[aisleEv.length - 1].q;
  // 격자 고정: 세로 순환 차로도 기둥 줄(gx)을 피해 기둥 칸 안에 — 벽 칸 줄은 차로에 붙여 옮김
  let xL = STALL_D; let xR = W - STALL_D - AISLE;
  if (lock) {
    const m = ((P.columnWidth || 0.5) / 2) + (P.minClear ?? 0.05);
    const clear = (x) => !(lock.gx || []).some((L) => L > 0.3 && L < W - 0.3 && L > x - m && L < x + AISLE + m);
    let ok = false;
    for (let x = STALL_D; x <= STALL_D + 9; x = round3(x + 0.05)) if (clear(x)) { xL = x; ok = true; break; }
    if (!ok) return null;
    ok = false;
    for (let x = W - STALL_D - AISLE; x >= W - STALL_D - AISLE - 9; x = round3(x - 0.05)) if (clear(x)) { xR = x; ok = true; break; }
    if (!ok || xR - xL < AISLE + STALL_W) return null;
  }
  const a0 = xL + AISLE; const a1 = xR;
  const aisles = []; const bands = [];
  aisleEv.forEach((e, k) => {
    const outer = k === 0 || k === aisleEv.length - 1;
    if (outer) aisles.push({ x: 0, y: e.p, w: W, d: e.q - e.p, role: "ring", phase: "loop", side: k === 0 ? "s" : "n" });
    else aisles.push({ x: xL, y: e.p, w: xR + AISLE - xL, d: e.q - e.p, role: "interior", phase: "inner" });
  });
  if (yMax - yMin > AISLE + 0.01) {
    aisles.push({ x: xL, y: yMin, w: AISLE, d: yMax - yMin, role: "ring", phase: "loop", side: "w" });
    aisles.push({ x: xR, y: yMin, w: AISLE, d: yMax - yMin, role: "ring", phase: "loop", side: "e" });
    const sy0 = yMin + AISLE; const sy1 = yMax - AISLE;
    if (sy1 - sy0 >= STALL_W) {
      bands.push({ x: xL - STALL_D, y: sy0, w: STALL_D, d: sy1 - sy0, along: "y", face: "e", phase: "perimeter" });
      bands.push({ x: xR + AISLE, y: sy0, w: STALL_D, d: sy1 - sy0, along: "y", face: "w", phase: "perimeter" });
    }
  }
  seq.filter((e) => e.kind === "row").forEach((e) => {
    const outside = e.q <= yMin + 0.01 || e.p >= yMax - 0.01;
    const face = e.face === "lo" ? "s" : "n";
    bands.push(outside
      ? { x: 0, y: e.p, w: W, d: e.q - e.p, along: "x", face, phase: "perimeter" }
      : { x: a0, y: e.p, w: a1 - a0, d: e.q - e.p, along: "x", face, phase: "inner" });
  });
  if (!T) return { aisles, bands };
  const sideMap = { s: "w", n: "e", w: "s", e: "n" };
  return {
    aisles: aisles.map((a) => ({ ...sw(a), ...(a.side ? { side: sideMap[a.side] } : {}) })),
    bands: bands.map((b) => ({ ...sw(b), along: b.along === "x" ? "y" : "x", face: sideMap[b.face] })),
  };
}

function loopAisles(plate) {
  const o = STALL_D;
  const a = AISLE;
  return [
    { x: 0, y: o, w: plate.width, d: a, role: "ring", phase: "loop", side: "s" },
    { x: 0, y: plate.depth - o - a, w: plate.width, d: a, role: "ring", phase: "loop", side: "n" },
    { x: o, y: o, w: a, d: plate.depth - 2 * o, role: "ring", phase: "loop", side: "w" },
    { x: plate.width - o - a, y: o, w: a, d: plate.depth - 2 * o, role: "ring", phase: "loop", side: "e" },
  ];
}

function packSpan(span, bayMode) {
  if (span < STALL_D - 0.01) return [];
  const events = [{ kind: "stall", a: 0, b: STALL_D, face: "near" }];
  let cursor = STALL_D;
  while (cursor + STALL_D + AISLE <= span + 0.01) {
    const stallEnd = cursor + STALL_D;
    const aisleEnd = stallEnd + AISLE;
    events.push({ kind: "stall", a: cursor, b: stallEnd, face: "far" });
    events.push({ kind: "aisle", a: stallEnd, b: aisleEnd });
    cursor = aisleEnd;
    if (cursor + STALL_D <= span + 0.01) {
      events.push({ kind: "stall", a: cursor, b: cursor + STALL_D, face: "near" });
      cursor += STALL_D;
    } else break;
  }
  if (bayMode !== "minus1") return events;
  let last = -1;
  events.forEach((event, index) => {
    if (event.kind === "aisle") last = index;
  });
  if (last < 0) return events;
  const aisle = events[last];
  return events.filter((event) => {
    if (event === aisle) return false;
    if (event.kind === "stall" && event.face === "far" && Math.abs(event.b - aisle.a) < 0.05) return false;
    if (event.kind === "stall" && event.face === "near" && Math.abs(event.a - aisle.b) < 0.05) return false;
    return true;
  });
}

function worldBands(start, end, bayMode, packFrom) {
  const span = end - start;
  const local = packSpan(span, bayMode);
  if (packFrom !== "end") {
    return local.map((band) => ({ ...band, a: start + band.a, b: start + band.b }));
  }
  return local.map((band) => ({
    kind: band.kind,
    a: end - band.b,
    b: end - band.a,
    face: band.face === "near" ? "far" : band.face === "far" ? "near" : band.face,
  }));
}

function innerAisles(plate, spec) {
  return innerPieces(plate, spec).aisles;
}

function innerStallBands(plate, spec) {
  return innerPieces(plate, spec).bands;
}

/**
 * 새 줄 배치(2026-11-28): 안쪽 구역을 «칸 줄(5.2) · 차로(6) · 빈 띠»의 모든 순서로 0.1m 단위로 따져서
 * 코어·램프 자리를 피해 대수가 가장 많은 순서를 고른다(동적계획법).
 * - 칸 줄은 바로 옆(앞이나 뒤)에 차로가 있어야 함. 순환 차로(안쪽 구역 양 끝)도 차로로 침.
 * - 차로는 코어·램프 조각을 지나가면 안 됨(막힘). 칸 줄은 장애물과 겹치는 x 구간만큼 빠짐.
 * spec.obstacles = { hard: [코어·램프 조각], soft: [램프 진입·도착 구역 등 — 칸만 못 놓음] } (이 평면 좌표)
 */
function fitPieces(plate, spec, opt = {}) {
  const origin = STALL_D + AISLE;
  const horiz = spec.axis === "x";        // 줄이 가로로 길게(→ 세로 방향으로 쌓음)
  const lo = opt.full ? 0 : origin; const hi = (horiz ? plate.depth : plate.width) - (opt.full ? 0 : origin);
  const a0 = origin; const a1 = (horiz ? plate.width : plate.depth) - origin;   // 줄 길이 방향 범위
  if (hi - lo < STALL_D || a1 - a0 < STALL_W) return { bands: [], aisles: [] };
  const hard = (spec.obstacles && spec.obstacles.hard) || [];
  const soft = (spec.obstacles && spec.obstacles.soft) || [];
  // 장애물을 (쌓는 방향 구간 [p0,p1], 줄 방향 구간 [q0,q1])로
  const iv = (r) => (horiz ? { p0: r.y, p1: r.y + r.d, q0: r.x, q1: r.x + r.w } : { p0: r.x, p1: r.x + r.w, q0: r.y, q1: r.y + r.d });
  const H = hard.map(iv); const S = soft.map(iv);
  // 코어 문 쪽 변에 차로가 바로 붙으면 가산점(안 붙으면 엔진이 코어 둘레로 진입 차로를 따로 내서 땅을 많이 먹음)
  const lowSide = horiz ? "s" : "w"; const highSide = horiz ? "n" : "e";
  const doors = hard.filter((r) => r.core).map((r) => ({ ...iv(r), door: r.door || null }));
  const DOOR_BONUS = 8;
  const doorBonus = (p, q) => doors.reduce((b, c) => {
    if (c.q1 <= a0 || c.q0 >= a1) return b;
    const lowOk = (!c.door || c.door === lowSide) && Math.abs(q - c.p0) < 0.35;    // 차로가 코어 아래(앞)쪽 변에 붙음
    const highOk = (!c.door || c.door === highSide) && Math.abs(p - c.p1) < 0.35;  // 차로가 코어 위쪽 변에 붙음
    return b + (lowOk || highOk ? DOOR_BONUS : 0);
  }, 0);
  const STEP = 0.1;
  const N = Math.floor((hi - lo) / STEP + 1e-6);
  const at = (i) => lo + i * STEP;
  const rowLen = Math.round(STALL_D / STEP); const aisleLen = Math.round(AISLE / STEP);
  // 칸 줄 [p, p+STALL_D]에 들어가는 대수: 줄 방향 [a0,a1]에서 걸리는 장애물 구간을 빼고 2.5m씩
  const rowCache = new Map();
  const rowValue = (i) => {
    if (rowCache.has(i)) return rowCache.get(i);
    const p = at(i); const q = p + STALL_D;
    // 전체 모드: 벽에 붙은 줄은 순환 차로 바깥이라 벽 끝까지(모서리 포함) 칸이 들어감
    const wallRow = opt.full && (i === 0 || i + rowLen === N);
    const b0 = wallRow ? 0 : a0; const b1 = wallRow ? (horiz ? plate.width : plate.depth) : a1;
    const cuts = H.concat(S).filter((o) => o.p0 < q - 0.05 && o.p1 > p + 0.05).map((o) => [Math.max(b0, o.q0 - 0.05), Math.min(b1, o.q1 + 0.05)]).filter((c) => c[1] > c[0]).sort((x, y) => x[0] - y[0]);
    let cur = b0; let n = 0;
    cuts.forEach(([c0, c1]) => { if (c0 > cur) n += Math.floor((c0 - cur) / STALL_W + 1e-6); cur = Math.max(cur, c1); });
    if (b1 > cur) n += Math.floor((b1 - cur) / STALL_W + 1e-6);
    rowCache.set(i, n);
    return n;
  };
  // 차로는 코어·램프에서 0.6m 넘게 떨어져야(코어가 뒤에 격자로 조금 움직여도 차로를 물지 않게 — 물면 코어 둘레로 우회 차로가 생김)
  // 격자 고정: 쌓는 방향 기둥 줄(벽 제외)이 차로 안에 들어오면 안 됨(기둥 반 두께 + 여유)
  const lockL = spec.lockLines ? ((horiz ? spec.lockLines.gy : spec.lockLines.gx) || []) : [];
  const dimS = horiz ? plate.depth : plate.width;
  const lockM = ((plate.columnDepth || plate.columnWidth || 0.5) / 2) + (plate.minClear ?? 0.05);
  const aisleOk = (i) => {
    const p = at(i); const q = p + AISLE;
    if (lockL.some((L) => L > 0.3 && L < dimS - 0.3 && L > p - lockM && L < q + lockM)) return false;
    return !H.some((o) => o.p0 < q - 0.05 && o.p1 > p + 0.05 && o.q0 < a1 && o.q1 > a0);
  };
  // 상태: 0 = 바로 앞이 차로(시작=순환 차로), 1 = 앞이 «차로에 붙은» 칸 줄, 2 = 앞이 «아직 차로 없는» 칸 줄(다음은 꼭 차로), 3 = 빈 띠
  const NEG = -1e9;
  const best = Array.from({ length: N + 1 }, () => [NEG, NEG, NEG, NEG]);
  const from = Array.from({ length: N + 1 }, () => [null, null, null, null]);
  best[0][opt.full ? 3 : 0] = 0;   // full: 벽에서 시작(첫 줄은 다음 차로가 받아야 함)
  const relax = (j, st, val, prev) => { if (j <= N && val > best[j][st] + 1e-9) { best[j][st] = val; from[j][st] = prev; } };
  for (let i = 0; i <= N; i += 1) {
    for (let st = 0; st < 4; st += 1) {
      const v = best[i][st];
      if (v <= NEG / 2) continue;
      // 빈 띠 0.1m (단, «차로 기다리는 칸 줄» 뒤에는 못 둠)
      // 격자 우선: 등 맞댄 두 줄 사이엔 빈 띠 금지(맞댄 줄은 10.4m로 붙여 뒷선에 기둥 줄)
      // 남는 깊이는 벽 쪽이 아니라 차로 옆(차로가 넓어짐)에 두게 벽 가까운 빈 띠는 비싸게
      // 격자 우선: 빈 띠는 벽 쪽(양 끝 6m 안)에만 — 벽이 받아 주므로 보가 길어지지 않음. 줄 사이·차로 옆 빈 띠 금지
      if (spec.gridFirst) {
        const nearWall = i < 60 || i >= N - 60;
        if (st !== 2 && nearWall && (st !== 1 || i >= N - 60)) relax(i + 1, 3, v - 0.001, { i, st, kind: "gap" });
      } else if (st !== 2) relax(i + 1, 3, v - 0.001, { i, st, kind: "gap" });
      // 차로
      if (st !== 0 && i + aisleLen <= N && aisleOk(i)) relax(i + aisleLen, 0, v - 0.01 + doorBonus(at(i), at(i + aisleLen)), { i, st, kind: "aisle" });
      // 격자 우선: 남는 깊이는 차로를 넓혀서 흡수(칸 줄끼리는 붙어 있게) — 최대 +4m
      if (spec.gridFirst && st !== 0 && aisleOk(i)) {
        for (let ext = 1; ext <= 10 && i + aisleLen + ext <= N; ext += 1) {
          relax(i + aisleLen + ext, 0, v - 0.01 - ext * ext * 0.0004 + doorBonus(at(i), at(i + aisleLen + ext)), { i, st, kind: "aisle" });
        }
      }
      // 칸 줄
      if (i + rowLen <= N) {
        const rv = rowValue(i);
        if (st === 0) relax(i + rowLen, 1, v + rv, { i, st, kind: "row", face: "lo" });         // 앞(아래) 차로를 봄
        else if (st === 1 || st === 3) relax(i + rowLen, 2, v + rv, { i, st, kind: "row", face: "hi" });   // 뒤(위) 차로를 봐야 함
      }
    }
  }
  // 끝은 반대편 순환 차로 → 어떤 상태로 끝나도 됨(2도 위 순환 차로가 받아 줌)
  let endSt = opt.full ? 3 : 0;
  for (let st = 0; st < 4; st += 1) {
    if (opt.full && st === 2) continue;   // 벽에서 끝: «차로 기다리는 칸 줄»로 끝나면 안 됨
    if (best[N][st] > best[N][endSt]) endSt = st;
  }
  const seq = [];
  let i = N; let st = endSt;
  while (i > 0 && from[i][st]) {
    const f = from[i][st];
    seq.push({ ...f, end: i });
    i = f.i; st = f.st;
  }
  seq.reverse();
  if (globalThis.__fitLog) globalThis.__fitLog.push({ lo, hi, a0, a1, H, S, seq: seq.filter((e) => e.kind !== "gap").map((e) => `${e.kind}${e.face || ""}@${round3(at(e.i))}-${round3(at(e.end))}`), val: best[N][endSt] });
  if (opt.full) return { seq: seq.filter((e) => e.kind !== "gap").map((e) => ({ kind: e.kind, face: e.face, p: round3(at(e.i)), q: round3(at(e.end)) })) };
  const bands = []; const aisles = [];
  seq.forEach((e) => {
    const p = at(e.i); const q = at(e.end);
    if (e.kind === "row") {
      const face = e.face === "lo" ? (horiz ? "s" : "w") : (horiz ? "n" : "e");
      bands.push(horiz
        ? { x: a0, y: round3(p), w: round3(a1 - a0), d: round3(q - p), along: "x", face, phase: "inner" }
        : { x: round3(p), y: a0, w: round3(q - p), d: round3(a1 - a0), along: "y", face, phase: "inner" });
    } else if (e.kind === "aisle") {
      aisles.push(horiz
        ? { x: STALL_D, y: round3(p), w: round3(plate.width - STALL_D * 2), d: round3(q - p), role: "interior", phase: "inner" }
        : { x: round3(p), y: STALL_D, w: round3(q - p), d: round3(plate.depth - STALL_D * 2), role: "interior", phase: "inner" });
    }
  });
  return { bands, aisles };
}

function innerPieces(plate, spec) {
  if ((spec.planner === "fit" || spec.planner === "fitAll") && spec.obstacles) return fitPieces(plate, spec);
  const origin = STALL_D + AISLE;
  const x0 = origin;
  const y0 = origin;
  const x1 = plate.width - origin;
  const y1 = plate.depth - origin;
  if (x1 - x0 < STALL_W || y1 - y0 < STALL_D) return { bands: [], aisles: [] };
  // spec.offset: 안쪽 주차 줄 시작을 몇 m 밀지(코어 위치에 줄을 맞추기 위한 탐색값)
  const off = Number(spec.offset) || 0;
  const span = (a, b) => (spec.packFrom === "end" ? [a, b - off] : [a + off, b]);
  if (spec.axis === "x") {
    const packed = worldBands(...span(y0, y1), spec.bayMode, spec.packFrom);
    const bands = [];
    const aisles = [];
    packed.forEach((band) => {
      if (band.kind === "stall") {
        bands.push({
          x: x0,
          y: band.a,
          w: x1 - x0,
          d: band.b - band.a,
          along: "x",
          face: band.face === "near" ? "s" : "n",
          phase: "inner",
        });
      } else {
        aisles.push({
          x: STALL_D,
          y: band.a,
          w: plate.width - STALL_D * 2,
          d: band.b - band.a,
          role: "interior",
          phase: "inner",
        });
      }
    });
    return { bands, aisles };
  }
  const packed = worldBands(...span(x0, x1), spec.bayMode, spec.packFrom);
  const bands = [];
  const aisles = [];
  packed.forEach((band) => {
    if (band.kind === "stall") {
      bands.push({
        x: band.a,
        y: y0,
        w: band.b - band.a,
        d: y1 - y0,
        along: "y",
        face: band.face === "near" ? "w" : "e",
        phase: "inner",
      });
    } else {
      aisles.push({
        x: band.a,
        y: STALL_D,
        w: band.b - band.a,
        d: plate.depth - STALL_D * 2,
        role: "interior",
        phase: "inner",
      });
    }
  });
  return { bands, aisles };
}

function perimeterBands(plate) {
  const side = STALL_D + AISLE;
  const sideD = plate.depth - side * 2;
  const bands = [
    { x: 0, y: 0, w: plate.width, d: STALL_D, along: "x", face: "n", phase: "perimeter" },
    { x: 0, y: plate.depth - STALL_D, w: plate.width, d: STALL_D, along: "x", face: "s", phase: "perimeter" },
  ];
  if (sideD >= STALL_W) {
    bands.push({ x: 0, y: side, w: STALL_D, d: sideD, along: "y", face: "e", phase: "perimeter" });
    bands.push({ x: plate.width - STALL_D, y: side, w: STALL_D, d: sideD, along: "y", face: "w", phase: "perimeter" });
  }
  return bands;
}

/**
 * 내부 램프 입구 앞 진입 자리(차로 폭 6m). 아래층에서 한 바퀴 돈 차가 여기서 램프로 들어간다.
 * 이 자리에 주차칸이 들어가면 램프 입구가 막히므로 차로로 비워 둔다.
 */
function rampEntryAisle(ramp, plate) {
  if ((ramp.placement || "internal") === "external") return null;
  const local = localFrame(ramp.edge, plate);
  const half = Math.max(ramp.width, AISLE) / 2;
  return { role: "approach", phase: "loop", portals: [],
    ...local.rect({ u0: ramp.t - half, u1: ramp.t + half, v0: insetOf(ramp) - AISLE, v1: insetOf(ramp) }) };
}

/** 램프 입·출구(mouth)마다 안쪽으로 뻗는 접근 차로. */
function mouthApproachAisles(ramp, plate, mouths) {
  const span = Math.max(ramp.width || AISLE, AISLE, 6.5);
  const reach = STALL_D + AISLE;
  const local = localFrame(ramp.edge, plate);
  const along = (ramp.edge === "n" || ramp.edge === "s") ? plate.width : plate.depth;
  // 도로 쪽 exterior 입구는 짧은 띠만, 안쪽 출구는 차로까지 reach
  return (mouths || []).map((mouth, i) => {
    const u = Number.isFinite(mouth.u) ? mouth.u : ramp.t;
    const u0 = Math.max(0.2, Math.min(along - 0.2, u) - span / 2);
    const u1 = Math.min(along - 0.2, u0 + span);
    const depth = mouth.exterior ? Math.max(1.2, AISLE * 0.5) : reach;
    return {
      role: "approach",
      phase: "loop",
      portals: [],
      mouth: mouth.role || i,
      rampId: ramp.id,
      mouthEdge: ramp.edge,
      mouthU: [u0, u1],
      exterior: Boolean(mouth.exterior),
      ...local.rect({ u0, u1, v0: 0, v1: depth }),
    };
  });
}

/**
 * (r527) 램프 입구 접근 차로는 «처음 만나는 차로»에 램프 폭 전체가 닿는 곳까지만.
 * 예전엔 벽에서 11.2m(벽 칸 줄 5.2 + 차로 6) 고정 → 벽에 차로가 바로 붙은 평면에선 차로를 지나 칸 사이까지 파고들고 기둥까지 지웠다.
 */
function trimMouthApproach(ap, aisles, plate) {
  if (!ap || ap.mouth == null || ap.exterior || !ap.mouthEdge || !Array.isArray(ap.mouthU)) return ap;
  const local = localFrame(ap.mouthEdge, plate);
  const [u0, u1] = ap.mouthU;
  const reach = ap.mouthEdge === "n" || ap.mouthEdge === "s" ? ap.d : ap.w;
  const others = aisles.filter((a) => a && a.role !== "approach");
  const inAisle = (pt) => others.some((a) => pt.x >= a.x - 1e-6 && pt.x <= a.x + a.w + 1e-6 && pt.y >= a.y - 1e-6 && pt.y <= a.y + a.d + 1e-6);
  for (let v = 0; v <= reach + 1e-6; v += 0.25) {
    let full = true;
    for (let u = u0 + 0.15; u <= u1 - 0.15 + 1e-6; u += 0.25) {
      if (!inAisle(local.pt(u, v + 0.05))) { full = false; break; }
    }
    if (!full) continue;
    const depth = Math.min(reach, v + 0.5);   // 0.5m 겹쳐서 이어짐
    if (depth >= reach - 1e-6) return ap;
    return { ...ap, ...local.rect({ u0, u1, v0: 0, v1: depth }), trimmed: true };
  }
  return ap;
}

function approachAisle(ramp, plate) {
  const span = Math.max(ramp.width, AISLE);
  const reach = STALL_D + AISLE;
  const aisle = { role: "approach", phase: "loop", portals: [] };
  const shape = rampShape(ramp, plate);
  // U자·180나선·직선+90°: 입·출구마다 차로를 비워 동선 확보
  if (shape.mouths && shape.mouths.length) {
    return mouthApproachAisles(ramp, plate, shape.mouths);
  }
  if ((ramp.placement || "internal") === "external") {
    if (ramp.edge === "w") return { ...aisle, x: 0, y: ramp.t - span / 2, w: reach, d: span };
    if (ramp.edge === "e") return { ...aisle, x: plate.width - reach, y: ramp.t - span / 2, w: reach, d: span };
    if (ramp.edge === "s") return { ...aisle, x: ramp.t - span / 2, y: 0, w: span, d: reach };
    return { ...aisle, x: ramp.t - span / 2, y: plate.depth - reach, w: span, d: reach };
  }
  if (shape.kind === "curved") return { ...aisle, ...shape.approach };
  // 직선 램프 끝이 반대쪽 순환 차로에 걸치면(램프가 깊이를 끝까지 쓰는 경우):
  // 램프 줄은 벽까지 도착 자리로 두고, 가운데 쪽 옆 칸(차로 폭)을 벽까지 터서 순환 차로로 꺾어 나가게 한다.
  {
    const vertical = ramp.edge === "n" || ramp.edge === "s";
    const across = vertical ? plate.depth : plate.width;
    const along = vertical ? plate.width : plate.depth;
    const end = insetOf(ramp) + ramp.length;
    const farStart = across - (STALL_D + AISLE);
    if (end > farStart + 0.01) {
      const local = localFrame(ramp.edge, plate);
      const half = Math.max(ramp.width, AISLE) / 2;
      const sgn = ramp.t <= along / 2 ? 1 : -1;
      const sideU0 = sgn > 0 ? ramp.t + half : ramp.t - half - AISLE;
      return [
        { ...aisle, ...local.rect({ u0: ramp.t - half, u1: ramp.t + half, v0: end, v1: across }) },
        // (r567) 옆 칸은 램프 끝(end)부터만 — farStart부터 트면 램프 마지막 몇 m 옆에 차가 못 쓰는 차로 혹(빈 땅)이 생겼음
        { ...aisle, role: "approach", ...local.rect({ u0: sideU0, u1: sideU0 + AISLE, v0: Math.max(farStart, end), v1: across }) },
      ];
    }
  }
  const box = rampFootprint(ramp, plate);
  if (ramp.edge === "w") return { ...aisle, x: box.x + box.w, y: box.y + (box.d - span) / 2, w: AISLE, d: span };
  if (ramp.edge === "e") return { ...aisle, x: box.x - AISLE, y: box.y + (box.d - span) / 2, w: AISLE, d: span };
  if (ramp.edge === "s") return { ...aisle, x: box.x + (box.w - span) / 2, y: box.y + box.d, w: span, d: AISLE };
  return { ...aisle, x: box.x + (box.w - span) / 2, y: box.y - AISLE, w: span, d: AISLE };
}

function entryAisle(opening, plate) {
  const span = Math.max(opening.width, AISLE);
  const reach = STALL_D + AISLE;
  const aisle = { role: "entry", phase: "loop", portals: [] };
  if (opening.edge === "s") return { ...aisle, x: opening.t - span / 2, y: 0, w: span, d: reach };
  if (opening.edge === "n") return { ...aisle, x: opening.t - span / 2, y: plate.depth - reach, w: span, d: reach };
  if (opening.edge === "w") return { ...aisle, x: 0, y: opening.t - span / 2, w: reach, d: span };
  return { ...aisle, x: plate.width - reach, y: opening.t - span / 2, w: reach, d: span };
}

function cutBlock(aisle, block, role) {
  if (overlapArea(aisle, block) < 0.04) return [aisle];
  // 램프가 차로 폭의 일부만 먹으면, 옆에 남는 가는 띠는 쓸 수 없으므로 그 폭 전체를 끊는다.
  // (예: 직선 램프 끝이 반대쪽 순환 차로에 1~2m 걸칠 때 차로 전체가 사라지지 않고 램프 줄만 끊긴다)
  const horizontalAisle = aisle.w + 0.01 >= aisle.d;
  if (horizontalAisle) {
    const y0 = Math.max(aisle.y, block.y);
    const y1 = Math.min(aisle.y + aisle.d, block.y + block.d);
    if (y1 - y0 < aisle.d - 0.01) block = { x: block.x, w: block.w, y: aisle.y, d: aisle.d };
  } else {
    const x0 = Math.max(aisle.x, block.x);
    const x1 = Math.min(aisle.x + aisle.w, block.x + block.w);
    if (x1 - x0 < aisle.w - 0.01) block = { x: aisle.x, w: aisle.w, y: block.y, d: block.d };
  }
  return subtractRect(aisle, block)
    .filter((part) => durable(part, aisle) && (horizontalAisle ? part.w : part.d) >= 5.5)
    .map((part) => ({ ...aisle, ...part, portals: [], role: aisle.role || role }));
}

function durable(part, aisle) {
  // 진행 방향 2.5m 미만 토막은 버린다. (예전 2m은 동 모서리 2~4m 토막을 남김)
  // 폭 판정은 aisleTravelWidth로 따로 하므로, 여기 임계를 6m로 올리면 단일 건물 연결이 과도하게 끊긴다.
  const horizontal = aisle.w + 0.01 >= aisle.d;
  if (horizontal) return part.d >= AISLE_MIN && part.w >= 2.5;
  return part.w >= AISLE_MIN && part.d >= 2.5;
}

/** 차로의 진행 방향에 수직인 폭(가로 차로 → d, 세로 차로 → w). */
function aisleTravelWidth(aisle) {
  if (!aisle) return 0;
  return aisle.w + 0.01 >= aisle.d ? aisle.d : aisle.w;
}

function applyCore(aisles, core, plate, rampBoxes, otherBlocks = []) {
  const next = [];
  aisles.forEach((aisle) => {
    if (overlapArea(aisle, core) < 0.04) {
      next.push(aisle);
      return;
    }
    const parts = subtractRect(aisle, core).filter((part) => durable(part, aisle));
    parts.sort((a, b) => b.w * b.d - a.w * a.d);
    parts.forEach((part, index) => {
      next.push({ ...aisle, ...part, portals: index === 0 ? (aisle.portals || []) : [] });
    });
    detourFor(aisle, core, plate, rampBoxes, otherBlocks).forEach((piece) => next.push(piece));
  });
  return next;
}

function detourFor(aisle, core, plate, rampBoxes, otherBlocks = []) {
  const boxes = [].concat(rampBoxes || []);
  const blockers = [].concat(otherBlocks || []).filter((b) => b && b !== core);
  const horizontal = aisle.w + 0.01 >= aisle.d;
  const sides = horizontal ? ["n", "s"] : ["e", "w"];
  for (let index = 0; index < sides.length; index += 1) {
    const pieces = detourPieces(aisle, core, sides[index])
      .map((piece) => clipDrive(piece, plate))
      .filter(Boolean);
    if (pieces.length < 3) continue;
    if (pieces.some((piece) => overlapArea(piece, core) > 0.04)) continue;
    if (pieces.some((piece) => boxes.some((box) => overlapArea(piece, box) > 0.4))) continue;
    // 다른 코어·동 외곽과 겹치면 그 쪽 우회로는 쓰지 않는다.
    if (pieces.some((piece) => blockers.some((b) => overlapArea(piece, b) > 0.4))) continue;
    return pieces.map((piece) => ({ ...piece, role: "bypass", phase: "bypass", portals: [] }));
  }
  return [];
}

function detourPieces(aisle, core, side) {
  if (side === "n" || side === "s") {
    const y = side === "n" ? core.y + core.d : core.y - AISLE;
    const y0 = Math.min(aisle.y, y);
    const y1 = Math.max(aisle.y + aisle.d, y + AISLE);
    const westX = core.x - AISLE;
    const eastX = core.x + core.w;
    return [
      { x: westX, y: y0, w: AISLE, d: y1 - y0 },
      { x: eastX, y: y0, w: AISLE, d: y1 - y0 },
      { x: westX, y, w: eastX + AISLE - westX, d: AISLE },
    ];
  }
  const x = side === "e" ? core.x + core.w : core.x - AISLE;
  const x0 = Math.min(aisle.x, x);
  const x1 = Math.max(aisle.x + aisle.w, x + AISLE);
  const southY = core.y - AISLE;
  const northY = core.y + core.d;
  return [
    { x: x0, y: southY, w: x1 - x0, d: AISLE },
    { x: x0, y: northY, w: x1 - x0, d: AISLE },
    { x, y: southY, w: AISLE, d: northY + AISLE - southY },
  ];
}

function frontIsAisle(stall, aisles) {
  const depth = AISLE_MIN;
  const front = stall.aisle === "n" ? { x: stall.x, y: stall.y + stall.d, w: stall.w, d: depth }
    : stall.aisle === "s" ? { x: stall.x, y: stall.y - depth, w: stall.w, d: depth }
      : stall.aisle === "e" ? { x: stall.x + stall.w, y: stall.y, w: depth, d: stall.d }
        : { x: stall.x - depth, y: stall.y, w: depth, d: stall.d };
  for (let i = 0; i < 4; i += 1) {
    for (let j = 0; j < 7; j += 1) {
      const px = front.x + front.w * (0.1 + 0.8 * (i / 3));
      const py = front.y + front.d * (0.05 + 0.9 * (j / 6));
      if (!aisles.some((a) => px >= a.x - 1e-6 && px <= a.x + a.w + 1e-6 && py >= a.y - 1e-6 && py <= a.y + a.d + 1e-6)) return false;
    }
  }
  return true;
}

/**
 * 막다른 차로 잇기: 차로 끝이 아무 차로에도 닿지 않으면, 같은 방향으로 늘려(최대 6m) 다른 차로에 닿을 때 이어 준다.
 * 코어·램프를 지나가면 잇지 않는다. 막다른 차로를 줄여 순환을 만든다.
 * (예: 코어를 돌아가는 차로가 반대쪽 순환 차로 몇 m 앞에서 끊겨 있던 경우)
 */
function extendDeadEnds(aisles, blockers, plate) {
  const out = aisles.map((a) => ({ ...a }));
  const MAX = 6;
  out.forEach((a, i) => {
    if (a.role === "approach" || Math.max(a.w, a.d) < AISLE) return;
    const horizontal = a.w >= a.d;
    const tries = horizontal
      ? [{ dir: 1, from: a.x + a.w }, { dir: -1, from: a.x }]
      : [{ dir: 1, from: a.y + a.d }, { dir: -1, from: a.y }];
    for (const t of tries) {
      const probe = horizontal
        ? { x: t.dir > 0 ? t.from : t.from - 0.3, y: a.y, w: 0.3, d: a.d }
        : { x: a.x, y: t.dir > 0 ? t.from : t.from - 0.3, w: a.w, d: 0.3 };
      if (out.some((b, j) => j !== i && overlapArea(probe, b) > 0.2)) continue;
      let bestGap = Infinity;
      out.forEach((b, j) => {
        if (j === i) return;
        const cover = horizontal
          ? Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y)
          : Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        if (cover < AISLE_MIN) return;
        const gap = horizontal
          ? (t.dir > 0 ? b.x - t.from : t.from - (b.x + b.w))
          : (t.dir > 0 ? b.y - t.from : t.from - (b.y + b.d));
        if (gap > 0.01 && gap <= MAX && gap < bestGap) bestGap = gap;
      });
      if (!Number.isFinite(bestGap)) continue;
      const ext = horizontal
        ? { x: t.dir > 0 ? t.from : t.from - bestGap, y: a.y, w: bestGap, d: a.d }
        : { x: a.x, y: t.dir > 0 ? t.from : t.from - bestGap, w: a.w, d: bestGap };
      if (ext.x < -1e-6 || ext.y < -1e-6 || ext.x + ext.w > plate.width + 1e-6 || ext.y + ext.d > plate.depth + 1e-6) continue;
      if (blockers.some((blk) => overlapArea(ext, blk) > 0.01)) continue;
      if (horizontal) { a.x = Math.min(a.x, ext.x); a.w = round3(a.w + bestGap); }
      else { a.y = Math.min(a.y, ext.y); a.d = round3(a.d + bestGap); }
      break;
    }
  });
  return out;
}

/**
 * 빈자리 줄 채우기: 기둥 칸(bay)에 맞추지 않고, 장애물(차로·코어·램프·다른 칸) 사이 빈 구간마다
 * 구간 시작부터 2.5m씩 붙여 넣는다. 기둥과 너무 가까운 칸은 뒤에서 기둥 충돌 검사로 빠진다.
 */
function fillGapBand(band, bandIndex, plate, obstacles, stalls, offBays) {
  if (offBays && offBays.has(`${bandIndex}:0`)) return;
  const horizontal = band.along === "x";
  if (band.x < -1e-6 || band.y < -1e-6 || band.x + band.w > plate.width + 1e-6 || band.y + band.d > plate.depth + 1e-6) return;
  const a0 = horizontal ? band.x : band.y;
  const a1 = a0 + (horizontal ? band.w : band.d);
  const blocks = obstacles.concat(stalls)
    .filter((o) => overlapArea(o, band) > 0.03)
    .map((o) => (horizontal ? [o.x, o.x + o.w] : [o.y, o.y + o.d]))
    .sort((p, q) => p[0] - q[0]);
  const free = [];
  let cur = a0;
  blocks.forEach(([b0, b1]) => {
    if (b0 > cur + 1e-6) free.push([cur, Math.min(b0, a1)]);
    cur = Math.max(cur, b1);
  });
  if (cur < a1 - 1e-6) free.push([cur, a1]);
  free.forEach(([f0, f1]) => {
    const count = Math.floor((f1 - f0 + 0.01) / STALL_W);
    for (let k = 0; k < count; k += 1) {
      const pos = f0 + k * STALL_W;
      const stall = horizontal
        ? { x: pos, y: band.y, w: STALL_W, d: band.d }
        : { x: band.x, y: pos, w: band.w, d: STALL_W };
      if (obstacles.some((o) => overlapArea(stall, o) > 0.03) || stalls.some((o) => overlapArea(stall, o) > 0.03)) continue;
      stalls.push({
        x: round3(stall.x), y: round3(stall.y), w: round3(stall.w), d: round3(stall.d),
        aisle: band.face, phase: band.phase, type: "general",
        bay: `${bandIndex}:0`, along: horizontal ? "x" : "y",
        bayFrom: round3(f0), bayTo: round3(f1), bayCount: count,
      });
    }
  });
}

// 방향 통일용: 같은 방향·같은 줄에 놓인 정해진 칸들을 묶어, 줄 양 끝을 칸 깊이만큼 늘린 띠를 만든다.
function uniformStrips(regular, plate) {
  const groups = new Map();
  regular.forEach((stall) => {
    const along = stall.along || (stall.w <= stall.d ? "x" : "y");
    const key = along === "y"
      ? `y:${Math.round(stall.x * 20)}:${Math.round(stall.w * 20)}:${stall.aisle}`
      : `x:${Math.round(stall.y * 20)}:${Math.round(stall.d * 20)}:${stall.aisle}`;
    if (!groups.has(key)) groups.set(key, { along, face: stall.aisle, items: [] });
    groups.get(key).items.push(stall);
  });
  const reach = STALL_D + 0.4;
  return [...groups.values()].map(({ along, face, items }) => {
    if (along === "y") {
      const y0 = Math.max(0, Math.min(...items.map((s) => s.y)) - reach);
      const y1 = Math.min(plate.depth, Math.max(...items.map((s) => s.y + s.d)) + reach);
      return { x: items[0].x, y: y0, w: items[0].w, d: y1 - y0, along, face, phase: "fill" };
    }
    const x0 = Math.max(0, Math.min(...items.map((s) => s.x)) - reach);
    const x1 = Math.min(plate.width, Math.max(...items.map((s) => s.x + s.w)) + reach);
    return { x: x0, y: items[0].y, w: x1 - x0, d: items[0].d, along, face, phase: "fill" };
  });
}

function gapBands(aisles) {
  const out = [];
  aisles.forEach((a) => {
    if (Math.abs(a.w - a.d) < 0.5) {
      out.push({ x: a.x, y: a.y + a.d, w: a.w, d: STALL_D, along: "x", face: "s", phase: "fill" });
      out.push({ x: a.x, y: a.y - STALL_D, w: a.w, d: STALL_D, along: "x", face: "n", phase: "fill" });
      out.push({ x: a.x + a.w, y: a.y, w: STALL_D, d: a.d, along: "y", face: "w", phase: "fill" });
      out.push({ x: a.x - STALL_D, y: a.y, w: STALL_D, d: a.d, along: "y", face: "e", phase: "fill" });
      return;
    }
    if (a.w >= a.d) {
      if (a.w < STALL_W) return;
      out.push({ x: a.x, y: a.y + a.d, w: a.w, d: STALL_D, along: "x", face: "s", phase: "fill" });
      out.push({ x: a.x, y: a.y - STALL_D, w: a.w, d: STALL_D, along: "x", face: "n", phase: "fill" });
    } else {
      if (a.d < STALL_W) return;
      out.push({ x: a.x + a.w, y: a.y, w: STALL_D, d: a.d, along: "y", face: "w", phase: "fill" });
      out.push({ x: a.x - STALL_D, y: a.y, w: STALL_D, d: a.d, along: "y", face: "e", phase: "fill" });
    }
  });
  return out;
}

function fillBand(band, bandIndex, plate, lines, columnWidth, minClear, obstacles, stalls, bayStats, offBays) {
  if (band.phase === "fill") return fillGapBand(band, bandIndex, plate, obstacles, stalls, offBays);
  const horizontal = band.along === "x";
  const origin = horizontal ? band.x : band.y;
  const limit = origin + (horizontal ? band.w : band.d);
  for (let index = 0; index < lines.length - 1; index += 1) {
    const bay0 = lines[index];
    const bay1 = lines[index + 1];
    if (bay1 <= origin + 0.05 || bay0 >= limit - 0.05) continue;
    if (offBays && offBays.has(`${bandIndex}:${index}`)) continue;
    const pack = stallsPerBay(bay1 - bay0, columnWidth, minClear);
    const count = pack.count;
    if (!count) continue;
    const face0 = bay0 + columnWidth / 2;
    const gap = pack.gap;
    let placed = 0;
    for (let stallIndex = 0; stallIndex < count; stallIndex += 1) {
      const pos = face0 + gap + stallIndex * STALL_W;
      const stall = horizontal
        ? { x: pos, y: band.y, w: STALL_W, d: band.d, aisle: band.face, phase: band.phase }
        : { x: band.x, y: pos, w: band.w, d: STALL_W, aisle: band.face, phase: band.phase };
      if (stall.x < -1e-6 || stall.y < -1e-6 || stall.x + stall.w > plate.width + 1e-6 || stall.y + stall.d > plate.depth + 1e-6) continue;
      // 빈자리 채우기 줄은 길이 방향으로 줄 끝을 넘어도 된다(앞 6m 차로 여부는 frontIsAisle로 따로 확인).
      const loose = band.phase === "fill" ? STALL_W : 0.02;
      if (horizontal && (stall.x < band.x - loose || stall.x + stall.w > band.x + band.w + loose)) continue;
      if (!horizontal && (stall.y < band.y - loose || stall.y + stall.d > band.y + band.d + loose)) continue;
      if (Math.min(stall.w, stall.d) < STALL_W - 0.02 || Math.max(stall.w, stall.d) < STALL_D - 0.02) continue;
      if (obstacles.some((block) => overlapArea(stall, block) > 0.03)) continue;
      if (stalls.some((item) => overlapArea(stall, item) > 0.03)) continue;
      stalls.push({
        x: round3(stall.x),
        y: round3(stall.y),
        w: round3(stall.w),
        d: round3(stall.d),
        aisle: stall.aisle,
        phase: stall.phase,
        type: "general",
        bay: `${bandIndex}:${index}`,
        along: horizontal ? "x" : "y",
        bayFrom: round3(face0),
        bayTo: round3(bay1 - columnWidth / 2),
        bayCount: count,
      });
      placed += 1;
    }
    if (placed) {
      bayStats.total += 1;
      if (placed >= 3) bayStats.triple += 1;
    }
  }
}

function backSegments(bands) {
  return bands.map((band) => {
    if (band.along === "x") {
      const rearSouth = band.face === "n";
      const y = rearSouth ? band.y : band.y + band.d;
      return { axis: "h", y, x0: band.x, x1: band.x + band.w, outward: rearSouth ? -1 : 1 };
    }
    const rearWest = band.face === "e";
    const x = rearWest ? band.x : band.x + band.w;
    return { axis: "v", x, y0: band.y, y1: band.y + band.d, outward: rearWest ? -1 : 1 };
  });
}

// 기둥선 = 주차줄 앞선(차로 쪽). 차로를 가로지르는 기둥 간격이 '차로 6m / 등 맞댄 두 줄 10.4m'로 반복돼
// RC 보로 넘기기 쉬운 12m 이하가 된다(뒤 선에 세우면 칸+차로+칸 ≈ 16.4m). 기둥은 줄 안쪽 0.5m, 기둥 간격 사이(칸 사이 틈)에 선다.
function frontSegments(bands, plate) {
  const backs = backSegments(bands);
  return bands.map((band, i) => {
    // 벽에 등을 댄 줄은 기둥을 벽 쪽(뒤)에 둔다 — 벽에서 건너편 줄 앞선까지 칸+차로 ≈ 11.2m라 12m 이하,
    // 벽 쪽 줄 [확 일 확]처럼 칸이 기둥 틈까지 쓸 수 있다.
    const back = backs[i];
    const onWall = plate && plate.wallColumns !== "front" && (back.axis === "h" ? (back.y <= 0.05 || back.y >= plate.depth - 0.05) : (back.x <= 0.05 || back.x >= plate.width - 0.05));
    if (onWall) return back;
    if (band.along === "x") {
      const frontNorth = band.face === "n";
      const y = frontNorth ? band.y + band.d : band.y;
      return { axis: "h", y, x0: band.x, x1: band.x + band.w, outward: frontNorth ? -1 : 1, front: true };
    }
    const frontEast = band.face === "e";
    const x = frontEast ? band.x + band.w : band.x;
    return { axis: "v", x, y0: band.y, y1: band.y + band.d, outward: frontEast ? -1 : 1, front: true };
  });
}

/**
 * 직각 주차칸을 줄(같은 차로 방향·같은 앞선)로 묶어, 옆 칸과 tol(기둥 한 개) 안으로 이어진 묶음이 minRun대 미만이고
 * 뒤가 외벽·코어·램프·제대로 된 줄(minRun대 이상)에 붙어 있지 않으면 — 섬처럼 떠 있는 조각 — 뺀다.
 * 평행 칸(phase parallel)은 그대로 둔다.
 */
export function pruneStallFragments(stalls, minRun = 3, tol = 0.8, plate = null, blocks = []) {
  const list = stalls || [];
  const groups = new Map();
  list.forEach((st, i) => {
    if (st.phase === "parallel" || !st.aisle) return;
    const ns = st.aisle === "n" || st.aisle === "s";
    const key = `${st.aisle}|${ns ? Math.round(st.y * 10) : Math.round(st.x * 10)}|${ns ? Math.round(st.d * 10) : Math.round(st.w * 10)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ i, a: ns ? st.x : st.y, b: ns ? st.x + st.w : st.y + st.d });
  });
  const runs = [];
  groups.forEach((arr) => {
    arr.sort((p, q) => p.a - q.a);
    let run = [arr[0]];
    for (let k = 1; k < arr.length; k += 1) {
      if (arr[k].a - run[run.length - 1].b <= tol) run.push(arr[k]);
      else { runs.push(run); run = [arr[k]]; }
    }
    runs.push(run);
  });
  const keepIdx = new Set();
  runs.forEach((r) => { if (r.length >= minRun) r.forEach((x) => keepIdx.add(x.i)); });
  const hit = (p, q) => p.x < q.x + q.w && p.x + p.w > q.x && p.y < q.y + q.d && p.y + p.d > q.y;
  const backStrip = (r) => {
    const st = list[r[0].i];
    const a = r[0].a; const b = r[r.length - 1].b; const g = 0.8;
    if (st.aisle === "n") return { x: a, y: st.y - g, w: b - a, d: g };          // 차로가 북쪽 → 뒤는 남쪽
    if (st.aisle === "s") return { x: a, y: st.y + st.d, w: b - a, d: g };
    if (st.aisle === "e") return { x: st.x - g, y: a, w: g, d: b - a };
    return { x: st.x + st.w, y: a, w: g, d: b - a };
  };
  const sideStrips = (r) => {
    const st = list[r[0].i];
    const a = r[0].a; const b = r[r.length - 1].b; const g = tol;
    const ns = st.aisle === "n" || st.aisle === "s";
    return ns
      ? [{ x: a - g, y: st.y + 0.1, w: g, d: st.d - 0.2 }, { x: b, y: st.y + 0.1, w: g, d: st.d - 0.2 }]
      : [{ x: st.x + 0.1, y: a - g, w: st.w - 0.2, d: g }, { x: st.x + 0.1, y: b, w: st.w - 0.2, d: g }];
  };
  // 짧은 묶음: 뒤가 외벽·코어·램프, 또는 이미 남긴 칸(긴 줄이나 벽에 붙은 짧은 묶음)에 붙으면 남김 — 몇 번 되풀이
  const short = runs.filter((r) => r.length < minRun);
  for (let pass = 0; pass < 3; pass += 1) {
    let changed = false;
    const kept = list.filter((_, i) => keepIdx.has(i));
    short.forEach((r) => {
      if (keepIdx.has(r[0].i)) return;
      const strip = backStrip(r);
      const wall = plate && (strip.x < 0.05 || strip.y < 0.05 || strip.x + strip.w > plate.width - 0.05 || strip.y + strip.d > plate.depth - 0.05);
      // (2026-11-29) 옆(줄 방향 양 끝)에 다른 칸이 바로 붙어 있으면 방향이 달라도 남김 — 큰 차로에 붙은 2칸 같은 멀쩡한 칸까지 지우던 것.
      // 사방이 빈 진짜 외톨이만 뺀다(지워도 그 자리를 다른 걸로 채우지 않으니 손해).
      const own = new Set(r.map((x) => x.i));
      const sides = sideStrips(r);
      const touching = sides.some((sd) => list.some((o, j) => !own.has(j) && hit(sd, o)));
      if (touching || wall || (blocks || []).some((bk) => bk && hit(strip, bk)) || kept.some((ks) => hit(strip, ks))) {
        r.forEach((x) => keepIdx.add(x.i));
        changed = true;
      }
    });
    if (!changed) break;
  }
  const drop = new Set();
  short.forEach((r) => { if (!keepIdx.has(r[0].i)) r.forEach((x) => drop.add(x.i)); });
  return drop.size ? list.filter((_, i) => !drop.has(i)) : list.slice();
}

function placeColumns(segments, gridX, gridY, plate, obstacles) {
  const halfW = plate.columnWidth / 2;
  const halfD = plate.columnDepth / 2;
  const seen = new Set();
  const columns = [];
  const sharedLine = (segment, pos) => !segment.front && segments.some((other) => {
    if (other === segment || other.axis !== segment.axis) return false;
    const otherPos = other.axis === "h" ? other.y : other.x;
    return Math.abs(otherPos - pos) < 0.3;
  });
  const put = (cx, cy) => {
    const key = `${round1(cx)}:${round1(cy)}`;
    if (seen.has(key)) return;
    seen.add(key);
    const rect = {
      x: cx - halfW,
      y: cy - halfD,
      w: plate.columnWidth,
      d: plate.columnDepth,
    };
    if (rect.x > plate.width + 0.02 || rect.y > plate.depth + 0.02 || rect.x + rect.w < -0.02 || rect.y + rect.d < -0.02) return;
    if (obstacles.some((block) => tooClose(rect, block, plate.minClear))) return;
    columns.push({
      x: round3(rect.x),
      y: round3(rect.y),
      w: round3(rect.w),
      d: round3(rect.d),
      phase: "column",
    });
  };
  segments.forEach((segment) => {
    if (segment.axis === "h") {
      const cy = sharedLine(segment, segment.y) ? segment.y : segment.y + segment.outward * halfD;
      gridX.forEach((gx) => {
        if (gx < segment.x0 - 0.05 || gx > segment.x1 + 0.05) return;
        put(gx, cy);
      });
      return;
    }
    const cx = sharedLine(segment, segment.x) ? segment.x : segment.x + segment.outward * halfW;
    gridY.forEach((gy) => {
      if (gy < segment.y0 - 0.05 || gy > segment.y1 + 0.05) return;
      put(cx, gy);
    });
  });
  return columns;
}

function clearanceMark(stalls, columns) {
  for (let index = 0; index < stalls.length; index += 1) {
    const stall = stalls[index];
    const alongX = Math.abs(stall.w - STALL_W) < 0.08 && stall.d + 0.01 >= STALL_D;
    if (!alongX) continue;
    let best = null;
    columns.forEach((column) => {
      const midY = column.y + column.d / 2;
      if (midY < stall.y - column.d - 0.05 || midY > stall.y + stall.d + 0.05) return;
      const left = stall.x - (column.x + column.w);
      if (left < -0.001 || left > 0.45) return;
      if (!best || left < best.gap) best = { column, gap: left };
    });
    if (!best) continue;
    return {
      x1: round3(best.column.x + best.column.w),
      x2: round3(stall.x),
      y: round3(stall.y + 0.45),
      gap: round3(best.gap),
    };
  }
  return null;
}

function rampMouthLips(ramp, plate) {
  const shape = rampShape(ramp, plate);
  if (shape.mouths && shape.mouths.length) {
    return shape.mouths.map((m) => m.lip || innerLipAt(ramp, plate, m.u)).filter(Boolean);
  }
  return [innerLip(ramp, plate)];
}

function innerLipAt(ramp, plate, u) {
  const thick = 1.2;
  const span = Math.max(ramp.width || AISLE, AISLE);
  const local = localFrame(ramp.edge, plate);
  return local.rect({ u0: u - span / 2, u1: u + span / 2, v0: 0, v1: thick });
}

function stampPortals(aisles, openings, ramp, plate, extraRamps = []) {
  aisles.forEach((aisle) => {
    aisle.portals = [];
  });
  openings.forEach((opening) => {
    const mouth = mouthRect(opening, plate);
    const host = bestPortalHost(aisles, mouth)
      || (sharesRamp(opening, ramp) ? rampMouthLips(ramp, plate).map((lip) => bestPortalHost(aisles, lip)).find(Boolean) || null : null);
    if (host) host.portals.push({ type: "opening", id: opening.id, kind: opening.kind });
  });
  let extras = extraRamps || [];
  if (!extras.length && plate && ramp) {
    const mode = plate.lowerRampMode || "alternate";
    if (mode === "alternate") {
      extras = occupancyRamps([ramp], plate, mode).filter((r) => r && r.id !== ramp.id);
    }
  }
  const all = [ramp].concat(extras).filter(Boolean);
  all.forEach((r) => {
    const lips = rampMouthLips(r, plate);
    lips.forEach((lip, i) => {
      const host = bestPortalHost(aisles, lip);
      if (host) host.portals.push({ type: "ramp", id: r.id, mouth: i });
    });
    if ((r.placement || "internal") === "internal") {
      const top = bestPortalHost(aisles, rampTopLip(r, plate));
      if (top) top.portals.push({ type: "rampTop", id: r.id });
    }
  });
}

function bestPortalHost(aisles, mouth) {
  let best = null;
  let score = 0.4;
  aisles.forEach((aisle) => {
    const area = overlapArea(aisle, mouth);
    if (area > score) {
      score = area;
      best = aisle;
    }
  });
  return best;
}

function mouthRect(opening, plate) {
  const depth = 1.2;
  if (opening.edge === "s") return { x: opening.t - opening.width / 2, y: 0, w: opening.width, d: depth };
  if (opening.edge === "n") return { x: opening.t - opening.width / 2, y: plate.depth - depth, w: opening.width, d: depth };
  if (opening.edge === "w") return { x: 0, y: opening.t - opening.width / 2, w: depth, d: opening.width };
  return { x: plate.width - depth, y: opening.t - opening.width / 2, w: depth, d: opening.width };
}

function innerLip(ramp, plate) {
  const shape = rampShape(ramp, plate);
  // 다중 입구형은 첫 입구 lip (동선 검사는 rampMouthLips로 전부)
  if (shape.mouths && shape.mouths[0]?.lip) return shape.mouths[0].lip;
  if (shape.lip) return shape.lip;
  const box = rampFootprint(ramp, plate);
  const thick = 1.2;
  if (ramp.placement === "external") {
    if (ramp.edge === "w") return { x: 0, y: box.y, w: thick, d: Math.min(box.d, Math.max(ramp.width || AISLE, AISLE)) };
    if (ramp.edge === "e") return { x: plate.width - thick, y: box.y, w: thick, d: Math.min(box.d, Math.max(ramp.width || AISLE, AISLE)) };
    if (ramp.edge === "s") return { x: box.x, y: 0, w: Math.min(box.w, Math.max(ramp.width || AISLE, AISLE)), d: thick };
    return { x: box.x, y: plate.depth - thick, w: Math.min(box.w, Math.max(ramp.width || AISLE, AISLE)), d: thick };
  }
  if (shape.kind === "curved") return shape.lip || box;
  if (ramp.edge === "w") return { x: box.x + box.w - 0.2, y: box.y, w: thick, d: box.d };
  if (ramp.edge === "e") return { x: box.x - thick + 0.2, y: box.y, w: thick, d: box.d };
  if (ramp.edge === "s") return { x: box.x, y: box.y + box.d - 0.2, w: box.w, d: thick };
  return { x: box.x, y: box.y - thick + 0.2, w: box.w, d: thick };
}

function portalIssues(aisles, openings, ramps, plate) {
  const groups = componentGroups(aisles);
  const main = groups.slice().sort((a, b) => b.length - a.length)[0] || [];
  const mainSet = new Set(main);
  const issues = [];
  const hostIndex = (type, id) => aisles.findIndex((aisle) => (aisle.portals || []).some((portal) => portal.type === type && portal.id === id));
  openings.forEach((opening) => {
    const index = hostIndex("opening", opening.id);
    if (index >= 0 && mainSet.has(index)) return;
    issues.push({
      type: "opening",
      id: opening.id,
      edge: opening.edge,
      label: `${edgeLabel(opening.edge)}측 ${opening.kind === "in" ? "입구" : "출구"}가 차로와 연결되지 않습니다.`,
    });
  });
  ramps.forEach((ramp) => {
    const shape = rampShape(ramp, plate);
    // 도로 쪽 exterior 입구는 대지 밖 연결 — 평면 차로 검사에서 제외
    const checkMouths = (shape.mouths && shape.mouths.length)
      ? shape.mouths.filter((m) => !m.exterior)
      : [{ lip: innerLip(ramp, plate) }];
    const lips = checkMouths.map((m) => m.lip || innerLipAt(ramp, plate, m.u)).filter(Boolean);
    const levelTag = ramp.level === "lower" ? "층간 " : "";
    let connectedMouths = 0;
    lips.forEach((lip) => {
      const host = bestPortalHost(aisles, lip);
      const index = host ? aisles.indexOf(host) : -1;
      const touches = index >= 0 && overlapArea(aisles[index], lip) > 0.35;
      if (index >= 0 && mainSet.has(index) && touches) connectedMouths += 1;
    });
    if (!lips.length || connectedMouths >= lips.length) return;
    issues.push({
      type: "ramp",
      id: ramp.id,
      edge: ramp.edge,
      label: lips.length > 1
        ? `${edgeLabel(ramp.edge)}측 ${levelTag}램프 입·출구 ${lips.length}곳 중 ${lips.length - connectedMouths}곳이 차로와 연결되지 않습니다.`
        : `${edgeLabel(ramp.edge)}측 ${levelTag}램프 안쪽 끝단이 차로와 연결되지 않습니다.`,
    });
  });
  // 내부형: 아래층에서 같은 위치의 램프 입구로 다시 들어갈 수 있어야 한다.
  ramps.filter((ramp) => (ramp.placement || "internal") === "internal").forEach((ramp) => {
    const index = hostIndex("rampTop", ramp.id);
    const touches = index >= 0 && overlapArea(aisles[index], rampTopLip(ramp, plate)) > 0.4;
    if (index >= 0 && mainSet.has(index) && touches) return;
    issues.push({
      type: "ramp",
      id: ramp.id,
      edge: ramp.edge,
      label: `${edgeLabel(ramp.edge)}측 램프 입구(아래층 진입)가 차로와 연결되지 않습니다.`,
    });
  });
  if (!openings.some((opening) => opening.kind === "in") || !openings.some((opening) => opening.kind === "out") || !ramps.length) {
    issues.push({ type: "network", label: "입구, 램프, 출구가 모두 있어야 동선이 이어집니다." });
  }
  return issues;
}

function slopeIssues(ramps, plate) {
  const curvedIssues = [];
  const straightRamps = ramps.filter((ramp) => {
    const shape = plate ? rampShape(ramp, plate) : null;
    if (!shape || shape.kind !== "curved") return true;
    if (!shape.ok) curvedIssues.push({ type: "slope", id: ramp.id, label: `${edgeLabel(ramp.edge)}측 곡선 램프: ${shape.reason}.` });
    return false;
  });
  const H = floorHeightOf(plate);
  // (2026-11-29) 층간 램프는 도로 쪽 완경사가 필요 없음 — 예전엔 지상 기준(+3m)으로 재서 '다른 쪽' 층간 램프가 늘 불합격
  const trOf = (ramp) => (plate ? rampTransitions(plate, ramp.level === "lower" ? "lower" : "ground") : true);
  return curvedIssues.concat(straightRamps.filter((ramp) => ramp.length > 0 && rampMainSlope(ramp.length, trOf(ramp), H) > RAMP_SLOPE_STRAIGHT + 1e-4).map((ramp) => {
    const tr = trOf(ramp);
    const slope = rampMainSlope(ramp.length, tr, H);
    const shown = Number.isFinite(slope) ? `${(slope * 100).toFixed(1)}%` : "계산 불가";
    const need = minStraightRampLength(H, tr);
    return {
      type: "slope",
      id: ramp.id,
      label: `${edgeLabel(ramp.edge)}측 램프 경사가 ${shown}로 직선 램프 17%를 넘습니다 (완화구간 윗부분 ${tr.top || 0}m·아랫부분 ${tr.bottom || 0}m 반영). 최소 ${need}m 필요.`,
    };
  }));
}

/** 방향별 대지 여유(주차장 외곽 → 대지 경계). 방향별 값이 없으면 공통 값. */
export function siteMarginsOf(plate) {
  const base = plate.siteMargin == null ? 20 : plate.siteMargin;
  const m = plate.siteMargins || {};
  const pick = (k) => (Number.isFinite(Number(m[k])) && m[k] !== null && m[k] !== "" ? Number(m[k]) : base);
  return { n: pick("n"), s: pick("s"), e: pick("e"), w: pick("w") };
}

// 램프가 도로에 접한 변이 아니면 알린다(배치는 유효, 경고만).
function roadIssues(ramps, plate) {
  return []; // 도로변은 사용자가 램프 시작점으로 직접 고름 — 경고 안 함
  if (!plate.roadEdge) return [];
  return ramps.filter((ramp) => ramp.edge !== plate.roadEdge).map((ramp) => ({
    type: "road",
    id: ramp.id,
    label: `램프가 ${edgeLabel(ramp.edge)}측에 있습니다. 도로는 ${edgeLabel(plate.roadEdge)}측입니다(조건 단계에서 바꿀 수 있음).`,
  }));
}

/** 외부 램프가 대지 여유 안에 들어가는지. 필요 여유(m)도 같이 돌려준다. */
export function externalRampClearance(ramp, plate) {
  if (!ramp || (ramp.placement || "internal") !== "external") {
    return { fits: true, need: 0, have: 0, edge: ramp && ramp.edge };
  }
  const m = siteMarginsOf(plate);
  const edge = ramp.edge || "w";
  const have = m[edge] == null ? (plate.siteMargin == null ? 20 : plate.siteMargin) : m[edge];
  const shape = rampShape(ramp, plate);
  // U·180나선은 바깥 돌출(Ro)만 필요. 직선 외부는 램프 길이.
  const need = round1(
    Number.isFinite(shape.outsideReach) ? shape.outsideReach
      // 외부 직선이 이격보다 길면 남는 길이는 건물 안으로 들어가므로 바깥 돌출은 이격 안까지만
      : Number.isFinite(shape.inside) ? Math.max(0, Math.max(Number(ramp.length) || 0, defaultRampLength(plate, edge)) - shape.inside)
      : Math.max(Number(ramp.length) || 0, defaultRampLength(plate, edge)),
  );
  const outside = rampOutside(ramp, plate, m);
  return { fits: !outside && need <= have + 0.05, need, have, edge, outside };
}

/** 단지형·외부 램프에서 대지 여유가 램프 길이보다 짧으면 내부 램프로 바꾸는 편이 낫다. */
export function shouldPreferInternalRamp(plate, rampPlacement) {
  if ((rampPlacement || "internal") !== "external") return false;
  if (!(plate && (plate.buildings || []).length)) return false;
  const edge = plate.roadEdge || "w";
  const probe = { edge, t: 10, width: 6, length: defaultRampLength(plate, edge), placement: "external" };
  return !externalRampClearance(probe, plate).fits;
}

function siteIssues(ramps, plate) {
  const m = siteMarginsOf(plate);
  const complex = plate && Array.isArray(plate.buildings) && plate.buildings.length > 0;
  return ramps.filter((ramp) => {
    if ((ramp.placement || "internal") !== "external") return rampOutside(ramp, plate, m);
    const clr = externalRampClearance(ramp, plate);
    return !clr.fits;
  }).map((ramp) => {
    const edge = ramp.edge;
    const have = m[edge];
    const clr = externalRampClearance(ramp, plate);
    const need = clr.need;
    const polyOut = (ramp.placement || "internal") !== "external" && plate && plate.polygon?.length >= 3
      && !isRectangularPlate(plate.polygon, plate.width, plate.depth) && rampOutside(ramp, plate, { w: 1e9, e: 1e9, s: 1e9, n: 1e9 });
    let label = polyOut
      ? `${edgeLabel(edge)}측 램프가 주차장 외곽선 밖으로 나갑니다(다각형 평면) — 램프를 외곽선 안쪽으로 옮기세요.`
      : `${edgeLabel(edge)}측 램프가 대지 여유 ${have}m 밖으로 나갑니다.`;
    if ((ramp.placement || "internal") === "external" && need > have + 0.05) {
      label += ` 바깥 돌출 약 ${need}m이면 해당 변 대지 여유를 ${need}m 이상으로 늘리거나,`;
      label += complex
        ? " 단지형은 내부 램프를 권장합니다(조건 → 램프 형식)."
        : " 내부 램프로 바꾸세요(조건 → 램프 형식).";
    }
    return { type: "site", id: ramp.id, label };
  });
}

function rampOutside(ramp, plate, m) {
  // 실제 형상 footprint를 쓴다(외부형 직선 length 박스는 과장됨).
  const shape = rampShape(ramp, plate);
  const box = shape.footprint || rampFootprint(ramp, plate);
  const poly = plate && plate.polygon?.length >= 3 ? plate.polygon : null;
  if (poly && (ramp.placement || "internal") !== "external" && !isRectangularPlate(poly, plate.width, plate.depth)) {
    const pcs = (shape.pieces && shape.pieces.length) ? shape.pieces : [box];
    if (pcs.some((b) => b && !rectInsidePolygon({ x: b.x + 0.05, y: b.y + 0.05, w: Math.max(0.01, b.w - 0.1), d: Math.max(0.01, b.d - 0.1) }, poly))) return true;
  }
  return box.x < -m.w - 0.05
    || box.y < -m.s - 0.05
    || box.x + box.w > plate.width + m.e + 0.05
    || box.y + box.d > plate.depth + m.n + 0.05;
}

function buildArrows(plate, aisles, openings, ramp, dir, both) {
  // 화살표는 꼭 필요한 것만: 순환 차로(루프) 각 변에 하나씩 + 출입 화살표.
  // 안쪽 차로는 6m 양방향이라 화살표를 그리지 않는다.
  // 내부 램프는 루프의 한 변이다 → 루프 방향을 램프 진행 방향에 맞추고, 램프가 있는 변에는 화살표를 그리지 않는다.
  let skipSide = null;
  if (ramp && (ramp.placement || "internal") === "internal") {
    const box = rampFootprint(ramp, plate);
    const c = centerOf(box);
    const v = { w: [1, 0], e: [-1, 0], s: [0, 1], n: [0, -1] }[ramp.edge] || [1, 0];
    const rx = c.x - plate.width / 2;
    const ry = c.y - plate.depth / 2;
    const cross = rx * v[1] - ry * v[0];
    if (Math.abs(cross) > 1e-6) dir = cross > 0 ? "ccw" : "cw";
    const near = { w: box.x, e: plate.width - (box.x + box.w), s: box.y, n: plate.depth - (box.y + box.d) };
    const vertical = ramp.edge === "n" || ramp.edge === "s";
    const sides = vertical ? ["w", "e"] : ["s", "n"];
    const side = near[sides[0]] <= near[sides[1]] ? sides[0] : sides[1];
    if (near[side] < STALL_D + AISLE) skipSide = side;
  }
  const segments = [];
  const longest = {};
  aisles.forEach((aisle) => {
    if (aisle.role !== "ring" || !aisle.side || aisle.side === skipSide) return;
    const len = Math.max(aisle.w, aisle.d);
    if (len < 8) return;
    if (!longest[aisle.side] || len > Math.max(longest[aisle.side].w, longest[aisle.side].d)) longest[aisle.side] = aisle;
  });
  Object.values(longest).forEach((aisle) => {
    const horizontal = aisle.w >= aisle.d;
    const forward = arrowSign(aisle, plate, dir);
    pushArrow(segments, aisle, horizontal, forward, true);
    if (both) pushArrow(segments, aisle, horizontal, -forward, true);
  });
  const internal = (ramp.placement || "internal") === "internal";
  openings.forEach((opening) => {
    // 내부 램프와 묶인 출입구는 램프 안쪽에 화살표를 그린다(아래 참고).
    if (internal && opening.linkedRamp) return;
    const gate = edgePoint(opening.edge, opening.t, plate);
    const into = inwardPoint(opening, plate);
    // 출구는 바깥으로(일체형 외부 U자·180°처럼 입구·출구가 따로 있을 때)
    if (opening.kind === "out" && opening.linkedRamp && openings.some((o) => o.kind === "in" && o.linkedRamp === opening.linkedRamp && Math.abs((o.t ?? 0) - (opening.t ?? 0)) > 1)) {
      segments.push({ x1: into.x, y1: into.y, x2: gate.x, y2: gate.y, arrow: true, phase: "arrow", gate: true });
      return;
    }
    segments.push({ x1: gate.x, y1: gate.y, x2: into.x, y2: into.y, arrow: true, phase: "arrow", gate: true });
  });
  if (internal) {
    // 램프 중심선을 따라 입구 → 도착 방향 화살표 (양 끝 라벨과 겹치지 않게 1.5m씩 줄임)
    let pts = [];
    // (r562) 모듈 사슬 램프(직선+회전 등): 사슬 중심선(samples)을 따라 그림.
    //  예전엔 옛 직선 모양(rampShape)의 중심선을 써서, 꺾이는 램프에서 화살표가 칸·벽 위로 일직선으로 지나갔음.
    try {
      if (Array.isArray(ramp.modules) && ramp.modules.length && Number.isFinite(ramp.x) && Number.isFinite(ramp.y) && usesModuleLayout(ramp, plate)) {
        const mods = buildChain(ramp).modules || [];
        mods.forEach((m) => (m.samples || []).forEach((q) => {
          const last = pts[pts.length - 1];
          if (!last || Math.hypot(q.x - last.x, q.y - last.y) > 1.2) pts.push({ x: q.x, y: q.y });
        }));
      }
    } catch (e) { pts = []; }
    if (pts.length < 2) {
      const shape = rampShape(ramp, plate);
      pts = shape.path && shape.path.length >= 2 ? shape.path.map((p) => ({ x: p.x, y: p.y })) : [];
    }
    if (pts.length < 2) {
      const box = rampFootprint(ramp, plate);
      const c = centerOf(box);
      const vertical = ramp.edge === "n" || ramp.edge === "s";
      const half = (vertical ? box.d : box.w) / 2;
      const sgn = ramp.edge === "s" || ramp.edge === "w" ? 1 : -1;
      pts = vertical
        ? [{ x: c.x, y: c.y - sgn * half }, { x: c.x, y: c.y + sgn * half }]
        : [{ x: c.x - sgn * half, y: c.y }, { x: c.x + sgn * half, y: c.y }];
    }
    const trim = (a, b, d) => {
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      return { x: a.x + ((b.x - a.x) / len) * d, y: a.y + ((b.y - a.y) / len) * d };
    };
    // (r562) 양 끝을 «경로 길이»로 1.5m씩 줄임 — 점이 촘촘한 곡선 경로에서 한 점만 옮기면 화살표가 뒤로 꺾였음
    const cutStart = (arr, d) => {
      let left = d;
      while (arr.length >= 2) {
        const seg = Math.hypot(arr[1].x - arr[0].x, arr[1].y - arr[0].y);
        if (seg > left + 1e-6) { arr[0] = trim(arr[0], arr[1], left); return arr; }
        left -= seg; arr.shift();
      }
      return arr;
    };
    const total = pts.reduce((acc, q, i) => (i ? acc + Math.hypot(q.x - pts[i - 1].x, q.y - pts[i - 1].y) : 0), 0);
    if (total > 4) {
      pts = cutStart(pts, 1.5);
      pts = cutStart(pts.reverse(), 1.5).reverse();
    }
    const n = pts.length;
    for (let i = 1; i < n; i += 1) {
      segments.push({ x1: pts[i - 1].x, y1: pts[i - 1].y, x2: pts[i].x, y2: pts[i].y, arrow: true, phase: "arrow", onRamp: true, head: i === n - 1 });
    }
  }
  // 외부 U자·180°: 들어가는 다리·나오는 다리 출입구 화살표로 충분(가운데 화살표는 칸 쪽을 가리켜 헷갈림)
  const outerLoop = ramp.placement === "external" && ["outer9090", "outer180"].includes(ramp.form) && !(ramp.modules && ramp.modules.length);
  if (ramp.placement === "external" && !outerLoop) {
    const box = rampFootprint(ramp, plate);
    const outer = centerOf(box);
    const inner = edgePoint(ramp.edge, ramp.t, plate);
    segments.push({ x1: outer.x, y1: outer.y, x2: inner.x, y2: inner.y, arrow: true, phase: "arrow" });
  }
  return segments;
}

function arrowSign(aisle, plate, dir) {
  const center = centerOf(aisle);
  const horizontal = aisle.w >= aisle.d;
  let sign = horizontal ? (center.y < plate.depth / 2 ? 1 : -1) : (center.x > plate.width / 2 ? 1 : -1);
  if (dir === "cw") sign *= -1;
  return sign;
}

function pushArrow(segments, aisle, horizontal, sign, single = false) {
  const length = horizontal ? aisle.w : aisle.d;
  if (single) {
    // 가운데에 6m짜리 화살표 하나
    const half = Math.min(3, length * 0.3) / length;
    const t0 = 0.5 - half;
    const t1 = 0.5 + half;
    const a = sign < 0 ? 1 - t0 : t0;
    const b = sign < 0 ? 1 - t1 : t1;
    segments.push(horizontal
      ? { x1: aisle.x + aisle.w * a, y1: aisle.y + aisle.d / 2, x2: aisle.x + aisle.w * b, y2: aisle.y + aisle.d / 2, arrow: true, phase: "arrow" }
      : { x1: aisle.x + aisle.w / 2, y1: aisle.y + aisle.d * a, x2: aisle.x + aisle.w / 2, y2: aisle.y + aisle.d * b, arrow: true, phase: "arrow" });
    return;
  }
  const steps = Math.max(1, Math.round(length / 9));
  for (let step = 0; step < steps; step += 1) {
    const t0 = (step + 0.18) / steps;
    const t1 = (step + 0.82) / steps;
    if (sign < 0) {
      const a = 1 - t0;
      const b = 1 - t1;
      segments.push(horizontal
        ? { x1: aisle.x + aisle.w * a, y1: aisle.y + aisle.d / 2, x2: aisle.x + aisle.w * b, y2: aisle.y + aisle.d / 2, arrow: true, phase: "arrow" }
        : { x1: aisle.x + aisle.w / 2, y1: aisle.y + aisle.d * a, x2: aisle.x + aisle.w / 2, y2: aisle.y + aisle.d * b, arrow: true, phase: "arrow" });
    } else {
      segments.push(horizontal
        ? { x1: aisle.x + aisle.w * t0, y1: aisle.y + aisle.d / 2, x2: aisle.x + aisle.w * t1, y2: aisle.y + aisle.d / 2, arrow: true, phase: "arrow" }
        : { x1: aisle.x + aisle.w / 2, y1: aisle.y + aisle.d * t0, x2: aisle.x + aisle.w / 2, y2: aisle.y + aisle.d * t1, arrow: true, phase: "arrow" });
    }
  }
}

function inwardPoint(opening, plate) {
  const reach = STALL_D + AISLE / 2;
  if (opening.edge === "s") return { x: opening.t, y: reach };
  if (opening.edge === "n") return { x: opening.t, y: plate.depth - reach };
  if (opening.edge === "w") return { x: reach, y: opening.t };
  return { x: plate.width - reach, y: opening.t };
}

function compareVariants(a, b) {
  const av = a.metrics.valid ? 1 : 0;
  const bv = b.metrics.valid ? 1 : 0;
  if (av !== bv) return bv - av;
  // (r502) 확장형 30%를 채운 안 우선(법규) — 그다음 대수
  const ax = a.metrics.extShort > 0 ? 1 : 0; const bx = b.metrics.extShort > 0 ? 1 : 0;
  if (ax !== bx) return ax - bx;
  // 「기둥 격자 반듯한 안 우선」이면 격자 우선 안이 먼저(generateVariants에서 gridPref 표시)
  const ap = a.gridPref ? 1 : 0; const bp = b.gridPref ? 1 : 0;
  if (ap !== bp) return bp - ap;
  // (2026-11-29) 기둥 없는 구간 25㎡ ≈ 1대로 쳐서 비교(구조상 무리한 안을 덜 고르게)
  // 빈 땅(어디에도 안 쓰인 20㎡ 넘는 땅) 40㎡ ≈ 1대
  // (2026-11-30) 격자 우선 안(기둥이 모두 한 격자 위, 보강 기둥 없음)은 대수 10%만큼 가점 — 같은 대수면 반듯한 격자를 고름
  const eff = (v) => { const m = v.metrics; return Math.round(((m.stalls || 0) * (v.gridFirst || v.spec?.engine === "gridFirst" ? 1.1 : 1) - (m.unsupported || 0) / 25 - (m.voidArea || 0) / 40) * 100) / 100; };
  if (eff(a) !== eff(b)) return eff(b) - eff(a);
  if (a.metrics.stalls !== b.metrics.stalls) return b.metrics.stalls - a.metrics.stalls;
  if (a.metrics.areaPerStall !== b.metrics.areaPerStall) return a.metrics.areaPerStall - b.metrics.areaPerStall;
  if (a.metrics.similarity !== b.metrics.similarity) return b.metrics.similarity - a.metrics.similarity;
  return 0;
}

/** 배치안 점수(클수록 좋음). 코어·램프 고정 후 재탐색에 사용. */
export function scoreLayout(result) {
  if (!result || !result.metrics) return -1e9;
  const m = result.metrics;
  return (m.valid ? 100000 : 0)
    + (m.stalls || 0) * 10
    - (m.unsupported || 0) * 0.4
    - (m.voidArea || 0) * 0.25
    - (m.overlapCount || 0) * 200
    - (m.columnHits || 0) * 50
    - (m.connected === false ? 5000 : 0);
}

/**
 * 램프·코어를 고정한 채 배치안(가로/세로 베이 등)을 다시 돌려 최적안을 고른다.
 */
export function bestLayoutFor(input) {
  // (r497) 단지형: 추천과 같은 기둥·코어 고정 엔진 결과 중 최선(막다른 차로 없는 안 우선)
  if (complexMode(input) && !globalThis.__noGF && (input.plate || {}).gridOnly !== false) {
    let fx = [];
    try { fx = complexFixedVariants(input); } catch (e) { fx = []; }
    if (fx.length) {
      const ok = fx.filter((v) => v.metrics && v.metrics.valid && !(v.metrics.deadEnds > 0));
      const pool = ok.length ? ok : fx;
      return pool.slice().sort((a, b) => compareVariants(a, b))[0];
    }
  }
  const placement = input.rampPlacement || input.ramps?.[0]?.placement || "internal";
  const specs = variantSpecs(placement);
  let best = null;
  specs.forEach((spec) => {
    const result = layoutParking({
      ...input,
      spec,
      lockRamp: input.lockRamp !== false,
      noCoreRescue: input.noCoreRescue !== false,
    });
    if (!best || scoreLayout(result) > scoreLayout(best)) best = result;
  });
  // (2026-11-30) 격자 우선 엔진 안도 같이 비교 — 기둥 격자가 반듯한 안은 대수 10%만큼 가점(generateVariants 추천과 같은 기준)
  if (!complexMode(input) && !globalThis.__noGF) {
    // 대안 목록 추천(compareVariants)과 같은 잣대: 통과 → 대수(격자 우선 ×1.1) − 기둥 없는 구간/25 − 빈 땅/40
    const gScore = (r) => {
      if (!r || !r.metrics) return -1e9;
      const m = r.metrics;
      const gf = r.spec && r.spec.engine === "gridFirst";
      // 「기둥 격자 반듯한 안 우선」(plate.gridOnly)이면 통과한 격자 우선 안이 항상 앞
      return (m.valid ? 1e5 : 0) + (m.valid && gf && (input.plate || {}).gridOnly ? 5e4 : 0) + (m.stalls || 0) * (gf ? 1.1 : 1) - (m.unsupported || 0) / 25 - (m.voidArea || 0) / 40;
    };
    try {
      let pool = [];
      if ((input.plate || {}).gridOnly) { try { pool = fixedGridVariants({ ...input, lockRamp: input.lockRamp !== false }).filter((g) => g.metrics.valid); } catch (e) { pool = []; } }
      if (!pool.length) pool = gridFirstVariants({ ...input, lockRamp: input.lockRamp !== false });
      pool.forEach((g) => { if (gScore(g) > gScore(best)) best = g; });
    } catch (e) { /* 기존 안 유지 */ }
  }
  if (complexMode(input) && input.spec?.engine === "loopFirst") {
    const raw = layoutLoopFirst(complexInputOf(input), input.spec);
    const converted = loopFirstResult(input, raw);
    if (converted && (!best || scoreLayout(converted) > scoreLayout(best))) best = converted;
  } else if (complexMode(input)) {
    // 코어·램프를 옮긴 뒤 재탐색: 단지형 안도 후보에 넣는다.
    try {
      const { best: cBest, loop } = layoutComplex(complexInputOf(input));
      [cBest, loop].filter(Boolean).forEach((raw) => {
        const converted = loopFirstResult(input, raw);
        if (converted && (!best || scoreLayout(converted) > scoreLayout(best))) best = converted;
      });
    } catch (e) { /* ignore */ }
  }
  return best;
}

export function countOverlaps(result, cores, rampBoxes, plate) {
  const stalls = result.stalls || [];
  const aisles = (result.aisles || []).filter((aisle) => aisleInside(aisle, plate));
  const columns = result.columns || [];
  const blocks = (plate && plate.blockRects) || [];
  let count = 0;
  count += pairHits(stalls, stalls, true);
  count += pairHits(stalls, aisles);
  count += pairHits(stalls, cores);
  count += pairHits(stalls, rampBoxes);
  if (blocks.length) {
    count += pairHits(stalls, blocks);
    count += pairHits(aisles, blocks);
  }
  const minClear = plate.minClear == null ? 0.05 : plate.minClear;
  count += closeHits(columns, stalls, minClear);
  count += closeHits(columns, aisles, minClear);
  // 코어 변 위에 반쯤 묻힌 기둥(격자 교점)은 겹침으로 보지 않는다
  {
    // 코어 벽에 묻힌 기둥(중심이 코어 안 또는 코어 변 위)은 겹침으로 보지 않는다
    const embedded = (col) => cores.some((core) => {
      const cx = col.x + col.w / 2;
      const cy = col.y + col.d / 2;
      return cx >= core.x - 0.01 && cx <= core.x + core.w + 0.01 && cy >= core.y - 0.01 && cy <= core.y + core.d + 0.01;
    });
    count += closeHits(columns.filter((col) => !embedded(col)), cores, minClear);
  }
  count += closeHits(columns, rampBoxes, minClear);
  count += pairHits(aisles, cores);
  // 진입·도착 차로(approach)는 램프 입구에 붙어 이어지는 길이라 램프 입구와 겹쳐도 됨
  count += pairHits(aisles.filter((a) => a.role !== "approach" && a.role !== "entry"), rampBoxes);
  count += pairHits(cores, rampBoxes);
  count += pairHits(cores, cores, true);
  return count;
}

/**
 * 램프 조각과 얇게(0.6m 이하) 겹친 차로: 먼저 옆으로 그만큼 밀어 보고(다른 것과 안 겹치면 — 이어진 연결 차로를 살림),
 * 안 되면 길이 방향으로만 줄인다(폭을 줄이면 6m 미만).
 */
function trimRampSlivers(aisles, pieces, solids = []) {
  const hitAny = (r, list) => list.some((o) => o && overlapArea(r, o) > 0.03);
  return (aisles || []).map((a0) => {
    let a = { ...a0 };
    pieces.forEach((p) => {
      const ox = Math.min(a.x + a.w, p.x + p.w) - Math.max(a.x, p.x);
      const oy = Math.min(a.y + a.d, p.y + p.d) - Math.max(a.y, p.y);
      if (ox <= 0.01 || oy <= 0.01) return;
      const horiz = a.w >= a.d;
      // 1) 폭 방향으로 밀기
      const shift = !horiz && ox <= 0.6 ? { ...a, x: p.x < a.x ? a.x + ox : a.x - ox }
        : horiz && oy <= 0.6 ? { ...a, y: p.y < a.y ? a.y + oy : a.y - oy } : null;
      if (shift && !hitAny(shift, pieces) && !hitAny(shift, solids)) { a = shift; return; }
      // 2) 길이 방향으로 줄이기
      if (horiz && ox <= 0.6) {
        if (p.x < a.x) { a.x += ox; a.w -= ox; } else a.w -= ox;
      } else if (!horiz && oy <= 0.6) {
        if (p.y < a.y) { a.y += oy; a.d -= oy; } else a.d -= oy;
      }
    });
    return a;
  }).filter((a) => a.w > 0.5 && a.d > 0.5);
}

/** 블록과 겹치는 차로 조각을 잘라 낸다(우회 차로는 만들지 않음). */
function cutAislesByBlock(aisles, block) {
  const next = [];
  aisles.forEach((aisle) => {
    if (overlapArea(aisle, block) < 0.04) {
      next.push(aisle);
      return;
    }
    subtractRect(aisle, block)
      .filter((part) => durable(part, aisle))
      .forEach((part, index) => {
        next.push({ ...aisle, ...part, portals: index === 0 ? (aisle.portals || []) : [] });
      });
  });
  return next;
}

/** 동 외곽이 차로와 안 닿으면 한쪽 면에 6m 접근 차로를 붙인다. */
function ensureBlockAccess(aisles, block, plate, blockers) {
  if ((aisles || []).some((a) => rectGap(block, a) < 0.3)) return aisles;
  const candidates = [
    { x: block.x - AISLE, y: block.y, w: AISLE, d: block.d },
    { x: block.x + block.w, y: block.y, w: AISLE, d: block.d },
    { x: block.x, y: block.y - AISLE, w: block.w, d: AISLE },
    { x: block.x, y: block.y + block.d, w: block.w, d: AISLE },
  ];
  let best = null;
  for (const raw of candidates) {
    let c = {
      x: Math.max(0, raw.x),
      y: Math.max(0, raw.y),
      w: Math.min(plate.width, raw.x + raw.w) - Math.max(0, raw.x),
      d: Math.min(plate.depth, raw.y + raw.d) - Math.max(0, raw.y),
    };
    if (c.w < AISLE_MIN && c.d < AISLE_MIN) continue;
    // 다른 블록과 겹치면 잘라 낸 조각 중 가장 긴 것을 쓴다.
    let parts = [c];
    for (const blk of blockers || []) {
      if (blk === block) continue;
      parts = parts.flatMap((p) => (overlapArea(p, blk) > 0.05 ? subtractRect(p, blk) : [p]));
    }
    parts = parts.filter((p) => Math.min(p.w, p.d) >= AISLE_MIN - 0.02 || Math.max(p.w, p.d) >= AISLE);
    parts = parts.filter((p) => p.w >= 1 && p.d >= 1 && rectGap(p, block) < 0.3);
    for (const part of parts) {
      const connects = aisles.some((a) => rectGap(part, a) < 0.3);
      const score = (connects ? 0 : 1000) - part.w * part.d;
      if (!best || score < best.score) best = { c: part, score, connects };
    }
  }
  if (!best) return aisles;
  return aisles.concat([{ ...best.c, role: "bypass", phase: "tower-access", portals: [] }]);
}

/** 해당 면에 6m 차로를 둘 공간이 평면 안에 있는지(벽에 붙은 면은 제외). */
function coreSideFitsOnPlate(face, plate, dir) {
  if (!face || !plate) return false;
  if (dir === "n") return face.y + face.d + AISLE_MIN <= plate.depth + 0.05;
  if (dir === "s") return face.y - AISLE_MIN >= -0.05;
  if (dir === "e") return face.x + face.w + AISLE_MIN <= plate.width + 0.05;
  if (dir === "w") return face.x - AISLE_MIN >= -0.05;
  return false;
}

/** 이웃 타워와의 틈이 6m 미만이면 그 면은 차로를 요구하지 않는다. */
function coreSideFitsAmongBlocks(face, plate, dir, blocks) {
  if (!coreSideFitsOnPlate(face, plate, dir)) return false;
  const need = Math.min(3.5, Math.min(face.w, face.d) * 0.35);
  for (const blk of blocks || []) {
    if (!blk || blk === face) continue;
    if (dir === "e" || dir === "w") {
      const oy = overlapAmount(face.y, face.y + face.d, blk.y, blk.y + blk.d);
      if (oy < need) continue;
      if (dir === "e" && blk.x >= face.x + face.w - 0.05) {
        if (blk.x - (face.x + face.w) < AISLE_MIN - 0.05) return false;
      }
      if (dir === "w" && blk.x + blk.w <= face.x + 0.05) {
        if (face.x - (blk.x + blk.w) < AISLE_MIN - 0.05) return false;
      }
    } else {
      const ox = overlapAmount(face.x, face.x + face.w, blk.x, blk.x + blk.w);
      if (ox < need) continue;
      if (dir === "n" && blk.y >= face.y + face.d - 0.05) {
        if (blk.y - (face.y + face.d) < AISLE_MIN - 0.05) return false;
      }
      if (dir === "s" && blk.y + blk.d <= face.y + 0.05) {
        if (face.y - (blk.y + blk.d) < AISLE_MIN - 0.05) return false;
      }
    }
  }
  return true;
}

/** 코어/타워 face의 dir 면(n/s/e/w)에 6m급 차로가 닿는지. */
function coreSideTouched(face, aisle, dir) {
  if (!face || !aisle) return false;
  if (overlapArea(face, aisle) > 0.5) return false;
  if (aisleTravelWidth(aisle) < AISLE_MIN - 0.05) return false;
  const need = Math.min(4 - 0.05, Math.min(face.w, face.d) * 0.35);
  const ox = overlapAmount(face.x, face.x + face.w, aisle.x, aisle.x + aisle.w);
  const oy = overlapAmount(face.y, face.y + face.d, aisle.y, aisle.y + aisle.d);
  if (dir === "n") {
    // 북측: 차로가 윗변에 접하고 x로 충분히 겹침
    if (ox < need) return false;
    return aisle.y >= face.y + face.d - 0.35 && aisle.y <= face.y + face.d + 0.35;
  }
  if (dir === "s") {
    if (ox < need) return false;
    return (aisle.y + aisle.d) >= face.y - 0.35 && (aisle.y + aisle.d) <= face.y + 0.35;
  }
  if (dir === "e") {
    if (oy < need) return false;
    return aisle.x >= face.x + face.w - 0.35 && aisle.x <= face.x + face.w + 0.35;
  }
  if (dir === "w") {
    if (oy < need) return false;
    return (aisle.x + aisle.w) >= face.x - 0.35 && (aisle.x + aisle.w) <= face.x + 0.35;
  }
  return false;
}

function coreFaceOf(core, blockers) {
  if (!core) return null;
  const ownBlock = (blockers || []).find((b) => (
    b && b !== core && core.buildingId != null && b.buildingId === core.buildingId
  ));
  return ownBlock || core;
}

function coreForeignBlockers(core, face, blockers) {
  return (blockers || []).filter((b) => (
    b && b !== core && b !== face
    && !(face && b.buildingId != null && b.buildingId === core.buildingId)
  ));
}

/**
 * 코어(또는 동 외곽) 한 면에 6m 차로 띠를 붙인다.
 * 모서리에서 이웃 면과 이어지도록 가로/세로는 코너까지 살짝 연장한다.
 */
function addCoreSideAisle(aisles, face, plate, foreign, dir) {
  if (!face) return aisles;
  if (!coreSideFitsAmongBlocks(face, plate, dir, foreign)) return aisles;
  if ((aisles || []).some((a) => coreSideTouched(face, a, dir))) return aisles;

  // 1) 면에 딱 맞는 띠  2) 코너까지 연장한 띠 — 둘 다 시도해 붙이는 쪽을 고른다.
  const candidates = [
    dir === "n" ? { x: face.x, y: face.y + face.d, w: face.w, d: AISLE }
      : dir === "s" ? { x: face.x, y: face.y - AISLE, w: face.w, d: AISLE }
        : dir === "e" ? { x: face.x + face.w, y: face.y, w: AISLE, d: face.d }
          : { x: face.x - AISLE, y: face.y, w: AISLE, d: face.d },
    dir === "n" ? { x: face.x - AISLE, y: face.y + face.d, w: face.w + 2 * AISLE, d: AISLE }
      : dir === "s" ? { x: face.x - AISLE, y: face.y - AISLE, w: face.w + 2 * AISLE, d: AISLE }
        : dir === "e" ? { x: face.x + face.w, y: face.y - AISLE, w: AISLE, d: face.d + 2 * AISLE }
          : { x: face.x - AISLE, y: face.y - AISLE, w: AISLE, d: face.d + 2 * AISLE },
  ];

  const need = Math.min(3.5, Math.min(face.w, face.d) * 0.35);
  const onSide = (p) => {
    if (!(p.w >= 1 && p.d >= 1)) return false;
    if (rectGap(p, face) >= 0.35) return false;
    if (contactLength(face, p) < need) return false;
    if (aisleTravelWidth(p) < AISLE_MIN - 0.05) return false;
    const cx = p.x + p.w / 2;
    const cy = p.y + p.d / 2;
    if (dir === "n") return cy >= face.y + face.d - 0.5;
    if (dir === "s") return cy <= face.y + 0.5;
    if (dir === "e") return cx >= face.x + face.w - 0.5;
    return cx <= face.x + 0.5;
  };
  const carve = (base) => {
    let parts = [base];
    for (const blk of foreign || []) {
      parts = parts.flatMap((p) => (overlapArea(p, blk) > 0.05 ? subtractRect(p, blk) : [p]));
    }
    return parts.filter(onSide);
  };

  let parts = [];
  for (const raw of candidates) {
    let c = {
      x: Math.max(0, raw.x),
      y: Math.max(0, raw.y),
      w: Math.min(plate.width, raw.x + raw.w) - Math.max(0, raw.x),
      d: Math.min(plate.depth, raw.y + raw.d) - Math.max(0, raw.y),
      dir,
    };
    if (c.w < 1 || c.d < 1) continue;
    // 이웃 타워와 맞닿은 6m 틈이면 틈 폭에 맞춰 띠를 줄여 겹침 절단을 피한다.
    if (dir === "e" || dir === "w") {
      let limit = dir === "e" ? plate.width : 0;
      let hasNeighbor = false;
      for (const blk of foreign || []) {
        if (!blk) continue;
        const oy = overlapAmount(face.y, face.y + face.d, blk.y, blk.y + blk.d);
        if (oy < need) continue;
        if (dir === "e" && blk.x >= face.x + face.w - 0.05) {
          limit = Math.min(limit, blk.x);
          hasNeighbor = true;
        }
        if (dir === "w" && blk.x + blk.w <= face.x + 0.05) {
          limit = Math.max(limit, blk.x + blk.w);
          hasNeighbor = true;
        }
      }
      if (hasNeighbor) {
        if (dir === "e") {
          const maxW = Math.max(0, limit - (face.x + face.w) - 0.02);
          if (maxW < AISLE_MIN - 0.05) continue;
          c = { ...c, x: face.x + face.w, w: Math.min(c.w, maxW) };
        } else {
          const maxW = Math.max(0, face.x - limit - 0.02);
          if (maxW < AISLE_MIN - 0.05) continue;
          c = { ...c, x: face.x - Math.min(c.w, maxW), w: Math.min(c.w, maxW) };
        }
      }
    }
    if (dir === "n" || dir === "s") {
      let limit = dir === "n" ? plate.depth : 0;
      let hasNeighbor = false;
      for (const blk of foreign || []) {
        if (!blk) continue;
        const ox = overlapAmount(face.x, face.x + face.w, blk.x, blk.x + blk.w);
        if (ox < need) continue;
        if (dir === "n" && blk.y >= face.y + face.d - 0.05) {
          limit = Math.min(limit, blk.y);
          hasNeighbor = true;
        }
        if (dir === "s" && blk.y + blk.d <= face.y + 0.05) {
          limit = Math.max(limit, blk.y + blk.d);
          hasNeighbor = true;
        }
      }
      if (hasNeighbor) {
        if (dir === "n") {
          const maxD = Math.max(0, limit - (face.y + face.d) - 0.02);
          if (maxD < AISLE_MIN - 0.05) continue;
          c = { ...c, y: face.y + face.d, d: Math.min(c.d, maxD) };
        } else {
          const maxD = Math.max(0, face.y - limit - 0.02);
          if (maxD < AISLE_MIN - 0.05) continue;
          c = { ...c, y: face.y - Math.min(c.d, maxD), d: Math.min(c.d, maxD) };
        }
      }
    }
    c = extendCoreFrontToNetwork(c, aisles, plate, dir);
    parts = carve(c);
    if (parts.length) break;
  }
  if (!parts.length) return aisles;

  let best = null;
  for (const part of parts) {
    const connects = (aisles || []).some((a) => rectGap(part, a) < 0.35);
    const faceLen = contactLength(face, part);
    const score = (connects ? 0 : 500) - faceLen * 20 - part.w * part.d;
    if (!best || score < best.score) best = { c: part, score };
  }
  if (!best) return aisles;
  return aisles.concat([{
    ...best.c,
    role: "core-front",
    phase: "core-access",
    portals: [],
    coreSide: dir,
  }]);
}

/**
 * 코어(엘리베이터·계단) 둘레 네 면·모서리에 6m 차로가 닿게 한다.
 * 참조 도면: 코어를 섬처럼 두고 사방에 차로가 붙어 승강장·계단으로 들어간다.
 * 동 외곽(blockUnder)이 있으면 타워 바깥면에 붙인다.
 */
/**
 * (2026-11-29) 코어 문 앞 차로(core-front) 바깥 2m 안에 나란한 차로(R)가 이미 있으면 문 앞 차로를 없애고
 * R을 바라보는 칸 한 줄 + 칸 뒤 보행 통로(코어 면 따라) + 문 앞 칸 한 자리 비운 연결 통로로 바꾼다.
 * 반환 null이면 바꾸지 않음.
 */
function coreFrontToWalkway(aisles, stalls, cores, obstacles, plate) {
  const WALK_MIN = 1.2;
  const GAP = 2.0;
  let list = aisles.slice();
  const walkways = [];
  const removed = [];
  const outCores = cores.slice();
  let changed = false;
  const minClear = plate.minClear ?? 0.05;
  const touch = (a, b) => rectGap(a, b) < 0.05;
  cores.forEach((core, ci) => {
    if (!core || core.kind === "stair" || core.buildingId != null) return;
    const side = core.doorSide;
    if (!side) return;
    const idx = list.findIndex((a) => a.role === "core-front" && coreSideTouched(core, a, side));
    if (idx < 0) return;
    const C = list[idx];
    if ((C.portals || []).length) return;
    const vert = side === "w" || side === "e";   // 문 앞 차로가 세로로 긴 경우(서·동)
    // 지역 좌표: u = 코어에서 바깥으로, v = 면을 따라
    const face = side === "w" ? core.x : side === "e" ? core.x + core.w : side === "s" ? core.y : core.y + core.d;
    const sg = side === "w" || side === "s" ? -1 : 1;
    const cFar = side === "w" ? C.x : side === "e" ? C.x + C.w : side === "s" ? C.y : C.y + C.d;
    const v0 = (r) => (vert ? r.y : r.x);
    const v1 = (r) => (vert ? r.y + r.d : r.x + r.w);
    const R = list.find((a, j) => {
      if (j === idx || a.role === "core-front" || a.role === "approach") return false;
      if (aisleTravelWidth(a) < AISLE_MIN - 0.05) return false;
      const near = side === "w" ? a.x + a.w : side === "e" ? a.x : side === "s" ? a.y + a.d : a.y;
      const gap = (cFar - near) * -sg;   // R 가까운 변이 C 바깥 변에서 바깥쪽으로 떨어진 거리(음수 = C가 R 위에 겹침)
      if (gap < -(AISLE - 0.5) || gap > GAP) return false;
      const ov = Math.min(v1(a), v1(core)) - Math.max(v0(a), v0(core));
      return ov >= Math.min(vert ? core.d : core.w, 4) - 0.05;
    });
    if (!R) return;
    const rEdge = side === "w" ? R.x + R.w : side === "e" ? R.x : side === "s" ? R.y + R.d : R.y;
    const D = Math.abs(face - rEdge);
    if (D < 0.6) return;
    const walkOnly = D < STALL_D + WALK_MIN - 0.01;   // 칸 줄은 못 넣고 통로만(차로가 겹쳐 생긴 넓은 차로 덩어리 정리)
    // C를 빼도 끊기는 차로가 없는지: C에 닿은 다른 차로는 C 말고 다른 차로에도 닿아야 함
    const others = list.filter((a, j) => j !== idx);
    const orphan = others.some((a) => touch(a, C) && !others.some((b) => b !== a && touch(a, b)));
    if (orphan) return;
    // 문 중심(면 방향)
    const inter = (() => { try { return coreInterior(core, side); } catch (e) { return null; } })();
    const dm = inter && inter.door ? (vert ? inter.door.y + inter.door.d / 2 : inter.door.x + inter.door.w / 2) : (vert ? core.y + core.d / 2 : core.x + core.w / 2);
    const slot = Math.max(STALL_W, 2.4);
    const lo = Math.min(face, rEdge);
    const hi = Math.max(face, rEdge);
    const mk = (u0, u1, a0, a1) => (vert
      ? { x: round3(u0), y: round3(a0), w: round3(u1 - u0), d: round3(a1 - a0) }
      : { x: round3(a0), y: round3(u0), w: round3(a1 - a0), d: round3(u1 - u0) });
    const stallU0 = side === "w" || side === "s" ? rEdge : rEdge - STALL_D;
    const stallU1 = stallU0 + STALL_D;
    const walkU0 = side === "w" || side === "s" ? stallU1 : lo;
    const walkU1 = side === "w" || side === "s" ? hi : stallU0;
    const walk = { ...mk(walkU0, walkU1, v0(core), v1(core)), role: "walkway" };
    const conn = { ...mk(lo, hi, dm - slot / 2, dm + slot / 2), role: "walkway" };
    // 칸 줄: C와 R이 겹치는 구간에서 R을 바라보게
    const a0 = Math.max(v0(C), v0(R));
    const a1 = Math.min(v1(C), v1(R));
    const aisleDir = side;   // 칸 앞(차로)이 코어 반대 → 서쪽 문이면 칸의 차로는 서쪽(w)
    const blockers = obstacles.concat(stalls, walkways, [walk, conn], list.filter((a, j) => j !== idx));
    const fresh = [];
    if (walkOnly) {
      // 코어 면을 따라 R 가장자리에서 코어까지 전부 보행 통로
      const wk = { ...mk(lo, hi, v0(core), v1(core)), role: "walkway" };
      list = others;
      removed.push(C);
      walkways.push(wk);
      outCores[ci] = { ...core, walkDoor: side };
      changed = true;
      return;
    }
    let a = a0;
    while (a + STALL_W <= a1 + 0.01) {
      const r = { ...mk(stallU0, stallU1, a, a + STALL_W), aisle: aisleDir, phase: "fill", type: "general" };
      const bad = r.x < -0.01 || r.y < -0.01 || r.x + r.w > plate.width + 0.01 || r.y + r.d > plate.depth + 0.01
        || blockers.concat(fresh).some((b) => b && (overlapArea(r, b) > 0.01 || (b.phase === "column" && tooClose(r, b, minClear))));
      if (bad) { a = round3(a + 0.1); continue; }
      fresh.push(r);
      a = round3(a + STALL_W);
    }
    if (!fresh.length) return;
    list = others;
    removed.push(C);
    stalls.push(...fresh);
    walkways.push(walk, conn);
    outCores[ci] = { ...core, walkDoor: side };
    changed = true;
  });
  return changed ? { aisles: list, walkways, cores: outCores, removed } : null;
}

function ensureCoreFrontAisle(aisles, core, plate, blockers, noAisle = []) {
  if (!core) return aisles;
  const face = coreFaceOf(core, blockers);
  if (!face) return aisles;
  // noAisle(램프 조각): 코어 면 차로를 그 위로 깔지 않게 막기만 하고, 아래 동선 보강(repairNetwork)에는 안 넘김
  const foreign = coreForeignBlockers(core, face, blockers).concat(noAisle || []);
  // 긴 면부터 붙여 주 진입을 우선 확보한 뒤 나머지 면·모서리를 채운다.
  // 벽에 붙은 면은 차로를 둘 수 없으므로 건너뛴다.
  const longHorizontal = face.w >= face.d - 0.05;
  const order = (longHorizontal ? ["n", "s", "e", "w"] : ["e", "w", "n", "s"])
    .filter((dir) => coreSideFitsAmongBlocks(face, plate, dir, foreign));
  let next = aisles || [];
  // (2026-11-28) 이미 차로가 닿은 면이 있으면 더 안 붙임 / 없으면 한 면만 — 예전엔 모든 면에 붙여 코어 둘레가 차로 바다가 됨
  const touchedAlready = ["n", "s", "e", "w"].some((dir) => next.some((a) => a.role !== "core-front" && coreSideTouched(face, a, dir)));
  if (!globalThis.__allCoreSides && !(plate && plate.coreAllSides)) {
    if (touchedAlready) return repairNetwork(next.filter((a) => a.w >= 1 && a.d >= 1), plate, (blockers || []).filter(Boolean));
  }
  {
    for (const dir of order) {
      next = addCoreSideAisle(next, face, plate, foreign, dir);
    }
  }
  // 붙인 둘레 차로가 주 동선과 안 이어지면 다리를 보강
  next = repairNetwork(next.filter((a) => a.w >= 1 && a.d >= 1), plate, (blockers || []).filter(Boolean));
  // 필요한 면 중 하나도 못 붙였으면 ensureBlockAccess 최후 수단
  const anySide = order.some((dir) => next.some((a) => coreSideTouched(face, a, dir)));
  if (!anySide && order.length) {
    const fallback = ensureBlockAccess(next, face, plate, foreign);
    if (fallback !== next) {
      return fallback.map((a, i, arr) => (
        i === arr.length - 1 && a.role === "bypass"
          ? { ...a, role: "core-front", phase: "core-access" }
          : a
      ));
    }
  }
  return next;
}

/** 코어 앞 띠를 가장 가까운 평행 차로까지 늘려 연결한다. */
function extendCoreFrontToNetwork(strip, aisles, plate, dir) {
  const list = aisles || [];
  if (dir === "n" || dir === "s") {
    // 가로 띠: 좌우로 늘림
    let x0 = strip.x;
    let x1 = strip.x + strip.w;
    const yMid = strip.y + strip.d / 2;
    list.forEach((a) => {
      if (yMid < a.y - 0.3 || yMid > a.y + a.d + 0.3) return;
      if (a.x + a.w <= x0 && x0 - (a.x + a.w) <= 18) x0 = Math.min(x0, a.x + a.w);
      if (a.x >= x1 && a.x - x1 <= 18) x1 = Math.max(x1, a.x);
    });
    x0 = Math.max(0, x0);
    x1 = Math.min(plate.width, x1);
    return { ...strip, x: x0, w: Math.max(strip.w, x1 - x0) };
  }
  // 세로 띠: 상하로 늘림
  let y0 = strip.y;
  let y1 = strip.y + strip.d;
  const xMid = strip.x + strip.w / 2;
  list.forEach((a) => {
    if (xMid < a.x - 0.3 || xMid > a.x + a.w + 0.3) return;
    if (a.y + a.d <= y0 && y0 - (a.y + a.d) <= 18) y0 = Math.min(y0, a.y + a.d);
    if (a.y >= y1 && a.y - y1 <= 18) y1 = Math.max(y1, a.y);
  });
  y0 = Math.max(0, y0);
  y1 = Math.min(plate.depth, y1);
  return { ...strip, y: y0, d: Math.max(strip.d, y1 - y0) };
}

/**
 * 동 코어가 막은 동 외곽 안에 있으면 그 사각형이 차로에 닿는지로 판정.
 * 계단 코어·튀어나온 코어는 코어 자체가 차로에 닿아야 한다.
 * 네 면(모서리) 모두에 폭 6m급 차로가 닿아야 섬형 진입으로 본다.
 */
function coreAccessIssues(cores, aisles, blockRects, plate) {
  const issues = [];
  let stairNo = 0;
  const sideLabel = { n: "북", s: "남", e: "동", w: "서" };
  cores.forEach((core, index) => {
    const kind = core.kind || "building";
    const block = kind !== "stair" && core.buildingId != null
      ? (blockRects || []).find((b) => b.buildingId === core.buildingId)
      : null;
    const target = block || core;
    // 벽·이웃 타워 때문에 6m 차로를 둘 수 없는 면은 검사에서 뺀다.
    const others = (blockRects || []).filter((b) => b && b !== target);
    // (2026-11-28) 문이 있는 면만 차로에 닿으면 됨 — 예전엔 둘 수 있는 모든 면에 차로를 요구해 코어 둘레가 차로로 덮였음.
    // plate.coreAllSides=true면 예전 규칙(모든 면).
    const allSides = Boolean(plate && plate.coreAllSides) || globalThis.__allCoreSides;
    const doorDir = allSides ? null : pickCoreDoorSide(core, aisles, blockRects);
    if (globalThis.__dbgDoor) console.log("DOOR", JSON.stringify({ core: [core.x, core.y, core.w, core.d], target: [target.x, target.y, target.w, target.d], doorDir, ie: core.interiorEdit || null, touchW: (aisles || []).filter((a) => coreSideTouched(target, a, "w")).map((a) => [a.x, a.y, a.w, a.d, a.role]) }));
    const missing = (allSides ? ["n", "s", "e", "w"] : [doorDir]).filter((dir) => (
      !(core.walkDoor === dir && !allSides)
      && coreSideFitsAmongBlocks(target, plate, dir, others)
      && !(aisles || []).some((a) => coreSideTouched(target, a, dir))
    ));
    if (!missing.length) return;
    const sides = missing.map((d) => sideLabel[d]).join("·");
    if (kind === "stair") {
      stairNo += 1;
      issues.push({ type: "network", label: `계단 ${stairNo} ${sides}측에 차로가 없어 모서리 진입이 불가합니다.` });
    } else if (plate && plate.buildings) {
      const b = plate.buildings.find((x) => x.id === core.buildingId);
      const name = (b && b.name) || `코어 ${index + 1}`;
      issues.push({ type: "network", label: `${name} ${sides}측에 차로가 없어 모서리에 닿지 않습니다.` });
    } else if (cores.length > 1) {
      issues.push({ type: "network", label: `코어 ${index + 1} ${sides}측에 차로가 없어 모서리에 닿지 않습니다.` });
    } else {
      issues.push({ type: "network", label: `코어 ${sides}측에 차로가 없어 모서리에 닿지 않습니다.` });
    }
  });
  return issues;
}

/** 사각형을 컨테이너 안으로 밀어 넣는다(크기 유지). 넣을 수 없으면 null. */
function clampRectInside(rect, box) {
  if (!rect || !box) return null;
  if (rect.w > box.w + 0.05 || rect.d > box.d + 0.05) return null;
  const x = clamp(rect.x, box.x, box.x + box.w - rect.w);
  const y = clamp(rect.y, box.y, box.y + box.d - rect.d);
  if (Math.abs(x - rect.x) < 0.01 && Math.abs(y - rect.y) < 0.01) return null;
  return { ...rect, x: round3(x), y: round3(y) };
}

export function overlapArea(a, b) {
  if (!a || !b) return 0;
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const oy = Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y);
  if (ox <= 0 || oy <= 0) return 0;
  return ox * oy;
}

export function rectGap(a, b) {
  const dx = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w));
  const dy = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.d, b.y + b.d));
  return Math.hypot(dx, dy);
}

function aisleInside(aisle, plate) {
  return aisle.x < plate.width - 0.05 && aisle.y < plate.depth - 0.05 && aisle.x + aisle.w > 0.05 && aisle.y + aisle.d > 0.05;
}

function closeHits(listA, listB, minClear) {
  let hits = 0;
  for (let i = 0; i < listA.length; i += 1) {
    for (let j = 0; j < listB.length; j += 1) {
      if (tooClose(listA[i], listB[j], minClear)) { hits += 1; if (globalThis.__dbgOv) console.log("CLOSE", JSON.stringify([listA[i].x, listA[i].y, listA[i].w, listA[i].d]), JSON.stringify([listB[j].x, listB[j].y, listB[j].w, listB[j].d, listB[j].role || listB[j].phase || listB[j].kind])); }
    }
  }
  return hits;
}

function pairHits(listA, listB, unique) {
  let hits = 0;
  for (let i = 0; i < listA.length; i += 1) {
    const start = unique ? i + 1 : 0;
    for (let j = start; j < listB.length; j += 1) {
      if (overlapArea(listA[i], listB[j]) > 0.03) { hits += 1; if (globalThis.__dbgOv) console.log("OV", JSON.stringify([listA[i].x, listA[i].y, listA[i].w, listA[i].d, listA[i].role || listA[i].phase || listA[i].kind]), JSON.stringify([listB[j].x, listB[j].y, listB[j].w, listB[j].d, listB[j].role || listB[j].phase || listB[j].kind])); }
    }
  }
  return hits;
}

function aisleArea(aisles, plate) {
  const step = 0.5;
  let cells = 0;
  for (let y = step / 2; y < plate.depth; y += step) {
    for (let x = step / 2; x < plate.width; x += step) {
      if (aisles.some((aisle) => x >= aisle.x && x < aisle.x + aisle.w && y >= aisle.y && y < aisle.y + aisle.d)) cells += 1;
    }
  }
  return cells * step * step;
}

function deadEndCount(aisles, adj) {
  return aisles.reduce((sum, aisle, index) => {
    if ((aisle.portals || []).length) return sum;
    return sum + (adj[index].length <= 1 ? 1 : 0);
  }, 0);
}

function repairNetwork(aisles, plate, blockers) {
  let current = aisles.slice();
  for (let pass = 0; pass < 4; pass += 1) {
    const groups = componentGroups(current);
    if (groups.length <= 1) return current;
    groups.sort((a, b) => b.length - a.length);
    let added = false;
    for (let group = 1; group < groups.length; group += 1) {
      const link = closestBridge(current, groups[group], groups[0], plate, blockers);
      if (!link) continue;
      current.push(...link);
      added = true;
    }
    if (!added) break;
  }
  return current;
}

function closestBridge(aisles, group, main, plate, blockers) {
  let best = null;
  let bestDist = Infinity;
  group.forEach((from) => {
    main.forEach((to) => {
      linkOptions(aisles[from], aisles[to]).forEach((option) => {
        const clipped = option.map((rect) => clipDrive({ ...rect, role: "repair", phase: "loop", portals: [] }, plate)).filter(Boolean);
        if (clipped.length !== option.length) return;
        if (clipped.some((rect) => blockers.some((block) => overlapArea(rect, block) > 0.4))) return;
        const dist = rectGap(aisles[from], aisles[to]);
        if (dist < bestDist) {
          bestDist = dist;
          best = clipped;
        }
      });
    });
  });
  return best;
}

function linkOptions(a, b) {
  const options = [];
  const straight = straightLink(a, b);
  if (straight) options.push([straight]);
  const ac = centerOf(a);
  const bc = centerOf(b);
  options.push([
    { x: Math.min(ac.x, bc.x) - AISLE / 2, y: ac.y - AISLE / 2, w: Math.abs(bc.x - ac.x) + AISLE, d: AISLE },
    { x: bc.x - AISLE / 2, y: Math.min(ac.y, bc.y) - AISLE / 2, w: AISLE, d: Math.abs(bc.y - ac.y) + AISLE },
  ]);
  return options;
}

function straightLink(a, b) {
  const ox = overlapAmount(a.x, a.x + a.w, b.x, b.x + b.w);
  const oy = overlapAmount(a.y, a.y + a.d, b.y, b.y + b.d);
  if (ox >= AISLE && oy < -0.05) {
    const x = Math.max(a.x, b.x);
    const span = Math.min(AISLE, ox);
    const y = Math.min(a.y + a.d, b.y + b.d);
    return { x: x + (ox - span) / 2, y, w: span, d: -oy };
  }
  if (oy >= AISLE && ox < -0.05) {
    const y = Math.max(a.y, b.y);
    const span = Math.min(AISLE, oy);
    const x = Math.min(a.x + a.w, b.x + b.w);
    return { x, y: y + (oy - span) / 2, w: -ox, d: span };
  }
  return null;
}

function alignStallRows(stalls, aisles, cores, solids, plate) {
  const perp = stalls.filter((st) => st.type !== "parallel" && st.aisle);
  const frontOf = (st) => (st.aisle === "n" ? st.y + st.d : st.aisle === "s" ? st.y : st.aisle === "e" ? st.x + st.w : st.x);
  const along = (st) => (st.aisle === "n" || st.aisle === "s" ? [st.x, st.x + st.w] : [st.y, st.y + st.d]);
  const away = (st) => (st.aisle === "n" || st.aisle === "e" ? -1 : 1);   // 차로에서 멀어지는 방향(앞선 좌표 기준)
  // 이웃 관계로 묶기
  const parent = perp.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  perp.forEach((p, i) => perp.forEach((q, j) => {
    if (j <= i || p.aisle !== q.aisle) return;
    const [a0, a1] = along(p);
    const [b0, b1] = along(q);
    const gap = Math.max(b0 - a1, a0 - b1);
    if (gap > 1.0) return;
    if (Math.abs(frontOf(p) - frontOf(q)) > 0.6) return;
    parent[find(i)] = find(j);
  }));
  const groups = new Map();
  perp.forEach((st, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(st); });
  const moved = [];
  groups.forEach((row) => {
    if (row.length < 2) return;
    const fronts = row.map(frontOf);
    const target = away(row[0]) > 0 ? Math.max(...fronts) : Math.min(...fronts);
    row.forEach((st) => {
      const shift = target - frontOf(st);
      if (Math.abs(shift) < 0.05) return;
      const vertical = st.aisle === "n" || st.aisle === "s";
      const r = { ...st, x: round3(st.x + (vertical ? 0 : shift)), y: round3(st.y + (vertical ? shift : 0)) };
      if (r.x < -0.01 || r.y < -0.01 || r.x + r.w > plate.width + 0.01 || r.y + r.d > plate.depth + 0.01) return;
      if (stalls.some((q) => q !== st && overlapArea(r, q) > 0.001)) return;
      if (solids.concat(cores, aisles).some((b) => overlapArea(r, b) > 0.001)) return;
      st.x = r.x;
      st.y = r.y;
      moved.push(st);
    });
  });
  return moved;
}

function straightenAisleEdges(aisles, stalls, cores, solids, plate) {
  let current = aisles.slice();
  const groups = componentGroups(current).length;
  const edgeOf = (r, side) => (side === "s" ? r.y : side === "n" ? r.y + r.d : side === "w" ? r.x : r.x + r.w);
  const spanOf = (r, side) => (side === "s" || side === "n" ? [r.x, r.x + r.w] : [r.y, r.y + r.d]);
  const out = (side) => (side === "s" || side === "w" ? -1 : 1);   // 바깥쪽 방향
  const opposite = { s: "n", n: "s", w: "e", e: "w" };
  const inPlate = (r) => r.x >= -0.01 && r.y >= -0.01 && r.x + r.w <= plate.width + 0.01 && r.y + r.d <= plate.depth + 0.01;
  const covered = (r) => current.some((b) => overlapArea(r, b) >= r.w * r.d - 0.001);
  for (let pass = 0; pass < 3; pass += 1) {
    let changed = false;
    const snapshot = current.slice();
    snapshot.forEach((a) => {
      if (a.role === "trim") return;
      const sides = a.w >= a.d ? ["s", "n"] : ["w", "e"];
      sides.forEach((side) => {
        const e = edgeOf(a, side);
        const [lo, hi] = spanOf(a, side);
        // 기준선: 바깥 0.05~0.6m 안의 이웃 차로 같은 쪽 가장자리, 또는 코어의 마주 보는 면. 그 기준이 있는 구간만 채운다.
        const sources = [];
        snapshot.forEach((b) => { if (b !== a) sources.push({ v: edgeOf(b, side), span: spanOf(b, side), from: "aisle" }); });
        cores.forEach((c) => sources.push({ v: edgeOf(c, opposite[side]), span: spanOf(c, side), from: "core" }));
        // 이 차로를 보는 칸의 앞선(칸 줄을 맞춘 뒤 차로와 사이가 뜬 경우)
        stalls.forEach((st) => { if (st.type !== "parallel" && st.aisle === opposite[side]) sources.push({ v: edgeOf(st, opposite[side]), span: spanOf(st, side), from: "stall" }); });
        // 기준선이 정해지면 이 차로의 나머지 구간(기둥·코어·램프로 끊긴 구간마다)도 같은 선까지 맞춰 본다 → 한 줄로
        const lineVals = [...new Set(sources.map((src) => round3(src.v)).filter((v) => { const d = (v - e) * out(side); return d > 0.05 && d <= 0.6; }))];
        lineVals.forEach((v) => {
          const gap = Math.abs(v - e);
          const band = side === "s" ? { x: lo, y: v, w: hi - lo, d: gap } : side === "n" ? { x: lo, y: e, w: hi - lo, d: gap }
            : side === "w" ? { x: v, y: lo, w: gap, d: hi - lo } : { x: e, y: lo, w: gap, d: hi - lo };
          const cuts = solids.concat(cores).filter((b) => overlapArea(band, b) > 0.001).map((b) => spanOf(b, side)).sort((p, q) => p[0] - q[0]);
          let at = lo;
          cuts.concat([[hi, hi]]).forEach(([c0, c1]) => {
            if (c0 - at >= 0.3) sources.push({ v, span: [at, Math.min(c0, hi)], from: "line" });
            at = Math.max(at, c1);
          });
        });
        sources.forEach((src) => {
          const d = (src.v - e) * out(side);
          if (d <= 0.05 || d > 0.6) return;
          const s0 = Math.max(lo, src.span[0]);
          const s1 = Math.min(hi, src.span[1]);
          if (s1 - s0 < 0.3) return;
          const gap = Math.abs(src.v - e);
          const strip = side === "s" ? { x: s0, y: src.v, w: s1 - s0, d: gap }
            : side === "n" ? { x: s0, y: e, w: s1 - s0, d: gap }
            : side === "w" ? { x: src.v, y: s0, w: gap, d: s1 - s0 }
            : { x: e, y: s0, w: gap, d: s1 - s0 };
          const r0 = { ...strip, x: round3(strip.x), y: round3(strip.y), w: round3(strip.w), d: round3(strip.d) };
          if (!inPlate(r0) || covered(r0)) return;
          if (solids.concat(cores).some((b) => overlapArea(r0, b) > 0.001)) return;
          // 띠에 걸린 칸은 바깥으로 밀어 본다
          const hit = stalls.filter((st) => overlapArea(r0, st) > 0.001);
          const moved = new Map();
          for (const st of hit) {
            const push = side === "s" ? st.y + st.d - r0.y : side === "n" ? r0.y + r0.d - st.y : side === "w" ? st.x + st.w - r0.x : r0.x + r0.w - st.x;
            const r = { ...st, x: round3(st.x + (side === "w" ? -push : side === "e" ? push : 0)), y: round3(st.y + (side === "s" ? -push : side === "n" ? push : 0)) };
            if (!inPlate(r)) return;
            if (stalls.some((q) => q !== st && !hit.includes(q) && overlapArea(r, q) > 0.001)) return;
            if (solids.concat(cores).some((b) => overlapArea(r, b) > 0.001) || current.some((b) => overlapArea(r, b) > 0.001)) return;
            moved.set(st, r);
          }
          const trial = current.concat([{ ...r0, role: "trim", phase: "loop", portals: [] }]);
          const trialStalls = stalls.map((st) => moved.get(st) || st);
          if (componentGroups(trial).length > groups || !trialStalls.every((st) => stallReachable(st, trial))) return;
          moved.forEach((r, st) => Object.assign(st, { x: r.x, y: r.y }));
          current = trial;
          changed = true;
        });
      });
    });
    if (!changed) break;
  }
  return current;
}

function buildGraph(aisles) {
  const adj = aisles.map(() => []);
  for (let i = 0; i < aisles.length; i += 1) {
    for (let j = i + 1; j < aisles.length; j += 1) {
      // 가장자리 맞춤 띠(trim)는 옆 차로의 일부라 조금만 닿아도 이어진 것으로 본다
      if (aisles[i].role === "trim" || aisles[j].role === "trim") {
        const a = aisles[i];
        const b = aisles[j];
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const oy = Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y);
        if (!((ox >= 0.3 && oy >= -0.02) || (oy >= 0.3 && ox >= -0.02))) continue;
      } else if (contactLength(aisles[i], aisles[j]) < AISLE_MIN) continue;
      adj[i].push(j);
      adj[j].push(i);
    }
  }
  return adj;
}

function componentGroups(aisles) {
  const adj = buildGraph(aisles);
  const seen = new Set();
  const groups = [];
  for (let index = 0; index < aisles.length; index += 1) {
    if (seen.has(index)) continue;
    const group = [];
    const queue = [index];
    seen.add(index);
    while (queue.length) {
      const current = queue.shift();
      group.push(current);
      adj[current].forEach((next) => {
        if (seen.has(next)) return;
        seen.add(next);
        queue.push(next);
      });
    }
    groups.push(group);
  }
  return groups;
}

function contactLength(a, b) {
  const ox = overlapAmount(a.x, a.x + a.w, b.x, b.x + b.w);
  const oy = overlapAmount(a.y, a.y + a.d, b.y, b.y + b.d);
  if (ox >= AISLE_MIN && oy >= AISLE_MIN) return Math.min(ox, oy);
  if (ox >= AISLE_MIN && oy >= -0.02) return ox;
  if (oy >= AISLE_MIN && ox >= -0.02) return oy;
  return 0;
}

function clipDrive(rect, plate) {
  const clipped = clipRect(rect, plate);
  if (!clipped || clipped.w < AISLE_MIN || clipped.d < AISLE_MIN) return null;
  return { ...rect, ...clipped };
}

function clipRect(rect, plate) {
  const x = Math.max(0, rect.x);
  const y = Math.max(0, rect.y);
  const x2 = Math.min(plate.width, rect.x + rect.w);
  const y2 = Math.min(plate.depth, rect.y + rect.d);
  if (x2 - x < 0.05 || y2 - y < 0.05) return null;
  return { ...rect, x, y, w: x2 - x, d: y2 - y };
}

function centerOf(rect) {
  return { x: rect.x + rect.w / 2, y: rect.y + rect.d / 2 };
}

function overlapAmount(a0, a1, b0, b1) {
  return Math.min(a1, b1) - Math.max(a0, b0);
}

// 두 사각형이 실제로 겹치는지 (면적이 있는 겹침)
function rectsOverlap(a, b) {
  return Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1e-4 &&
    Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y) > 1e-4;
}

// 겹치거나 최소 이격보다 가까우면 true.
// (수정 2026-11-10) rectGap은 겹쳐도 0을 돌려줘서, 최소 이격 0일 때 완전히 겹친 기둥도 통과됐다.
function tooClose(a, b, minClear) {
  return rectsOverlap(a, b) || rectGap(a, b) < minClear - 1e-4;
}

function edgeLabel(edge) {
  if (edge === "s") return "남";
  if (edge === "n") return "북";
  if (edge === "w") return "서";
  return "동";
}

/** 간격 목록으로 기둥 줄을 만든다. 목록을 다 쓰면 마지막 값을 반복. 목록이 없으면 gridLines(). */
function gridLinesFrom(length, spans, spacing) {
  const list = (spans || []).map(Number).filter((value) => value > 0);
  if (!list.length) return gridLines(length, spacing);
  const lines = [0];
  let cursor = 0;
  for (let index = 0; ; index += 1) {
    cursor += list[Math.min(index, list.length - 1)];
    if (cursor >= length - 0.2) break;
    lines.push(round3(cursor));
  }
  return closeGrid(lines, length);
}

// 마지막 기둥 줄: 남는 길이가 2.5m(주차 한 칸)보다 짧으면 기둥 줄을 하나 더 세우지 않고 마지막 칸을 늘린다.
// 예) 41m를 8.1m로: 0 … 32.4, 40.5, 41(0.5m 간격 기둥 두 줄) → 0 … 32.4, 41(마지막 8.6m).
const MIN_LAST_SPAN = 2.5;
function closeGrid(lines, length) {
  const rest = length - lines[lines.length - 1];
  if (rest <= 0.2) return lines;
  if (rest < MIN_LAST_SPAN && lines.length > 1) lines[lines.length - 1] = round3(length);
  else lines.push(round3(length));
  return lines;
}

/** 주차칸 앞(차로 쪽) 0.5m 띠가 이 차로와 겹치면, 이 차로로 드나드는 칸이다. */
function servedBy(stall, aisle) {
  const strip = stall.aisle === "n" ? { x: stall.x, y: stall.y + stall.d, w: stall.w, d: 0.5 }
    : stall.aisle === "s" ? { x: stall.x, y: stall.y - 0.5, w: stall.w, d: 0.5 }
      : stall.aisle === "e" ? { x: stall.x + stall.w, y: stall.y, w: 0.5, d: stall.d }
        : { x: stall.x - 0.5, y: stall.y, w: 0.5, d: stall.d };
  return overlapArea(strip, aisle) > 0.2;
}

// 한 열 방향 맞추기: 빈자리 채우기 묶음이 위·아래(또는 좌·우)로 이어진 이웃 묶음과 열·입구 방향이 다르면
// 이웃과 같은 열·방향으로 다시 놓아 본다. 칸 수가 같거나 많고, 겹치지 않고, 앞이 차로일 때만 바꾼다.
// 예) 세로 열에서 [동쪽 보는 2칸] [서쪽 보는 3칸] [동쪽 보는 2칸] → 가운데도 동쪽 보는 3칸.
function harmonizeFill(added, regular, obstacles, aisles, plate) {
  let list = added.slice();
  const keyOf = (st) => `${st.bay}|${st.bayFrom}`;
  for (let pass = 0; pass < 2; pass += 1) {
    const groups = new Map();
    list.forEach((st) => { const k = keyOf(st); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(st); });
    let changed = false;
    for (const group of groups.values()) {
      const g0 = group[0];
      const vertical = g0.along === "y";
      const runStart = Math.min(...group.map((st) => (vertical ? st.y : st.x)));
      const runEnd = Math.max(...group.map((st) => (vertical ? st.y + st.d : st.x + st.w)));
      const cross = (st) => (vertical ? st.x : st.y);
      // 이웃 묶음: 같은 길이 방향, 길이 방향으로 1m 안에 붙어 있고, 열이나 입구 방향이 다른 것
      const mates = list.concat(regular).filter((st) => !group.includes(st) && st.along === g0.along
        && (Math.abs(cross(st) - cross(g0)) > 0.05 || st.aisle !== g0.aisle)
        && Math.abs(cross(st) - cross(g0)) < 6
        && ((vertical ? st.y + st.d : st.x + st.w) >= runStart - 1 && (vertical ? st.y : st.x) <= runEnd + 1)
        && ((vertical ? st.y + st.d : st.x + st.w) <= runStart + 0.05 || (vertical ? st.y : st.x) >= runEnd - 0.05));
      if (!mates.length) continue;
      // 위·아래 이웃이 모두 같은 열·방향이면 그쪽으로(한쪽만 있어도 시도)
      const target = mates[0];
      const sameTargets = mates.filter((st) => Math.abs(cross(st) - cross(target)) < 0.05 && st.aisle === target.aisle);
      if (sameTargets.length !== mates.length) continue;
      const others = list.filter((st) => !group.includes(st)).concat(regular);
      const sorted = group.slice().sort((p, q) => (vertical ? p.y - q.y : p.x - q.x));
      const moved = sorted.map((st) => (vertical
        ? { ...st, x: target.x, w: target.w, aisle: target.aisle }
        : { ...st, y: target.y, d: target.d, aisle: target.aisle }));
      const ok = moved.every((st) => st.x >= -1e-6 && st.y >= -1e-6 && st.x + st.w <= plate.width + 1e-6 && st.y + st.d <= plate.depth + 1e-6
        && !obstacles.some((o) => overlapArea(st, o) > 0.03)
        && !others.some((o) => overlapArea(st, o) > 0.03)
        && frontIsAisle(st, aisles));
      if (!ok) continue;
      list = others.filter((st) => !regular.includes(st)).concat(moved);
      changed = true;
    }
    if (!changed) break;
  }
  return list;
}

function alignLoneStalls(stalls, aisles, blocks, columns, plate) {
  const out = aisles.slice();
  const aisleSet = new Set(aisles);
  const solid = blocks.filter((b) => !aisleSet.has(b) && !b.role);
  const isFree = (rect, ignore, forAisle) => rect.x >= -1e-6 && rect.y >= -1e-6
    && rect.x + rect.w <= plate.width + 1e-6 && rect.y + rect.d <= plate.depth + 1e-6
    && !(forAisle ? solid : blocks.concat(out)).some((b) => overlapArea(rect, b) > 0.03)
    && !columns.some((c) => tooClose(rect, c, plate.minClear))
    && !stalls.some((o) => o !== ignore && overlapArea(rect, o) > 0.03);
  stalls.forEach((stall, index) => {
    if (stall.phase !== "fill") return;
    const vertical = stall.aisle === "e" || stall.aisle === "w";   // 세로로 쌓이는 줄(가로로 긴 칸)
    const key = (o) => (vertical ? o.x : o.y);
    const run = (o) => (vertical ? [o.y, o.y + o.d] : [o.x, o.x + o.w]);
    const [r0, r1] = run(stall);
    // 같은 방향·같은 입구 쪽 칸 중 길이 방향으로 6m 안에 있고, 열이 0.3~6m 어긋난 칸
    const mates = stalls.filter((o) => o !== stall && o.aisle === stall.aisle
      && Math.abs(key(o) - key(stall)) > 0.3 && Math.abs(key(o) - key(stall)) < 8
      && run(o)[0] < r1 + 6 && run(o)[1] > r0 - 6);
    // 혼자인 칸만: 같은 열에 붙은 칸이 없어야 한다
    const neighbors = stalls.filter((o) => o !== stall && o.aisle === stall.aisle && Math.abs(key(o) - key(stall)) < 0.05
      && run(o)[0] < r1 + 0.5 && run(o)[1] > r0 - 0.5);
    if (!mates.length || neighbors.length) return;
    mates.sort((p, q) => Math.abs(key(p) - key(stall)) - Math.abs(key(q) - key(stall)));
    const target = key(mates[0]);
    const moved = vertical ? { ...stall, x: round3(target) } : { ...stall, y: round3(target) };
    if (!isFree(moved, stall)) return;
    if (!stallReachable(moved, out)) {
      const depth = AISLE;
      const front = moved.aisle === "w" ? { x: moved.x - depth, y: moved.y, w: depth, d: moved.d }
        : moved.aisle === "e" ? { x: moved.x + moved.w, y: moved.y, w: depth, d: moved.d }
          : moved.aisle === "s" ? { x: moved.x, y: moved.y - depth, w: moved.w, d: depth }
            : { x: moved.x, y: moved.y + moved.d, w: moved.w, d: depth };
      // 칸 길이 방향으로 0.3m씩 늘려 옆 차로와 실제로 겹치게(그래야 차로가 이어진 것으로 본다)
      const ext = 0.3;
      const patch = vertical
        ? { ...front, y: Math.max(0, front.y - ext), d: Math.min(plate.depth, front.y + front.d + ext) - Math.max(0, front.y - ext), role: "approach" }
        : { ...front, x: Math.max(0, front.x - ext), w: Math.min(plate.width, front.x + front.w + ext) - Math.max(0, front.x - ext), role: "approach" };
      // 차로 그래프에서 이어진 것으로 보려면 맞닿는 길이가 차로 최소 폭 이상이어야 한다.
      // 옆 차로를 그대로 연장하는 경우만: 차로 폭 방향 범위가 그 차로 안에 들어가고, 길이 방향으로 맞닿아야 한다.
      const extendsAisle = (a) => (vertical
        ? a.x <= patch.x + 0.2 && a.x + a.w >= patch.x + patch.w - 0.2 && a.y <= patch.y + patch.d && a.y + a.d >= patch.y
        : a.y <= patch.y + 0.2 && a.y + a.d >= patch.y + patch.d - 0.2 && a.x <= patch.x + patch.w && a.x + a.w >= patch.x);
      const host = out.find(extendsAisle);
      if (!isFree(patch, stall, true) || !host) return;
      // 따로 짧은 차로를 붙이지 않고, 그 차로를 길이 방향으로 늘린다(차로 폭 검사에서 짧은 조각이 좁은 차로로 잡히지 않게).
      const grown = vertical
        ? { ...host, y: Math.min(host.y, patch.y), d: Math.max(host.y + host.d, patch.y + patch.d) - Math.min(host.y, patch.y) }
        : { ...host, x: Math.min(host.x, patch.x), w: Math.max(host.x + host.w, patch.x + patch.w) - Math.min(host.x, patch.x) };
      const trial = out.map((a) => (a === host ? grown : a));
      if (stalls.some((o) => o !== stall && overlapArea(o, grown) > 0.03)) return;
      if (stalls.some((o) => o !== stall && stallReachable(o, out) && !stallReachable(o, trial))) return;
      if (!stallReachable(moved, trial)) return;
      out.splice(out.indexOf(host), 1, grown);
    }
    stalls[index] = moved;
  });
  return out;
}

// 칸 앞(입구 쪽) 폭의 대부분(가운데 70%)이 차로에 닿아야 차가 들어갈 수 있다.
// 차로 모서리에 살짝 걸친 칸(앞이 다른 주차칸·빈 곳)은 진입 불가로 본다.
function stallReachable(stall, aisles) {
  const horizontal = stall.aisle === "n" || stall.aisle === "s";
  const len = horizontal ? stall.w : stall.d;
  const base = horizontal ? stall.x : stall.y;
  const depthAt = stall.aisle === "n" ? stall.y + stall.d + 0.25
    : stall.aisle === "s" ? stall.y - 0.25
      : stall.aisle === "e" ? stall.x + stall.w + 0.25
        : stall.x - 0.25;
  for (let k = 0; k < 5; k += 1) {
    const along = base + len * (0.15 + 0.7 * (k / 4));
    const px = horizontal ? along : depthAt;
    const py = horizontal ? depthAt : along;
    if (!aisles.some((a) => px >= a.x - 1e-6 && px <= a.x + a.w + 1e-6 && py >= a.y - 1e-6 && py <= a.y + a.d + 1e-6)) return false;
  }
  return true;
}

function gridLines(length, spacing) {
  const lines = [0];
  if (!(spacing > 0)) return [0, round3(length)];
  for (let cursor = spacing; cursor < length - 0.2; cursor += spacing) lines.push(round3(cursor));
  return closeGrid(lines, length);
}

function subtractRect(rect, block) {
  if (overlapArea(rect, block) <= 0) return [rect];
  const x1 = Math.max(rect.x, block.x);
  const x2 = Math.min(rect.x + rect.w, block.x + block.w);
  const y1 = Math.max(rect.y, block.y);
  const y2 = Math.min(rect.y + rect.d, block.y + block.d);
  const parts = [];
  if (y1 - rect.y > 0.05) parts.push({ x: rect.x, y: rect.y, w: rect.w, d: y1 - rect.y });
  if (rect.y + rect.d - y2 > 0.05) parts.push({ x: rect.x, y: y2, w: rect.w, d: rect.y + rect.d - y2 });
  if (x1 - rect.x > 0.05) parts.push({ x: rect.x, y: y1, w: x1 - rect.x, d: y2 - y1 });
  if (rect.x + rect.w - x2 > 0.05) parts.push({ x: x2, y: y1, w: rect.x + rect.w - x2, d: y2 - y1 });
  return parts;
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}


// ── 외곽 기둥을 대지(지하 외벽선) 안에 넣기 (2026-11-11) ──
// 배치는 외곽에서 기둥 두께(c)만큼 들인 안쪽 판(inner)에서 짜고, 결과를 c만큼 옮긴다.
// 벽 쪽 줄의 기둥은 줄 뒤(벽 쪽)에 붙으므로 그 c 띠 안, 즉 대지 안에 들어간다.
export function edgeGap(plate) {
  if (!plate || plate.inner) return 0;
  const w = plate.columnWidth || COLUMN;
  return Math.max(w, plate.columnDepth || w);
}

function innerPlateOf(plate, c) {
  const shift = (v) => (Array.isArray(v) ? v : v);
  const next = {
    ...plate,
    inner: true,
    width: round3(plate.width - 2 * c),
    depth: round3(plate.depth - 2 * c),
    spansX: shift(plate.spansX),
    spansY: shift(plate.spansY),
  };
  // 다각형도 안쪽 평면으로 맞춤(외곽 다각형을 그대로 두면 isRect 판정·필터가 깨짐)
  if (plate.polygon?.length >= 3) {
    if (isRectangularPlate(plate.polygon, plate.width, plate.depth)) {
      next.polygon = rectPolygon(next.width, next.depth);
    } else {
      const inset = insetPolygon(plate.polygon, c);
      next.polygon = inset && inset.length >= 3
        ? inset
        : plate.polygon.map((p) => ({ x: round3(p.x - c), y: round3(p.y - c) }));
    }
  }
  return next;
}

function withGap(ramp, plate, raw) {
  const c = edgeGap(plate);
  if (!c || !ramp) return raw(ramp, plate);
  // 외곽·외부 곡선은 건축선 절대좌표 — gap을 다시 넣으면 경로·AABB가 밀리거나 NaN이 난다
  const form = rampFormOf(ramp, plate && plate.rampForm);
  const external = (ramp.placement || "internal") === "external";
  if (
    form === "spiral"
    || form === "outer180"
    || form === "outer9090"
    || (external && form === "curve90")
  ) {
    return raw(ramp, plate);
  }
  // 모듈 사슬은 이미 절대좌표 AABB — gap 보정을 다시 하면 어긋나거나 NaN이 난다
  if (usesModuleLayout(ramp, plate)) {
    const box = moduleFootprintAabb(ramp);
    if (box && box.w > 0.05 && box.d > 0.05) return box;
  }
  const inner = innerPlateOf(plate, c);
  const innerRamp = { ...ramp, t: ramp.t - c };
  // 사슬 시작점의 변 방향 좌표(x,y 중 t 쪽)는 바깥 좌표라 안쪽 평면으로 빼 준다(안 빼면 +c가 두 번 돼 0.5m 밀려 그려짐)
  if (Array.isArray(ramp.modules) && ramp.x != null && ramp.y != null) {
    if (ramp.edge === "s" || ramp.edge === "n") innerRamp.x = ramp.x - c;
    else if (ramp.edge === "w" || ramp.edge === "e") innerRamp.y = ramp.y - c;
  }
  const res = raw(innerRamp, inner);
  // 외부형 램프는 바깥에 붙으므로 변 방향으로만 옮기고, 수직 방향은 진짜 외벽에 붙인다.
  if (!external) return shiftDeep(res, c, c);
  const vertical = ramp.edge === "n" || ramp.edge === "s";
  const dx = vertical ? c : (ramp.edge === "e" ? 2 * c : 0);
  const dy = vertical ? (ramp.edge === "n" ? 2 * c : 0) : c;
  return shiftDeep(res, dx, dy);
}

const SHIFT_X = new Set(["x", "x1", "x2"]);
const SHIFT_Y = new Set(["y", "y1", "y2"]);
function shiftDeep(v, dx, dy, along) {
  if (Array.isArray(v)) return v.map((item) => shiftDeep(item, dx, dy));
  if (!v || typeof v !== "object") return v;
  const out = {};
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === "number" && SHIFT_X.has(k)) out[k] = round3(val + dx);
    else if (typeof val === "number" && SHIFT_Y.has(k)) out[k] = round3(val + dy);
    else if (typeof val === "number" && (k === "bayFrom" || k === "bayTo")) out[k] = round3(val + (v.along === "y" ? dy : dx));
    else if (val && typeof val === "object") out[k] = shiftDeep(val, dx, dy);
    else out[k] = val;
  }
  return out;
}

function layoutWithGap(input) {
  const raw = input.plate || input;
  const c = edgeGap(raw);
  if (!c) return layoutParkingInner(input);
  const plate = innerPlateOf(raw, c);
  // blockRects·keepClear도 안쪽 평면 좌표로 옮긴다(안 옮기면 칸이 블록 안으로 새어 나온다).
  const shiftClip = (list) => (Array.isArray(list) ? list.map((b) => {
    const x0 = Math.max(0, b.x - c);
    const y0 = Math.max(0, b.y - c);
    const x1 = Math.min(plate.width, b.x - c + b.w);
    const y1 = Math.min(plate.depth, b.y - c + b.d);
    if (x1 - x0 < 0.05 || y1 - y0 < 0.05) return null;
    return { ...b, x: round3(x0), y: round3(y0), w: round3(x1 - x0), d: round3(y1 - y0) };
  }).filter(Boolean) : []);
  if (Array.isArray(raw.blockRects) && raw.blockRects.length) {
    plate.blockRects = shiftClip(raw.blockRects);
  }
  if (Array.isArray(raw.keepClear) && raw.keepClear.length) {
    plate.keepClear = shiftClip(raw.keepClear);
  }
  // 모듈 사슬 좌표(x,y)도 안쪽 평면으로
  const shiftRampModules = (r) => {
    if (!r || !Array.isArray(r.modules) || !r.modules.length) return r;
    if (r.x == null || r.y == null) return r;
    return { ...r, x: round3(r.x - c), y: round3(r.y - c) };
  };
  const alongOf = (edge) => (edge === "n" || edge === "s" ? plate.width : plate.depth);
  const inEdge = (item) => (item && item.edge ? { ...item, t: round3(clamp(item.t - c, (item.width || 0) / 2, alongOf(item.edge) - (item.width || 0) / 2)) } : item);
  const inner = {
    ...input,
    plate,
    cores: (input.cores || []).map((core) => ({ ...core, x: round3(core.x - c), y: round3(core.y - c) })),
    ramps: input.ramps ? input.ramps.map((r) => shiftRampModules(inEdge(r))) : input.ramps,
    openings: input.openings ? input.openings.map(inEdge) : input.openings,
  };
  const res = layoutParkingInner(inner);
  const keep = new Set(["plate", "spec", "metrics", "bay", "ramps", "openings", "gridX", "gridY"]);
  const out = {};
  for (const [k, val] of Object.entries(res)) out[k] = keep.has(k) ? val : shiftDeep(val, c, c);
  out.gridX = (res.gridX || []).map((v) => round3(v + c));
  out.gridY = (res.gridY || []).map((v) => round3(v + c));
  const outEdge = (item) => (item && item.edge ? { ...item, t: round3(item.t + c) } : item);
  out.ramps = (res.ramps || []).map((r) => {
    const e = outEdge(r);
    if (!e || !Array.isArray(e.modules) || e.x == null || e.y == null) return e;
    return { ...e, x: round3(e.x + c), y: round3(e.y + c) };
  });
  out.openings = (res.openings || []).map(outEdge);
  // blockRects·keepClear는 원본(바깥) 좌표로 되돌린다.
  const outerBlocks = Array.isArray(raw.blockRects) ? raw.blockRects.slice()
    : (res.plate.blockRects || []).map((b) => ({ ...b, x: round3(b.x + c), y: round3(b.y + c) }));
  const outerKeep = Array.isArray(raw.keepClear) ? raw.keepClear.slice()
    : (res.plate.keepClear || []).map((b) => ({ ...b, x: round3(b.x + c), y: round3(b.y + c) }));
  const restoredPoly = raw.polygon?.length >= 3
    ? raw.polygon
    : rectPolygon(raw.width, raw.depth);
  out.plate = {
    ...res.plate,
    inner: false,
    width: raw.width,
    depth: raw.depth,
    edgeGap: c,
    blockRects: outerBlocks,
    keepClear: outerKeep,
    buildings: raw.buildings || res.plate.buildings,
    polygon: restoredPoly,
    rampForm: raw.rampForm || res.plate.rampForm || "auto",
    lowerRampForm: raw.lowerRampForm || res.plate.lowerRampForm || "auto",
    lowerRampMode: raw.lowerRampMode || res.plate.lowerRampMode || "alternate",
  };
  out.keepClear = outerKeep;
  // gap 복원 후 — 비사각형 다각형만 밖 기둥·칸 재필터
  if (raw.polygon?.length >= 3 && !isRectangularPlate(raw.polygon, raw.width, raw.depth)) {
    out.columns = (out.columns || []).filter((col) => rectInsidePolygon(col, raw.polygon));
    out.stalls = (out.stalls || []).filter((s) => rectInsidePolygon(s, raw.polygon));
    out.aisles = (out.aisles || []).filter((a) => rectInsidePolygon(a, raw.polygon));
    out.stalls.forEach((s, i) => { s.no = i + 1; });
    if (out.metrics) out.metrics.stalls = out.stalls.length;
  }
  // ㎡/대·차로비는 진짜 평면 넓이 기준으로
  const f = (raw.width * raw.depth) / (plate.width * plate.depth);
  if (res.metrics) out.metrics = { ...res.metrics, areaPerStall: round2m(res.metrics.areaPerStall * f), aisleRatio: round3(res.metrics.aisleRatio / f) };
  // 출입구(외부형 램프·지상 입구)에서 바깥 벽까지 c 띠를 차로로 잇는다.
  out.aisles = out.aisles.map((a) => extendToWall(a, out.openings, raw, c));
  // 출입구 앞에서 벽까지 이은 차로와 겹치는 외곽 띠 기둥은 뺀다(출입 통로를 막지 않게).
  out.columns = (out.columns || []).filter((col) => !out.aisles.some((a) => overlapArea(col, a) > 0.01));
  // gap 변환·벽 연장 뒤에도 블록 침범 칸·차로가 있으면 제거/재계산.
  if (outerBlocks.length) {
    const before = (out.stalls || []).length;
    out.stalls = (out.stalls || []).filter((s) => !outerBlocks.some((b) => overlapArea(s, b) > 0.05));
    if (out.stalls.length < before) {
      // 빠진 칸 때문에 장애인 동별 분배가 깨질 수 있어 유형을 다시 붙인다.
      const retarget = assignStallTypes(
        out.stalls.map((s) => ({ ...s, type: s.parallel || s.type === "parallel" ? "parallel" : "general", nearCore: undefined })),
        stallRuleTargets({ ...(raw.stallRules || {}), placedStalls: out.stalls.length }),
        { plate: out.plate, cores: out.cores || res.cores, blockRects: outerBlocks },
      );
      out.stalls = retarget.stalls;
      if (out.metrics) {
        out.metrics.stallTypes = retarget.counts;
        out.metrics.stallTargets = retarget.targets;
      }
    }
    out.stalls.forEach((s, i) => { s.no = i + 1; });
    out.aisles = outerBlocks.reduce((list, b) => cutAislesByBlock(list, b), out.aisles || []);
    if (out.metrics) {
      out.metrics.stalls = out.stalls.length;
      out.metrics.overlapCount = countOverlaps(out, out.cores || res.cores, [], out.plate);
      const colHits = stallColumnHits(out.stalls, out.columns || [], raw.minClear == null ? 0.05 : raw.minClear);
      out.metrics.columnHits = colHits;
      out.metrics.valid = out.metrics.valid && out.metrics.overlapCount === 0 && colHits === 0 && out.stalls.length > 0;
    }
  }
  return out;
}

function extendToWall(a, openings, plate, c) {
  let r = { ...a };
  for (const o of openings || []) {
    const lo = o.t - o.width / 2;
    const hi = o.t + o.width / 2;
    if (o.edge === "w" && Math.abs(r.x - c) < 0.05 && r.y < hi && r.y + r.d > lo) r = { ...r, x: 0, w: r.w + c };
    if (o.edge === "s" && Math.abs(r.y - c) < 0.05 && r.x < hi && r.x + r.w > lo) r = { ...r, y: 0, d: r.d + c };
    if (o.edge === "e" && Math.abs(r.x + r.w - (plate.width - c)) < 0.05 && r.y < hi && r.y + r.d > lo) r = { ...r, w: r.w + c };
    if (o.edge === "n" && Math.abs(r.y + r.d - (plate.depth - c)) < 0.05 && r.x < hi && r.x + r.w > lo) r = { ...r, d: r.d + c };
  }
  return r;
}

function round2m(v) { return typeof v === "number" ? Math.round(v * 100) / 100 : v; }

// 친환경차 구역 기준점: 내부형 램프는 아래층 도착 끝, 외부형·입구는 외벽 개구부.
function ecoAnchorOf(ramp, plate) {
  if (!ramp) return null;
  if ((ramp.placement || "internal") === "internal") {
    const shape = rampShape(ramp, plate);
    if (shape.path && shape.path.length) { const p = shape.path[shape.path.length - 1]; return { x: p.x, y: p.y }; }
    const b = rampFootprint(ramp, plate);
    return { x: b.x + b.w / 2, y: b.y + b.d / 2 };
  }
  return edgePoint(ramp.edge, ramp.t, plate);
}

// ── 자투리 평행주차 (주차장법 시행규칙 제3조①1: 평행주차형식 일반형 2.0×6.0m 이상) ──
// 차로 긴 변 바깥 2.0m 띠가 비어 있으면 6.0m마다 한 칸. 차로(직각 6m)는 평행주차 기준(3.3/5.0m)보다 넓어 그대로 쓴다.
export const PARALLEL_W = 2.0;
export const PARALLEL_L = 6.0;
function parallelStalls(aisles, obstacles, plate, opt = {}) {
  const PW = opt.d || PARALLEL_W;
  const PL = opt.l || PARALLEL_L;
  const out = [];
  const blocks = obstacles.slice();
  const eps = 0.02;
  for (const a of aisles) {
    const alongX = a.w >= a.d;
    const len = alongX ? a.w : a.d;
    if (len < PL - eps || Math.min(a.w, a.d) < AISLE_MIN - 0.05) continue;
    for (const side of alongX ? ["s", "n"] : ["w", "e"]) {
      const strip = side === "s" ? { x: a.x, y: a.y - PW, w: a.w, d: PW }
        : side === "n" ? { x: a.x, y: a.y + a.d, w: a.w, d: PW }
        : side === "w" ? { x: a.x - PW, y: a.y, w: PW, d: a.d }
        : { x: a.x + a.w, y: a.y, w: PW, d: a.d };
      if (strip.x < -eps || strip.y < -eps || strip.x + strip.w > plate.width + eps || strip.y + strip.d > plate.depth + eps) continue;
      const lo = alongX ? strip.x : strip.y;
      const hi = lo + len;
      const cut = blocks
        .filter((b) => overlapArea(strip, b) > 0.001 || tooClose(strip, b, plate.minClear || 0))
        .map((b) => (alongX ? [b.x - (plate.minClear || 0), b.x + b.w + (plate.minClear || 0)] : [b.y - (plate.minClear || 0), b.y + b.d + (plate.minClear || 0)]))
        .map(([p, q]) => [Math.max(lo, p), Math.min(hi, q)])
        .filter(([p, q]) => q > p)
        .sort((u, v) => u[0] - v[0]);
      let cursor = lo;
      const free = [];
      cut.forEach(([p, q]) => { if (p > cursor) free.push([cursor, p]); cursor = Math.max(cursor, q); });
      if (hi > cursor) free.push([cursor, hi]);
      free.forEach(([p, q]) => {
        const n = Math.floor((q - p + eps) / PL);
        const start = opt.center === false ? p : p + (q - p - n * PL) / 2;   // 남는 길이는 양쪽으로 나눔
        for (let i = 0; i < n; i += 1) {
          const at = round3(start + i * PL);
          const rect = alongX ? { x: at, y: strip.y, w: PL, d: PW } : { x: strip.x, y: at, w: PW, d: PL };
          if (blocks.some((b) => overlapArea(rect, b) > 0.001)) continue;
          const stall = { ...rect, aisle: { s: "n", n: "s", w: "e", e: "w" }[side], phase: opt.phase || "parallel", type: opt.type || "parallel", along: alongX ? "x" : "y" };
          if (opt.type) Object.assign(stall, { bay: `filler:${round3(strip.x)}:${round3(strip.y)}:${round3(p)}`, bayFrom: round3(p), bayTo: round3(q), bayCount: n });
          out.push(stall);
          blocks.push(stall);
        }
      });
    }
  }
  return out;
}

// ── 칸 뒤 빈 띠 없애기 ──
// 예) 램프 도착 바로 옆 [확 확]이 벽에서 1m 떨어져 있으면 벽에 붙인다. 한 차로의 같은 쪽 칸들은 함께 움직이고
// (차로를 사각형으로 유지하려고), 그 차로를 같은 만큼 칸 쪽으로 넓힌다. 넓힌 띠가 다른 칸·기둥·코어·램프와
// 겹치면 하지 않는다. 0.05m 이하 틈이나 2.6m 넘는 틈(다른 줄이 들어갈 자리)은 그대로 둔다.
const BACK = { n: "s", s: "n", e: "w", w: "e" };
function pushStallsBack(stalls, aisles, obstacles, plate) {
  const touches = (stall, aisle) => {
    const span = (a1, a2, b1, b2) => Math.min(a2, b2) - Math.max(a1, b1);
    if (stall.aisle === "s") return Math.abs(stall.y - (aisle.y + aisle.d)) < 0.06 && span(stall.x, stall.x + stall.w, aisle.x, aisle.x + aisle.w) > stall.w * 0.7;
    if (stall.aisle === "n") return Math.abs(stall.y + stall.d - aisle.y) < 0.06 && span(stall.x, stall.x + stall.w, aisle.x, aisle.x + aisle.w) > stall.w * 0.7;
    if (stall.aisle === "w") return Math.abs(stall.x - (aisle.x + aisle.w)) < 0.06 && span(stall.y, stall.y + stall.d, aisle.y, aisle.y + aisle.d) > stall.d * 0.7;
    return Math.abs(stall.x + stall.w - aisle.x) < 0.06 && span(stall.y, stall.y + stall.d, aisle.y, aisle.y + aisle.d) > stall.d * 0.7;
  };
  const shift = (r, dir, g) => ({ ...r, x: r.x + (dir === "e" ? g : dir === "w" ? -g : 0), y: r.y + (dir === "n" ? g : dir === "s" ? -g : 0) });
  // 칸 뒤쪽 빈 거리(벽 또는 다른 것까지)
  const backGap = (stall, others) => {
    const dir = BACK[stall.aisle];
    let gap = dir === "e" ? plate.width - (stall.x + stall.w) : dir === "w" ? stall.x : dir === "n" ? plate.depth - (stall.y + stall.d) : stall.y;
    others.forEach((o) => {
      if (o === stall) return;
      const overlapAcross = dir === "e" || dir === "w"
        ? Math.min(stall.y + stall.d, o.y + o.d) - Math.max(stall.y, o.y)
        : Math.min(stall.x + stall.w, o.x + o.w) - Math.max(stall.x, o.x);
      if (overlapAcross <= 0.01) return;
      const d = dir === "e" ? o.x - (stall.x + stall.w) : dir === "w" ? stall.x - (o.x + o.w) : dir === "n" ? o.y - (stall.y + stall.d) : stall.y - (o.y + o.d);
      if (d > -0.01) gap = Math.min(gap, Math.max(0, d));
    });
    return gap;
  };
  aisles.forEach((aisle, index) => {
    ["n", "s", "e", "w"].forEach((side) => {
      // side: 차로 기준으로 칸이 있는 쪽. 칸의 aisle 방향은 그 반대.
      const group = stalls.filter((stall) => BACK[stall.aisle] === side && touches(stall, aisles[index]));
      if (!group.length) return;
      const others = stalls.filter((stall) => !group.includes(stall)).concat(obstacles, aisles.filter((_, i) => i !== index));
      const g = Math.min(...group.map((stall) => backGap(stall, others)));
      if (!(g > 0.05 && g <= 2.6)) return;
      const host = aisles[index];
      const grown = side === "e" ? { ...host, w: host.w + g } : side === "w" ? { ...host, x: host.x - g, w: host.w + g }
        : side === "n" ? { ...host, d: host.d + g } : { ...host, y: host.y - g, d: host.d + g };
      const strip = side === "e" ? { x: host.x + host.w, y: host.y, w: g, d: host.d } : side === "w" ? { x: host.x - g, y: host.y, w: g, d: host.d }
        : side === "n" ? { x: host.x, y: host.y + host.d, w: host.w, d: g } : { x: host.x, y: host.y - g, w: host.w, d: g };
      const moved = group.map((stall) => shift(stall, side, g));
      const blockers = stalls.filter((stall) => !group.includes(stall)).concat(obstacles);
      if (blockers.some((b) => overlapArea(strip, b) > 0.001)) return;
      if (moved.some((m) => blockers.some((b) => overlapArea(m, b) > 0.001))) return;
      if (strip.x < -0.01 || strip.y < -0.01 || strip.x + strip.w > plate.width + 0.01 || strip.y + strip.d > plate.depth + 0.01) return;
      group.forEach((stall, i) => {
        const m = moved[i];
        stall.x = round3(m.x);
        stall.y = round3(m.y);
      });
      aisles[index] = { ...grown, x: round3(grown.x), y: round3(grown.y), w: round3(grown.w), d: round3(grown.d) };
    });
  });
}

function shrinkRect(r, dx, dy) {
  return { ...r, x: r.x + dx, y: r.y + dy, w: Math.max(0, r.w - 2 * dx), d: Math.max(0, r.d - 2 * dy) };
}


// ── 모듈 격자 ──
export function moduleSpan() {
  return round3(STALL_D + AISLE / 2);
}

function moduleLines(length, step, offset) {
  const lines = [0];
  let v = ((offset % step) + step) % step;
  for (; v < length - 0.2; v += step) if (v > 0.2) lines.push(round3(v));
  return closeGrid(lines, length);
}

// 안쪽 주차줄 앞선(기둥 반 두께 안쪽)들이 가장 많이 걸리는 오프셋으로 8.2m 간격 선을 만든다.
function moduleCrossLines(bands, plate, spec) {
  if (plate.moduleGrid === false) return null;
  const axis = spec.axis === "y" ? "x" : "y";   // 차로를 가로지르는 방향
  if (axis === "y" ? plate.spansY : plate.spansX) return null;   // 직접 넣은 간격은 그대로
  const inner = bands.filter((b) => b.phase === "inner");
  if (!inner.length) return null;
  const half = (axis === "y" ? plate.columnDepth : plate.columnWidth) / 2;
  const fronts = inner.map((b) => {
    if (b.along === "x") return b.face === "s" ? b.y + half : b.y + b.d - half;
    return b.face === "w" ? b.x + half : b.x + b.w - half;
  });
  const step = moduleSpan();
  let best = null;
  fronts.forEach((o) => {
    const hits = fronts.filter((f) => { const r = (((f - o) % step) + step) % step; return r < 0.05 || r > step - 0.05; }).length;
    if (!best || hits > best.hits) best = { o, hits };
  });
  const length = axis === "y" ? plate.depth : plate.width;
  return { axis, lines: moduleLines(length, step, best.o) };
}

// 기둥 세울 선: 줄 안에(기둥 반 두께 이상 안쪽) 모듈 격자선이 지나가면 그 선, 없으면 앞선(벽 쪽 줄은 벽).
function crossSegments(bands, plate, gridX, gridY) {
  const fallback = frontSegments(bands, plate);
  const out = [];
  bands.forEach((band, i) => {
    const alongX = band.along === "x";
    const lines = alongX ? gridY : gridX;
    const half = (alongX ? plate.columnDepth : plate.columnWidth) / 2;
    const lo = (alongX ? band.y : band.x) + half - 0.01;
    const hi = (alongX ? band.y + band.d : band.x + band.w) - half + 0.01;
    const inside = lines.filter((v) => v >= lo && v <= hi);
    // 벽에 등을 댄 줄은 기둥을 벽 쪽에(칸이 기둥 틈까지 써서 [확 일 확]이 들어감)
    const back = fallback[i];
    const onWall = !back.front;
    if (onWall) { out.push(back); return; }   // 외벽에 붙임 모드의 벽 쪽 줄
    // 줄 안에 격자선이 없으면 기둥을 두지 않는다(앞선에 따로 세우면 격자에서 벗어나 기둥선이 어긋남).
    if (!inside.length) return;
    inside.forEach((v) => out.push(alongX
      ? { axis: "h", y: v, x0: band.x, x1: band.x + band.w, outward: 0, front: true }
      : { axis: "v", x: v, y0: band.y, y1: band.y + band.d, outward: 0, front: true }));
  });
  return out;
}

// 격자 맞춤 코어를 주어진 격자선에 맞춘다: 가장 가까운 칸에서 시작해 칸 수(nx, ny)만큼 — 크기 = 격자선 사이 거리.
function snapToLines(core, lines, plate) {
  if (!core || core.grid === false || !plate.spacing) return core;
  // 순환 차로(벽에서 칸 깊이 + 차로) 안쪽 칸을 우선 — 차로를 물면 차로가 코어를 돌아 ㄷ자로 꺾임
  const ring = STALL_D + AISLE;
  const fit = (ls, start, cells, size, length) => {
    let best = null;
    for (let i = 0; i + cells < ls.length; i += 1) {
      const span = ls[i + cells] - ls[i];
      if (span < size * 0.75) continue;   // 끝 자투리 칸은 제외
      const crosses = ls[i] < ring - 0.3 || ls[i + cells] > length - ring + 0.3;
      const score = Math.abs(ls[i] - start) + (crosses ? 1000 : 0);
      if (!best || score < best.score) best = { pos: ls[i], size: span, score };
    }
    return best;
  };
  const step = plate.spacing;
  const nx = core.nx || Math.max(1, Math.round(core.w / step));
  const ny = core.ny || Math.max(1, Math.round(core.d / step));
  const sx = fit(lines.gx, core.x, nx, nx * step, plate.width);
  const sy = fit(lines.gy, core.y, ny, ny * step, plate.depth);
  if (!sx || !sy) return core;
  return { ...core, x: round3(sx.pos), w: round3(sx.size), y: round3(sy.pos), d: round3(sy.size), nx, ny, grid: true };
}


/**
 * (2026-11-29) 격자 정렬: 칸 줄(주 방향)의 끝선에 선 기둥들이 만드는 격자선(EX/EY)에 맞춰,
 * 반대 방향 칸 줄(벽 줄 등)의 기둥을 같은 선 위로 옮기고 칸을 그 사이에 다시 깐다.
 * 선 사이가 10.4m를 넘으면 중간 선을 더한다. 칸 종류(장애인·확장 등)는 남기고 일반 칸부터 줄인다.
 */
function alignColumnGrid(stallsIn, columnsIn, plate, fixedObs) {
  const cw = plate.columnWidth || 0.5; const cd = plate.columnDepth || cw;
  const clr = Math.max(0.05, plate.minClear || 0.05);
  const isV = (s) => s.w < 3.6 && s.d >= 4.8;   // 폭이 x(2.5~3.5), 깊이가 y → 줄이 x 방향
  const isH = (s) => s.d < 3.6 && s.w >= 4.8;
  const V = stallsIn.filter(isV); const H = stallsIn.filter(isH);
  const mainH = H.length >= V.length;
  // 좌표를 바꿔 "주 방향이 H"인 경우로 통일: swap이면 x↔y
  const sw = (r) => ({ ...r, x: r.y, y: r.x, w: r.d, d: r.w });
  const T = !mainH;
  const tr = (r) => (T ? sw(r) : r);
  const stalls = stallsIn.map(tr); const columns = columnsIn.map(tr); const obs = fixedObs.map(tr);
  const Wd = T ? plate.depth : plate.width;
  const minor = stalls.filter((s) => s.w < 3.6 && s.d >= 4.8);   // 바뀐 좌표에서 '줄이 x 방향'인 칸 = 반대 방향 줄
  const main = stalls.filter((s) => s.d < 3.6 && s.w >= 4.8);
  if (!minor.length || !main.length) return null;
  const cx = (c) => c.x + c.w / 2; const cy = (c) => c.y + c.d / 2;
  // 1) 주 방향 칸 줄 끝선(x)에 붙은 기둥 → 세로 격자선 EX
  const ex = [];
  columns.forEach((c) => {
    const x = cx(c);
    const touch = main.some((s) => (Math.abs(x - s.x) < cw + 0.35 || Math.abs(x - (s.x + s.w)) < cw + 0.35) && cy(c) > s.y - 1.5 && cy(c) < s.y + s.d + 1.5);
    if (touch) ex.push(x);
  });
  if (ex.length < 2) return null;
  const cluster = (vals) => {
    const v = vals.slice().sort((a, b) => a - b); const out = [];
    v.forEach((x) => { const last = out[out.length - 1]; if (last && x - last.max < 0.6) { last.sum += x; last.n += 1; last.max = x; } else out.push({ sum: x, n: 1, max: x }); });
    return out.map((o) => round3(o.sum / o.n));
  };
  let lines = cluster(ex);
  // 2) 선 사이·끝이 넓으면 중간 선(8.6m 넘는 칸)
  // 보 길이 10.4m까지는 그대로(칸 3대+여유), 넘으면 중간 선
  const MAXG = 10.4; const step = Math.max(7.6, Math.min(8.6, plate.spacing || 8.1));
  const filled = [];
  for (let i = 0; i < lines.length; i += 1) {
    filled.push(lines[i]);
    if (i + 1 < lines.length) {
      const g = lines[i + 1] - lines[i];
      if (g > MAXG) { const k = Math.ceil(g / MAXG); for (let j = 1; j < k; j += 1) filled.push(round3(lines[i] + (g * j) / k)); }
    }
  }
  for (let x = filled[0] - step; x > 2.5; x -= step) filled.unshift(round3(x));
  for (let x = filled[filled.length - 1] + step; x < Wd - 2.5; x += step) filled.push(round3(x));
  lines = filled.sort((a, b) => a - b);
  // 3) 반대 방향 칸 줄 → 줄 단위(같은 y·깊이, 틈 1.6m 이하)
  const rows = new Map();
  minor.forEach((s) => { const k = `${round1(s.y)}:${round1(s.d)}`; if (!rows.has(k)) rows.set(k, []); rows.get(k).push(s); });
  const runs = [];
  rows.forEach((list) => {
    list.sort((a, b) => a.x - b.x);
    let cur = [list[0]];
    for (let i = 1; i < list.length; i += 1) {
      const prev = cur[cur.length - 1];
      if (list[i].x - (prev.x + prev.w) > 1.6) { runs.push(cur); cur = [list[i]]; } else cur.push(list[i]);
    }
    runs.push(cur);
  });
  const removeCols = new Set();
  const newCols = [];
  const keepStalls = new Set(stalls.filter((s) => !minor.includes(s)));
  const outStalls = [];
  const tooNear = (r, list) => list.some((b) => b && rectGap(r, b) < clr - 1e-6 && overlapArea(r, b) >= 0);
  runs.forEach((run) => {
    const y0 = Math.min(...run.map((s) => s.y)); const y1 = Math.max(...run.map((s) => s.y + s.d));
    const a = run[0].x; const b = run[run.length - 1].x + run[run.length - 1].w;
    // 이 줄에 딸린 기둥(줄 앞·뒷선 근처, 줄 범위 안팎 1m)
    const mine = columns.filter((c) => cx(c) > a - 1.2 && cx(c) < b + 1.2 && cy(c) > y0 - 1.0 && cy(c) < y1 + 1.0);
    if (!mine.length) { run.forEach((s) => outStalls.push(s)); return; }
    const colY = cluster(mine.map(cy)).sort((p, q) => mine.filter((c) => Math.abs(cy(c) - q) < 0.3).length - mine.filter((c) => Math.abs(cy(c) - p) < 0.3).length)[0];
    // 줄 범위: 양끝 원래 기둥 바깥선까지 쓸 수 있음
    const leftCol = mine.filter((c) => cx(c) < a + 0.1).sort((p, q) => cx(q) - cx(p))[0];
    const rightCol = mine.filter((c) => cx(c) > b - 0.1).sort((p, q) => cx(p) - cx(q))[0];
    const A = leftCol ? leftCol.x : a; const B = rightCol ? rightCol.x + rightCol.w : b;
    const inLines = lines.filter((x) => x - cw / 2 >= A - 0.01 && x + cw / 2 <= B + 0.01);
    // 줄 양끝에 선이 없으면 원래 끝 기둥 자리 대신 가장 가까운 선 사용(범위 밖이면 끝은 벽·차로)
    const cols = inLines.map((x) => ({ x: round3(x - cw / 2), y: round3(colY - cd / 2), w: cw, d: cd, phase: "column" }))
      .filter((c) => !obs.some((o) => overlapArea(c, o) > 0.001));
    // 칸 깔 구간
    const bounds = [A].concat(...cols.map((c) => [c.x, c.x + c.w]), [B]).sort((p, q) => p - q);
    const segs = [];
    for (let i = 0; i + 1 < bounds.length; i += 2) {
      const s0 = bounds[i] + (i === 0 && !leftCol ? 0 : clr); const s1 = bounds[i + 1] - (i + 2 === bounds.length && !rightCol ? 0 : clr);
      if (s1 - s0 > 2.3) segs.push([s0, s1]);
    }
    // 칸 목록: 특수 칸 먼저 남기고 일반 칸부터 줄임
    const order = run.slice();
    const pack = (list) => {
      const placed = []; let si = 0; let pos = segs.length ? segs[0][0] : 0;
      for (const st of list) {
        while (si < segs.length && pos + st.w > segs[si][1] + 1e-6) { si += 1; if (si < segs.length) pos = segs[si][0]; }
        if (si >= segs.length) return null;
        placed.push({ ...st, x: round3(pos) }); pos += st.w;
      }
      return placed;
    };
    let list = order; let placed = pack(list);
    while (!placed && list.length) {
      const gi = list.map((s, i) => [s, i]).reverse().find(([s]) => !s.type || s.type === "general");
      list = gi ? list.filter((_, i) => i !== gi[1]) : list.slice(0, -1);
      placed = pack(list);
    }
    if (!placed) placed = [];
    // 구간 안에서 가운데로(기둥 양쪽 여유 고르게)
    const bySeg = segs.map(() => []);
    placed.forEach((st) => { const i = segs.findIndex(([s0, s1]) => st.x >= s0 - 1e-6 && st.x + st.w <= s1 + 1e-6); if (i >= 0) bySeg[i].push(st); });
    bySeg.forEach((g, i) => {
      if (!g.length) return;
      const used = g.reduce((t, st) => t + st.w, 0); const free = segs[i][1] - segs[i][0] - used;
      const atWall = (i === 0 && !leftCol) || (i === segs.length - 1 && !rightCol);
      const shift = atWall ? 0 : free / 2;
      let pos = segs[i][0] + shift;
      g.forEach((st) => { st.x = round3(pos); pos += st.w; });
    });
    mine.forEach((c) => removeCols.add(c));
    cols.forEach((c) => newCols.push(c));
    placed.forEach((st) => outStalls.push(st));
  });
  // 다른 칸·장애물과 겹치는 새 기둥 제거
  const others = [...keepStalls];
  const allStalls = others.concat(outStalls);
  // 줄에 안 딸린 나머지 기둥도 가까운 격자선(3m 이내)으로 옮김 — 칸·차로와 안 겹칠 때만
  const kept = columns.filter((c) => !removeCols.has(c)).map((c) => {
    const x = cx(c);
    if (lines.some((L) => Math.abs(L - x) < 0.3)) return c;
    const near = lines.filter((L) => Math.abs(L - x) <= 3).sort((p, q) => Math.abs(p - x) - Math.abs(q - x));
    for (const L of near) {
      const m = { ...c, x: round3(L - c.w / 2) };
      if (allStalls.some((st) => rectGap(m, st) < clr - 1e-6 || overlapArea(m, st) > 0.001)) continue;
      if (obs.some((o) => overlapArea(m, o) > 0.001)) continue;
      return m;
    }
    return c;
  });
  const colsFinal = kept.concat(newCols.filter((c) => !others.some((s) => overlapArea(c, s) > 0.001)));
  const un = (r) => (T ? sw(r) : r);
  const gx = lines.map(round3);
  const gyRaw = cluster(colsFinal.map(cy));
  return {
    stalls: allStalls.map(un),
    columns: colsFinal.map(un),
    gridX: T ? gyRaw : [0.5].concat(gx, [plate.width - 0.5]),
    gridY: T ? [0.5].concat(gx, [plate.depth - 0.5]) : gyRaw,
  };
}


/**
 * (2026-11-29) 막힌 빈 땅 채우기.
 * 빈 땅(칸·차로·장애물 어디에도 안 쓰인 40㎡ 이상 덩어리)마다, 가까운 차로에서 그 땅을 가로지르는 6m 막다른 차로 후보를
 * 0.5m 간격으로 돌려 보고(가로·세로, 위·아래로 잇기), 차로 양옆에 직각 칸을 깐다. 길목 칸을 뺀 것보다 2대 이상 늘면 채택.
 */
function fillPockets(stallsIn, aislesIn, columns, obs, plate) {
  const W = plate.width; const D = plate.depth;
  const A = AISLE; const SD = STALL_D; const SW = STALL_W;
  const clr = plate.minClear || 0.05;
  let stalls = stallsIn.slice(); let aisles = aislesIn.slice();
  let added = 0;
  const g = 0.5; const nx = Math.ceil(W / g); const ny = Math.ceil(D / g);
  const hitAny = (r, list, eps = 0.01) => list.some((b) => b && overlapArea(r, b) > eps);
  const inside = (r) => r.x >= -1e-6 && r.y >= -1e-6 && r.x + r.w <= W + 1e-6 && r.y + r.d <= D + 1e-6;
  const colNear = (r) => columns.some((c) => overlapArea(r, c) > 0 || rectGap(r, c) < clr - 1e-6);
  for (let iter = 0; iter < 4; iter += 1) {
    const occ = new Uint8Array(nx * ny);
    const mark = (r) => {
      if (!r || !(r.w > 0) || !(r.d > 0)) return;
      const x0 = Math.max(0, Math.floor(r.x / g)); const y0 = Math.max(0, Math.floor(r.y / g));
      const x1 = Math.min(nx, Math.ceil((r.x + r.w) / g)); const y1 = Math.min(ny, Math.ceil((r.y + r.d) / g));
      for (let a = x0; a < x1; a += 1) for (let b = y0; b < y1; b += 1) occ[a * ny + b] = 1;
    };
    stalls.forEach(mark); aisles.forEach(mark); obs.forEach(mark); columns.forEach(mark);
    const seen = new Uint8Array(nx * ny);
    const comps = [];
    for (let i0 = 0; i0 < nx * ny; i0 += 1) {
      if (occ[i0] || seen[i0]) continue;
      seen[i0] = 1; const st = [i0]; let n = 0; let ax0 = 1e9; let ay0 = 1e9; let ax1 = -1; let ay1 = -1;
      while (st.length) {
        const i = st.pop(); n += 1;
        const a = Math.floor(i / ny); const b = i % ny;
        ax0 = Math.min(ax0, a); ax1 = Math.max(ax1, a); ay0 = Math.min(ay0, b); ay1 = Math.max(ay1, b);
        [a > 0 ? i - ny : -1, a < nx - 1 ? i + ny : -1, b > 0 ? i - 1 : -1, b < ny - 1 ? i + 1 : -1]
          .forEach((j) => { if (j >= 0 && !occ[j] && !seen[j]) { seen[j] = 1; st.push(j); } });
      }
      if (n * g * g >= 40) comps.push({ area: n * g * g, x0: ax0 * g, y0: ay0 * g, x1: (ax1 + 1) * g, y1: (ay1 + 1) * g });
    }
    if (!comps.length) break;
    comps.sort((p, q) => q.area - p.area);
    let best = null;
    comps.slice(0, 4).forEach((pk) => {
      ["v", "h"].forEach((o) => {
        const lo = o === "v" ? pk.x0 - A + 0.5 : pk.y0 - A + 0.5;
        const hi = o === "v" ? pk.x1 - 0.5 : pk.y1 - 0.5;
        for (let p0 = lo; p0 <= hi + 1e-6; p0 += 0.5) {
          // 차로 띠(가로 폭 A)와 겹치는 기존 차로 중 띠 폭을 다 덮는 것 → 잇는 쪽
          const across = (a) => (o === "v" ? a.x <= p0 + 0.01 && a.x + a.w >= p0 + A - 0.01 : a.y <= p0 + 0.01 && a.y + a.d >= p0 + A - 0.01);
          const pMin = o === "v" ? pk.y0 : pk.x0; const pMax = o === "v" ? pk.y1 : pk.x1;
          const cands = [];
          aisles.forEach((a) => {
            if (!across(a)) return;
            const a0 = o === "v" ? a.y : a.x; const a1 = o === "v" ? a.y + a.d : a.x + a.w;
            if (a1 <= pMin + 0.01) cands.push([a1 - 0.5, pMax]);       // 아래(왼쪽) 차로에서 빈 땅 끝까지
            else if (a0 >= pMax - 0.01) cands.push([pMin, a0 + 0.5]);  // 위(오른쪽) 차로에서
          });
          cands.forEach(([q0, q1]) => {
            if (q1 - q0 < 4) return;
            if (q1 - q0 > 40) return;
            const lane = o === "v" ? { x: p0, y: q0, w: A, d: q1 - q0 } : { x: q0, y: p0, w: q1 - q0, d: A };
            if (!inside(lane) || hitAny(lane, obs) || colNear(lane)) return;
            const removed = stalls.filter((st) => overlapArea(st, lane) > 0.05);
            if (removed.length > 6) return;
            const keep = stalls.filter((st) => !removed.includes(st));
            const aislesN = aisles.concat([lane]);
            const fresh = [];
            const sides = o === "v"
              ? [{ fx: (t) => ({ x: lane.x - SD, y: t, w: SD, d: SW, aisle: "e", along: "y" }) }, { fx: (t) => ({ x: lane.x + A, y: t, w: SD, d: SW, aisle: "w", along: "y" }) }]
              : [{ fx: (t) => ({ x: t, y: lane.y - SD, w: SW, d: SD, aisle: "n", along: "x" }) }, { fx: (t) => ({ x: t, y: lane.y + A, w: SW, d: SD, aisle: "s", along: "x" }) }];
            sides.forEach((sd) => {
              let t = q0;
              while (t + SW <= q1 + 1e-6) {
                const r = sd.fx(t);
                const ok = inside(r) && !hitAny(r, keep, 0.01) && !hitAny(r, fresh, 0.01) && !hitAny(r, aislesN, 0.01) && !hitAny(r, obs) && !colNear(r);
                if (ok) { fresh.push({ ...r, phase: "pocket", type: "general" }); t += SW; } else t += 0.25;
              }
            });
            const gain = fresh.length - removed.length;
            if (gain >= 2 && (!best || gain > best.gain)) best = { gain, lane, removed, fresh };
          });
        }
      });
    });
    if (!best) break;
    stalls = stalls.filter((st) => !best.removed.includes(st)).concat(best.fresh);
    aisles = aisles.concat([{ ...best.lane, role: "interior", phase: "pocket", portals: [] }]);
    added += best.gain;
  }
  return { stalls, aisles, added };
}


/**
 * (2026-11-30) 기둥 없는 칸 줄 보강.
 * 칸 줄(같은 깊이·같은 줄선, 틈 1.6m 이하로 이어진 칸)마다 붙은 기둥 사이(또는 줄 끝까지)가 10.4m를 넘으면
 * 전체 기둥 중심선(격자선)에 맞춰 기둥 틈을 내고 칸을 다시 깐다. 기둥은 칸 뒷선(차로 반대쪽, 등 맞댄 두 줄이 함께 씀)에 둔다.
 */
function supportStallRuns(stallsIn, columnsIn, plate, obsIn, aislesIn) {
  const cw = plate.columnWidth || 0.5; const cd = plate.columnDepth || cw;
  const clr = Math.max(0.05, plate.minClear || 0.05);
  const MAXG = 10.4; const STEP = Math.max(7.6, Math.min(8.6, plate.spacing || 8.1));
  let stalls = stallsIn.slice(); let columns = columnsIn.slice();
  let changed = false;
  const sw = (r) => (r ? { ...r, x: r.y, y: r.x, w: r.d, d: r.w } : r);
  const cluster = (vals) => {
    const v = vals.slice().sort((a, b) => a - b); const out = [];
    v.forEach((x) => { const last = out[out.length - 1]; if (last && x - last.max < 0.6) { last.sum += x; last.n += 1; last.max = x; } else out.push({ sum: x, n: 1, max: x }); });
    return out.map((o) => round3(o.sum / o.n));
  };
  [false, true].forEach((T) => {
    const tr = (r) => (T ? sw(r) : r);
    const St = stalls.map(tr); const Ct = columns.map(tr); const Ob = obsIn.map(tr); const At = aislesIn.map(tr);
    const isRow = (s) => s.w < 3.6 && s.d >= 4.8 && !s.parallel && s.type !== "parallel";   // 줄이 x 방향인 직각 칸
    const rowsMap = new Map();
    St.forEach((s, i) => { if (!isRow(s)) return; const k = `${round1(s.y)}:${round1(s.d)}`; if (!rowsMap.has(k)) rowsMap.set(k, []); rowsMap.get(k).push(i); });
    const lines = cluster(Ct.filter((c) => !c.filler).map((c) => c.x + c.w / 2));
    const runs = [];
    rowsMap.forEach((idx) => {
      idx.sort((p, q) => St[p].x - St[q].x);
      let cur = [idx[0]];
      for (let k = 1; k < idx.length; k += 1) {
        const prev = St[cur[cur.length - 1]];
        if (St[idx[k]].x - (prev.x + prev.w) > 1.6) { runs.push(cur); cur = [idx[k]]; } else cur.push(idx[k]);
      }
      runs.push(cur);
    });
    const removeIdx = new Set(); const addStalls = []; const addCols = [];
    runs.forEach((run) => {
      const list = run.map((i) => St[i]);
      const a = list[0].x; const b = list[list.length - 1].x + list[list.length - 1].w;
      if (b - a <= MAXG) return;
      const y0 = Math.min(...list.map((s) => s.y)); const y1 = Math.max(...list.map((s) => s.y + s.d));
      const mine = Ct.filter((c) => { const x = c.x + c.w / 2; const y = c.y + c.d / 2; return x > a - 0.8 && x < b + 0.8 && y > y0 - 0.8 && y < y1 + 0.8; })
        .map((c) => c.x + c.w / 2).sort((p, q) => p - q);
      const pts = [a].concat(mine, [b]);
      let worst = 0;
      for (let k = 1; k < pts.length; k += 1) worst = Math.max(worst, pts[k] - pts[k - 1]);
      if (worst <= MAXG) return;
      // 뒷선: 차로가 안 닿는 쪽
      const touchA = (yy) => At.some((al) => al.x < b && al.x + al.w > a && yy > al.y - 0.4 && yy < al.y + al.d + 0.4);
      const backY = touchA(y0 - 0.2) && !touchA(y1 + 0.2) ? y1 : y0;
      // 줄 안 선: 기존 격자선 + 긴 구간 메움
      let L = lines.filter((x) => x - cw / 2 > a + 0.3 && x + cw / 2 < b - 0.3);
      const seq = [a].concat(L, [b]);
      const fill = [];
      for (let k = 1; k < seq.length; k += 1) {
        const g = seq[k] - seq[k - 1];
        if (g > MAXG) { const n = Math.ceil(g / STEP); for (let j = 1; j < n; j += 1) fill.push(round3(seq[k - 1] + (g * j) / n)); }
      }
      L = L.concat(fill).sort((p, q) => p - q);
      fill.forEach((x) => { if (!lines.some((l) => Math.abs(l - x) < 0.3)) lines.push(x); });
      // 기둥 자리: 뒷선 가운데(등 맞댄 두 줄이 함께 씀) → 차로 등과 겹치면 줄 안쪽으로 붙여서
      const blocked = (c) => Ob.some((o) => overlapArea(c, o) > 0.001 || rectGap(c, o) < clr - 1e-6);
      const colAt = (x) => {
        const c0 = { x: round3(x - cw / 2), y: round3(backY - cd / 2), w: cw, d: cd, phase: "column" };
        if (!blocked(c0)) return c0;
        const c1 = { ...c0, y: round3(backY === y0 ? y0 + clr : y1 - cd - clr) };
        return blocked(c1) ? null : c1;
      };
      const cols = L.map(colAt).filter(Boolean);
      if (!cols.length) return;
      const bounds = [a].concat(...cols.map((c) => [c.x - clr, c.x + c.w + clr]), [b]).sort((p, q) => p - q);
      const segs = [];
      for (let k = 0; k + 1 < bounds.length; k += 2) if (bounds[k + 1] - bounds[k] > 2.3) segs.push([bounds[k], bounds[k + 1]]);
      const pack = (arr) => {
        const placed = []; let si = 0; let pos = segs.length ? segs[0][0] : 0;
        for (const st of arr) {
          while (si < segs.length && pos + st.w > segs[si][1] + 1e-6) { si += 1; if (si < segs.length) pos = segs[si][0]; }
          if (si >= segs.length) return null;
          placed.push({ ...st, x: round3(pos) }); pos += st.w;
        }
        return placed;
      };
      let arr = list.slice(); let placed = pack(arr);
      while (!placed && arr.length) {
        const gi = arr.map((st, k) => [st, k]).reverse().find(([st]) => !st.type || st.type === "general");
        arr = gi ? arr.filter((_, k) => k !== gi[1]) : arr.slice(0, -1);
        placed = pack(arr);
      }
      if (!placed) return;
      run.forEach((i) => removeIdx.add(i));
      placed.forEach((st) => addStalls.push(st));
      cols.forEach((c) => { if (!addCols.some((q) => Math.abs(q.x - c.x) < 0.3 && Math.abs(q.y - c.y) < 0.3) && !Ct.some((q) => Math.abs(q.x - c.x) < 0.3 && Math.abs(q.y - c.y) < 0.3)) addCols.push(c); });
    });
    const keep = St.filter((_, i) => !removeIdx.has(i));
    // 새 기둥이 다른(안 바뀐) 칸과 겹치면 그 기둥은 뺌
    const colsOk = addCols.filter((c) => !keep.some((st) => overlapArea(c, st) > 0.001));
    const St2 = keep.concat(addStalls); let Ct2 = Ct.concat(colsOk);
    // 앞선 쌍기둥: 벽 쪽(뒷선)에만 기둥이 있고 차로 건너 12.5m 안에 받칠 기둥이 없으면, 같은 기둥 틈의 앞선(차로 쪽)에도 기둥
    const twins = [];
    runs.forEach((run) => {
      const list = run.map((i) => St[i]);
      const a = list[0].x; const b = list[list.length - 1].x + list[list.length - 1].w;
      const y0 = Math.min(...list.map((st) => st.y)); const y1 = Math.max(...list.map((st) => st.y + st.d));
      const touchA = (yy) => At.some((al) => al.x < b && al.x + al.w > a && yy > al.y - 0.4 && yy < al.y + al.d + 0.4);
      const frontLow = touchA(y0 - 0.2); const frontHigh = touchA(y1 + 0.2);
      if (frontLow === frontHigh) return;   // 양쪽 다 차로(섬 한 줄)거나 둘 다 아니면 생략
      const backY = frontLow ? y1 : y0; const dir = frontLow ? -1 : 1;   // 앞(차로) 방향
      Ct2.forEach((c) => {
        const cx = c.x + c.w / 2; const cy = c.y + c.d / 2;
        if (cx < a - 0.8 || cx > b + 0.8 || Math.abs(cy - backY) > 1.0) return;
        // 차로 건너 받칠 기둥
        const across = Ct2.some((q) => q !== c && Math.abs(q.x + q.w / 2 - cx) < 1.5
          && (q.y + q.d / 2 - cy) * dir > (y1 - y0) - 0.3 && Math.abs(q.y + q.d / 2 - cy) < 12.5);
        if (across) return;
        const t = { x: c.x, y: round3(frontLow ? y0 + clr : y1 - cd - clr), w: c.w, d: cd, phase: "column" };
        if (St2.some((st) => overlapArea(t, st) > 0.001 || rectGap(t, st) < clr - 1e-6)) return;
        if (Ob.some((o) => overlapArea(t, o) > 0.001 || rectGap(t, o) < clr - 1e-6)) return;
        if (Ct2.concat(twins).some((q) => overlapArea(t, q) > 0.001)) return;
        twins.push(t);
      });
    });
    if (!removeIdx.size && !twins.length) return;
    Ct2 = Ct2.concat(twins);
    const back = (r) => (T ? sw(r) : r);
    stalls = St2.map(back);
    columns = Ct2.map(back);
    changed = true;
  });
  return changed ? { stalls, columns } : null;
}

// ───────────────────────────────────────────────────────────────────────────
// (2026-11-30) 격자 우선 엔진
// 실제 설계 순서: ① 기둥 격자(칸 줄 방향은 한 간격, 깊이 방향은 칸·차로 모듈 선) → ② 차로(순환·가로지르는 차로는
// 기둥 칸 안) → ③ 칸(기둥 칸마다) → ④ 램프·코어 자리 빼고 접근 차로 → ⑤ 검사.
// 기둥은 처음부터 격자선 교점(칸 줄 앞선)에만 서므로 보강·이동 같은 후처리가 필요 없다.
// ───────────────────────────────────────────────────────────────────────────

/** 축 x 기준(칸 줄이 x 방향) 순수 기하: 칸·차로·기둥과 격자선. */
// (2026-11-30) 방향 섞기: 한쪽 끝(zoneSide)에 직각 방향 줄 구역(B)을 붙임 — 한 방향만 깔면 남는 깊이를 B 구역이 씀
// A 구역(가로 줄)은 경계 쪽에 가로지르는 차로+끝 세로 줄, B 구역(세로 줄)은 경계 쪽 벽 줄 → 두 줄이 등을 맞댐
// (2026-11-30) 깊이 방향 남는 띠(벽 쪽)에 직각 빗살 구역: 바깥 차로에서 벽 쪽으로 막다른 짧은 차로를 내고 양옆에 칸
// — 한 방향으로만 쌓으면 남는 9~14m 띠가 통째로 비던 문제
function gridFirstStrip(W, D, P, opt) {
  const { g, SD, A, SW } = P;
  const top = opt.strip === "n";
  const base = gridFirstGeometry(W, D, P, { ...opt, walls: top ? "s" : "n", wallSplit: top ? 0 : 1 });
  if (!base) return null;
  const hA = base.aisles.filter((x) => !(x.role === "ring" && (x.side === "w" || x.side === "e"))).sort((p, q) => p.y - q.y);
  if (!hA.length) return null;
  const edgeA = top ? hA[hA.length - 1] : hA[0];
  const y0 = top ? edgeA.y + edgeA.d : g; const y1 = top ? D - g : edgeA.y;
  const h = y1 - y0;
  if (h < 2 * SW + 0.5) return null;
  // 띠 안: 실좌표 세로 차로(띠 높이만큼, 바깥 차로에 붙음) + 양옆 세로 칸 줄 — 띠 틀(x'=실 y, y'=실 x)로 만들어 돌림
  const PB = { ...P, cw: P.cd, cd: P.cw };
  const b = gridFirstGeometry(h + 2 * g, W, PB, { k: opt.stripK, walls: "both", wallSplit: opt.stripSplit == null ? 0.5 : opt.stripSplit, xShift: 0.5, ends: "none", lanes: false });
  if (!b) return null;
  const faceB = { n: "e", s: "w", e: "n", w: "s" };
  const offYs = y0 - g;
  const toReal = (r) => ({ ...r, x: round3(r.y), y: round3(r.x + offYs), w: r.d, d: r.w, ...(r.aisle ? { aisle: faceB[r.aisle] } : {}), ...(r.side ? { side: faceB[r.side] } : {}), ...(r.along ? { along: r.along === "x" ? "y" : "x" } : {}) });
  const inPlate = (r) => r.x >= g - 1e-6 && r.y >= y0 - 1e-6 && r.x + r.w <= W - g + 1e-6 && r.y + r.d <= y1 + 1e-6;
  const sA = b.aisles.map(toReal).filter(inPlate).map((r) => (top ? { ...r, y: round3(r.y - 0.6), d: round3(r.d + 0.6) } : { ...r, d: round3(r.d + 0.6) }));
  sA.forEach((r) => { r.role = "interior"; r.phase = "inner"; delete r.side; r.link = true; });
  return {
    stalls: base.stalls.concat(b.stalls.map(toReal).filter(inPlate)),
    aisles: base.aisles.concat(sA),
    columns: base.columns.concat(b.columns.map(toReal).filter(inPlate)),
    xLines: [...new Set(base.xLines.concat(b.yLines))].sort((p, q) => p - q),
    yLines: [...new Set(base.yLines.concat(b.xLines.map((v) => round3(v + offYs))))].sort((p, q) => p - q),
  };
}
// ── (2026-11-30) 기둥·코어 고정 배치 ─────────────────────────────
// 기둥(격자선 교차점)과 코어는 사용자가 정한 그대로. 엔진은 ① 어느 기둥 틈에 차로를 둘지 ② 칸 채우기 ③ 순환만 정한다.
// 틀 좌표(x = 줄 방향, y = 쌓는 방향). opt.fx/fy: 기둥 중심선, opt.aisles: [{j, a}] (y 틈 번호, 틈 안 위치 0~1),
// opt.cw0/cw1: 양 끝 가로지르는 차로가 들어갈 x 틈 번호, opt.coresF: 틀 좌표 코어
function fixedGridGeometry(W, D, P, opt) {
  const { g, SW, SD, A, cw, cd, clr } = P;
  const fx = opt.fx; const fy = opt.fy;
  const out = { stalls: [], aisles: [], columns: [], xLines: fx.slice(), yLines: fy.slice() };
  const coresF = opt.coresF || [];
  // 기둥: 교차점마다(코어 안은 코어 벽이 받음)
  const removed = new Set(opt.removed || []);
  fx.forEach((x) => fy.forEach((y) => {
    const c = { x: round3(x - cw / 2), y: round3(y - cd / 2), w: cw, d: cd, phase: "column" };
    if (c.x < -1e-6 || c.y < -1e-6 || c.x + c.w > W + 1e-6 || c.y + c.d > D + 1e-6) return;
    // 외벽 줄 위 기둥은 외벽이 받음(코어 단계 미리보기와 같게) · 사용자가 뺀 교점
    if (x <= g + 0.2 || y <= g + 0.2 || x >= W - g - 0.2 || y >= D - g - 0.2) return;
    if (removed.has(`${Math.round(x * 100) / 100},${Math.round(y * 100) / 100}`)) return;
    if (coresF.some((k) => overlapArea(c, k) > 1e-4)) return;
    out.columns.push(c);
  }));
  const cols = out.columns;
  // 틈 안 차로 자리: 기둥 면 + 이격 사이에서 a(0~1)로 위치
  const slot = (lines, j, a) => {
    const lo = lines[j] + (j === 0 && lines[j] <= g + 1e-6 ? 0 : cd / 2 + clr);
    const hi = lines[j + 1] - (j + 1 === lines.length - 1 && lines[j + 1] >= D - g - 1e-6 ? 0 : cd / 2 + clr);
    if (hi - lo < A - 1e-6) return null;
    return round3(lo + (hi - lo - A) * a);
  };
  const slotX = (j, a) => {
    const lo = fx[j] + (j === 0 && fx[j] <= g + 1e-6 ? 0 : cw / 2 + clr);
    const hi = fx[j + 1] - (j + 1 === fx.length - 1 && fx[j + 1] >= W - g - 1e-6 ? 0 : cw / 2 + clr);
    if (hi - lo < A - 1e-6) return null;
    return round3(lo + (hi - lo - A) * a);
  };
  let ys = opt.aisles.map((q) => slot(fy, q.j, q.a));
  if (ys.some((v) => v == null)) return null;
  if (opt.autoAlign) {
    // 틈 안 위치를 자동으로: 벽 줄(칸 깊이)이 들어가게 바깥 차로를 안쪽으로, 맞댄 두 줄(2×칸 깊이)이 들어가게 차로끼리 벌림
    const rng = opt.aisles.map((q) => [slot(fy, q.j, 0), slot(fy, q.j, 1)]);
    ys = rng.map(([lo, hi]) => (lo + hi) / 2);
    // 아래에서부터 채우기: 벽 줄 → 맞댄 두 줄(안 되면 한 줄) — 위에서부터도 해 보고 칸 줄이 더 많은 쪽
    const n = ys.length;
    const rowsOf = (arr) => {
      let c = 0;
      if (arr[0] - g >= SD - 1e-6) c += 1;
      if ((D - g) - (arr[n - 1] + A) >= SD - 1e-6) c += 1;
      for (let i = 0; i + 1 < n; i += 1) { const gp = arr[i + 1] - arr[i] - A; c += gp >= 2 * SD - 1e-6 ? 2 : gp >= SD - 1e-6 ? 1 : 0; }
      return c;
    };
    const up = [];
    for (let i = 0; i < n; i += 1) {
      const [lo, hi] = rng[i];
      let want = i === 0 ? g + SD : up[i - 1] + A + 2 * SD;
      if (want > hi + 1e-6 && i > 0) want = up[i - 1] + A + SD;
      up.push(Math.min(hi, Math.max(lo, want)));
    }
    const dn = new Array(n);
    for (let i = n - 1; i >= 0; i -= 1) {
      const [lo, hi] = rng[i];
      let want = i === n - 1 ? D - g - SD - A : dn[i + 1] - 2 * SD - A;
      if (want < lo - 1e-6 && i < n - 1) want = dn[i + 1] - SD - A;
      dn[i] = Math.min(hi, Math.max(lo, want));
    }
    const cands2 = [ys, up, dn].filter((arr) => arr.every((v, i) => i === 0 || v - arr[i - 1] - A >= SD - 1e-6 || v - arr[i - 1] - A >= -1e-6));
    cands2.sort((p2, q2) => rowsOf(q2) - rowsOf(p2));
    ys = cands2[0] || ys;
    ys = ys.map(round3);
  }
  // (2026-12-02) 틈 가운데(a = 0.5)인데 벽 줄 자리가 칸 깊이(5m)보다 모자라면, 5m 남게 틈 안에서 안쪽으로 당김
  //  (틈 끝에 붙이면 벽 쪽이 4.x m로 남아 벽 줄이 통째로 빠짐)
  let xw = slotX(opt.cw0, opt.a0 ?? 0.5); let xe = slotX(opt.cw1, opt.a1 ?? 0.5);
  if ((opt.a0 ?? 0.5) === 0.5 && xw != null && xw - g < SD - 1e-6) {
    const hi = slotX(opt.cw0, 1);
    if (hi != null && hi - g >= SD - 1e-6) xw = round3(g + SD);
  }
  if ((opt.a1 ?? 0.5) === 0.5 && xe != null && (W - g) - (xe + A) < SD - 1e-6) {
    const lo = slotX(opt.cw1, 0);
    if (lo != null && (W - g) - (lo + A) >= SD - 1e-6) xe = round3(W - g - SD - A);
  }
  // (r535) 램프 진입·도착 구역(접근 차로) 선에 차로를 맞춤: 틈 안에서 1m 이내로 옮겨 구역의 옆선과 같은 선이 되게
  //  (차로를 틈 가운데에 두면 구역보다 0.1~0.6m 어긋나 차로가 삐뚤게 꺾여 보였음)
  if (opt.snapE) {
    const near = (cur, lo, hi, edges) => {
      if (cur == null || lo == null || hi == null) return cur;
      let best = null;
      edges.forEach((e) => [e, e - A].forEach((c) => {
        if (c < lo - 1e-6 || c > hi + 1e-6 || Math.abs(c - cur) > 1.0 + 1e-6) return;
        if (best == null || Math.abs(c - cur) < Math.abs(best - cur)) best = c;
      }));
      return best == null ? cur : round3(best);
    };
    const ys2 = ys.map((y0, i) => near(y0, slot(fy, opt.aisles[i].j, 0), slot(fy, opt.aisles[i].j, 1), opt.snapE.ys || []));
    const ok = (arr) => {
      const o2 = arr.slice().sort((p, q) => p - q);
      for (let i = 1; i < o2.length; i += 1) if (o2[i] - (o2[i - 1] + A) < SD - 1e-6) return false;
      return true;
    };
    if (ok(ys2)) ys = ys2;
    xw = near(xw, slotX(opt.cw0, 0), slotX(opt.cw0, 1), opt.snapE.xs || []);
    xe = near(xe, slotX(opt.cw1, 0), slotX(opt.cw1, 1), opt.snapE.xs || []);
  }
  if (xw == null || xe == null || xe - xw < A + 2 * SW) return null;
  // 가운데 가로지르는 차로(꺾인 평면·긴 평면에서 줄을 끊고 위아래를 잇는 차로)
  const xm = (opt.cwMid || []).map((j) => slotX(j, 0.5));
  if (xm.some((v) => v == null || v <= xw + A + SW || v + A >= xe - SW)) return null;
  const order = ys.map((y0) => ({ y0, y1: y0 + A })).sort((p, q) => p.y0 - q.y0);
  for (let i = 1; i < order.length; i += 1) if (order[i].y0 - order[i - 1].y1 < SD - 1e-6) return null;   // 사이에 칸 한 줄도 안 들어가면 안 됨
  const yTop = order[0].y0; const yBot = order[order.length - 1].y1;
  // 세로 차로(양 끝) 범위: 보통 맨 아래~맨 위 가로 차로, extTo면 램프 입구까지 늘임
  const vTop = opt.extTo ? Math.min(yTop, opt.extTo[0]) : yTop; const vBot = opt.extTo ? Math.max(yBot, opt.extTo[1]) : yBot;
  // 차로: 가로(쌓는 방향 틈) + 양 끝 세로(가로지르는) — 한 바퀴
  order.forEach((h, i) => out.aisles.push({ x: xw, y: h.y0, w: round3(xe + A - xw), d: A, role: i === 0 || i === order.length - 1 ? "ring" : "interior", phase: i === 0 || i === order.length - 1 ? "loop" : "inner", ...(i === 0 ? { side: "s" } : i === order.length - 1 ? { side: "n" } : {}), portals: [] }));
  out.aisles.push({ x: xw, y: round3(vTop), w: A, d: round3(vBot - vTop), role: "ring", phase: "loop", side: "w", portals: [] });
  out.aisles.push({ x: xe, y: round3(vTop), w: A, d: round3(vBot - vTop), role: "ring", phase: "loop", side: "e", portals: [] });
  xm.forEach((x) => out.aisles.push({ x, y: yTop, w: A, d: round3(yBot - yTop), role: "interior", phase: "inner", portals: [] }));
  // 차로가 기둥을 물면 안 됨
  if (out.aisles.some((a) => cols.some((c) => overlapArea({ x: a.x - clr, y: a.y - clr, w: a.w + 2 * clr, d: a.d + 2 * clr }, c) > 1e-4))) return null;
  // 칸 한 줄: 띠 [u0,u1](줄 방향) × [v0,v1](깊이) 안에서 기둥(+이격)을 피해 칸 폭으로 채움
  const fillBand = (band, along, make) => {
    const [u0, u1] = along === "x" ? [band.x, band.x + band.w] : [band.y, band.y + band.d];
    const blocks = cols.filter((c) => overlapArea(c, band) > 1e-4)
      .map((c) => (along === "x" ? [c.x - clr, c.x + c.w + clr] : [c.y - clr, c.y + c.d + clr]))
      // (r505) 코어도 구간을 끊음 — 안 끊으면 코어 자리 기둥이 빠져 이어진 긴 구간에 칸을 깔고 코어와 걸친 칸을 지워서 코어 양옆이 2.5m씩 비었음
      .concat(coresF.filter((k) => overlapArea(k, band) > 1e-4).map((k) => (along === "x" ? [k.x, k.x + k.w] : [k.y, k.y + k.d])))
      .sort((p, q) => p[0] - q[0]);
    let cur = u0;
    const segs = [];
    blocks.forEach(([b0, b1]) => { if (b0 > cur) segs.push([cur, Math.min(b0, u1)]); cur = Math.max(cur, b1); });
    if (cur < u1) segs.push([cur, u1]);
    segs.forEach(([s0, s1]) => {
      const m = Math.floor((s1 - s0 + 1e-6) / SW);
      if (m <= 0) return;
      // (r502) 확장형 대상이면: 같은 대수가 2.6m 폭으로도 들어가는 구간(예: 기둥 간격 8.4m)은 칸을 2.6m로 — 확장형은 이 칸에만 배정
      const wv = P.SWX && Math.floor((s1 - s0 + 1e-6) / P.SWX) >= m ? P.SWX : SW;
      const pad = (s1 - s0 - m * wv) / 2;
      for (let q = 0; q < m; q += 1) make(s0 + pad + q * wv, wv);
    });
  };
  // 가로 차로마다 위·아래 칸 줄(벽 또는 다음 차로 줄과 겹치지 않게)
  const x0 = xw + A; const x1 = xe;
  const taken = [];
  order.forEach((h, i) => {
    const below = { lo: Math.max(g, i > 0 ? order[i - 1].y1 : g), hi: h.y0 };
    const above = { lo: h.y1, hi: Math.min(D - g, i < order.length - 1 ? order[i + 1].y0 : D - g) };
    [["n", below], ["s", above]].forEach(([face, room]) => {
      // 두 차로 사이: 아래 차로 윗줄 + 위 차로 아랫줄 = 맞댄 두 줄(10m 미만이면 한 줄만, 아래 차로 쪽)
      const span = room.hi - room.lo;
      if (span < SD - 1e-6) return;
      const between = (face === "n" && i > 0) || (face === "s" && i < order.length - 1);
      if (between && face === "n" && span < 2 * SD - 1e-6) return;   // 한 줄만 들어가면 아래 차로(위쪽 줄)에게
      const y0 = face === "n" ? h.y0 - SD : h.y1;
      // (2026-12-01) 벽 쪽 바깥 줄은 양 끝 세로 차로 밑(모서리)까지 — 가로지르는 차로는 바깥 차로에서 끝나 그 아래·위가 빔
      // 세로 차로를 그쪽으로 늘였으면(extTo) 모서리는 차로 자리 → 차로 사이만
      const extHere = opt.extTo && ((face === "n" && i === 0 && vTop < yTop - 1e-6) || (face === "s" && i === order.length - 1 && vBot > yBot + 1e-6));
      const bx0 = between || extHere ? x0 : Math.max(g, xw); const bx1 = between || extHere ? x1 : Math.min(W - g, xe + A);
      const band = { x: round3(bx0), y: round3(y0), w: round3(bx1 - bx0), d: SD };
      if (taken.some((t) => overlapArea(t, band) > 0.01)) return;
      taken.push(band);
      fillBand(band, "x", (u, wv) => out.stalls.push({ x: round3(u), y: round3(y0), w: wv, d: SD, aisle: face, along: "x", phase: between ? "inner" : "perimeter", type: "general", ...(wv > SW ? { wide: true } : {}) }));
    });
  });
  // 가운데 가로지르는 차로가 지나는 칸은 뺌 + 그 차로 양옆 세로 줄은 두지 않음(줄 끝 칸이 바로 차로를 봄)
  if (xm.length) out.stalls = out.stalls.filter((st) => !xm.some((x) => overlapArea(st, { x, y: yTop - SD, w: A, d: yBot - yTop + 2 * SD }) > 0.01));
  // 양 끝 세로 줄(가로지르는 차로를 봄): 벽 쪽 남는 폭이 칸 깊이 이상이면
  [["e", xw - SD, xw - g], ["w", xe + A, W - g - (xe + A)]].forEach(([face, xs, room]) => {
    if (room < SD - 1e-6) return;
    const band = { x: round3(xs), y: round3(vTop), w: SD, d: round3(vBot - vTop) };
    fillBand(band, "y", (u, wv) => out.stalls.push({ x: round3(xs), y: round3(u), w: SD, d: wv, aisle: face, along: "y", phase: "perimeter", type: "general", ...(wv > SW ? { wide: true } : {}) }));
  });
  return out;
}

function gridFirstGeo(W, D, P, opt) {
  if (opt.fixed) return fixedGridGeometry(W, D, P, opt);
  if (opt.strip) return gridFirstStrip(W, D, P, opt);
  if (!opt.zoneSide || !(opt.zoneK >= 0)) return gridFirstGeometry(W, D, P, opt);
  if (opt.ends !== "both" || opt.lanes) return null;    // 구역 안은 A 끝을 B가 대신하므로 한 가지만
  const { g, SD, A } = P;
  const mirror = opt.zoneSide === "w";
  const stackB = 2 * SD + A + opt.zoneK * (2 * SD + A);
  const WA = W - stackB - g;                            // A 구역 끝(경계) — A의 가로 차로는 경계까지 뻗어 B의 가로지르는 차로와 이어짐
  if (WA < 2 * SD + 2 * A + 3 * P.SW) return null;
  const a = gridFirstGeometry(WA + g, D, P, { ...opt, ends: "w" });
  if (!a) return null;
  const hA = a.aisles.filter((x) => !(x.role === "ring" && (x.side === "w" || x.side === "e"))).sort((p, q) => p.y - q.y);
  if (hA.length < 2) return null;
  const S = hA[0]; const N = hA[hA.length - 1];
  // B 구역: 가로지르는 차로(실좌표 가로)가 A의 맨 아래·맨 위 차로와 같은 높이가 되게 틀을 잡음
  const offY = S.y - SD - g;
  const Wp = (N.y + N.d) - S.y + 2 * (SD + g);
  const PB = { ...P, cw: P.cd, cd: P.cw };
  const b = gridFirstGeometry(Wp, stackB + 2 * g, PB, { k: opt.zoneK, walls: "both", wallSplit: 0, xShift: opt.zoneShift == null ? 0.5 : opt.zoneShift, ends: "both", lanes: false });
  if (!b) return null;
  const off = WA - g;
  const faceB = { n: "e", s: "w", e: "n", w: "s" };
  const toReal = (r) => ({ ...r, x: round3(r.y + off), y: round3(r.x + offY), w: r.d, d: r.w, ...(r.aisle ? { aisle: faceB[r.aisle] } : {}), ...(r.side ? { side: faceB[r.side] } : {}), ...(r.along ? { along: r.along === "x" ? "y" : "x" } : {}) });
  const inPlate = (r) => r.x >= g - 1e-6 && r.y >= g - 1e-6 && r.x + r.w <= W - g + 1e-6 && r.y + r.d <= D - g + 1e-6;
  const bAisles = b.aisles.map(toReal).filter(inPlate); const bStalls = b.stalls.map(toReal).filter(inPlate); const bCols = b.columns.map(toReal).filter(inPlate);
  // A 맨 아래·맨 위 차로를 B의 가로지르는 차로까지 잇기(B 경계 쪽 벽 줄 한 칸 깊이)
  const bridges = [];
  [S, N].forEach((h) => {
    const cross = bAisles.find((x) => x.role === "ring" && Math.abs(x.y - h.y) < 0.05);
    if (cross && cross.x > WA + 0.01) bridges.push({ x: round3(WA), y: h.y, w: round3(cross.x - WA), d: h.d, role: "interior", phase: "inner", portals: [], link: true });
  });
  if (bridges.length < 2) return null;
  const hit = (r) => bridges.some((q) => overlapArea(r, q) > 0.01);
  const out = {
    stalls: a.stalls.concat(bStalls).filter((st) => !hit(st)),
    aisles: a.aisles.concat(bAisles, bridges),
    columns: a.columns.concat(bCols).filter((c) => !hit(c)),
    xLines: [...new Set(a.xLines.concat(b.yLines.map((v) => round3(v + off))))].sort((p, q) => p - q),
    yLines: [...new Set(a.yLines.concat(b.xLines.map((v) => round3(v + offY))))].sort((p, q) => p - q),
  };
  if (!mirror) return out;
  const fm = { e: "w", w: "e" };
  const mx = (r) => ({ ...r, x: round3(W - r.x - r.w), ...(r.aisle && fm[r.aisle] ? { aisle: fm[r.aisle] } : {}), ...(r.side && fm[r.side] ? { side: fm[r.side] } : {}) });
  return { stalls: out.stalls.map(mx), aisles: out.aisles.map(mx), columns: out.columns.map(mx), xLines: out.xLines.map((v) => round3(W - v)).sort((p, q) => p - q), yLines: out.yLines };
}
let GF_GEO_CACHE = null;
function gridFirstGeometry(W, D, P, opt) {
  if (GF_GEO_CACHE) {
    const key = `${W}|${D}|${P.cw}|${P.cd}|${opt.k}|${opt.walls}|${opt.wallSplit}|${opt.xShift}|${opt.ends}|${opt.lanes ? 1 : 0}|${opt.dist ? opt.dist.join(",") : ""}`;
    if (GF_GEO_CACHE.has(key)) return GF_GEO_CACHE.get(key);
    const v = gridFirstGeometryRaw(W, D, P, opt);
    GF_GEO_CACHE.set(key, v);
    return v;
  }
  return gridFirstGeometryRaw(W, D, P, opt);
}
function gridFirstGeometryRaw(W, D, P, opt) {
  const { g, SW, SD, A, cw, cd, B, clr } = P;
  const clrA = clr + 0.01;   // 기둥↔차로: 판정 경계(정확히 이격값)에서 부동소수 오차로 겹침이 잡히지 않게
  const out = { stalls: [], aisles: [], columns: [], xLines: [], yLines: [] };
  const Din = D - 2 * g;
  const k = opt.k;
  const wS = opt.walls !== "n"; const wN = opt.walls !== "s";   // 벽 줄: 양쪽 / 아래(s)만 / 위(n)만
  // single: i번째 차로 바로 위에 「한쪽 줄 + 차로」를 하나 더(외줄 모듈, 5+6=11m) — 남는 깊이 11m 이상일 때 빈 띠 대신
  const single = Number.isInteger(opt.single) && opt.single >= 0 && opt.single <= k ? opt.single : -1;
  if (single >= 0 && (opt.lanes || opt.dist)) return null;
  const T0 = (wS ? SD : 0) + (wN ? SD : 0) + A + k * (2 * SD + A) + (single >= 0 ? SD + A : 0);
  if (k < 0 || T0 > Din + 1e-6) return null;
  // 남는 깊이로 평행주차 띠(2.0m)를 차로 옆에 — 차로는 6m 그대로, 띠는 차로와 칸 줄 사이
  const PW = PARALLEL_W;
  const nA = k + 1;
  // 띠는 벽 줄이 없는 바깥 차로의 벽 쪽에만(칸 줄 앞을 막으면 그 줄이 차로에 못 닿음)
  const laneOf = Array.from({ length: nA }, () => ({ lo: 0, hi: 0 }));
  let lanesWant = 0;
  if (opt.lanes) {
    let room = Din - T0;
    if (!wS && room >= PW - 1e-6) { laneOf[0].lo = 1; lanesWant += 1; room -= PW; }
    if (!wN && room >= PW - 1e-6) { laneOf[nA - 1].hi = 1; lanesWant += 1; room -= PW; }
    if (!lanesWant) return null;
  }
  const T = T0 + lanesWant * PW;
  const left = Din - T;
  // ① 깊이 방향 순서: [빈 띠] 벽 줄 · 차로 · (맞댄 두 줄 · 차로)×k · 벽 줄 [빈 띠] — 남는 깊이는 벽 쪽
  // dist: 남는 깊이를 [아래 벽, 맞댄 두 줄 사이 ×k, 위 벽]에 나눔(코어를 맞댄 줄 사이에 끼우는 배치) — 없으면 wallSplit
  const dist = Array.isArray(opt.dist) && opt.dist.length === k + 2 ? opt.dist : null;
  let y = g + left * (dist ? dist[0] : opt.wallSplit);
  const rows = []; const hAisles = []; const lanes = []; const gapMids = [];
  const pushAisle = (i, outer) => {
    if (laneOf[i].lo) { lanes.push({ y0: y, y1: y + PW, face: "n" }); y += PW; }
    hAisles.push({ y0: y, y1: y + A, outer }); y += A;
    if (laneOf[i].hi) { lanes.push({ y0: y, y1: y + PW, face: "s" }); y += PW; }
  };
  const pushSingle = (i) => {
    if (i !== single) return;
    rows.push({ y0: y, y1: y + SD, face: "s" }); y += SD;
    hAisles.push({ y0: y, y1: y + A, outer: null }); y += A;
  };
  if (wS) { rows.push({ y0: y, y1: y + SD, face: "n", wall: true }); y += SD; }
  pushAisle(0, "s");
  pushSingle(0);
  for (let i = 0; i < k; i += 1) {
    rows.push({ y0: y, y1: y + SD, face: "s" }); y += SD;
    if (dist && left * dist[1 + i] > 5.0 + 1e-6) return null;
    if (dist && left * dist[1 + i] > 0.05) { gapMids.push({ y0: y, y1: y + left * dist[1 + i] }); y += left * dist[1 + i]; }
    rows.push({ y0: y, y1: y + SD, face: "n" }); y += SD;
    pushAisle(i + 1, i === k - 1 ? "n" : null);
    pushSingle(i + 1);
  }
  if (wN) rows.push({ y0: y, y1: y + SD, face: "s", wall: true });
  if (k === 0) hAisles[0].outer = "s";
  if (single >= 0) { hAisles.forEach((h, i) => { h.outer = i === 0 ? "s" : i === hAisles.length - 1 ? "n" : null; }); }
  // 기둥 줄(깊이 방향): 차로 양 변에서 칸 줄 안쪽으로 기둥 반 두께 + 이격 — 차로 폭 6m는 기둥 면 사이로 확보
  // (2026-11-30) 기둥은 칸 줄 앞선에서 칸 깊이 쪽으로 d만큼 들임 — d=(2×칸깊이−차로)/4(5·6m면 1.0m)
  // → 차로를 건너는 간격(6+2d)과 맞댄 두 줄을 건너는 간격(10−2d)이 같아져 깊이 방향도 고른 격자(약 8m)
  const dGrid = Math.max(0, (2 * SD - A) / 4);
  const offY = Math.max(cd / 2 + clrA, dGrid); const offX = cw / 2 + clrA;
  const offE = Math.max(cw / 2 + clrA, dGrid);   // 양 끝 세로 줄(칸 깊이가 x 방향) 기둥 들임
  // 맞댄 줄 사이 틈이 커서 기둥 간격(깊이)이 11m를 넘으면 틈 가운데에도 기둥 줄
  const gapLines = gapMids.filter((gm) => (gm.y1 - gm.y0) + 2 * SD - 2 * offY > 11).map((gm) => round3((gm.y0 + gm.y1) / 2));
  const yLines = [...new Set(rows.map((rw) => round3(rw.face === "n" ? rw.y1 - offY : rw.y0 + offY)).concat(gapLines))].sort((a, b) => a - b);
  // ② 칸 줄 방향: 양쪽 벽 세로 줄(칸 깊이) · 가로지르는 차로 · 가운데 기둥 칸(B 간격)
  // ends: 가로지르는 차로 양쪽(both) / 서쪽만(w) / 동쪽만(e) — 한쪽만이면 반대쪽은 막다른 빗살(줄이 벽까지)
  const endW = opt.ends !== "e" && opt.ends !== "none"; const endE = opt.ends !== "w" && opt.ends !== "none";
  // insetLo/Hi: 끝 띠 깊이(기본 칸 깊이) — 벽에 붙은 램프가 있으면 그 폭만큼 들여 가로지르는 차로가 램프 앞을 지나게
  const inLo = Math.max(SD, Number(opt.insetLo) || 0); const inHi = Math.max(SD, Number(opt.insetHi) || 0);
  const xw = endW ? g + inLo : g; const xe = endE ? W - g - inHi : W - g;   // 세로 줄 앞선(가로지르는 차로 바깥 변)
  const x0 = endW ? xw + A : g; const x1 = endE ? xe - A : W - g;       // 가운데 줄 범위
  if (x1 - x0 < SW + cw + 2 * clr) return null;
  const L0 = x0 + offX; const L1 = x1 - offX;             // 가로지르는 차로 바로 안쪽 기둥 줄
  const M = L1 - L0;
  const n = Math.max(0, Math.floor((M + 1e-6) / B));
  const r = M - n * B;
  // xAnchor(코어 중심)가 있으면 그 점이 기둥 칸 한가운데 오게 격자를 밀음
  let s0 = L0 + r * opt.xShift;
  if (Number.isFinite(opt.xAnchor)) {
    const base = opt.xAnchor - B / 2;
    const m0 = ((base - L0) % B + B) % B;      // L0 이후 첫 격자선 위치
    s0 = L0 + m0;
  }
  const lines = endW ? [xw - offE, L0] : [L0];
  for (let j = 0; j <= n; j += 1) if (s0 + j * B <= L1 + 1e-6) lines.push(round3(s0 + j * B));
  lines.push(L1); if (endE) lines.push(xe + offE);
  // 너무 붙은 격자선(사이에 칸 하나도 못 들어감)은 안쪽 선을 빼서 칸을 넓힘 — 0.7m짜리 기둥 칸 같은 것 방지
  // 2대도 못 들어가는 자투리 칸(약 5.6m 미만)은 옆 칸에 합침 — 3.5m짜리 칸 같은 어색한 격자 방지
  const minBay = 2 * SW + cw + 2 * clr;
  let xLines = [...new Set(lines.map(round3))].sort((a, b) => a - b);
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 1; i < xLines.length; i += 1) {
      if (xLines[i] - xLines[i - 1] < minBay - 1e-6) {
        // 양 끝(가로지르는 차로 쪽) 선은 남기고 안쪽 선을 뺌
        const dropIdx = i === xLines.length - 1 ? i - 1 : i;
        xLines.splice(dropIdx, 1); changed = true; break;
      }
    }
  }
  out.xLines = xLines; out.yLines = yLines;
  const yTop = Math.min(hAisles[0].y0, ...lanes.map((l) => l.y0)); const yBot = Math.max(hAisles[hAisles.length - 1].y1, ...lanes.map((l) => l.y1));
  // 차로
  hAisles.forEach((a) => {
    out.aisles.push({ x: xw, y: a.y0, w: xe - xw, d: a.y1 - a.y0, role: a.outer ? "ring" : "interior", phase: a.outer ? "loop" : "inner", ...(a.outer ? { side: a.outer } : {}), portals: [] });
  });
  if (endW) out.aisles.push({ x: xw, y: yTop, w: A, d: yBot - yTop, role: "ring", phase: "loop", side: "w", portals: [] });
  if (endE) out.aisles.push({ x: x1, y: yTop, w: A, d: yBot - yTop, role: "ring", phase: "loop", side: "e", portals: [] });
  // 칸 줄 하나: [a, b] 범위, 그 안 격자선마다 기둥(줄 앞선 안쪽), 기둥 칸 사이에 칸
  const fillRun = (a, b, lineSet, band, place) => {
    // 줄 양 끝(가로지르는 차로 변)에 걸린 격자선의 기둥은 줄 안쪽으로 붙임(차로를 물지 않게)
    const half = (band && band.along === "y") ? cd / 2 : cw / 2;
    const inside = lineSet.filter((L) => L >= a - 1e-6 && L <= b + 1e-6)
      .map((L) => (Math.abs(L - a) < half + clrA ? a + half + clrA : Math.abs(L - b) < half + clrA ? b - half - clrA : L));
    const cuts = [a].concat(inside.flatMap((L) => [L - half - clr, L + half + clr]), [b])
      .map((v) => Math.max(a, Math.min(b, v)));
    for (let i = 0; i + 1 < cuts.length; i += 2) {
      const u0 = cuts[i]; const u1 = cuts[i + 1];
      const m = Math.floor((u1 - u0 + 1e-6) / SW);
      if (m <= 0) continue;
      const pad = (u1 - u0 - m * SW) / 2;
      for (let q = 0; q < m; q += 1) place.stall(u0 + pad + q * SW);
    }
    inside.forEach((L) => place.column(L));
  };
  rows.forEach((row) => {
    const a = row.wall ? xw : x0; const b = row.wall ? xe : x1;
    const front = row.face === "n" ? row.y1 : row.y0;
    fillRun(a, b, xLines, row, {
      stall: (u) => out.stalls.push({ x: round3(u), y: round3(row.y0), w: SW, d: SD, aisle: row.face, along: "x", phase: row.wall ? "perimeter" : "inner", type: "general" }),
      column: (L) => out.columns.push({ x: round3(L - cw / 2), y: round3(row.face === "n" ? front - offY - cd / 2 : front + offY - cd / 2), w: cw, d: cd, phase: "column" }),
    });
  });
  gapLines.forEach((ym) => xLines.filter((L) => L >= x0 - 1e-6 && L <= x1 + 1e-6).forEach((L0) => {
    const L = Math.abs(L0 - x0) < offX ? x0 + offX : Math.abs(L0 - x1) < offX ? x1 - offX : L0;
    out.columns.push({ x: round3(L - cw / 2), y: round3(ym - cd / 2), w: cw, d: cd, phase: "column" });
  }));
  // 평행주차 띠: 가로지르는 차로 사이(기둥은 칸 줄 안이라 띠에는 없음)
  lanes.forEach((ln) => {
    const len = x1 - x0; const m = Math.floor((len + 1e-6) / PARALLEL_L);
    const pad = (len - m * PARALLEL_L) / 2;
    for (let q = 0; q < m; q += 1) out.stalls.push({ x: round3(x0 + pad + q * PARALLEL_L), y: round3(ln.y0), w: PARALLEL_L, d: PW, aisle: ln.face, along: "x", phase: "parallel", type: "parallel", parallel: true });
  });
  // 양쪽 벽 세로 줄(칸이 y 방향으로 늘어섬, 가로지르는 차로를 봄)
  [endW && { x: xw - SD, face: "e", front: xw }, endE && { x: xe, face: "w", front: xe }].filter(Boolean).forEach((col) => {
    fillRun(yTop, yBot, yLines, { ...col, along: "y" }, {
      stall: (u) => out.stalls.push({ x: round3(col.x), y: round3(u), w: SD, d: SW, aisle: col.face, along: "y", phase: "perimeter", type: "general" }),
      column: (L) => out.columns.push({ x: round3(col.face === "e" ? col.front - offE - cw / 2 : col.front + offE - cw / 2), y: round3(L - cd / 2), w: cw, d: cd, phase: "column" }),
    });
  });
  return out;
}

/** 격자 우선 엔진: 한 안(축·맞댄 줄 수·빈 띠 위치·격자 밀기). 결과는 layoutCore와 같은 모양. */
function gridFirstLayout(input, opt) {
  const plate = normalizePlate(input.plate || input);
  const T = opt.axis === "y";
  const sw = (r) => (r ? { ...r, x: r.y, y: r.x, w: r.d, d: r.w } : r);
  const W = T ? plate.depth : plate.width; const D = T ? plate.width : plate.depth;
  const cw = plate.columnWidth || COLUMN; const cd = plate.columnDepth || cw;
  const clr = plate.minClear == null ? 0.05 : plate.minClear;
  const SW = Number(plate.stallWidth) > 0 ? Number(plate.stallWidth) : STALL_W; const SD = STALL_D; const A = AISLE;
  const B = Math.max(3 * SW + cw + 2 * clr, Number(plate.spacing) || 8.1);
  // (r502) SWX: 확장형 대상이면 2.6m 칸이 같은 대수로 들어가는 구간은 2.6m로(fixedGridGeometry)
  const P = { g: edgeGap(plate), SW, SD, A, cw: T ? cd : cw, cd: T ? cw : cd, clr, B, SWX: extendedRequired(input.plate || input) ? STALL_W_EXTENDED : 0 };
  const geo = gridFirstGeo(W, D, P, opt);
  if (!geo) return null;
  const faceT = { n: "e", s: "w", e: "n", w: "s" };
  const back = (r) => (T ? { ...sw(r), ...(r.aisle ? { aisle: faceT[r.aisle] } : {}), ...(r.side ? { side: faceT[r.side] } : {}), ...(r.along ? { along: r.along === "x" ? "y" : "x" } : {}) } : r);
  let stalls = geo.stalls.map(back); let aisles = geo.aisles.map(back); let columns = geo.columns.map(back);
  const gridX = T ? geo.yLines : geo.xLines; const gridY = T ? geo.xLines : geo.yLines;

  // ④ 램프·출입구·코어 (layoutCore와 같은 도구)
  const placement = input.rampPlacement || (input.ramps && input.ramps[0] && input.ramps[0].placement) || "internal";
  const ramp0 = (input.ramps && input.ramps[0]) || defaultRamp(plate, placement);
  const ramp = clampOpening({ ...ramp0, placement, width: Math.max(AISLE, ramp0.width || AISLE), length: ramp0.length || defaultRampLength(plate, ramp0.edge || "w") }, plate);
  ramp.placement = placement;
  ramp.form = rampFormOf(ramp, plate.rampForm || input.rampForm || "auto");
  if (ramp.form === "spiral" || ramp.form === "curve90" || (ramp.placement !== "external" && rampShape({ ...ramp, width: AISLE }, plate).kind !== "straight")) ramp.width = Math.max(ramp.width, RAMP_CURVE_W);
  const entranceMode = placement === "external" ? resolveEntrance("follow", input.entranceMode || "separate") : "integrated";
  const openings = buildOpenings(input, plate, ramp, entranceMode);
  let blockRects = plate.blockRects || [];
  const modSite = moduleSiteOf(ramp, plate, blockRects);
  if (modSite) {
    plate.keepClear = (plate.keepClear || []).concat(modSite.keepClear || []);
    if (modSite.placement === "mixed") { ramp.placement = "internal"; ramp.mixed = true; } else if (modSite.placement) ramp.placement = modSite.placement;
  }
  const keepClear = (plate.keepClear || []).slice();
  const shape = modSite ? { kind: "module", pieces: modSite.block || [], ok: true } : rampShape(ramp, plate);
  const spiralExternal = shape.kind === "spiral" && (shape.external || (ramp.placement || "internal") === "external");
  const internal = modSite ? (modSite.placement !== "external" && (modSite.block || []).length > 0)
    : ((ramp.placement || "internal") === "internal" || (shape.kind === "spiral" && !spiralExternal) || shape.externalCurve);
  const lowerMode = plate.lowerRampMode || input.lowerRampMode || "alternate";
  const occRamps = modSite ? [ramp].concat(occupancyRamps([ramp], plate, lowerMode).slice(1)) : occupancyRamps([ramp], plate, lowerMode);
  const rampPieces = [];
  const rampNoPark = [];
  if (modSite) (modSite.block || []).forEach((p) => rampPieces.push(p));
  {
    occRamps.filter((r) => !modSite || r !== ramp).forEach((r) => {
      const sh = rampShape(r, plate);
      if (sh.insideU) { (sh.pieces || []).forEach((p) => rampPieces.push(p)); return; }
      if (sh.mouths && sh.mouths.length) {
        sh.mouths.forEach((m) => { if (!m.exterior && m.lip && m.lip.w > 0.5 && m.lip.d > 0.5) rampPieces.push(m.lip); });
        (sh.insideBlocks || []).forEach((b) => { if (b && b.w > 0.3 && b.d > 0.3) rampPieces.push(b); });
        return;
      }
      (sh.pieces || []).filter((p) => p.x + p.w > 0.05 && p.y + p.d > 0.05 && p.x < plate.width - 0.05 && p.y < plate.depth - 0.05).forEach((p) => rampPieces.push(p));
      // (r512) 모듈 사슬 램프는 rampShape가 바깥 상자만 줌(조각 없음) → 사슬 조각은 «칸·기둥 금지»로만(차로는 자르지 않음 — 램프 끝 연결 유지)
      if (r.modules && r.modules.length) {
        // 화면이 그리는 것과 같은 램프 값(엔진이 곡선 폭으로 넓히기 전 원래 값)으로도 한 번 더 — 둘 다 막음
        const src = (input.ramps || []).find((x) => x && x.id === r.id && x.modules && x.modules.length);
        const views = src ? [r, { ...src, placement: src.placement || r.placement }] : [r];
        views.forEach((rv) => moduleRects(rv).forEach((p) => rampNoPark.push(p)));
        // 사슬 끝 도착 6m·시작 진입 6m(화면에 그리는 구역)도 칸·기둥 금지
        views.forEach((rv) => { try {
          const site = analyzeOnPlate(rv, plate, { legalStalls: Number(plate.legalStalls) || 0, blocks: plate.blockRects || [] });
          (site.keepClear || []).forEach((z) => rampNoPark.push({ x: z.x, y: z.y, w: z.w, d: z.d }));
        } catch (e) { /* 그대로 */ } });
      }
    });
    if (!rampPieces.length && internal) (shape.pieces || []).forEach((p) => rampPieces.push(p));
  }
  const cores = (input.cores || []).filter(Boolean).map((c) => clampCore({ ...c }, plate));
  // 사용자가 고정하지 않은 코어가 램프(도착 구역 포함)와 겹치면 가장 가까운 빈 자리로 옮김
  if (!input.lockCores) {
    const rampZone = rampPieces.concat(keepClear, internal && !modSite ? [withArrivalZone(rampFootprint(ramp, plate), ramp, plate)].filter(Boolean) : []);
    cores.forEach((core, i) => {
      const bad = (c) => rampZone.some((z) => overlapArea(c, z) > 0.01) || cores.some((o, j) => j !== i && overlapArea(c, o) > 0.01)
        || c.x < 0 || c.y < 0 || c.x + c.w > plate.width || c.y + c.d > plate.depth;
      if (!bad(core)) return;
      let best = null;
      for (let rr = 0.5; rr <= 30 && !best; rr += 0.5) {
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          const c = { ...core, x: round3(core.x + dx * rr), y: round3(core.y + dy * rr) };
          if (!bad(c)) { best = c; break; }
        }
      }
      if (best) cores[i] = best;
    });
  }
  const hard = cores.concat(rampPieces, blockRects);
  // 램프·코어에 걸린 차로는 자르고, 접근 차로·출입구 차로를 붙인다
  const aislesUncut = aisles.slice();
  aisles = aisles.flatMap((a) => hard.reduce((parts, piece) => parts.flatMap((part) => cutBlock(part, piece, "internal")), [a]));
  // (2026-11-30) 코어가 차로 줄에 걸치면 코어 옆으로 돌아가는 차로(우회)를 냄 — 끊긴 차로 앞 칸 줄을 살림.
  // 코어 바로 옆 기둥은 코어 벽이 대신 받으므로 우회 차로에 걸리면 뺌(아래 기둥 정리에서 자동 제외)
  aislesUncut.forEach((a) => {
    if (opt.fixed) return;   // 기둥 고정: 우회 차로는 기둥을 지울 수 있어 안 씀
    if (!(a.role === "ring" || a.role === "interior")) return;
    const horiz = a.w >= a.d;
    cores.forEach((c) => {
      if (overlapArea(a, c) <= 0.01) return;
      const opts = [];
      if (horiz) {
        if (c.x <= a.x + 0.5 || c.x + c.w >= a.x + a.w - 0.5) return;   // 끝에 걸친 코어는 그냥 자름
        const x0 = c.x - 1; const w = c.w + 2;
        opts.push({ x: x0, y: c.y + c.d, w, d: A }, { x: x0, y: c.y - A, w, d: A });
      } else {
        if (c.y <= a.y + 0.5 || c.y + c.d >= a.y + a.d - 0.5) return;
        const y0 = c.y - 1; const d = c.d + 2;
        opts.push({ x: c.x + c.w, y: y0, w: A, d }, { x: c.x - A, y: y0, w: A, d });
      }
      let bestD = null;
      opts.forEach((r) => {
        if (r.x < -1e-6 || r.y < -1e-6 || r.x + r.w > plate.width + 1e-6 || r.y + r.d > plate.depth + 1e-6) return;
        if (hard.some((o) => overlapArea(r, o) > 0.01)) return;
        // 원래 차로 띠와 겹쳐야(양쪽 조각과 이어짐)
        if (overlapArea(r, a) < 0.5) return;
        const cost = stalls.filter((st) => overlapArea(st, r) > 0.01).length;
        if (!bestD || cost < bestD.cost) bestD = { cost, r };
      });
      if (bestD) aisles.push({ ...bestD.r, role: "interior", phase: "inner", portals: [], link: true, detour: true });
    });
  });
  const approaches = modSite
    ? keepClear.map((z) => ({ ...z, role: "approach", phase: "loop", portals: [] }))
      .concat(occRamps.filter((r) => r !== ramp).flatMap((r) => [].concat(approachAisle(r, plate) || [], rampEntryAisle(r, plate) || [])))
    : occRamps.flatMap((r) => [].concat(approachAisle(r, plate) || [], rampEntryAisle(r, plate) || []));
  for (let i = 0; i < approaches.length; i += 1) approaches[i] = trimMouthApproach(approaches[i], aisles, plate);
  aisles.push(...approaches);
  openings.forEach((opening) => { if (!sharesRamp(opening, ramp)) aisles.push(entryAisle(opening, plate)); });
  approaches.forEach((ap) => { aisles = ensureBlockAccess(aisles, ap, plate, cores.concat(blockRects)); });
  // 램프·코어에 잘려 끊긴 차로 조각: 기둥 칸 하나(격자선 사이)에 직각 연결 차로를 내서 주 동선과 잇는다 — 칸을 가장 적게 잃는 칸을 고름
  for (let guard = 0; guard < 6; guard += 1) {
    const groups = componentGroups(aisles);
    if (groups.length < 2) break;
    const area = (grp) => grp.reduce((s2, i) => s2 + aisles[i].w * aisles[i].d, 0);
    groups.sort((p, q) => area(q) - area(p));
    const main = groups[0].map((i) => aisles[i]);
    let bestC = null;
    groups.slice(1).forEach((grp) => grp.forEach((i) => {
      const a = aisles[i];
      const horiz = a.w >= a.d;
      // 조각 안 어디든(기둥을 피해) 직각 연결 차로 후보 — 0.25m 간격
      const lo = horiz ? a.x : a.y; const hi = (horiz ? a.x + a.w : a.y + a.d) - A;
      for (let c0 = lo; c0 <= hi + 1e-6; c0 += 0.25) {
        for (const dir of [-1, 1]) {
          for (let Lg = 0.5; Lg <= 30; Lg += 0.5) {
            const r = horiz
              ? (dir < 0 ? { x: c0, y: a.y - Lg, w: A, d: Lg + a.d } : { x: c0, y: a.y, w: A, d: a.d + Lg })
              : (dir < 0 ? { x: a.x - Lg, y: c0, w: Lg + a.w, d: A } : { x: a.x, y: c0, w: a.w + Lg, d: A });
            if (r.x < -1e-6 || r.y < -1e-6 || r.x + r.w > plate.width + 1e-6 || r.y + r.d > plate.depth + 1e-6) break;
            if (hard.some((o) => overlapArea(r, o) > 0.01)) break;
            const rc = { x: r.x - clr, y: r.y - clr, w: r.w + 2 * clr, d: r.d + 2 * clr };
            if (columns.some((c) => overlapArea(rc, c) > 1e-4)) break;
            const tip = horiz ? (dir < 0 ? { ...r, d: 0.6 } : { ...r, y: r.y + r.d - 0.6, d: 0.6 }) : (dir < 0 ? { ...r, w: 0.6 } : { ...r, x: r.x + r.w - 0.6, w: 0.6 });
            if (main.some((m) => overlapArea(m, tip) > 0.3)) {
              const cost = stalls.filter((st) => overlapArea(st, r) > 0.01).length + Lg / 100;
              if (!bestC || cost < bestC.cost) bestC = { cost, r };
              break;
            }
          }
        }
      }
    }));
    if (!bestC) break;
    aisles.push({ ...bestC.r, role: "interior", phase: "inner", portals: [], link: true });
  }
  // 그래도 끊긴 조각은 기존 엔진의 연결 보강으로 다시 잇는다
  if (!globalThis.__gfNoRepair) {
    try { aisles = repairNetwork(aisles.filter((a) => a.w >= 1 && a.d >= 1), plate, hard); } catch (e) { /* 그대로 */ }
  }
  // 외부 U자·180°·나선·직선(건물 안으로 들어온) 램프 입·출구 조각도 차로와 닿게:
  // ① 벽에서 안쪽으로 곧게 차로를 뻗어 닿으면 끝 ② 안 닿으면 가장 가까운 세로(가로) 차로를 그 높이까지 늘린 뒤 다시 ①
  if (shape.kind === "spiral" || shape.outerKind || shape.inside || shape.externalCurve) {
    const blockersC = cores.concat(blockRects);
    const touches = (r) => aisles.some((a) => overlapArea(a, r) > 0.35);
    rampPieces.forEach((b) => {
      if (b.lens) return;
      const side = b.x < 0.6 ? "w" : b.x + b.w > plate.width - 0.6 ? "e" : b.y < 0.6 ? "s" : b.y + b.d > plate.depth - 0.6 ? "n" : null;
      if (!side) return;
      const horiz = side === "w" || side === "e";
      const shoot = () => {
        for (let L = 0.5; L <= 30; L += 0.5) {
          // 조각 자체도 덮음(입·출구 검사는 차로가 조각과 겹치는지 봄)
          const r = side === "w" ? { x: b.x, y: b.y, w: b.w + L, d: b.d } : side === "e" ? { x: b.x - L, y: b.y, w: b.w + L, d: b.d }
            : side === "s" ? { x: b.x, y: b.y, w: b.w, d: b.d + L } : { x: b.x, y: b.y - L, w: b.w, d: b.d + L };
          if (r.x < 0 || r.y < 0 || r.x + r.w > plate.width || r.y + r.d > plate.depth) return null;
          if (blockersC.some((o) => overlapArea(r, o) > 0.05) || rampPieces.some((o) => o !== b && overlapArea(r, o) > 0.05)) return null;
          if (aisles.some((a) => overlapArea(a, r) > 0.5 && overlapArea(a, b) < 0.3)) return r;
        }
        return null;
      };
      let link = shoot();
      if (!link) {
        // 벽과 나란한 차로(벽이 w/e면 세로 차로)를 이 조각 높이까지 늘림
        const par = aisles.filter((a) => (horiz ? a.d > a.w : a.w > a.d)).sort((p, q) => (horiz ? Math.abs(p.x - b.x) - Math.abs(q.x - b.x) : Math.abs(p.y - b.y) - Math.abs(q.y - b.y)));
        for (const a of par) {
          const ext = horiz
            ? { x: a.x, y: Math.min(a.y, b.y), w: a.w, d: Math.max(a.y + a.d, b.y + b.d) - Math.min(a.y, b.y) }
            : { x: Math.min(a.x, b.x), y: a.y, w: Math.max(a.x + a.w, b.x + b.w) - Math.min(a.x, b.x), d: a.d };
          if (blockersC.some((o) => overlapArea(ext, o) > 0.05) || rampPieces.some((o) => o !== b && overlapArea(ext, o) > 0.05)) continue;
          if (ext.x < 0 || ext.y < 0 || ext.x + ext.w > plate.width || ext.y + ext.d > plate.depth) continue;
          aisles.push({ ...ext, role: "entry", phase: "loop", portals: [] });
          link = shoot();
          if (link) break;
          aisles.pop();
        }
      }
      if (link) aisles.push({ ...link, role: "entry", phase: "loop", portals: [] });
    });
  }
  // 코어: 차로에 닿는 면이 없으면 가장 가까운 차로까지 보행 통로(폭 1.5m)를 낸다(그 면이 문)
  const walkways = [];
  cores.forEach((core) => {
    const sidesTouch = ["n", "s", "e", "w"].filter((dir) => aisles.some((a) => coreSideTouched(core, a, dir)));
    if (sidesTouch.length) return;
    let best = null;
    ["n", "s", "e", "w"].forEach((dir) => {
      const WW = 1.5;
      const cx = core.x + core.w / 2; const cy = core.y + core.d / 2;
      for (let L = 0.5; L <= 16; L += 0.5) {
        const r = dir === "n" ? { x: cx - WW / 2, y: core.y + core.d, w: WW, d: L } : dir === "s" ? { x: cx - WW / 2, y: core.y - L, w: WW, d: L }
          : dir === "e" ? { x: core.x + core.w, y: cy - WW / 2, w: L, d: WW } : { x: core.x - L, y: cy - WW / 2, w: L, d: WW };
        if (r.x < 0 || r.y < 0 || r.x + r.w > plate.width || r.y + r.d > plate.depth) break;
        if (hard.some((o) => o !== core && overlapArea(r, o) > 0.01)) break;
        if (aisles.some((a) => overlapArea(a, r) > 0.3)) { if (!best || L < best.L) best = { L, r, dir }; break; }
      }
    });
    if (best) {
      walkways.push({ ...best.r, role: "walkway", core: true }); core.walkDoor = best.dir;
      // (r505) 문은 이제 보행 통로 쪽 — 처음 다른 면에 잡았던 «문 앞 주차 금지»(6m)는 지움(코어 옆이 비어 보이던 원인)
      for (let q = keepClear.length - 1; q >= 0; q -= 1) {
        const z = keepClear[q];
        if (z && (z.role === "core-door" || z.doorSide) && rectGap(z, core) < 0.05 && (z.doorSide || "") !== best.dir) keepClear.splice(q, 1);
      }
    }
  });
  // 칸: 차로·장애물·비울 구역과 겹치면 뺌 / 기둥: 장애물·차로와 겹치면 뺌(코어 벽이 받음)
  const noStall = aisles.concat(hard, rampNoPark, keepClear, walkways, openings.map((o) => mouthRect(o, plate)));
  stalls = stalls.filter((st) => !noStall.some((b) => b && overlapArea(st, b) > 0.01));
  columns = columns.filter((c) => !hard.concat(rampNoPark, aisles, keepClear, walkways).some((b) => b && (overlapArea(c, b) > 0.001 || rectGap(c, b) < clr - 1e-6)));
  // 차로 앞이 막힌 칸(앞이 차로가 아님)은 뺌
  stalls = stalls.filter((st) => stallReachable(st, aisles));
  // 주 동선과 끊긴 차로 조각과 그 칸은 뺌
  {
    const groups = componentGroups(aisles);
    if (groups.length > 1) {
      const score = (grp) => grp.reduce((s2, i) => s2 + (aisles[i].role === "approach" ? 100 : 0) + aisles[i].w * aisles[i].d / 100, 0);
      groups.sort((p, q) => score(q) - score(p));
      const keep = new Set(groups[0]);
      aisles = aisles.filter((_, i) => keep.has(i));
      stalls = stalls.filter((st) => stallReachable(st, aisles));
    }
  }
  // (r512) 막다른 차로 조각 중 칸을 하나도 안 보는 것(램프·코어에 잘려 남은 꼬리)은 지움 — 칸이 그대로 다 닿고 차로망이 안 끊길 때만
  let gfTrimmed = 0;
  {
    const touchA = (a, b) => {
      const e = 0.05;
      return overlapArea({ x: a.x - e, y: a.y - e, w: a.w + 2 * e, d: a.d + 2 * e }, b) > 0.3;
    };
    const isDead = (a, i, list) => {
      if (!(a.role === "ring" || a.role === "interior" || a.role === "repair")) return false;
      if ((a.portals || []).length) return false;
      const long = Math.max(a.w, a.d);
      if (long < AISLE + 1) return false;
      const horiz = a.w >= a.d;
      const L1 = Math.min(long / 2, AISLE + 1);
      const endA = horiz ? { x: a.x - 0.1, y: a.y, w: L1, d: a.d } : { x: a.x, y: a.y - 0.1, w: a.w, d: L1 };
      const endB = horiz ? { x: a.x + a.w - L1 + 0.1, y: a.y, w: L1, d: a.d } : { x: a.x, y: a.y + a.d - L1 + 0.1, w: a.w, d: L1 };
      const hit = (e2) => list.some((b, j) => j !== i && touchA(e2, b));
      return !hit(endA) || !hit(endB);
    };
    for (let guard = 0; guard < 12; guard += 1) {
      const nG = componentGroups(aisles).length;
      let done = false;
      for (let i = 0; i < aisles.length && !done; i += 1) {
        if (!isDead(aisles[i], i, aisles)) continue;
        const rest = aisles.filter((_, j) => j !== i);
        if (!stalls.every((st) => stallReachable(st, rest))) continue;
        if (componentGroups(rest).length > nG) continue;
        aisles = rest; gfTrimmed += 1; done = true;
      }
      if (!done) break;
    }
  }
  // (r546) 램프 입구 구역(approach)까지 괜히 뻗은 차로 꼬리 자르기: 차로 끝이 approach 구역에만 닿고, 그 구역이 다른 차로와도
  //  이어져 있으면 그 꼬리는 필요 없음 → 마지막으로 다른 차로와 만나는 곳까지 줄임(칸이 다 닿고, 차로망·순환이 안 깨질 때만).
  //  잘라서 빈 자리는 아래 섬 끝 칸 채우기가 칸으로 채움. (사용자 지적: B1 출입 램프 밑 빈 차로)
  const islandFill = (aisles) => {
    const mainA = aisles.filter((a) => a && a.role !== "approach");
    const colPad = columns.map((c) => ({ x: c.x - clr, y: c.y - clr, w: c.w + 2 * clr, d: c.d + 2 * clr }));
    const blocks = stalls.concat(colPad, aisles, hard, rampNoPark, keepClear, walkways, blockRects || [], openings.map((o) => mouthRect(o, plate))).filter(Boolean);
    let raw0 = parallelStalls(mainA, blocks, { ...plate, minClear: 0 }, { d: SD, l: SW, type: "general", phase: "inner", center: true });
    // (r544) 넓힌 기둥 줄(2.6m×3 들어가는 칸) 안에서는 2.5m를 이어 붙이지 말고 기둥칸에 맞춰 2.6m×3 — 그래야 그 줄을 위아래 통째로 확장형으로 쓸 수 있음.
    //   나머지 구간은 그대로 2.5m. 한 줄(같은 빈 구간)에서 대수가 줄면 원래대로.
    try {
      const colW = Number(plate.columnWidth) || 0.5; const SWX = 2.6; const MINW = 3 * SWX + colW - 0.06;
      const groups = new Map();
      raw0.forEach((st) => { const k = st.bay || `${st.x}|${st.y}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(st); });
      const next = [];
      groups.forEach((g) => {
        const t = g[0]; const alongX = t.along === "x"; const lines = alongX ? gridX : gridY;
        const p0 = Number(t.bayFrom); const q0 = Number(t.bayTo);
        if (!lines || lines.length < 2 || !Number.isFinite(p0) || !Number.isFinite(q0)) { next.push(...g); return; }
        const wide = [];
        for (let i = 0; i + 1 < lines.length; i += 1) {
          if (lines[i + 1] - lines[i] < MINW) continue;
          const a = lines[i] + colW / 2; const b = lines[i + 1] - colW / 2;
          if (a >= p0 - 1e-6 && b <= q0 + 1e-6 && b - a >= 3 * SWX - 1e-6) wide.push([a, b]);
        }
        if (!wide.length) { next.push(...g); return; }
        const mk = (at, len) => (alongX ? { ...t, x: round3(at), w: len } : { ...t, y: round3(at), d: len });
        const cand = [];
        let cur = p0;
        const packRest = (lo, hi) => { const n = Math.floor((hi - lo + 0.02) / SW); const st0 = lo + (hi - lo - n * SW) / 2; for (let k = 0; k < n; k += 1) cand.push(mk(st0 + k * SW, SW)); };
        wide.sort((u, v) => u[0] - v[0]).forEach(([a, b]) => {
          if (a > cur) packRest(cur, a);
          const n = Math.floor((b - a + 1e-6) / SWX); const st0 = a + (b - a - n * SWX) / 2;
          for (let k = 0; k < n; k += 1) cand.push(mk(st0 + k * SWX, SWX));
          cur = Math.max(cur, b);
        });
        if (q0 > cur) packRest(cur, q0);
        const ok = cand.filter((r) => !blocks.some((b) => b && overlapArea(r, b) > 0.001));
        if (ok.length >= g.length) next.push(...ok.map((r) => ({ ...r, bayCount: ok.length }))); else next.push(...g);
      });
      raw0 = next;
    } catch (e) { /* 그대로 */ }
    const extra = raw0
      .filter((st) => (st.bayCount || 0) >= 2)
      .filter((st) => stallReachable(st, aisles))
      .map((st) => ({ ...st, filler: "island" }));
    return extra;
  };
  let aislesNoSpur = null;
  if (!globalThis.__noSpurTrim) {
    // (r546) 차로끼리 0.6m 미만 틈(흰 줄로 보임)은 approach 구역을 늘려 메움 — 칸·기둥과 안 겹칠 때만
    // (r554) 칸 하나(폭 2.5m)도 못 들어가는 틈은 흰 조각으로 남기지 말고 메움(칸·기둥 없을 때만 — 대수 영향 없음)
    const GAPF = 2.4;
    aisles = aisles.map((a) => {
      if (a.role !== "approach") return a;
      let na = a;
      aisles.forEach((b) => {
        if (b === a) return;
        const ovY = Math.min(na.y + na.d, b.y + b.d) - Math.max(na.y, b.y);
        const ovX = Math.min(na.x + na.w, b.x + b.w) - Math.max(na.x, b.x);
        let cand = null;
        if (ovY > 3) {
          const gR = b.x - (na.x + na.w); const gL = na.x - (b.x + b.w);
          if (gR > 0.005 && gR < GAPF) cand = { ...na, w: round3(na.w + gR) };
          else if (gL > 0.005 && gL < GAPF) cand = { ...na, x: round3(b.x + b.w), w: round3(na.w + gL) };
        } else if (ovX > 3) {
          const gU = b.y - (na.y + na.d); const gD = na.y - (b.y + b.d);
          if (gU > 0.005 && gU < GAPF) cand = { ...na, d: round3(na.d + gU) };
          else if (gD > 0.005 && gD < GAPF) cand = { ...na, y: round3(b.y + b.d), d: round3(na.d + gD) };
        }
        if (cand && !stalls.some((st) => overlapArea(st, cand) > 0.01) && !columns.some((c) => overlapArea(c, cand) > 0.001)) na = cand;
        // 맞닿은 길이가 차로 폭보다 짧으면(옆 차로와 위아래로 조금 어긋남) approach 구역을 옆 차로 폭까지 늘려 제대로 이어지게
        const ox2 = Math.min(na.x + na.w, b.x + b.w) - Math.max(na.x, b.x);
        const oy2 = Math.min(na.y + na.d, b.y + b.d) - Math.max(na.y, b.y);
        let c2 = null;
        if (Math.abs(ox2) < 0.05 && oy2 > 3 && oy2 < AISLE_MIN) { const y0 = Math.min(na.y, b.y); const y1 = Math.max(na.y + na.d, b.y + b.d); c2 = { ...na, y: round3(y0), d: round3(y1 - y0) }; }
        else if (ox2 > 0.05 && ox2 < 0.6 && oy2 > 3 && oy2 < AISLE_MIN) { const y0 = Math.min(na.y, b.y); const y1 = Math.max(na.y + na.d, b.y + b.d); c2 = { ...na, y: round3(y0), d: round3(y1 - y0) }; }
        else if (Math.abs(oy2) < 0.6 && ox2 > 3 && ox2 < AISLE_MIN) { const x0 = Math.min(na.x, b.x); const x1 = Math.max(na.x + na.w, b.x + b.w); c2 = { ...na, x: round3(x0), w: round3(x1 - x0) }; }
        if (c2 && c2.x > -1e-6 && c2.y > -1e-6 && c2.x + c2.w < plate.width + 1e-6 && c2.y + c2.d < plate.depth + 1e-6
          && !stalls.some((st) => overlapArea(st, c2) > 0.01) && !columns.some((c) => overlapArea(c, c2) > 0.001)) na = c2;
      });
      return na;
    });
    aislesNoSpur = aisles.slice();
    const touchS = (a, b) => overlapArea({ x: a.x - 0.05, y: a.y - 0.05, w: a.w + 0.1, d: a.d + 0.1 }, b) > 0.3;
    // 틈을 메워 하나로 이어진 뒤 필요 없어진 연결 차로(repair)는 통째로 뺌
    const frontOkFor = (rest, before) => (st) => {
      const f = st.aisle === "n" ? { x: st.x, y: st.y + st.d, w: st.w, d: 0.5 } : st.aisle === "s" ? { x: st.x, y: st.y - 0.5, w: st.w, d: 0.5 }
        : st.aisle === "e" ? { x: st.x + st.w, y: st.y, w: 0.5, d: st.d } : st.aisle === "w" ? { x: st.x - 0.5, y: st.y, w: 0.5, d: st.d } : null;
      if (!f) return true;
      const cov = (L) => L.reduce((t, b) => t + overlapArea(f, b), 0) / (f.w * f.d);
      return cov(rest) >= 0.7 || cov(rest) >= cov(before) - 1e-6;
    };
    for (let guard = 0; guard < 6; guard += 1) {
      let changed = false;
      // 뺄 수 있는 연결 차로 중 빼고 나서 칸이 가장 많이 들어가는 것부터
      const cands = [];
      for (let i = 0; i < aisles.length; i += 1) {
        if (aisles[i].role !== "repair" || (aisles[i].portals || []).length) continue;
        const rest = aisles.filter((_, j) => j !== i);
        if (componentGroups(rest).length > componentGroups(aisles).length) continue;
        if (!stalls.every((st) => stallReachable(st, rest)) || !stalls.every(frontOkFor(rest, aisles))) continue;
        if (gfHasLoop({ aisles }) && !gfHasLoop({ aisles: rest })) continue;
        let gain = 0; try { gain = globalThis.__noIslandFill ? 0 : islandFill(rest).length; } catch (e) { gain = 0; }
        cands.push({ i, gain, area: aisles[i].w * aisles[i].d });
      }
      cands.sort((p, q) => (q.gain - p.gain) || (q.area - p.area));
      for (const { i } of cands.slice(0, 1)) {
        if (changed) break;
        const rest = aisles.filter((_, j) => j !== i);
        aisles = rest; gfTrimmed += 1; changed = true;
      }
      if (!changed) break;
    }
    for (let guard = 0; guard < 8; guard += 1) {
      let changed = false;
      for (let i = 0; i < aisles.length && !changed; i += 1) {
        const a = aisles[i];
        if (!(a.role === "ring" || a.role === "interior" || a.role === "repair") || (a.portals || []).length) continue;
        const horiz = a.w >= a.d; const long = horiz ? a.w : a.d;
        if (long < 2 * AISLE) continue;
        const others = aisles.map((b, j) => ({ b, j })).filter(({ j }) => j !== i);
        for (const endHi of [false, true]) {
          const L1 = Math.min(AISLE, long / 3);
          const endR = horiz ? { x: endHi ? a.x + a.w - L1 : a.x - 0.1, y: a.y, w: L1 + 0.1, d: a.d } : { x: a.x, y: endHi ? a.y + a.d - L1 : a.y - 0.1, w: a.w, d: L1 + 0.1 };
          const atEnd = others.filter(({ b }) => touchS(endR, b));
          if (!atEnd.length || atEnd.some(({ b }) => b.role !== "approach")) continue;
          // 그 approach 구역들이 이 차로 말고 다른 일반 차로와도 이어져 있어야 함
          if (!atEnd.every(({ b }) => others.some(({ b: c }) => c.role !== "approach" && touchS(b, c)) || others.some(({ b: c, j }) => c !== b && c.role === "approach" && touchS(b, c) && others.some(({ b: e }) => e.role !== "approach" && touchS(c, e))))) continue;
          // 이 끝에서 가장 가까운(안쪽) 다른 일반 차로와의 만남 위치까지
          const meets = others.filter(({ b }) => b.role !== "approach" && touchS(a, b) && !touchS(endR, b));
          if (!meets.length) continue;
          let cut;
          if (horiz) cut = endHi ? Math.max(...meets.map(({ b }) => b.x + b.w)) : Math.min(...meets.map(({ b }) => b.x));
          else cut = endHi ? Math.max(...meets.map(({ b }) => b.y + b.d)) : Math.min(...meets.map(({ b }) => b.y));
          const na = horiz
            ? (endHi ? { ...a, w: round3(cut - a.x) } : { ...a, x: round3(cut), w: round3(a.x + a.w - cut) })
            : (endHi ? { ...a, d: round3(cut - a.y) } : { ...a, y: round3(cut), d: round3(a.y + a.d - cut) });
          const nl = horiz ? na.w : na.d;
          if (!(nl > 0.5) || long - nl < 2) continue;
          const rest = aisles.map((b, j) => (j === i ? na : b));
          if (!stalls.every((st) => stallReachable(st, rest))) continue;
          // 칸 앞(차로 쪽 0.5m)이 70% 이상 차로에 닿아야 함 — 잘린 꼬리를 보던 칸이 있으면 안 자름
          const frontOk = (st) => {
            const f = st.aisle === "n" ? { x: st.x, y: st.y + st.d, w: st.w, d: 0.5 } : st.aisle === "s" ? { x: st.x, y: st.y - 0.5, w: st.w, d: 0.5 }
              : st.aisle === "e" ? { x: st.x + st.w, y: st.y, w: 0.5, d: st.d } : st.aisle === "w" ? { x: st.x - 0.5, y: st.y, w: 0.5, d: st.d } : null;
            if (!f) return true;
            const cov = (L) => L.reduce((t, b) => t + overlapArea(f, b), 0) / (f.w * f.d);
            return cov(rest) >= 0.7 || cov(rest) >= cov(aisles) - 1e-6;
          };
          if (!stalls.every(frontOk)) continue;
          if (componentGroups(rest).length > componentGroups(aisles).length) continue;
          if (gfHasLoop({ aisles }) && !gfHasLoop({ aisles: rest })) continue;
          aisles = rest; gfTrimmed += 1; changed = true;
          break;
        }
      }
      if (!changed) break;
    }
  }
  // (r530) 섬 끝 빈자리 직각 칸: 차로가 기둥 틈에만 들어가 섬(두 줄 사이)이 넓어지면, 가로지르는 차로 안쪽 등
  //  차로 긴 변 옆에 칸 깊이(5m)만큼 빈 띠가 남는다 → 그 차로를 보는 직각 칸으로 채움(기둥·코어·램프·다른 칸 피해서, 2대 이상 이어질 때만)
  // (r550) 기둥 격자가 우선: 앞에서 차로에 걸려 뺐던 격자 기둥 중, 차로를 줄이거나 지운 뒤 이제 차로·램프·코어 등과 안 걸리는 것은 다시 세움
  //   (그 자리에 칸이 있으면 칸을 뺌). 그다음 섬 끝 칸 채우기가 기둥을 피해서 칸을 놓음.
  const restoreGridColumns = () => {
    if (globalThis.__noColRestore) return 0;
    const all = geo.columns.map(back);
    const blk = hard.concat(rampNoPark, aisles, keepClear, walkways).filter(Boolean);
    const back2 = all.filter((c) => !columns.some((q) => Math.abs(q.x - c.x) < 0.02 && Math.abs(q.y - c.y) < 0.02)
      && !blk.some((b) => overlapArea(c, b) > 0.001 || rectGap(c, b) < clr - 1e-6));
    if (!back2.length) return 0;
    columns = columns.concat(back2);
    const pad = back2.map((c) => ({ x: c.x - clr, y: c.y - clr, w: c.w + 2 * clr, d: c.d + 2 * clr }));
    stalls = stalls.filter((st) => !pad.some((c) => overlapArea(st, c) > 1e-4));
    return back2.length;
  };
  if (globalThis.__noIslandFill) restoreGridColumns();
  if (!globalThis.__noIslandFill) {
    let extra = islandFill(aisles);
    // (r546) 꼬리를 자른 경우: 자르지 않은 차로로 채운 칸이 더 많으면 자르지 않은 쪽으로(같으면 자른 쪽)
    if (aislesNoSpur && aislesNoSpur.length === aisles.length && aislesNoSpur.some((q, k) => q !== aisles[k])) {
      const ex0 = islandFill(aislesNoSpur);
      const ok0 = stalls.every((st) => stallReachable(st, aislesNoSpur));
      if (ok0 && ex0.length > extra.length) { aisles = aislesNoSpur; extra = ex0; }
    }
    if (restoreGridColumns()) extra = islandFill(aisles);
    if (extra.length) stalls = stalls.concat(extra);
  }
  // ③' 칸 종류(장애인·확장·친환경)
  let typeRules = stallRuleTargets({ ...(plate.stallRules || {}), placedStalls: stalls.length });
  const typed = assignStallTypes(stalls, typeRules, {
    convertExtended: !(plate.noExtConvert || globalThis.__noExtConvert),   // (r503) 줄 넓히기 비교 중에는 3→2 바꾸기를 끔
    plate, columns, blocks: [], cores, ramp, openings, gridX, gridY,
    avoid: rampPieces.concat(rampNoPark, keepClear.filter((z) => z && z.role !== "core-door" && z.role !== "core-front")),
    ecoAnchor: ecoAnchorOf(ramp, plate),
    reach: (rect) => stallReachable(rect, aisles),
  });
  // (r512) 칸 종류 정하며 넓히거나 다시 나눈 칸이 램프·도착 구역에 걸치면 뺌(마지막 안전장치)
  const avoidF = rampPieces.concat(rampNoPark, keepClear.filter((z) => z && z.role !== "core-door" && z.role !== "core-front"));
  stalls = typed.stalls.filter((st) => !columns.some((c) => overlapArea(st, c) > 0.001) && !avoidF.some((b) => b && overlapArea(st, b) > 0.05));
  // (r515) 칸 종류 단계·마지막 거르기에서 칸이 빠지면 확장형 필요 대수(30%)도 줄어듦 → 최종 대수로 다시 따져 넘치는 만큼 외톨이부터 일반 칸으로
  {
    try {
      const tg = stallRuleTargets({ ...(plate.stallRules || {}), placedStalls: stalls.length });
      trimExtendedTo(stalls, tg.extended, cores);
      const tl = tallyStallTypes(stalls, tg);   // 화면 «확장형 n/m»도 최종 칸 기준
      typed.counts = tl.counts; typed.targets = tl.targets || tg; typed.shortages = tl.shortages || [];
    } catch (e) { /* 그대로 */ }
  }
  // ⑤ 검사
  stampPortals(aisles, openings, ramp, plate);
  const issues = [];
  if (modSite) {
    issues.push(...modulePortalIssues(aisles, keepClear, modSite));
    issues.push(...moduleSlopeIssues(ramp, plate));
    issues.push(...moduleSiteIssues(ramp, plate));
    (modSite.issues || []).filter((i) => i.level === "error").forEach((i) => issues.push({ type: "ramp", label: i.text }));
  } else {
    issues.push(...portalIssues(aisles, openings, occRamps, plate));
    issues.push(...slopeIssues(occRamps, plate));
    issues.push(...siteIssues(occRamps, plate));
  }
  issues.push(...coreAccessIssues(cores, aisles, blockRects.concat(internal ? rampPieces : []), plate));
  const columnHits = stallColumnHits(stalls, columns, clr);
  if (columnHits > 0) issues.push({ type: "column", label: `주차칸-기둥 충돌 ${columnHits}건` });
  const overlapCount = countOverlaps({ stalls, aisles, columns }, cores, internal ? rampPieces : [], plate);
  if (overlapCount > 0) issues.push({ type: "overlap", label: `주차칸·차로·기둥·코어·램프가 겹치는 곳 ${overlapCount}곳` });
  typed.shortages.forEach((label) => issues.push({ type: "stallType", label }));
  // 구조: 바닥 점에서 가장 가까운 기둥·코어·벽까지 6m 넘는 넓이(1m 격자)
  let unsupported = 0;
  {
    const sup = columns.concat(cores, rampPieces, rampNoPark, blockRects);   // 평면 밖(꺾인 모서리) 경계 벽도 받침 · (r512) 모듈 램프도 자기 벽이 받음
    for (let px = 0.5; px < plate.width; px += 1) for (let py = 0.5; py < plate.depth; py += 1) {
      const dw = Math.min(px, py, plate.width - px, plate.depth - py);
      if (dw <= 6) continue;
      if (blockRects.some((b) => px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.d)) continue;
      if (!sup.some((s2) => Math.hypot(Math.max(s2.x - px, 0, px - (s2.x + s2.w)), Math.max(s2.y - py, 0, py - (s2.y + s2.d))) <= 6)) unsupported += 1;
    }
  }
  if (unsupported >= 20) issues.push({ type: "structure", label: `기둥 없는 넓은 구간 약 ${unsupported}㎡ — 가장 가까운 기둥·벽까지 6m가 넘습니다(보가 너무 길어짐).` });
  const adj = buildGraph(aisles);
  const deadEnds = deadEndCount(aisles, adj);
  if (!stalls.length) issues.push({ type: "empty", label: "주차칸이 하나도 들어가지 않습니다." });
  const connected = !issues.some((i) => i.type === "opening" || i.type === "ramp" || i.type === "network");
  const slopeOk = !issues.some((i) => i.type === "slope");
  const siteOk = !issues.some((i) => i.type === "site");
  const plateArea = plate.width * plate.depth;
  const aisleRatio = plateArea ? round3(aisleArea(aisles, plate) / plateArea) : 0;
  const valid = connected && columnHits === 0 && slopeOk && overlapCount === 0 && stalls.length > 0;
  const drives = buildArrows(plate, aisles, openings, ramp, "ccw", false);
  const route = drives.map((seg) => ({ x: seg.x1, y: seg.y1 }));
  // 빈 땅(20㎡↑)
  let voidArea = 0;
  {
    const gg = 0.5; const nx = Math.ceil(plate.width / gg); const ny = Math.ceil(plate.depth / gg);
    const occ = new Uint8Array(nx * ny);
    const mark = (r2) => { if (!r2) return; const a0 = Math.max(0, Math.floor(r2.x / gg)); const b0 = Math.max(0, Math.floor(r2.y / gg)); const a1 = Math.min(nx, Math.ceil((r2.x + r2.w) / gg)); const b1 = Math.min(ny, Math.ceil((r2.y + r2.d) / gg)); for (let a = a0; a < a1; a += 1) for (let b = b0; b < b1; b += 1) occ[a * ny + b] = 1; };
    stalls.forEach(mark); aisles.forEach(mark); cores.forEach(mark); rampPieces.forEach(mark); keepClear.forEach(mark); blockRects.forEach(mark);
    const seen = new Uint8Array(nx * ny);
    for (let i0 = 0; i0 < nx * ny; i0 += 1) {
      if (occ[i0] || seen[i0]) continue;
      seen[i0] = 1; const st2 = [i0]; let cnt = 0;
      while (st2.length) { const i = st2.pop(); cnt += 1; const a = Math.floor(i / ny); const b = i % ny; [a > 0 ? i - ny : -1, a < nx - 1 ? i + ny : -1, b > 0 ? i - 1 : -1, b < ny - 1 ? i + 1 : -1].forEach((j) => { if (j >= 0 && !occ[j] && !seen[j]) { seen[j] = 1; st2.push(j); } }); }
      if (cnt * gg * gg >= 20) voidArea += cnt * gg * gg;
    }
    voidArea = Math.round(voidArea);
  }
  const rejected = valid ? null : rejectReason({ connected, aisleWidthOk: true, columnHits, slopeOk, siteOk, overlapCount });
  const gfPerim = stalls.length ? stalls.filter((st) => st.phase === "perimeter").length / stalls.length : 0;
  const gfLoop = ["s", "n", "w", "e"].every((side) => aisles.some((a) => a.role === "ring" && a.side === side)) || aisles.filter((a) => a.role === "ring").length >= 3;
  const gfSimilarity = Math.round(clamp(gfPerim, 0, 1) * 40 + (gfLoop ? 30 : 0) + 30);
  const gfMinAisle = Math.min(AISLE, ...aisles.filter((a) => a.role === "ring" || a.role === "interior").map((a) => Math.min(a.w, a.d)));
  const spec = { axis: opt.axis, engine: "gridFirst", gridFirst: true, k: opt.k, walls: opt.walls, wallSplit: opt.wallSplit, xShift: opt.xShift, xAnchor: opt.xAnchor, insetLo: opt.insetLo, insetHi: opt.insetHi, ends: opt.ends, lanes: opt.lanes, zoneSide: opt.zoneSide, zoneK: opt.zoneK, dist: opt.dist, strip: opt.strip, stripK: opt.stripK, single: opt.single, stripSplit: opt.stripSplit, rampPlacement: placement };
  return {
    stalls: stalls.map((st, i) => ({ ...st, no: i + 1 })),
    aisles, walkways, columns, drives, route, issues, connected,
    axis: opt.axis, fixedAlong: opt.axis === "x" ? "가로" : "세로", flexAlong: opt.axis === "x" ? "세로" : "가로",
    gridX, gridY, cores, openings, ramps: [ramp], plate: { ...plate, blockRects, keepClear }, keepClear,
    moduleSite: modSite, spec, bay: null, columnConflicts: [], clearance: clearanceMark(stalls, columns),
    metrics: {
      stalls: stalls.length, areaPerStall: stalls.length ? round3(plateArea / stalls.length) : 0, aisleRatio, connected,
      columnHits, deadEnds, similarity: gfSimilarity, overlapCount, isolatedAisles: 0, gridDropped: 0, unsupported, voidArea, slopeOk, siteOk,
      valid: valid && siteOk, perimeterRatio: round3(gfPerim), tripleRatio: 1, hasLoop: gfLoop,
      stallTypes: typed.counts, stallTargets: typed.targets, shortages: typed.shortages,
      extShort: Math.max(0, ((typed.targets && typed.targets.extended) || 0) - ((typed.counts && typed.counts.extended) || 0)),
      trimmedAisles: gfTrimmed, minAisleWidth: round3(gfMinAisle), unreachable: 0, coreAisle: false,
      rampKind: shape.kind, rampTotal: shape.total, rampSegments: shape.segments,
      rampLowerSlope: shape.kind === "straight" && ramp ? rampMainSlope(ramp.length, rampTransitions(plate, "lower"), floorHeightOf(plate)) : null,
      rejected,
    },
  };
}

/** 격자 우선 엔진: 축 2 × 맞댄 줄 수 2 × 빈 띠 위치 3 × 격자 밀기 3 을 돌려 가장 나은 안(축별 하나). */
/** (2026-11-30) 기둥·코어 고정 배치: 화면의 기둥 격자(coreGridLines)와 코어를 그대로 두고 차로 틈·칸만 고른다. 축별 최선 1안. */
export const __fixedGeo = (W,D,P,o) => fixedGridGeometry(W,D,P,o);
export function fixedGridVariants(input) {
  const raw = input.plate || input;
  STALL_D = extendedRequired(raw) ? STALL_D_EXTENDED : STALL_D_GENERAL;
  const plate = normalizePlate(raw);
  const { gx, gy } = coreGridLines(plate);
  const cwg = plate.columnWidth || COLUMN; const cdg = plate.columnDepth || cwg;
  const clrg = plate.minClear == null ? 0.05 : plate.minClear;
  const g0 = edgeGap(plate);
  const lockedInput = { ...input, lockCores: true, lockRamp: input.lockRamp !== false };
  let obs = [];
  try {
    const occ = occupancyRamps((input.ramps || []).map((r0) => ({ ...r0, placement: r0.placement || input.rampPlacement || "internal" })), plate, plate.lowerRampMode || input.lowerRampMode || "alternate");
    obs = occ.flatMap((o) => (rampShape(o, plate).pieces || []).concat(approachAisle(o, plate) || [], rampEntryAisle(o, plate) || []));
  } catch (e) { obs = []; }
  const cores = (input.cores || []).filter(Boolean);
  let rampPiecesAll = []; let rampLips = [];
  try {
    const occ = occupancyRamps((input.ramps || []).map((r0) => ({ ...r0, placement: r0.placement || input.rampPlacement || "internal" })), plate, plate.lowerRampMode || input.lowerRampMode || "alternate");
    rampPiecesAll = occ.flatMap((o) => { const pc = rampShape(o, plate).pieces || []; return pc.length ? pc : (o.modules && o.modules.length ? moduleRects(o) : []); }).filter((p) => p.x + p.w > 0 && p.y + p.d > 0 && p.x < plate.width && p.y < plate.depth);
    rampLips = occ.flatMap((o) => {
      const sh = rampShape(o, plate);
      const lips = (sh.mouths && sh.mouths.length) ? sh.mouths.filter((m) => !m.exterior).map((m) => m.lip || innerLipAt(o, plate, m.u)) : [innerLip(o, plate)];
      return [].concat(approachAisle(o, plate) || [], rampEntryAisle(o, plate) || [], lips.filter(Boolean));
    }).filter((p) => p && p.x + p.w > 0 && p.y + p.d > 0 && p.x < plate.width && p.y < plate.depth);
  } catch (e) { rampPiecesAll = []; rampLips = []; }
  obs = obs.concat(cores, plate.blockRects || []).filter((p) => p && p.x + p.w > 0 && p.y + p.d > 0 && p.x < plate.width && p.y < plate.depth);
  const out = [];
  ["x", "y"].forEach((axis) => {
    const T = axis === "y";
    const sw = (r) => (T ? { x: r.y, y: r.x, w: r.d, d: r.w } : r);
    const fx = T ? gy : gx; const fy = T ? gx : gy;
    const W = T ? plate.depth : plate.width; const D = T ? plate.width : plate.depth;
    const P = { g: g0, SW: Number(plate.stallWidth) > 0 ? Number(plate.stallWidth) : STALL_W, SD: STALL_D, A: AISLE, cw: T ? cdg : cwg, cd: T ? cwg : cdg, clr: clrg, B: Number(plate.spacing) || 8.1 , SWX: extendedRequired(raw) ? STALL_W_EXTENDED : 0 };
    const coresF = cores.map(sw); const obsF = obs.map(sw);
    const blocksF = (plate.blockRects || []).map(sw);
    const removedF = (raw.removedCols || []).map((k) => { const [a, b] = String(k).split(",").map(Number); return T ? `${b},${a}` : `${a},${b}`; });
    const hardF = cores.concat(rampPiecesAll, plate.blockRects || []).map(sw); const apF = rampLips.map(sw);
    // (r535) 접근 차로(진입·도착 구역)의 옆선 — 차로를 이 선에 맞춘 후보도 만듦
    const zoneF = apF.filter((ap) => Math.max(ap.w, ap.d) >= 4 && Math.min(ap.w, ap.d) >= 4);
    const snapEF = zoneF.length ? { ys: [...new Set(zoneF.flatMap((ap) => [round3(ap.y), round3(ap.y + ap.d)]))], xs: [...new Set(zoneF.flatMap((ap) => [round3(ap.x), round3(ap.x + ap.w)]))] } : null;
    const okGap = (lines, j, colT, len) => {
      const lo = lines[j] + (lines[j] <= g0 + 1e-6 ? 0 : colT / 2 + clrg);
      const hi = lines[j + 1] - (lines[j + 1] >= len - g0 - 1e-6 ? 0 : colT / 2 + clrg);
      return hi - lo >= AISLE - 1e-6 ? hi - lo : 0;
    };
    const yGaps = []; for (let j = 0; j + 1 < fy.length; j += 1) if (okGap(fy, j, P.cd, D)) yGaps.push(j);
    const xGaps = []; for (let j = 0; j + 1 < fx.length; j += 1) if (okGap(fx, j, P.cw, W)) xGaps.push(j);
    if (yGaps.length < 2 || xGaps.length < 2) return;
    const cws = [...new Set(xGaps.slice(0, 2))]; const cwe = [...new Set(xGaps.slice(-2))];
    const innerX = xGaps.slice(2, -2);
    const midOpts = [[]].concat((plate.blockRects || []).length || innerX.length > 8 ? innerX.map((j) => [j]) : []);
    const cands = [];
    const subsets = [];
    const SDmin = STALL_D - 2;   // 두 차로 틈 사이 기둥 칸이 이보다 좁으면 칸 줄이 안 들어감(어림)
    const rec = (start, acc) => {
      if (acc.length >= 2) subsets.push(acc.slice());
      if (acc.length >= 7) return;
      for (let i = start; i < yGaps.length; i += 1) {
        // 붙은 틈에 차로 두 개는 사이에 칸 줄이 못 들어감 — 건너뜀
        if (acc.length && fy[yGaps[i]] - fy[acc[acc.length - 1] + 1] < SDmin) continue;
        acc.push(yGaps[i]); rec(i + 1, acc); acc.pop();
      }
    };
    if (yGaps.length <= 8) rec(0, []);
    else {
      // 틈이 많으면 규칙적인 무늬만: 시작 틈 s에서 k칸마다(2·3) — 실무 평면은 차로·맞댄 줄이 번갈아 반복
      const seen2 = new Set();
      for (let st = 0; st < yGaps.length; st += 1) for (const k of [2, 3]) {
        const sub = [];
        for (let i = st; i < yGaps.length; i += k) sub.push(yGaps[i]);
        for (let drop = 0; drop <= 1; drop += 1) {
          const sb = drop ? sub.slice(0, -1) : sub;
          const key = sb.join(",");
          if (sb.length >= 2 && !seen2.has(key)) { seen2.add(key); subsets.push(sb); }
        }
      }
    }
    subsets.forEach((sub) => {
      // 틈 가운데 + 자동 맞춤(벽 줄·맞댄 두 줄이 들어가게) 두 가지
      const aligns = [sub.map((j) => ({ j, a: 0.5 })), Object.assign(sub.map((j) => ({ j, a: 0.5 })), { auto: true })];
      aligns.forEach((aisles) => cws.forEach((c0) => cwe.forEach((c1) => [0, 0.5].forEach((a0) => [0.5, 1].forEach((a1) => {
        if (c1 <= c0) return;
        // 가로지르는 차로는 틈 가운데 또는 벽 쪽 끝 줄에 붙게(끝 세로 칸이 차로에 닿도록)
        // (2026-12-02) extK = 1: 맨 바깥 가로 차로가 램프 입구(진입·도착 구역)보다 안쪽이면 양 끝 세로 차로를 입구까지 늘인 안도 봄
        //  (램프 바로 밑 칸에 가로 차로를 두면 램프 구역에 잘려 가운데 덩어리 윗줄이 버려짐 → 한 칸 아래 차로 + 세로 차로 연장)
        for (const mid of midOpts) for (const extK of [0, 1]) {
        let o = { axis, fixed: true, fx, fy, aisles, autoAlign: Boolean(aisles.auto), cw0: c0, cw1: c1, a0, a1, cwMid: mid, coresF: coresF.concat(blocksF), removed: removedF };
        if (extK) {
          const js = aisles.map((q) => q.j);
          const yT = fy[Math.min(...js)]; const yB = fy[Math.max(...js) + 1];
          const out2 = apF.filter((ap) => ap.y + ap.d > yB + 0.5 || ap.y < yT - 0.5);
          if (!out2.length) continue;
          o = { ...o, extTo: [Math.max(P.g, Math.min(...out2.map((ap) => ap.y))), Math.min(D - P.g, Math.max(...out2.map((ap) => ap.y + ap.d)))] };
        }
        const geo = fixedGridGeometry(W, D, P, o);
        if (!geo) continue;
        // 코어가 차로 한가운데를 끊으면 안 됨(차로 끝을 막는 건 실무에서도 흔함 — 계단실이 차로 끝에)
        {
          const aisP = geo.aisles.flatMap((ai) => blocksF.reduce((parts, b) => parts.flatMap((part) => cutBlock(part, b, "internal")), [ai]));
          if (aisP.some((a) => coresF.some((c) => overlapArea(a, c) > 1 && cutBlock(a, c, "internal").filter((q) => Math.max(q.w, q.d) > AISLE).length > 1))) continue;
        }
        // 장애물(램프·코어)에 잘린 차로망의 주 덩어리에 앞이 닿는 칸만 셈 + 램프 입구가 그 덩어리에 닿는지
        const cutA = geo.aisles.flatMap((ai) => hardF.reduce((parts, piece) => parts.flatMap((part) => cutBlock(part, piece, "internal")), [ai]));
        const net = cutA.concat(apF.map((ap) => ({ ...ap })));
        let mainA = net;
        try {
          const grp = componentGroups(net);
          const ar = (gq) => gq.reduce((s3, i) => s3 + net[i].w * net[i].d, 0);
          const mi = new Set((grp.sort((u, v) => ar(v) - ar(u))[0]) || []);
          mainA = net.filter((_, i) => mi.has(i));
        } catch (e) { mainA = net; }
        const front = (st) => (st.aisle === "n" ? { x: st.x, y: st.y + st.d, w: st.w, d: 0.4 } : st.aisle === "s" ? { x: st.x, y: st.y - 0.4, w: st.w, d: 0.4 }
          : st.aisle === "e" ? { x: st.x + st.w, y: st.y, w: 0.4, d: st.d } : { x: st.x - 0.4, y: st.y, w: 0.4, d: st.d });
        let q = 0;
        geo.stalls.forEach((st) => {
          if (obsF.some((b) => overlapArea(st, b) > 0.01)) return;
          if (mainA.some((ai) => overlapArea(ai, front(st)) > 0.2)) q += 1;
        });
        apF.forEach((ap) => { const ex = { x: ap.x - 0.1, y: ap.y - 0.1, w: ap.w + 0.2, d: ap.d + 0.2 }; if (!mainA.some((ai) => overlapArea(ai, ex) > 0.3)) q -= 40; });
        // 램프 몸체·입구(접근 차로)에 걸리는 기둥은 램프 쪽 문제라 «잃은 기둥» 셈에서 뺌
        cands.push({ q, o, nCols: geo.columns.filter((c) => !hardF.concat(apF).some((h) => overlapArea(c, h) > 1e-4)).length });
        }
      })))));
    });
    cands.sort((u, v) => v.q - u.q);
    let best = null;
    // 상위 후보 + 가운데 가로지르는 차로 종류마다 최선 2개(막다른 차로를 없애는 안이 대수 어림에선 밀릴 수 있어)
    // (2026-12-02) 램프 입구까지 세로 차로를 늘인 안(extTo)은 따로 상위 몇 개만 — 기존 후보를 밀어내지 않게
    const nPick = globalThis.__fxN || 24;
    const pick = cands.filter((c) => !c.o.extTo).slice(0, nPick).concat(cands.filter((c) => c.o.extTo).slice(0, Math.max(2, Math.ceil(nPick / 3))));
    const byMid = new Map();
    cands.forEach((c) => { const k = JSON.stringify(c.o.cwMid || []); const l = byMid.get(k) || []; if (l.length < 2) { l.push(c); byMid.set(k, l); } });
    byMid.forEach((l) => l.forEach((c) => { if (!pick.includes(c)) pick.push(c); }));
    // (r537) 빠진 고정 기둥 자리(평면 좌표 중심점) — 평면에서 빨간 점으로 깜빡여 알려 줌
    const lostMarks = (o, r) => {
      try {
        const geo = fixedGridGeometry(W, D, P, o);
        if (!geo) return [];
        const keepCols = geo.columns.filter((col) => !hardF.concat(apF).some((h) => overlapArea(col, h) > 1e-4)).map(sw);
        return keepCols.filter((col) => !(r.columns || []).some((k) => Math.abs((k.x + k.w / 2) - (col.x + col.w / 2)) < 0.3 && Math.abs((k.y + k.d / 2) - (col.y + col.d / 2)) < 0.3))
          .map((col) => ({ x: round3(col.x + col.w / 2), y: round3(col.y + col.d / 2) }));
      } catch (e) { return []; }
    };
    const near = [];
    let bestNP = null;
    for (const c of pick) {
      let r = null;
      try { r = gridFirstLayout({ ...lockedInput, plate: { ...raw } }, c.o); } catch (e) { r = null; }
      if (!r) continue;
      r.metrics.deadEnds = gfDeadEnds(r);
      r.metrics.loop = gfHasLoop(r);
      const lost = Math.max(0, c.nCols - (r.columns || []).length);   // 고정 기둥이 빠지면(차로·램프에 걸림) 안 됨
      r.metrics.lostColumns = lost;
      if (lost > 0) r.issues = (r.issues || []).concat([{ type: "notice", label: `고정 기둥 ${lost}개가 램프·접근 차로에 걸립니다.`, lostCols: true, c, r }]);
      const sc = scoreLayout(r) - r.metrics.deadEnds * 300 - lost * 300;
      // (2026-12-02) 막다른 차로 없는 안이 하나라도 있으면 그게 먼저(대수가 많아도 막다른 차로가 있으면 뒤로)
      // (r540) 순환(차로가 한 바퀴로 닫힘)까지 되는 안이 맨 먼저 — 막다른 차로만 없는 ㄷ자는 그다음
      const ok0 = r.metrics.deadEnds > 0 || !r.metrics.valid ? 0 : (r.metrics.loop ? 2 : 1);
      if (ok0 === 1) near.push({ sc, r, ok0, c, lost });
      const okN = ok0 ? 1 : 0;
      if (!bestNP || okN > bestNP.okN || (okN === bestNP.okN && sc > bestNP.sc)) bestNP = { sc, r, okN, c };
      if (!best || ok0 > best.ok0 || (ok0 === best.ok0 && sc > best.sc)) best = { sc, r, ok0, c };
    }
    // (r540) 순환을 따지지 않았을 때의 최선안을 램프 구역 선에 맞춰 보면 한 바퀴로 닫히는 경우 → 그게 더 많으면 그걸로
    if (best && bestNP && bestNP !== best && bestNP.okN && snapEF && !globalThis.__noSnapE) {
      try {
        const o2 = { ...bestNP.c.o, snapE: snapEF };
        const r2 = gridFirstLayout({ ...lockedInput, plate: { ...raw } }, o2);
        if (r2) {
          r2.metrics.deadEnds = gfDeadEnds(r2);
          r2.metrics.loop = gfHasLoop(r2);
          const lost2 = Math.max(0, bestNP.c.nCols - (r2.columns || []).length);
          r2.metrics.lostColumns = lost2;
          if (r2.metrics.valid && !(r2.metrics.deadEnds > 0) && r2.metrics.loop && (best.ok0 < 2 || (r2.metrics.stalls || 0) > (best.r.metrics.stalls || 0))) {
            if (lost2 > 0) r2.issues = (r2.issues || []).concat([{ type: "notice", label: `고정 기둥 ${lost2}개가 램프·접근 차로에 걸립니다.`, lostCols: true, c: { o: o2 }, r: r2 }]);
            best = { sc: scoreLayout(r2) - lost2 * 300, r: r2, ok0: 2, c: { ...bestNP.c, o: o2 } };
          }
        }
      } catch (e) { /* 그대로 */ }
    }
    // (r540) ㄷ자(순환X) 후보 중 점수가 더 높은 것은 차로를 램프 진입 구역 선에 맞추면(snapE) 한 바퀴로 닫히는 경우가 많음 → 상위 몇 개만 다시 해 봄
    if (best && snapEF && !globalThis.__noSnapE) {
      near.filter((u) => best.ok0 < 2 || u.sc > best.sc).sort((u, v) => v.sc - u.sc).slice(0, 6).forEach((u) => {
        try {
          const o2 = { ...u.c.o, snapE: snapEF };
          const r2 = gridFirstLayout({ ...lockedInput, plate: { ...raw } }, o2);
          if (!r2) return;
          r2.metrics.deadEnds = gfDeadEnds(r2);
          r2.metrics.loop = gfHasLoop(r2);
          if (!r2.metrics.valid || r2.metrics.deadEnds > 0 || !r2.metrics.loop) return;
          const lost2 = Math.max(0, u.c.nCols - (r2.columns || []).length);
          r2.metrics.lostColumns = lost2;
          const sc2 = scoreLayout(r2) - lost2 * 300;
          if (best.ok0 < 2 || sc2 > best.sc) {
            if (lost2 > 0) r2.issues = (r2.issues || []).concat([{ type: "notice", label: `고정 기둥 ${lost2}개가 램프·접근 차로에 걸립니다.`, lostCols: true, c: { o: o2 }, r: r2 }]);
            best = { sc: sc2, r: r2, ok0: 2, c: { ...u.c, o: o2 } };
          }
        } catch (e) { /* 그대로 */ }
      });
    }
    // (r535) 고른 안을 램프 진입·도착 구역 선에 차로를 맞춘 판으로 한 번 더 — 대수·막다른 차로·기둥이 그대로(이상)면 그걸로
    if (best && snapEF && !globalThis.__noSnapE) {
      try {
        const o2 = { ...best.c.o, snapE: snapEF };
        const r2 = gridFirstLayout({ ...lockedInput, plate: { ...raw } }, o2);
        if (r2) {
          r2.metrics.deadEnds = gfDeadEnds(r2);
          r2.metrics.loop = gfHasLoop(r2);
          const lost2 = Math.max(0, best.c.nCols - (r2.columns || []).length);
          r2.metrics.lostColumns = lost2;
          const ok2 = r2.metrics.deadEnds > 0 || !r2.metrics.valid ? 0 : (r2.metrics.loop ? 2 : 1);
          const sc2 = scoreLayout(r2) - r2.metrics.deadEnds * 300 - lost2 * 300;
          if (ok2 >= best.ok0 && (r2.metrics.stalls || 0) >= (best.r.metrics.stalls || 0) && lost2 <= (best.r.metrics.lostColumns || 0) && sc2 >= best.sc - 2) {
            if (lost2 > 0) r2.issues = (r2.issues || []).concat([{ type: "notice", label: `고정 기둥 ${lost2}개가 램프·접근 차로에 걸립니다.`, lostCols: true, c: { o: o2 }, r: r2 }]);
            best = { sc: sc2, r: r2, ok0: ok2, c: { ...best.c, o: o2 } };
          }
        }
      } catch (e) { /* 그대로 */ }
    }
    if (best && best.r.metrics.valid && !best.r.metrics.loop) {
      best.r.issues = (best.r.issues || []).concat([{ type: "notice", label: "차로가 한 바퀴로 이어지지 않아요(순환 동선 없음) — 나가는 차가 들어오는 차와 같은 차로에서 마주칩니다. 램프·코어 위치나 기둥 격자를 바꿔 보세요." }]);
    }
    if (best) {
      // 고른 안에만 빠진 기둥 자리 계산(후보마다 하면 느림) — 임시로 단 c·r은 떼어냄
      best.r.issues = (best.r.issues || []).map((it) => {
        if (!it || !it.lostCols) return it;
        const { c: ci, r: ri, lostCols, ...rest } = it;
        return ri === best.r ? { ...rest, marks: lostMarks(ci.o, best.r) } : rest;
      });
      best.r.spec = { ...best.r.spec, engine: "gridFirst", fixedGrid: true, axis };
      out.push(best.r);
    }
  });
  return out;
}

// 같은 입력이면 직전 결과 재사용(최적화 → 대안 목록에서 두 번 부름)
// 칸을 받는 차로(순환·안쪽 차로) 중 한쪽 끝만 이어진 것 — 램프·출입구로 가는 접근 차로는 셈에서 뺌
/** (r540) 차로가 한 바퀴로 닫혀 있나(순환): 접근 차로 뺀 차로들의 가장 큰 덩어리에 고리(간선 수 ≥ 꼭짓점 수)가 있으면 true */
function gfHasLoop(r) {
  // 순환 판정: 차로(접근차로·램프 제외)들의 합집합이 가운데 섬(주차블록)을 한 바퀴 감싸면 순환.
  // 겹치는 차로 조각끼리 생기는 가짜 사이클을 피하려고 격자 래스터 + 바깥 채우기로 '구멍'을 찾는다.
  if (!r || !r.aisles) return false;
  // 램프 발치 6m 평지(approach)는 실제로 차가 도는 바닥이므로 포함, 경사로 몸통은 포함하지 않는다.
  const A = r.aisles.filter((a) => a && Math.min(a.w, a.d) >= AISLE - 0.6);
  if (A.length < 3) return false;
  const h = 0.5;
  const x0 = Math.min(...A.map((a) => a.x)) - h * 2, y0 = Math.min(...A.map((a) => a.y)) - h * 2;
  const x1 = Math.max(...A.map((a) => a.x + a.w)) + h * 2, y1 = Math.max(...A.map((a) => a.y + a.d)) + h * 2;
  const nx = Math.ceil((x1 - x0) / h), ny = Math.ceil((y1 - y0) / h);
  if (nx * ny > 400000) return false;
  const g = new Uint8Array(nx * ny);
  A.forEach((a) => {
    const i0 = Math.max(0, Math.floor((a.x - x0) / h)), i1 = Math.min(nx - 1, Math.ceil((a.x + a.w - x0) / h) - 1);
    const j0 = Math.max(0, Math.floor((a.y - y0) / h)), j1 = Math.min(ny - 1, Math.ceil((a.y + a.d - y0) / h) - 1);
    for (let j = j0; j <= j1; j += 1) for (let i = i0; i <= i1; i += 1) g[j * nx + i] = 1;
  });
  const q = [0]; g[0] = 2;
  while (q.length) {
    const c = q.pop(); const i = c % nx, j = (c - i) / nx;
    [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([di, dj]) => {
      const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) return;
      const k = jj * nx + ii; if (g[k] === 0) { g[k] = 2; q.push(k); }
    });
  }
  let hole = 0;
  for (let k = 0; k < g.length; k += 1) if (g[k] === 0) hole += 1;
  return hole * h * h >= 20; // 20㎡ 이상 섬을 감싸야 순환으로 인정
}

function gfDeadEnds(r) {
  if (!r || !r.aisles) return 0;
  const A = r.aisles;
  const touch = (a, b) => {
    const e = 0.05;
    return Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > -e && Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y) > -e
      && overlapArea({ x: a.x - e, y: a.y - e, w: a.w + 2 * e, d: a.d + 2 * e }, b) > 0.3;
  };
  let n = 0;
  A.forEach((a, i) => {
    if (!(a.role === "ring" || a.role === "interior")) return;
    if ((a.portals || []).length) return;
    const long = Math.max(a.w, a.d);
    if (long < AISLE + 1) return;                      // 짧은 연결 조각은 제외
    const horiz = a.w >= a.d;
    // 양 끝(길이 방향 끝 1m)에 다른 차로가 닿는지
    // 끝에서 차로 폭+1m 안에 다른 차로가 닿으면 이어진 것(교차점 너머 짧은 꼬리는 막다른 차로로 안 봄)
    const L1 = Math.min(long / 2, AISLE + 1);
    const endA = horiz ? { x: a.x - 0.1, y: a.y, w: L1, d: a.d } : { x: a.x, y: a.y - 0.1, w: a.w, d: L1 };
    const endB = horiz ? { x: a.x + a.w - L1 + 0.1, y: a.y, w: L1, d: a.d } : { x: a.x, y: a.y + a.d - L1 + 0.1, w: a.w, d: L1 };
    const hitEnd = (e2) => A.some((b, j) => j !== i && touch(e2, b));
    // 끝이 벽에 닿거나 막혀도, 그 끝 근처 1m 안에서 다른 차로와 만나면 이어진 것
    if (!hitEnd(endA) || !hitEnd(endB)) n += 1;
  });
  return n;
}
let GF_LAST = { key: "", val: null };
export function gridFirstVariants(input) {
  let key = "";
  try {
    key = JSON.stringify([input.plate, input.cores, input.ramps, input.openings, input.rampPlacement, input.entranceMode, input.lockRamp, input.lockCores, input.lowerRampMode, input.rampForm, input.circulation]);
  } catch (e) { key = ""; }
  if (key && GF_LAST.key === key && GF_LAST.val) return GF_LAST.val.map((v) => structuredClone(v));
  let val = gridFirstVariantsRaw(input);
  // 램프를 고정하지 않았고 동선이 안 이어지면(램프 끝이 코어 사이에 갇힘 등) 램프를 변 따라 조금씩 옮겨 다시
  if (!val.some((v) => v.metrics.valid) && !input.lockRamp && (input.ramps || []).length === 1 && Number.isFinite(input.ramps[0].t) && !(input.ramps[0].modules || []).length) {
    const r0 = input.ramps[0];
    const pl = normalizePlate(input.plate || input);
    const along = r0.edge === "w" || r0.edge === "e" ? pl.depth : pl.width;
    const c0 = edgeGap(pl) + STALL_D + AISLE / 2;      // 벽 줄 앞 바깥 차로 한가운데(램프가 차로 줄 위에 놓이게)
    const ts = [c0, along - c0, r0.t + 3, r0.t - 3, r0.t + 6, r0.t - 6].filter((t) => t > AISLE / 2 && t < along - AISLE / 2);
    for (const t of ts) {
      const alt = gridFirstVariantsRaw({ ...input, ramps: [{ ...r0, t }], lockRamp: true });
      if (alt.some((v) => v.metrics.valid)) { val = alt; break; }
    }
  }
  if (key) GF_LAST = { key, val: val.map((v) => structuredClone(v)) };
  return val;
}
function gridFirstVariantsRaw(input) {
  const raw = input.plate || input;
  STALL_D = extendedRequired(raw) ? STALL_D_EXTENDED : STALL_D_GENERAL;
  const plate = normalizePlate(raw);
  const out = [];
  ["x", "y"].forEach((axis) => {
    const D = axis === "x" ? plate.depth : plate.width;
    const Din = D - 2 * edgeGap(plate);
    let best = null;
    const cands = [];
    const zoneOpts = [{}];
    ["e", "w"].forEach((zoneSide) => [0, 1, 2].forEach((zoneK) => zoneOpts.push({ zoneSide, zoneK })));
    [0, 1, 2, 3].forEach((single) => zoneOpts.push({ single }));
    if (globalThis.__gfStrip) ["n", "s"].forEach((strip) => [0, 1, 2, 3].forEach((stripK) => [0, 0.5, 1].forEach((stripSplit) => zoneOpts.push({ strip, stripK, stripSplit }))));
    const Tg = axis === "y";
    const Wg = Tg ? plate.depth : plate.width; const Dg = Tg ? plate.width : plate.depth;
    const cwg = plate.columnWidth || COLUMN; const cdg = plate.columnDepth || cwg;
    const clrg = plate.minClear == null ? 0.05 : plate.minClear;
    const Pg = { g: edgeGap(plate), SW: STALL_W, SD: STALL_D, A: AISLE, cw: Tg ? cdg : cwg, cd: Tg ? cwg : cdg, clr: clrg, B: Math.max(3 * STALL_W + cwg + 2 * clrg, Number(plate.spacing) || 8.1) };
    let obsT = []; let apT = [];
    try {
      const occ = occupancyRamps((input.ramps || []).map((r0) => ({ ...r0, placement: r0.placement || input.rampPlacement || "internal" })), plate, plate.lowerRampMode || input.lowerRampMode || "alternate");
      obsT = occ.flatMap((o) => (rampShape(o, plate).pieces || []).concat(approachAisle(o, plate) || [], rampEntryAisle(o, plate) || []));
      apT = occ.flatMap((o) => {
        const sh = rampShape(o, plate);
        const lips = (sh.mouths && sh.mouths.length) ? sh.mouths.filter((m) => !m.exterior).map((m) => m.lip || innerLipAt(o, plate, m.u)) : [innerLip(o, plate)];
        return [].concat(approachAisle(o, plate) || [], rampEntryAisle(o, plate) || [], lips.filter(Boolean));
      })
        .filter((p) => p && p.x + p.w > 0 && p.y + p.d > 0 && p.x < plate.width && p.y < plate.depth)
        .map((r) => (Tg ? { x: r.y, y: r.x, w: r.d, d: r.w } : r));
    } catch (e) { obsT = []; }
    const coresT = (input.cores || []).filter(Boolean).map((r) => (Tg ? { x: r.y, y: r.x, w: r.d, d: r.w } : r));
    let endInsets = {};
    let hardT = [];
    try {
      const occ2 = occupancyRamps((input.ramps || []).map((r0) => ({ ...r0, placement: r0.placement || input.rampPlacement || "internal" })), plate, plate.lowerRampMode || input.lowerRampMode || "alternate");
      hardT = occ2.flatMap((o) => (rampShape(o, plate).pieces || []));
    } catch (e) { hardT = []; }
    hardT = hardT.concat((input.cores || []).filter(Boolean), plate.blockRects || [])
      .filter((p) => p && p.x + p.w > 0 && p.y + p.d > 0 && p.x < plate.width && p.y < plate.depth)
      .map((r) => (Tg ? { x: r.y, y: r.x, w: r.d, d: r.w } : r));
    {
      // 줄 방향 양 끝 벽에 붙은 램프(벽에서 칸 깊이 안에 시작) → 그 끝 띠를 램프 폭까지 넓힘
      const gq = edgeGap(plate); let lo = 0; let hi = 0;
      hardT.filter((p) => p.d >= 2 * AISLE && !(input.cores || []).some((c) => c && Math.abs((Tg ? c.y : c.x) - p.x) < 1e-6 && Math.abs((Tg ? c.d : c.w) - p.w) < 1e-6)).forEach((p) => {
        if (p.x <= gq + STALL_D && p.x + p.w > gq + STALL_D - 0.01 && p.x + p.w - gq <= STALL_D + 3) lo = Math.max(lo, p.x + p.w - gq);
        if (p.x + p.w >= Wg - gq - STALL_D && p.x < Wg - gq - STALL_D + 0.01 && Wg - gq - p.x <= STALL_D + 3) hi = Math.max(hi, Wg - gq - p.x);
      });
      endInsets = { ...(lo > STALL_D ? { insetLo: round3(lo) } : {}), ...(hi > STALL_D ? { insetHi: round3(hi) } : {}) };
    }
    obsT = obsT.concat((input.cores || []).filter(Boolean), plate.blockRects || [])
      .filter((p) => p && p.x + p.w > 0 && p.y + p.d > 0 && p.x < plate.width && p.y < plate.depth)
      .map((r) => (Tg ? { x: r.y, y: r.x, w: r.d, d: r.w } : r));
    for (const walls of ["both", "s", "n"]) {
      const nW = walls === "both" ? 2 : 1;
      const kMax = Math.floor((Din - nW * STALL_D - AISLE) / (2 * STALL_D + AISLE) + 1e-6);
      for (const k of [kMax, kMax - 1]) {
        if (k < 0) continue;
        // 남는 깊이 배분 후보: 고르게 + 코어·램프 변에 차로 변이 딱 맞는 자리(차로가 코어를 자르지 않고 코어 문 앞을 지나게)
        const splits = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
        const coreSplits = new Set();
        {
          const g0 = edgeGap(plate); const SDv = STALL_D; const Av = AISLE;
          const wS = walls !== "n"; const wN = walls !== "s";
          const Tn = (wS ? SDv : 0) + (wN ? SDv : 0) + Av + k * (2 * SDv + Av);
          const left = Din - Tn;
          if (left > 0.05) {
            // 갈래 없이 쌓았을 때 차로 위치(빈 띠 0 기준)
            const aisleAt = []; let yy = g0 + (wS ? SDv : 0);
            aisleAt.push(yy); yy += Av;
            for (let i = 0; i < k; i += 1) { yy += 2 * SDv; aisleAt.push(yy); yy += Av; }
            let rampIn = [];
            try {
              const occ = occupancyRamps((input.ramps || []).map((r0) => ({ ...r0, placement: r0.placement || input.rampPlacement || "internal" })), plate, plate.lowerRampMode || input.lowerRampMode || "alternate");
              rampIn = occ.flatMap((o) => (rampShape(o, plate).pieces || [])).filter((p) => p.x + p.w > 0.5 && p.y + p.d > 0.5 && p.x < plate.width - 0.5 && p.y < plate.depth - 0.5);
              // 램프 입구 차로와 차로가 딱 맞게(어긋나면 그 폭만큼 칸 줄이 잘림)
              occ.forEach((o) => [].concat(approachAisle(o, plate) || [], rampEntryAisle(o, plate) || []).forEach((ap) => {
                const p0 = axis === "x" ? ap.y : ap.x;
                aisleAt.forEach((a0) => { const sh = p0 - a0; if (sh > -1e-6 && sh < left + 1e-6) splits.push(Math.round((Math.max(0, sh) / left) * 1000) / 1000); });
              }));
            } catch (e) { rampIn = []; }
            const obsAx = (input.cores || []).filter(Boolean).concat(rampIn).map((c) => (axis === "x" ? [c.y, c.y + c.d] : [c.x, c.x + c.w]));
            obsAx.forEach(([o0, o1]) => aisleAt.forEach((a0) => {
              [o1 - a0, o0 - (a0 + Av)].forEach((shift) => { if (shift > 0 && shift < left) splits.push(Math.round((shift / left) * 1000) / 1000); });
            }));
            // (2026-11-30) 코어 기준 격자: 코어가 맞댄 두 줄 한가운데(두 기둥 줄 사이)에 오게 — 양옆 차로는 안 끊김
            (input.cores || []).filter(Boolean).forEach((c) => {
              const cc = axis === "x" ? c.y + c.d / 2 : c.x + c.w / 2;
              aisleAt.forEach((a0, i) => {
                if (i >= k) return;
                const bandMid = a0 + Av + SDv;            // 이 차로 다음 맞댄 두 줄의 한가운데(빈 띠 0 기준)
                const shift = cc - bandMid;
                if (shift > -1e-6 && shift < left + 1e-6) { const v = Math.round((Math.max(0, shift) / left) * 10000) / 10000; splits.push(v); coreSplits.add(v); }
              });
              // 벽 줄에 코어가 붙는 경우(코어가 벽 쪽): 벽 줄 띠 한가운데
              if (wS) { const sh = cc - (g0 + SDv / 2); if (sh > -1e-6 && sh < left + 1e-6) { const v = Math.round((Math.max(0, sh) / left) * 10000) / 10000; splits.push(v); coreSplits.add(v); } }
            });
          }
        }
        // 맞댄 두 줄 사이에도 나누는 후보(4등분 조합)
        const dists = [null];
        // 맞댄 줄 사이 틈(가운데가 길게 빔)은 실무에서 안 쓰는 배치라 기본은 끔
        // 맞댄 줄 사이 틈은 코어를 끼울 만큼(5m 이하)만 — 넓은 틈은 가운데가 길게 비어 실무에서 안 씀
        if (k >= 1 && (input.cores || []).some(Boolean) && !globalThis.__gfNoDist) {
          const parts = k + 2; const Q = 4;
          const rec = (i, rem, acc) => {
            if (i === parts - 1) { const d = acc.concat(rem); if (d.slice(1, -1).some((v) => v > 0)) dists.push(d.map((v) => v / Q)); return; }
            for (let v = 0; v <= rem; v += 1) rec(i + 1, rem - v, acc.concat(v));
          };
          rec(0, Q, []);
        }
        for (const dist of dists) for (const wallSplit of (dist ? [0] : [...new Set(splits)])) {
          // 줄 방향: 코어가 기둥 칸 하나 한가운데 오게 잡는 후보(xAnchor) + 고르게 민 후보
          const xAnch = (input.cores || []).filter(Boolean).map((c) => (axis === "x" ? c.x + c.w / 2 : c.y + c.d / 2));
          for (const xShift of [0, 0.25, 0.5, 0.75, 1].concat(xAnch.map((a) => `a${a}`))) {
            for (const lanes of [false, true]) for (const ends of ["both"]) for (const zone of zoneOpts) {   // 양끝 가로지르는 차로 — 빗살(막다른) 배치는 안 씀
              if ((lanes && walls === "both") || (zone.zoneSide && (ends !== "both" || lanes))) continue;
              if (zone.strip && (lanes || dist || walls !== "both" || wallSplit !== splits[0])) continue;   // 띠 구역은 벽·배분을 스스로 정함
              if (zone.single != null && (lanes || dist || zone.single > k)) continue;
              const xa = typeof xShift === "string" ? Number(xShift.slice(1)) : null;
              const insets = endInsets;
              const o = { axis, k, wallSplit, xShift: xa == null ? xShift : 0, ...(xa == null ? {} : { xAnchor: xa }), walls, lanes, ends, ...zone, ...(dist ? { dist } : {}), ...insets };
              const geo = gridFirstGeo(Wg, Dg, Pg, o);
              if (!geo) continue;
              // (2026-11-30) 코어 기준 격자: 코어가 차로 위에 걸치는 배치는 버림(코어는 칸 줄 자리에, 차로는 코어를 비켜감)
              const coreOnAisle = coresT.filter((c) => geo.aisles.some((ai) => overlapArea(ai, c) > 1)).length;
              // 빠른 점수: 장애물(코어·램프·입구 차로)과 안 겹치는 칸 수 − 장애물에 잘리는 차로 면적
              let q = 0;
              const nO = obsT.length;
              for (let i = 0; i < geo.stalls.length; i += 1) {
                const st = geo.stalls[i]; let hitO = false;
                for (let j = 0; j < nO; j += 1) {
                  const b2 = obsT[j];
                  const ox = Math.min(st.x + st.w, b2.x + b2.w) - Math.max(st.x, b2.x); if (ox <= 0) continue;
                  const oy = Math.min(st.y + st.d, b2.y + b2.d) - Math.max(st.y, b2.y); if (oy <= 0) continue;
                  if (ox * oy > 0.01) { hitO = true; break; }
                }
                if (!hitO) q += 1;
              }
              for (let i = 0; i < geo.aisles.length; i += 1) {
                const ai = geo.aisles[i];
                for (let j = 0; j < nO; j += 1) {
                  const b2 = obsT[j];
                  const ox = Math.min(ai.x + ai.w, b2.x + b2.w) - Math.max(ai.x, b2.x); if (ox <= 0) continue;
                  const oy = Math.min(ai.y + ai.d, b2.y + b2.d) - Math.max(ai.y, b2.y); if (oy <= 0) continue;
                  q -= (ox * oy) / 60;
                }
              }
              q -= coreOnAisle * 8;   // 코어가 차로에 걸치면 감점(우회 차로·끊긴 줄로 배치가 어색해짐)
              cands.push({ q, o, coreOnAisle });
            }
          }
        }
      }
    }
    cands.sort((u, v) => v.q - u.q);
    // 동선(램프 입구가 주 차로망에 닿는지)은 비싸서 상위 후보만 다시 봄
    // 2단계 점수(상위 후보만): 장애물에 잘린 차로망 중 주 덩어리에 앞이 닿는 칸만 셈 + 램프 입구가 주 차로망에 닿는지
    const front = (st) => (st.aisle === "n" ? { x: st.x, y: st.y + st.d, w: st.w, d: 0.4 } : st.aisle === "s" ? { x: st.x, y: st.y - 0.4, w: st.w, d: 0.4 }
      : st.aisle === "e" ? { x: st.x + st.w, y: st.y, w: 0.4, d: st.d } : { x: st.x - 0.4, y: st.y, w: 0.4, d: st.d });
    cands.slice(0, globalThis.__gfR || 400).forEach((c) => {
      const geo = gridFirstGeo(Wg, Dg, Pg, c.o);
      const cutA = geo.aisles.flatMap((ai) => hardT.reduce((parts, piece) => parts.flatMap((part) => cutBlock(part, piece, "internal")), [ai]));
      const net = cutA.concat(apT.map((ap) => ({ ...ap })));
      let mainIdx = new Set(net.map((_, i) => i));
      try {
        const grp = componentGroups(net);
        const ar = (gq) => gq.reduce((s3, i) => s3 + net[i].w * net[i].d, 0);
        mainIdx = new Set((grp.sort((u, v) => ar(v) - ar(u))[0]) || []);
      } catch (e) { /* 전부 주 덩어리로 */ }
      const mainA = net.filter((_, i) => mainIdx.has(i));
      let q = 0;
      geo.stalls.forEach((st) => {
        if (obsT.some((b2) => overlapArea(st, b2) > 0.01)) return;
        const f = front(st);
        if (mainA.some((ai) => overlapArea(ai, f) > 0.2)) q += 1;
      });
      apT.forEach((ap) => {
        const ex = { x: ap.x - 0.1, y: ap.y - 0.1, w: ap.w + 0.2, d: ap.d + 0.2 };
        if (!mainA.some((ai) => overlapArea(ai, ex) > 0.3)) q -= 40;
      });
      c.q = q + 1000 - (c.coreOnAisle || 0) * 8;   // 2단계를 거친 후보가 앞에 오게
    });
    cands.sort((u, v) => v.q - u.q);
    const seen = new Set();
    for (const c of cands) {
      if (seen.size >= (globalThis.__gfN || 30)) break;
      const key = `${c.o.walls}|${c.o.k}|${c.o.ends}|${c.o.lanes}|${Math.round(c.o.wallSplit * 20)}|${c.o.xShift}|${c.o.xAnchor ?? ""}|${c.o.zoneSide || ""}${c.o.zoneK ?? ""}|${c.o.single ?? ""}|${c.o.strip || ""}${c.o.stripK ?? ""}${c.o.stripSplit ?? ""}|${c.o.dist ? c.o.dist.join(",") : ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      let r = null;
      try { r = gridFirstLayout({ ...input, plate: { ...raw } }, c.o); } catch (e) { r = null; }
      if (!r) continue;
      // (2026-11-30) 막다른 차로 없이 모두 한 바퀴로 이어지게 — 막다른 끝 하나당 30대만큼 감점(사실상 금지)
      r.metrics.deadEnds = gfDeadEnds(r);   // 화면의 «막다른 차로» 표시도 같은 기준(램프 접근 차로 제외)
      const sc = scoreLayout(r) - r.metrics.deadEnds * 300;
      if (!best || sc > best.sc) best = { sc, r };
    }
    if (best) out.push(best.r);
  });
  return out;
}
export const __gfLayout = (i, o) => gridFirstLayout(i, o);
export const __gfDead = (r) => gfDeadEnds(r);
export const __trimMouthApproach = (a, b, c) => trimMouthApproach(a, b, c);   // 시험용
