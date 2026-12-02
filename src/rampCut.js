// 평면 절단 표현(2026-11-29): 각 층 바닥에서 CUT_H(1.5m) 높이로 수평 절단했다고 보고 램프를 그린다.
//  - 이 층으로 "내려오는" 램프(위층→이 층): 이 층 바닥 기준 높이 = H − h. 1.5m 아래 부분만 실선,
//    절단 위치에 꺾은 절단선, 그 위(절단면보다 높은) 부분은 숨은선(점선). 화살표는 내려가는 방향 "DN"(사용자 요청).
//  - 이 층에서 "내려가는" 램프(이 층→아래층): 전부 바닥 아래 → 실선, "DN".
// 평면(plan.js)·A3 도면(sheet.js)·DXF가 같은 기하를 쓴다.
import { rampShape, rampsForLevel } from "./layout.js?v=496";
import { slopePlan } from "./rampModules.js?v=496";

export const CUT_H = 1.5;

const PREFER_SHAPE = new Set(["spiral", "outer180", "outer9090", "curve90"]);

function cleanPath(raw) {
  const out = [];
  (raw || []).forEach((p) => {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
    const prev = out[out.length - 1];
    const h = p.h == null ? (prev ? prev.h : 0) : Number(p.h) || 0;
    if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) < 0.05) { prev.h = Math.max(prev.h, h); return; }
    out.push({ x: p.x, y: p.y, h });
  });
  let s = 0;
  out.forEach((p, i) => { if (i) s += Math.hypot(p.x - out[i - 1].x, p.y - out[i - 1].y); p.s = s; });
  return out;
}

/** 램프 중심선 + 위에서부터 내려간 깊이 h(0=위층 바닥, H=아래층 바닥). */
export function rampPathH(ramp, plate) {
  const form = ramp.form || plate?.rampForm || "";
  const H = Number(plate?.floorHeight) || 3.2;
  // 모듈 사슬이 있으면 사슬 경로(외부 직선이 건물 안으로 이어져 mixed가 된 경우도 실제 위치)
  if (ramp.modules?.length && Number.isFinite(ramp.x) && !PREFER_SHAPE.has(form)) {
    try {
      const legal = Number(plate.legalStalls) || Number(plate.stallRules?.legalStalls) || 0;
      const plan = slopePlan(ramp, { floorHeight: H, legalStalls: legal });
      const lv = plan.levels[0];
      const spiral = ramp.mode === "spiral";
      const hAt = (s) => {
        if (spiral && s <= plan.chain.modules[0].s1 + 1e-9) return 0;
        const p = lv.pieces.find((pp) => s >= pp.s0 - 1e-9 && s <= pp.s1 + 1e-9) || lv.pieces[lv.pieces.length - 1];
        return Math.min(H, p.h0 + p.slope * (s - p.s0));
      };
      const pts = plan.chain.modules.flatMap((m, i) => (i ? m.samples.slice(1) : m.samples));
      const path = cleanPath(pts.map((p) => ({ x: p.x, y: p.y, h: hAt(p.s) })));
      if (path.length >= 2) return { path, width: Number(ramp.width) || 6, H };
    } catch (e) { /* 아래 rampShape로 */ }
  }
  const sh = rampShape(ramp, plate);
  const path = cleanPath(sh.path);
  if (path.length >= 2 && path.some((p) => p.h > 0)) {
    return { path, width: Number(sh.width) || Number(ramp.width) || 6, H: Math.max(...path.map((p) => p.h)) };
  }
  return null;
}

/** 깊이 h에 닿는 경로 위치(보간). 없으면 null. */
function pointAtH(path, hCut) {
  for (let i = 1; i < path.length; i += 1) {
    const a = path[i - 1]; const b = path[i];
    if (a.h <= hCut && b.h >= hCut && b.h > a.h) {
      const k = (hCut - a.h) / (b.h - a.h);
      return { i, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, s: a.s + (b.s - a.s) * k };
    }
  }
  return null;
}

function tangentAt(path, i) {
  const a = path[Math.max(0, i - 1)]; const b = path[Math.min(path.length - 1, i)];
  const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
}

/** 경로 좌우 오프셋 선(폭 W). 꼭짓점은 앞뒤 접선 평균 법선. */
function offsetLines(path, half) {
  const L = []; const R = [];
  path.forEach((p, i) => {
    const a = path[Math.max(0, i - 1)]; const b = path[Math.min(path.length - 1, i + 1)];
    let tx = b.x - a.x; let ty = b.y - a.y; const len = Math.hypot(tx, ty) || 1; tx /= len; ty /= len;
    const nx = -ty; const ny = tx;
    L.push({ x: p.x + nx * half, y: p.y + ny * half });
    R.push({ x: p.x - nx * half, y: p.y - ny * half });
  });
  return { L, R };
}

/** 경로 조각(s0~s1) 잘라내기. */
function slicePath(path, s0, s1) {
  const out = [];
  const at = (s) => {
    for (let i = 1; i < path.length; i += 1) {
      if (s <= path[i].s + 1e-9) {
        const a = path[i - 1]; const b = path[i]; const k = (s - a.s) / ((b.s - a.s) || 1);
        return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, h: a.h + (b.h - a.h) * k, s };
      }
    }
    return { ...path[path.length - 1] };
  };
  out.push(at(s0));
  path.forEach((p) => { if (p.s > s0 + 1e-6 && p.s < s1 - 1e-6) out.push(p); });
  out.push(at(s1));
  return out;
}

function extendEnds(path, d0, d1) {
  if (path.length < 2) return path;
  const p = path.map((q) => ({ ...q }));
  const t0 = tangentAt(p, 1); const n = p.length; const t1 = tangentAt(p, n - 1);
  if (d0) p[0] = { ...p[0], x: p[0].x - t0.x * d0, y: p[0].y - t0.y * d0 };
  if (d1) p[n - 1] = { ...p[n - 1], x: p[n - 1].x + t1.x * d1, y: p[n - 1].y + t1.y * d1 };
  return p;
}

function ribbonPolygon(path, half) {
  const { L, R } = offsetLines(path, half);
  return L.concat(R.reverse());
}

function maxSlope(path) {
  let m = 0;
  for (let i = 1; i < path.length; i += 1) {
    const ds = path[i].s - path[i - 1].s;
    if (ds > 0.3) m = Math.max(m, (path[i].h - path[i - 1].h) / ds);
  }
  return m;
}

/** 꺾은 절단선(지그재그) — 경로에 직각, 폭보다 조금 길게. */
function breakLine(cx, cy, t, half) {
  const nx = -t.y; const ny = t.x;
  const ext = half + 0.8; const z = 0.6;
  const P = (u, v) => ({ x: cx + nx * u + t.x * v, y: cy + ny * u + t.y * v });
  return [P(-ext, 0), P(-z, 0), P(-z / 2, z), P(z / 2, -z), P(z, 0), P(ext, 0)];
}

/**
 * 한 층 평면의 램프 표현.
 * role "arrive": 위층에서 이 층으로 내려오는 램프(절단). role "depart": 이 층에서 아래층으로(전부 실선).
 * 반환: { role, ramp, width, path, solid:[polygon], hiddenEdges:[polyline], cut:{line, x,y}|null,
 *         solidClip:[polygon] (실선 부분 영역), hiddenClip:[polygon] (숨은 부분 영역), tag:{text,x,y,dir} }
 */
export function rampSymbol(ramp, plate, role) {
  const info = rampPathH(ramp, plate);
  if (!info) return null;
  const { width, H } = info;
  let { path } = info;
  // (2026-11-30) 같은 자리에 겹친 외부 층간 램프: 이 층 벽에서 바깥으로 내려감 → 경로를 벽 쪽 끝에서 시작하게 뒤집음
  if (role === "depart" && (ramp.placement || "internal") === "external" && path.length > 1) {
    const outside = (q) => Math.max(0, -q.x, q.x - plate.width, -q.y, q.y - plate.depth);
    if (outside(path[0]) > outside(path[path.length - 1]) + 0.5) {
      const tot = path[path.length - 1].s; const hm = Math.max(...path.map((q) => q.h || 0));
      path = path.slice().reverse().map((q) => ({ ...q, s: tot - q.s, h: hm - (q.h || 0) }));
    }
  }
  const half = width / 2;
  const slope = maxSlope(path);
  const pct = slope > 0 ? ` ${(slope * 100).toFixed(0)}%` : "";
  const total = path[path.length - 1].s;
  if (role === "depart") {
    const solidPath = extendEnds(path, 0, 0);
    const t = tangentAt(path, 1);
    // 겹친 외부 층간 램프는 위층 램프에 가려지지 않는 바깥 쪽에 표시
    const at = slicePath(path, 0, (ramp.placement || "internal") === "external" ? total * 0.75 : Math.min(total, 4)).pop();
    return {
      role, ramp, width, path,
      solid: [ribbonPolygon(solidPath, half)],
      hiddenEdges: [], cut: null,
      solidClip: [ribbonPolygon(extendEnds(path, 1.5, 1.5), half + 0.6)], hiddenClip: [],
      tag: { text: `DN${pct}`, x: at.x, y: at.y, dir: t },
    };
  }
  const hCut = H - CUT_H;
  const cp = hCut > 0 ? pointAtH(path, hCut) : null;
  if (!cp) {
    const n = path.length; const t = tangentAt(path, n - 1);
    const at = slicePath(path, Math.max(0, total - 4), total)[0];
    return {
      role, ramp, width, path, solid: [ribbonPolygon(path, half)], hiddenEdges: [], cut: null,
      solidClip: [ribbonPolygon(extendEnds(path, 1.5, 1.5), half + 0.6)], hiddenClip: [],
      tag: { text: `DN${pct}`, x: at.x, y: at.y, dir: { x: t.x, y: t.y } },
    };
  }
  const above = slicePath(path, 0, cp.s);
  const below = slicePath(path, cp.s, total);
  const t = tangentAt(path, cp.i);
  const { L, R } = offsetLines(above, half);
  const tagAt = slicePath(path, Math.min(total, cp.s + Math.min(4, (total - cp.s) / 2)), total)[0];
  return {
    role, ramp, width, path,
    solid: [ribbonPolygon(below, half)],
    hiddenEdges: [L, R, [L[0], R[0]]],
    cut: { line: breakLine(cp.x, cp.y, t, half), x: cp.x, y: cp.y },
    solidClip: [ribbonPolygon(extendEnds(below, 0, 1.5), half + 0.6)],
    hiddenClip: [ribbonPolygon(extendEnds(above, 1.5, 0), half + 0.6)],
    // 사용자 요청(2026-11-29): 화살표는 차가 내려가는 방향(진입 방향)으로 — «DN»
    tag: { text: `DN${pct}`, x: tagAt.x, y: tagAt.y, dir: { x: t.x, y: t.y } },
  };
}

/**
 * floorIndex 0 = B1, 1 = B2 … ; floors = 지하 층 수.
 * 내려오는 램프 = rampsForLevel(floorIndex), 내려가는 램프 = rampsForLevel(floorIndex+1) (마지막 층이면 없음).
 */
export function floorRampSymbols(ramps, plate, floorIndex, floors, lowerMode, overrides) {
  const out = { arrive: [], depart: [] };
  const lv = (k) => rampsForLevel(ramps, plate, k, lowerMode, overrides);
  lv(floorIndex).forEach((r) => { try { const s = rampSymbol(r, plate, "arrive"); if (s) out.arrive.push(s); } catch (e) { /* 무시 */ } });
  if (floorIndex + 1 < Math.max(1, floors || 1)) {
    lv(floorIndex + 1).forEach((r) => { try { const s = rampSymbol(r, plate, "depart"); if (s) out.depart.push(s); } catch (e) { /* 무시 */ } });
  }
  return out;
}
