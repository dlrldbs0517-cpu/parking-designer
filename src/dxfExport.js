import { chargerRect } from "./stallMarks.js?v=574";
/**
 * AutoCAD DXF(AC1015) → DWG(R2000) 내보내기.
 * 단위: 평면 m. unitScale — mm면 ×1000.
 * 한글: \U+XXXX 이스케이프, 스타일 malgun.ttf.
 * 레이어별 ACI 색으로 기둥·코어·주차칸 종류를 구분한다.
 */
import { closedRing, polygonFromPlate } from "./polygon.js?v=574";
import { rampFootprint, rampShape, siteMarginsOf } from "./layout.js?v=574";
import { buildChain } from "./rampModules.js?v=574";
import { floorRampSymbols } from "./rampCut.js?v=574";

/** [name, ACI color, linetype] — 색은 모두 다르게 (주차 종류·기둥·코어 구분) */
const LAYERS = [
  ["PD-PLATE", 253, "CONTINUOUS"],     // 거의 검 — 외곽
  ["PD-SETBACK", 9, "DASHED"],         // 연회 — 이격
  ["PD-AISLE", 8, "CONTINUOUS"],       // 진회 — 차로
  ["PD-ARROW", 150, "CONTINUOUS"],     // 하늘 — 동선
  ["PD-STALL", 4, "CONTINUOUS"],       // 청록 — 일반 주차
  ["PD-STALL-EXT", 3, "CONTINUOUS"],   // 초록 — 확장형
  ["PD-STALL-ACC", 5, "CONTINUOUS"],   // 파랑 — 장애인
  ["PD-STALL-EV", 30, "CONTINUOUS"],   // 주황 — 친환경
  ["PD-STALL-PAR", 6, "CONTINUOUS"],   // 자홍 — 평행
  ["PD-EV-CHARGER", 32, "CONTINUOUS"], // 주황 — 전기차 충전기
  ["PD-COLUMN", 250, "CONTINUOUS"],    // 진회 — 기둥
  ["PD-CORE", 1, "CONTINUOUS"],        // 빨강 — 코어
  ["PD-TOWER", 211, "CONTINUOUS"],     // 분홍 — 타워
  ["PD-RAMP", 40, "CONTINUOUS"],       // 노랑 — 램프
  ["PD-RAMP-HIDDEN", 42, "DASHED"],    // 노랑 점선 — 절단면(바닥+1.5m) 위 램프(숨은선)
  ["PD-RAMP-CUT", 252, "CONTINUOUS"],    // 절단선·UP/DN
  ["PD-DIM", 142, "CONTINUOUS"],       // 청회 — 치수
  ["PD-TEXT", 7, "CONTINUOUS"],        // 흰/검 — 문자
];

const LAYER_COLOR = Object.fromEntries(LAYERS.map(([n, c]) => [n, c]));

const STALL_LAYER = {
  general: "PD-STALL",
  extended: "PD-STALL-EXT",
  disabled: "PD-STALL-ACC",
  eco: "PD-STALL-EV",
  parallel: "PD-STALL-PAR",
};

function r3(v) { return Math.round(Number(v) * 1000) / 1000; }

function layerColor(layer) {
  return LAYER_COLOR[layer] ?? 7;
}

/** 한글·비ASCII → DXF \U+XXXX */
export function dxfText(str) {
  const s = String(str ?? "");
  let out = "";
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    if (cp < 128 && ch !== "\\") out += ch;
    else if (ch === "\\") out += "\\\\";
    else out += `\\U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
  }
  return out;
}

// (r560) 그린 것 전체 범위 — 파일을 열면 이 범위가 화면에 꽉 차게(VPORT·EXTMIN/EXTMAX)
let BB = null;
function bbAdd(x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  if (!BB) BB = { x0: x, y0: y, x1: x, y1: y };
  else { BB.x0 = Math.min(BB.x0, x); BB.y0 = Math.min(BB.y0, y); BB.x1 = Math.max(BB.x1, x); BB.y1 = Math.max(BB.y1, y); }
}

function pair(code, value) {
  return `${code}\n${value}\n`;
}

function lwpoly(layer, pts, closed = true, scale = 1) {
  const ring = closed ? closedRing(pts) : pts.slice();
  const verts = closed
    && Math.hypot(ring[0].x - ring[ring.length - 1].x, ring[0].y - ring[ring.length - 1].y) < 1e-6
    ? ring.slice(0, -1)
    : ring;
  let s = pair(0, "LWPOLYLINE") + pair(8, layer) + pair(62, layerColor(layer))
    + pair(90, verts.length) + pair(70, closed ? 1 : 0);
  verts.forEach((p) => {
    s += pair(10, r3(p.x * scale)) + pair(20, r3(p.y * scale));
    bbAdd(p.x * scale, p.y * scale);
  });
  return s;
}

function line(layer, x1, y1, x2, y2, scale = 1) {
  bbAdd(x1 * scale, y1 * scale); bbAdd(x2 * scale, y2 * scale);
  return pair(0, "LINE") + pair(8, layer) + pair(62, layerColor(layer))
    + pair(10, r3(x1 * scale)) + pair(20, r3(y1 * scale))
    + pair(11, r3(x2 * scale)) + pair(21, r3(y2 * scale));
}

function text(layer, x, y, h, str, scale = 1, align = 0) {
  bbAdd(x * scale, y * scale);
  if (!align) bbAdd((x + h * 0.9 * [...String(str ?? "")].length) * scale, (y + h) * scale);
  let s = pair(0, "TEXT") + pair(8, layer) + pair(62, layerColor(layer))
    + pair(10, r3(x * scale)) + pair(20, r3(y * scale))
    + pair(40, r3(h * scale))
    + pair(1, dxfText(str))
    + pair(7, "MALGUN")
    + pair(72, align);
  if (align) s += pair(11, r3(x * scale)) + pair(21, r3(y * scale));
  return s;
}

/** 기둥 등: 테두리 + 2D SOLID로 채움(HATCH는 일부 CAD에서 로드 실패 — SOLID는 R12부터 있는 단순 개체). */
function filledRect(layer, r, scale) {
  const P = (x, y) => [r3(x * scale), r3(y * scale)];
  const [a, b, c, d] = [P(r.x, r.y), P(r.x + r.w, r.y), P(r.x, r.y + r.d), P(r.x + r.w, r.y + r.d)];
  // SOLID 꼭짓점 순서: 1-2-3-4가 «Z»자(1·2 아래, 3·4 위)
  const solid = pair(0, "SOLID") + pair(8, layer) + pair(62, layerColor(layer))
    + pair(10, a[0]) + pair(20, a[1]) + pair(11, b[0]) + pair(21, b[1])
    + pair(12, c[0]) + pair(22, c[1]) + pair(13, d[0]) + pair(23, d[1]);
  return lwpoly(layer, rectPts(r), true, scale) + solid;
}

/** (r560) 겹치는 직사각형(차로 조각들)을 합친 바깥선 — 차로 안에 조각 경계선이 그어지지 않게 */
function unionOutlines(rects) {
  const rs = (rects || []).filter((r) => r && r.w > 1e-3 && r.d > 1e-3);
  if (!rs.length) return [];
  // 0.15m보다 가까운 좌표는 하나로 묶음 — 조각끼리 5cm씩 어긋나 생기던 짧은 턱·끊긴 것처럼 보이는 선 없앰
  const cluster = (vals) => {
    const sorted = [...new Set(vals.map((v) => Math.round(v * 1000) / 1000))].sort((a, b) => a - b);
    const map = new Map(); let rep = null;
    sorted.forEach((v) => { if (rep == null || v - rep > 0.15) rep = v; map.set(v, rep); });
    return map;
  };
  const cx = cluster(rs.flatMap((r) => [r.x, r.x + r.w]));
  const cy = cluster(rs.flatMap((r) => [r.y, r.y + r.d]));
  const qx = (v) => cx.get(Math.round(v * 1000) / 1000);
  const qy = (v) => cy.get(Math.round(v * 1000) / 1000);
  const xs = [...new Set(cx.values())].sort((a, b) => a - b);
  const ys = [...new Set(cy.values())].sort((a, b) => a - b);
  const nx = xs.length - 1; const ny = ys.length - 1;
  const fill = new Uint8Array(Math.max(0, nx * ny));
  rs.forEach((r) => {
    const i0 = xs.indexOf(qx(r.x)); const i1 = xs.indexOf(qx(r.x + r.w));
    const j0 = ys.indexOf(qy(r.y)); const j1 = ys.indexOf(qy(r.y + r.d));
    for (let i = i0; i < i1; i += 1) for (let j = j0; j < j1; j += 1) fill[i * ny + j] = 1;
  });
  const on = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && fill[i * ny + j] === 1;
  const segs = [];
  // 세로 경계: 칸 (i-1,j)와 (i,j)가 다르면 x=xs[i]에 선
  for (let i = 0; i <= nx; i += 1) {
    let start = null;
    for (let j = 0; j <= ny; j += 1) {
      const edge = j < ny && on(i - 1, j) !== on(i, j);
      if (edge && start == null) start = j;
      if (!edge && start != null) { segs.push([xs[i], ys[start], xs[i], ys[j]]); start = null; }
    }
  }
  for (let j = 0; j <= ny; j += 1) {
    let start = null;
    for (let i = 0; i <= nx; i += 1) {
      const edge = i < nx && on(i, j - 1) !== on(i, j);
      if (edge && start == null) start = i;
      if (!edge && start != null) { segs.push([xs[start], ys[j], xs[i], ys[j]]); start = null; }
    }
  }
  return segs;
}

function rectPts(r) {
  return [
    { x: r.x, y: r.y },
    { x: r.x + r.w, y: r.y },
    { x: r.x + r.w, y: r.y + r.d },
    { x: r.x, y: r.y + r.d },
  ];
}

function expandOutwardManual(poly, m) {
  const xs = poly.map((p) => p.x);
  const ys = poly.map((p) => p.y);
  const x0 = Math.min(...xs) - (m.w || 0);
  const y0 = Math.min(...ys) - (m.s || 0);
  const x1 = Math.max(...xs) + (m.e || 0);
  const y1 = Math.max(...ys) + (m.n || 0);
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

function arrow(layer, x1, y1, x2, y2, scale) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const L = Math.hypot(dx, dy) || 1;
  const ux = dx / L;
  const uy = dy / L;
  const ah = Math.min(1.2, L * 0.25);
  const px = -uy;
  const py = ux;
  const left = { x: x2 - ux * ah + px * ah * 0.4, y: y2 - uy * ah + py * ah * 0.4 };
  const right = { x: x2 - ux * ah - px * ah * 0.4, y: y2 - uy * ah - py * ah * 0.4 };
  return line(layer, x1, y1, x2, y2, scale)
    + line(layer, x2, y2, left.x, left.y, scale)
    + line(layer, x2, y2, right.x, right.y, scale);
}

function dimSimple(layer, x1, y1, x2, y2, label, scale, textH = 0.5) {
  return line(layer, x1, y1, x2, y2, scale)
    + text(layer, (x1 + x2) / 2, (y1 + y2) / 2 + 0.3, textH, label, scale, 1);
}

function dxfHeader(unit, ext) {
  const e = ext || { x0: 0, y0: 0, x1: 100, y1: 100 };
  return pair(0, "SECTION") + pair(2, "HEADER")
    // (r560) 그림 범위 — 없으면 CAD가 원점 근처 100단위(=10cm)만 보여 줘서 «빈 도면»처럼 보였음
    + pair(9, "$EXTMIN") + pair(10, r3(e.x0)) + pair(20, r3(e.y0)) + pair(30, 0)
    + pair(9, "$EXTMAX") + pair(10, r3(e.x1)) + pair(20, r3(e.y1)) + pair(30, 0)
    + pair(9, "$LIMMIN") + pair(10, r3(e.x0)) + pair(20, r3(e.y0))
    + pair(9, "$LIMMAX") + pair(10, r3(e.x1)) + pair(20, r3(e.y1))
    + pair(9, "$ACADVER") + pair(1, "AC1015")
    + pair(9, "$DWGCODEPAGE") + pair(3, "ANSI_949")
    + pair(9, "$INSUNITS") + pair(70, unit === "mm" ? 4 : 6)
    + pair(9, "$MEASUREMENT") + pair(70, 1)
    // 점선(DASHED: 0.5/0.25)이 mm 도면에서도 보이게 선 축척 맞춤
    + pair(9, "$LTSCALE") + pair(40, unit === "mm" ? 1000 : 1)
    + pair(0, "ENDSEC");
}

function dxfTables(ext) {
  const e = ext || { x0: 0, y0: 0, x1: 100, y1: 100 };
  const w = Math.max(1, e.x1 - e.x0); const h = Math.max(1, e.y1 - e.y0);
  const aspect = 1.6;   // 보통 화면 가로:세로
  const viewH = Math.max(h, w / aspect) * 1.08;   // 둘레 4% 여유
  let s = pair(0, "SECTION") + pair(2, "TABLES");
  // (r560) *ACTIVE 뷰포트: 열면 도면 전체가 화면에 들어오게(가운데·높이)
  s += pair(0, "TABLE") + pair(2, "VPORT") + pair(70, 1)
    + pair(0, "VPORT") + pair(2, "*ACTIVE") + pair(70, 0)
    + pair(10, 0) + pair(20, 0) + pair(11, 1) + pair(21, 1)
    + pair(12, r3(e.x0 + w / 2)) + pair(22, r3(e.y0 + h / 2))
    + pair(16, 0) + pair(26, 0) + pair(36, 1) + pair(17, 0) + pair(27, 0) + pair(37, 0)
    + pair(40, r3(viewH)) + pair(41, aspect) + pair(42, 50)
    + pair(0, "ENDTAB");
  s += pair(0, "TABLE") + pair(2, "LTYPE") + pair(70, 2);
  s += pair(0, "LTYPE") + pair(2, "CONTINUOUS") + pair(70, 0) + pair(3, "Solid line") + pair(72, 65) + pair(73, 0) + pair(40, 0);
  s += pair(0, "LTYPE") + pair(2, "DASHED") + pair(70, 0) + pair(3, "Dashed") + pair(72, 65) + pair(73, 2) + pair(40, 0.75)
    + pair(49, 0.5) + pair(74, 0) + pair(49, -0.25) + pair(74, 0);
  s += pair(0, "ENDTAB");
  s += pair(0, "TABLE") + pair(2, "LAYER") + pair(70, LAYERS.length);
  LAYERS.forEach(([name, color, ltype]) => {
    s += pair(0, "LAYER") + pair(2, name) + pair(70, 0) + pair(62, color) + pair(6, ltype);
  });
  s += pair(0, "ENDTAB");
  s += pair(0, "TABLE") + pair(2, "STYLE") + pair(70, 1);
  s += pair(0, "STYLE") + pair(2, "MALGUN") + pair(70, 0) + pair(40, 0) + pair(41, 1) + pair(50, 0)
    + pair(71, 0) + pair(42, 1) + pair(3, "malgun.ttf") + pair(4, "");
  s += pair(0, "ENDTAB") + pair(0, "ENDSEC");
  return s;
}

function dxfBlocks() {
  // AC1015 호환: 빈 BLOCKS 섹션(일부 CAD가 ENTITIES만 있으면 거부)
  return pair(0, "SECTION") + pair(2, "BLOCKS") + pair(0, "ENDSEC");
}

/**
 * @param {object} state
 * @param {object} info summary-like
 * @param {object} opts { unit:'m'|'mm', floorIndex:number, allFloors:boolean, version:string }
 */
export function buildDxf(state, info = {}, opts = {}) {
  const unit = opts.unit === "m" ? "m" : "mm";
  const scale = unit === "mm" ? 1000 : 1;
  const floors = opts.allFloors
    ? Array.from({ length: Math.max(1, info.floors || state.metrics?.floors || 1) }, (_, i) => i)
    : [opts.floorIndex ?? 0];
  const plate = state.plate;
  if (!plate) throw new Error("평면이 없습니다.");
  const poly = polygonFromPlate(plate);
  // (r560) 층 사이 간격: 대지 이격선(점선)끼리 겹치지 않게 이격 폭만큼 더 띄움
  const m0 = siteMarginsOf({ ...plate, siteMargin: plate.siteMargin != null ? plate.siteMargin : state.siteMargin, siteMargins: plate.siteMargins || state.siteMargins });
  const gap = Math.max(Math.max(plate.width, plate.depth) * 0.25 + 8, (m0.e || 0) + (m0.w || 0) + 10);

  let entities = "";
  let stallCount = 0;
  BB = null;

  floors.forEach((fi, idx) => {
    const ox = idx * (plate.width + gap);
    const shift = (p) => ({ x: p.x + ox, y: p.y });
    const shiftR = (r) => ({ ...r, x: r.x + ox, y: r.y });

    entities += lwpoly("PD-PLATE", poly.map(shift), true, scale);

    const m = siteMarginsOf({
      ...plate,
      siteMargin: plate.siteMargin != null ? plate.siteMargin : state.siteMargin,
      siteMargins: plate.siteMargins || state.siteMargins,
    });
    entities += lwpoly("PD-SETBACK", expandOutwardManual(poly, m).map(shift), true, scale);

    // (r560) 차로 조각을 합친 바깥선만(조각끼리 겹친 경계선은 안 그림)
    unionOutlines(state.aisles || []).forEach(([x1, y1, x2, y2]) => {
      entities += line("PD-AISLE", x1 + ox, y1, x2 + ox, y2, scale);
    });

    (state.drives || []).forEach((d) => {
      // (r562) 램프 중심선처럼 여러 토막으로 된 화살표는 마지막 토막(head)에만 화살촉
      entities += d.head === false
        ? line("PD-ARROW", d.x1 + ox, d.y1, d.x2 + ox, d.y2, scale)
        : arrow("PD-ARROW", d.x1 + ox, d.y1, d.x2 + ox, d.y2, scale);
    });

    (state.stalls || []).forEach((stall, i) => {
      const type = stall.parallel || stall.type === "parallel" ? "parallel" : (stall.type || "general");
      const layer = STALL_LAYER[type] || "PD-STALL";
      entities += lwpoly(layer, rectPts(shiftR(stall)), true, scale);
      if (type === "eco") entities += filledRect("PD-EV-CHARGER", shiftR(chargerRect(stall)), scale);
      entities += text("PD-TEXT", stall.x + stall.w / 2 + ox, stall.y + stall.d / 2, 0.4, String(stall.no || i + 1), scale, 1);
      stallCount += 1;
    });

    (state.columns || []).forEach((col) => {
      entities += filledRect("PD-COLUMN", shiftR(col), scale);
    });

    (state.cores || []).forEach((core) => {
      entities += lwpoly("PD-CORE", rectPts(shiftR(core)), true, scale);
    });

    (state.buildings || []).forEach((b) => {
      const core = (state.cores || []).find((c) => c.buildingId === b.id && (c.kind || "building") !== "stair");
      if (!core || !b.tower) return;
      const tw = b.tower;
      const r = { x: core.x + (tw.dx || 0) + ox, y: core.y + (tw.dy || 0), w: tw.w, d: tw.d };
      entities += lwpoly("PD-TOWER", rectPts(r), true, scale);
      entities += text("PD-TEXT", r.x + r.w / 2, r.y + r.d / 2, 0.8, b.name || "동", scale, 1);
    });

    // 램프: 이 층 바닥 +1.5m 절단(평면·A3 도면과 같은 기하)
    try {
      const totalFloors = Math.max(fi + 1, Number(info.floors) || Number(state.metrics?.floors) || 1);
      const sym = floorRampSymbols(state.ramps || [], plate, fi, totalFloors,
        state.lowerRampMode || plate.lowerRampMode || "alternate", state.lowerRampOverrides);
      sym.depart.forEach((d) => d.solid.forEach((pg) => { entities += lwpoly("PD-RAMP", pg.map(shift), true, scale); }));
      sym.arrive.forEach((a) => {
        a.solid.forEach((pg) => { entities += lwpoly("PD-RAMP", pg.map(shift), true, scale); });
        a.hiddenEdges.forEach((ln) => { entities += lwpoly("PD-RAMP-HIDDEN", ln.map(shift), false, scale); });
        if (a.cut) entities += lwpoly("PD-RAMP-CUT", a.cut.line.map(shift), false, scale);
      });
      sym.arrive.concat(sym.depart).forEach((x) => {
        const t = x.tag; if (!t) return;
        const L = 2.2;
        const p0 = { x: t.x - t.dir.x * L / 2 + ox, y: t.y - t.dir.y * L / 2 };
        const p1 = { x: t.x + t.dir.x * L / 2 + ox, y: t.y + t.dir.y * L / 2 };
        const hx = -t.dir.y * 0.45; const hy = t.dir.x * 0.45;
        entities += line("PD-RAMP-CUT", p0.x, p0.y, p1.x, p1.y, scale);
        entities += lwpoly("PD-RAMP-CUT", [p1, { x: p1.x - t.dir.x * 0.8 + hx, y: p1.y - t.dir.y * 0.8 + hy }, { x: p1.x - t.dir.x * 0.8 - hx, y: p1.y - t.dir.y * 0.8 - hy }], true, scale);
        entities += text("PD-RAMP-CUT", t.x - t.dir.y * 1.4 + ox, t.y + t.dir.x * 1.4, 0.5, t.text, scale, 1);
      });
    } catch (e) {
      (state.ramps || []).forEach((ramp) => {
        const box = rampFootprint(ramp, plate);
        entities += lwpoly("PD-RAMP", rectPts(shiftR(box)), true, scale);
      });
    }

    entities += dimSimple("PD-DIM", ox, -2, ox + plate.width, -2, `${plate.width.toFixed(1)} m`, scale);
    entities += dimSimple("PD-DIM", ox + plate.width + 2, 0, ox + plate.width + 2, plate.depth, `${plate.depth.toFixed(1)} m`, scale);
    const gx = state.gridX || [];
    if (gx.length >= 2) {
      entities += dimSimple("PD-DIM", ox + gx[0], plate.depth + 2, ox + gx[1], plate.depth + 2, `${(gx[1] - gx[0]).toFixed(1)} m`, scale);
    }

    const title = [
      `프로젝트: ${info.demand?.projectName || state.demand?.projectName || "주차장"}`,
      `층: 지하 ${fi + 1}층` + (opts.allFloors ? ` (${idx + 1}/${floors.length})` : ""),
      `배치 대수: ${info.placed ?? state.stalls?.length ?? 0}대`,
      `법정 대수: ${info.required ?? plate.legalStalls ?? 0}대`,
      `날짜: ${info.checkedOn || new Date().toISOString().slice(0, 10)}`,
      `버전: ${opts.version || "r281"} · 단위 ${unit}`,
      "레이어: 기둥=PD-COLUMN · 코어=PD-CORE · 차로=PD-AISLE",
      "주차칸: 일반=PD-STALL · 확장=PD-STALL-EXT · 장애인=PD-STALL-ACC · 친환경=PD-STALL-EV",
    ];
    title.forEach((t, i) => {
      entities += text("PD-TEXT", ox, -6 - i * 1.2, 0.6, t, scale, 0);
    });
  });

  const xs = poly.map((p) => p.x);
  const ys = poly.map((p) => p.y);
  const meta = {
    layers: LAYERS.map((l) => l[0]),
    layerColors: Object.fromEntries(LAYERS.map(([n, c]) => [n, c])),
    stallEntities: stallCount,
    plateClosed: true,
    bounds: { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) },
    poly,
  };

  const ext = BB || { x0: 0, y0: 0, x1: plate.width * scale, y1: plate.depth * scale };
  const dxf = dxfHeader(unit, ext) + dxfTables(ext) + dxfBlocks()
    + pair(0, "SECTION") + pair(2, "ENTITIES") + entities + pair(0, "ENDSEC")
    + pair(0, "EOF");
  return { dxf, meta, stallCount, unit, scale };
}

export function cadFilename(state, floorIndex, allFloors, format = "dwg") {
  // (r574) 파일 이름도 화면의 안 번호(1안·2안) — 내부 번호(V10 등) 안 씀
  const rank = state.variantIndex != null ? state.variantRankMap?.[state.variantIndex] : null;
  const v = rank ? `${rank}안` : "plan";
  const floor = allFloors ? "all" : `B${(floorIndex ?? 0) + 1}`;
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const ext = format === "dxf" ? "dxf" : "dwg";
  return `parking_${v}_${floor}_${day}.${ext}`;
}

export function dxfFilename(state, floorIndex, allFloors) {
  return cadFilename(state, floorIndex, allFloors, "dxf");
}

export function downloadDxf(filename, dxfString) {
  const blob = new Blob([dxfString], { type: "application/dxf" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename.endsWith(".dxf") ? filename : `${filename}.dxf`;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function downloadBytes(filename, bytes, mime = "application/octet-stream") {
  const blob = new Blob([bytes], { type: mime });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** DXF 문자열을 AutoCAD R2000 DWG 바이트로 변환 (nasjidwg). */
export async function dxfToDwg(dxfString) {
  const { readDxf, writeDwg2000 } = await import("../vendor/nasjidwg/dist/index.js");
  const drawing = readDxf(dxfString);
  const { data, skipped = [], downgraded = [] } = writeDwg2000(drawing);
  if (!data?.byteLength) throw new Error("DWG 변환에 실패했습니다.");
  return { data, skipped, downgraded, layers: (drawing.layers || []).map((l) => l.name) };
}

/**
 * CAD 파일 다운로드. format: 'dwg'(기본) | 'dxf'
 */
export async function downloadCad(state, info = {}, opts = {}) {
  const format = opts.format === "dxf" ? "dxf" : "dwg";
  const built = buildDxf(state, info, opts);
  const name = cadFilename(state, opts.floorIndex ?? 0, Boolean(opts.allFloors), format);
  if (format === "dxf") {
    // (r560) 손으로 쓴 DXF는 핸들·하위클래스 표시가 없어 AutoCAD가 복구하며 열거나 거부함 → 라이브러리로 정식 AC1015 DXF로 다시 씀
    let out = built.dxf;
    try {
      const { readDxf, writeDxf } = await import("../vendor/nasjidwg/dist/index.js");
      const txt = writeDxf(readDxf(built.dxf));
      if (txt && txt.length > 100) out = txt;
    } catch (e) { /* 실패하면 원래 문자열 */ }
    downloadDxf(name, out);
    return { ...built, filename: name, format };
  }
  const { data, skipped, downgraded } = await dxfToDwg(built.dxf);
  downloadBytes(name, data, "application/acad");
  return { ...built, filename: name, format, dwgBytes: data.byteLength, skipped, downgraded };
}

export { LAYERS, STALL_LAYER, LAYER_COLOR, expandOutwardManual };
