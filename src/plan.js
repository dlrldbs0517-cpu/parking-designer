const stairsOf = (it) => (it ? (it.stairs || (it.stair ? [it.stair] : [])) : []);
import { chargerRect, boltPoints } from "./stallMarks.js?v=529";
import {
  coreInterior, edgePoint, pickCoreDoorSide, pickEdge, rampFootprint, rampShape,
  rampsForLevel, siteMarginsOf, stairCoreInterior, coreInteriorOf, rampOutsidePlate, coreGridLines, rampKeepOut,
} from "./layout.js?v=529";
import {
  analyzeOnPlate, buildChain, slopePlan, usesModuleLayout,
} from "./rampModules.js?v=529";
import {
  polygonFromPlate, snapPoint, edgeLengths, polygonArea,
} from "./polygon.js?v=529";
import {
  emit, moveLowerRamp, moveOpening, moveRamp, moveRampFree, placeOpening, placeRamp,
  selectCore, selectItem, setParkPolygon, state, subscribe, summary, updateCore,
  toggleStallAt, addGridLineMove,
} from "./state.js?v=529";
import { floorRampSymbols } from "./rampCut.js?v=529";

const camera = { x: 0, y: 0, scale: 12 };
globalThis.__planCam = camera;   // 시험용(화면↔좌표 변환)
let fittedKey = "";
let drag = null;
let itemSel = null;   // 코어 안에서 한 번 클릭해 고른 승강기·계단 {index, label}
const overlayCache = new Map();
let requestDraw = () => {};
let hoverScreen = null;   // 램프 단계 십자선(화면 좌표 + 월드 좌표)
let hoverRaf = 0;
// (r525) 층간 U자 램프 찍기: ① 벽 위 시작점 클릭 → ② 마우스를 좌/우로 움직여 도는 방향 고름(미리보기) → ③ 한 번 더 클릭해 확정
let uPlace = null;   // { groundId, phase: "start" | "dir", edge, s, prev }

function lowerUOf(groundId) {
  if (!state.plate) return null;
  return rampsForLevel(state.ramps, state.plate, 1, "same", state.lowerRampOverrides)
    .find((r) => (r.groundId ?? r.id - 1000) === groundId) || null;
}
/** 시작점 s(변 좌표)에서 dir 쪽으로 돌 때 U 가운데 좌표 t — 입구~가운데 거리는 실제 U 모양에서 잼 */
function uCenterFrom(groundId, edge, s0, dir) {
  const low = lowerUOf(groundId);
  let half = 12;
  try {
    const sh = low ? rampShape({ ...low, edge, t: s0 + dir * 12, uDir: 1 }, state.plate) : null;
    const us = (sh?.mouths || []).map((m) => m.u).filter(Number.isFinite);
    if (us.length === 2) half = Math.abs(us[1] - us[0]) / 2;
  } catch (e) { /* 기본값 */ }
  return Math.round((s0 + dir * half) * 2) / 2;
}
export function startUPlace(groundId) {
  if (groundId == null) groundId = state.ramps?.[0]?.id;
  if (groundId == null || !state.plate) return;
  uPlace = { groundId, phase: "start", prev: { ...(state.lowerRampOverrides?.[groundId] || {}) } };
  planToast("U자 층간 램프: 외곽선(벽) 위에서 내려가는 입구(시작점)를 클릭하세요. (Esc 취소)");
  requestDraw();
}
export function uPlaceActive() { return Boolean(uPlace); }
function uPreviewAt(world) {
  if (!uPlace || uPlace.phase !== "dir") return null;
  const along = projectAlong(uPlace.edge, world);
  const dir = along >= uPlace.s ? 1 : -1;
  return { dir, t: uCenterFrom(uPlace.groundId, uPlace.edge, uPlace.s, dir) };
}

const PHASE = { perimeter: 1, loop: 2, inner: 3, column: 4, bypass: 5, arrow: 6 };

function shown(phase) {
  return (PHASE[phase] || 1) <= (state.revealStage ?? 6);
}

export function mountPlan(canvas) {
  const ctx = canvas.getContext("2d");

  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    draw();
  };

  requestDraw = () => draw();

  const draw = () => {
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    ctx.fillStyle = "#f1f5f9";
    ctx.fillRect(0, 0, rect.width, rect.height);
    if (!state.plate) {
      drawPreviewShell(ctx, rect);
      return;
    }
    const key = `${state.plate.width}x${state.plate.depth}:${state.overlay.mode}:${Math.round(rect.width)}x${Math.round(rect.height)}`;
    if (key !== fittedKey) {
      fit(rect);
      fittedKey = key;
    }
    const side = state.overlay.mode === "side" && overlayImage();
    ctx.save();
    if (side) ctx.beginPath();
    ctx.translate(side ? rect.width * 0.25 : rect.width / 2, rect.height / 2);
    ctx.scale(camera.scale, -camera.scale);
    ctx.translate(-camera.x, -camera.y);
    paint(ctx);
    ctx.restore();
    if (side) {
      ctx.save();
      ctx.fillStyle = "#f7f4ee";
      ctx.fillRect(rect.width / 2, 0, rect.width / 2, rect.height);
      const image = side;
      const boundsW = rect.width / 2 - 24;
      const boundsH = rect.height - 24;
      const ratio = image.width / image.height;
      let w = boundsW;
      let h = w / ratio;
      if (h > boundsH) {
        h = boundsH;
        w = h * ratio;
      }
      ctx.globalAlpha = 0.95;
      ctx.drawImage(image, rect.width / 2 + (boundsW - w) / 2 + 12, (rect.height - h) / 2, w, h);
      ctx.restore();
    }
    paintNorth(ctx, rect);
    drawCrosshair(ctx, rect);
  };

  const paint = (ctx) => {
    const plate = state.plate;
    const poly = polygonFromPlate(plate);
    // (2026-12-01) 램프 단계: 대지 지도를 바닥에 깔아 도로 쪽을 보며 램프를 찍게
    const mapOn = drawSiteMap(ctx, plate);
    ctx.fillStyle = mapOn ? "rgba(251, 250, 247, 0.82)" : "#fbfaf7";
    ctx.beginPath();
    poly.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.fill();

    drawOverlay(ctx, plate);
    drawSite(ctx, plate);

    ctx.fillStyle = "#eadcc4";
    state.aisles.forEach((aisle) => {
      const phase = aisle.role === "bypass" ? "bypass" : aisle.phase;
      if (!shown(phase)) return;
      ctx.fillRect(aisle.x, aisle.y, aisle.w, aisle.d);
    });

    // 보행 통로(코어 문 ↔ 차로): 연한 파랑 + 점선
    (state.walkways || []).forEach((w) => {
      ctx.fillStyle = "rgba(147, 197, 253, 0.45)";
      ctx.fillRect(w.x, w.y, w.w, w.d);
      ctx.save();
      ctx.strokeStyle = "#3b82f6";
      ctx.lineWidth = 1 / camera.scale;
      ctx.setLineDash([4 / camera.scale, 3 / camera.scale]);
      ctx.strokeRect(w.x, w.y, w.w, w.d);
      ctx.restore();
    });
    if ((state.walkways || []).length) {
      const big = state.walkways.reduce((a, b) => (a.w * a.d >= b.w * b.d ? a : b));
      label(ctx, "보행 통로", big.x + big.w / 2, big.y + big.d / 2, "#1d4ed8", Math.max(big.w, big.d), Math.min(big.w, big.d) * 1.6);
    }

    // 층별 보기: 그 층 램프 자리에 걸린 칸은 그 층에서 빼고 그림(B2↓ 층간 램프가 다른 쪽일 때)
    const floorBlocks = floorRampBlocks(plate);
    const onRamp = (st) => floorBlocks.some((b) => st.x < b.x + b.w - 0.05 && st.x + st.w > b.x + 0.05 && st.y < b.y + b.d - 0.05 && st.y + st.d > b.y + 0.05);
    state.floorHidden = 0;
    // 손으로 뺀 칸: 점선으로 자리만(Shift+클릭으로 되살림)
    if ((state.removedStalls || []).length && state.allStalls) {
      const rmSet = new Set(state.removedStalls);
      ctx.save();
      ctx.setLineDash([4 / camera.scale, 3 / camera.scale]);
      ctx.strokeStyle = "rgba(220, 38, 38, 0.8)";
      ctx.lineWidth = 1.5 / camera.scale;
      state.allStalls.forEach((st) => {
        const k = `${Math.round((st.x + st.w / 2) * 10) / 10},${Math.round((st.y + st.d / 2) * 10) / 10}`;
        if (rmSet.has(k)) ctx.strokeRect(st.x, st.y, st.w, st.d);
      });
      ctx.restore();
    }
    state.stalls.forEach((stall) => {
      if (!shown(stall.phase)) return;
      if (floorBlocks.length && onRamp(stall)) { state.floorHidden += 1; return; }
      const type = stall.parallel || stall.type === "parallel" ? "parallel" : (stall.type || "general");
      ctx.fillStyle = type === "disabled" ? "rgba(59, 130, 246, 0.38)"
        : type === "extended" ? "rgba(134, 239, 172, 0.45)"
          : type === "eco" ? "rgba(234, 179, 8, 0.4)"
            : type === "parallel" ? "rgba(148, 163, 184, 0.4)"
              : "#f7f4ee";
      ctx.strokeStyle = type === "disabled" ? "#1d4ed8"
        : type === "extended" ? "#15803d"
          : type === "eco" ? "#a16207"
            : type === "parallel" ? "#475569"
              : "#8a8478";
      // 확장형은 폭 차이(0.1m)가 안 보여서 굵은 테두리로
      ctx.lineWidth = (type === "extended" ? 2.6 : 1) / camera.scale;
      ctx.fillRect(stall.x, stall.y, stall.w, stall.d);
      ctx.strokeRect(stall.x, stall.y, stall.w, stall.d);
      if (type === "extended" && camera.scale > 9) {
        ctx.save(); ctx.fillStyle = "#15803d"; ctx.font = `${0.55}px sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        const cx = stall.x + stall.w / 2; const cy = stall.y + stall.d / 2;
        ctx.translate(cx, cy); ctx.scale(1, -1); ctx.fillText("2.6m", 0, 0); ctx.restore();
      }
      if (type === "eco") {
        // 전기차 충전기: 칸 뒤쪽(차로 반대편) 짙은 상자 + 노란 번개
        const r = chargerRect(stall);
        ctx.fillStyle = "#1f2937"; ctx.fillRect(r.x, r.y, r.w, r.d);
        const bp = boltPoints({ x: r.x, y: r.y, w: Math.max(r.w, r.d), d: Math.max(r.w, r.d) });
        const cx = r.x + r.w / 2; const cy = r.y + r.d / 2; const bx = r.x + Math.max(r.w, r.d) / 2; const by = r.y + Math.max(r.w, r.d) / 2;
        ctx.beginPath(); bp.forEach(([x, y], i) => { const px = x - bx + cx; const py = (y - by) * 0.5 + cy; if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py); });
        ctx.closePath(); ctx.fillStyle = "#facc15"; ctx.fill();
      }
      ctx.strokeStyle = "#3e6b4e";
      ctx.lineWidth = 1.6 / camera.scale;
      aisleMark(ctx, stall);
    });
    {
      const note = typeof document !== "undefined" && document.getElementById("floor-note");
      if (note) {
        const v = rampViewNow();
        const total = state.stalls.length;
        note.hidden = !(v === "entry" || v === "lower") || !total || document.body.dataset.wizard === "5";
        note.textContent = v === "lower"
          ? `B2 이하 한 층: ${total - state.floorHidden}대${state.floorHidden ? ` (층간 램프 자리 ${state.floorHidden}칸 빠짐)` : ""}`
          : `B1: ${total}대`;
      }
    }
    if (state.debugColumns) {
      (state.columnConflicts || []).forEach((stall) => {
        ctx.fillStyle = "rgba(180, 36, 24, 0.55)";
        ctx.strokeStyle = "#b42318";
        ctx.lineWidth = 1.8 / camera.scale;
        ctx.fillRect(stall.x, stall.y, stall.w, stall.d);
        ctx.strokeRect(stall.x, stall.y, stall.w, stall.d);
      });
    }

    const blockedRamps = new Set(state.issues.filter((issue) => issue.type === "ramp").map((issue) => issue.id));
    const groundDraw = rampsForLevel(state.ramps, plate, 0, "same", state.lowerRampOverrides);
    const lowerMode = state.lowerRampMode || (plate && plate.lowerRampMode) || "alternate";
    const lowers = rampsForLevel(state.ramps, plate, 1, lowerMode, state.lowerRampOverrides)
      .map((r) => ({ ...r, _lower: true }));
    // 램프·코어 단계에서는 고른 램프만(출입·층간이 한 평면에 겹치지 않게)
    const view = rampViewNow();
    // (2026-11-29) 평면 절단(바닥+1.5m): B1 = 지상→B1 램프(내려옴·절단) + B1→B2 램프(내려감·실선),
    // B2↓ = B1→B2(내려옴·절단) + B2→B3(내려감). 고를 수 있는 건 지금처럼 보기별 한 종류만.
    let floors = 1;
    try { floors = Math.max(1, Number(globalThis.__cutFloors) || Number(summary().floors) || 1); } catch (e) { floors = 1; }
    const fi = view === "lower" ? 1 : 0;
    const sym = view === "none" ? { arrive: [], depart: [] }
      : floorRampSymbols(state.ramps, plate, fi, Math.max(floors, fi + 1), lowerMode, state.lowerRampOverrides);
    const arriveList = view === "none" ? [] : (fi === 0 ? groundDraw : lowers);
    const departList = view === "none" || fi + 1 >= floors ? []
      : rampsForLevel(state.ramps, plate, fi + 1, lowerMode, state.lowerRampOverrides).map((r) => ({ ...r, _lower: true, _depart: true }));
    const symOf = (ramp, list) => list.find((x) => x.ramp.id === ramp.id) || null;
    const excludeClip = (polys) => {
      if (!polys || !polys.length) return false;
      ctx.beginPath();
      ctx.rect(-1e5, -1e5, 2e5, 2e5);
      polys.forEach((poly) => { poly.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); });
      ctx.clip("evenodd");
      return true;
    };
    const includeClip = (polys) => {
      ctx.beginPath();
      polys.forEach((poly) => { poly.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); });
      ctx.clip("nonzero");
    };
    const drawOneRamp = (ramp) => {
      const selected = ramp._depart ? false : ramp._lower
        ? state.selection?.type === "lowerRamp" && state.selection.id === (ramp.groundId ?? ramp.id - 1000)
        : state.selection?.type === "ramp" && state.selection.id === ramp.id;
      const selMod = selected ? state.selection?.module : null;
      const blocked = blockedRamps.has(ramp.id);
      const lower = ramp._lower;
      const useMod = !lower && ramp.modules?.length && usesModuleLayout(ramp, plate, null);
      if (useMod || (ramp.modules?.length && (!lower || ramp.modules.length > 1))) {   // (r522) 층간도 여러 조각 사슬이면 실제 모양으로
        drawModuleRamp(ctx, ramp, plate, { selected, selMod, blocked, lower, camera });
        return;
      }
      const shape = rampShape(ramp, plate);
      const footprint = shape.footprint || rampFootprint(ramp, plate);
      ctx.fillStyle = blocked ? "rgba(180, 40, 32, 0.35)" : (lower ? "rgba(61, 107, 79, 0.28)" : "rgba(168, 116, 42, 0.34)");
      ctx.strokeStyle = blocked ? "#b42318" : selected ? "#1e1a16" : (lower ? "#3d6b4f" : "#a8742a");
      ctx.lineWidth = (blocked || selected ? 2.6 : 1.5) / camera.scale;
      ctx.setLineDash([]);
      if (shape.polygons && shape.polygons.length) {
        shape.polygons.forEach((poly, pi) => {
          if (!poly || poly.length < 3) return;
          ctx.beginPath();
          poly.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
          ctx.closePath();
          // 나선형(원형) 고리: 안쪽 원은 구멍
          if (pi === 0 && shape.ringHole && shape.ringHole.length > 2) {
            shape.ringHole.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
            ctx.closePath();
            ctx.fill("evenodd");
          } else ctx.fill();
          ctx.stroke();
        });
      } else {
        ctx.fillRect(footprint.x, footprint.y, footprint.w, footprint.d);
        ctx.strokeRect(footprint.x, footprint.y, footprint.w, footprint.d);
      }
      if (!ramp._depart) label(ctx, lower ? "층간 램프" : "램프", footprint.x + footprint.w / 2, footprint.y + footprint.d / 2, lower ? "#3d6b4f" : "#7a5418");
    };
    const arriveSyms = sym.arrive;
    // 1) 내려가는 램프(바닥 아래, 실선) — 내려오는 램프의 실선 부분(그 위 바닥면)에 가려지는 곳은 뺌
    departList.forEach((ramp) => {
      ctx.save();
      excludeClip(arriveSyms.flatMap((a) => a.solid));
      drawOneRamp(ramp);
      ctx.restore();
    });
    // 2) 내려오는 램프: 절단면 위 부분은 빼고 그린 뒤 숨은선(점선)·절단선
    arriveList.forEach((ramp) => {
      const a = symOf(ramp, arriveSyms);
      if (!a || !a.hiddenClip.length) {
        drawOneRamp(ramp);
      } else {
        // 절단면 아래(실선) 부분 + 두 영역 밖(입·출구 표시 등). 나선처럼 위·아래가 평면에서 겹치면 아래(실선)가 보인다.
        ctx.save(); includeClip(a.solidClip); drawOneRamp(ramp); ctx.restore();
        ctx.save(); excludeClip(a.hiddenClip); excludeClip(a.solidClip); drawOneRamp(ramp); ctx.restore();
      }
      if (!a) return;
      ctx.save();
      ctx.strokeStyle = ramp._lower ? "#3d6b4f" : "#7a5418";
      ctx.lineWidth = 1.2 / camera.scale;
      ctx.setLineDash([0.7, 0.45]);
      a.hiddenEdges.forEach((ln) => { ctx.beginPath(); ln.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke(); });
      ctx.setLineDash([]);
      if (a.cut) {
        ctx.strokeStyle = "#1e1a16";
        ctx.lineWidth = 1.6 / camera.scale;
        ctx.beginPath(); a.cut.line.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke();
      }
      ctx.restore();
    });
    // (r510) 아래층(B2↓)에도 램프 도착 6m(+ 더 내려가는 램프가 있으면 진입 6m) 표시 — B1과 같은 자리
    if (fi >= 1) {
      arriveList.forEach((ramp) => {
        if (!ramp.modules?.length) return;
        let site = null;
        try { site = analyzeOnPlate(ramp, plate, { legalStalls: Number(plate.legalStalls) || 0, blocks: plate.blockRects || [] }); } catch (e) { site = null; }
        ((site && site.keepClear) || []).filter((z) => z.role === "arrival" || (z.role === "top" && departList.length)).forEach((z) => {
          ctx.save();
          ctx.fillStyle = "rgba(60, 120, 200, 0.18)";
          ctx.strokeStyle = "rgba(60, 120, 200, 0.55)";
          ctx.lineWidth = 1 / camera.scale;
          ctx.fillRect(z.x, z.y, z.w, z.d);
          ctx.strokeRect(z.x, z.y, z.w, z.d);
          label(ctx, z.role === "arrival" ? "도착 6m" : "진입 6m", z.x + z.w / 2, z.y + z.d / 2, "#2c5a8e");
          ctx.restore();
        });
      });
    }
    // 3) UP / DN 표시(화살표 + 최대 경사)
    arriveSyms.concat(sym.depart).forEach((a) => drawRampTag(ctx, a.tag, camera));
    if (drag && drag.mode === "ramp" && drag.preview) drawRampGhost(ctx, drag, plate);

    let stairNo = 0;
    // 램프 단계(4)에서는 코어를 아직 안 보여 줌 — 코어는 다음 단계에서 놓음
    const hideCores = typeof document !== "undefined" && (document.body.dataset.wizard === "5"
      || (document.body.dataset.wizard === "6" && !state.corePlaced));
    (hideCores ? [] : state.cores).forEach((core, index) => {
      const selected = state.selection?.type === "core" && state.coreIndex === index;
      const building = core.buildingId != null
        ? (state.buildings || []).find((b) => b.id === core.buildingId)
        : null;
      if (building && building.tower) {
        const tw = building.tower;
        const tx = core.x + (tw.dx || 0);
        const ty = core.y + (tw.dy || 0);
        ctx.save();
        ctx.setLineDash([0.9, 0.55]);
        ctx.strokeStyle = "#6b5a45";
        ctx.lineWidth = 1.2 / camera.scale;
        if (building.blockUnder) {
          hatchRect(ctx, tx, ty, tw.w, tw.d, "rgba(107, 90, 69, 0.12)");
        }
        ctx.strokeRect(tx, ty, tw.w, tw.d);
        ctx.restore();
        label(ctx, building.name, tx + tw.w / 2, ty + 1.2, "#6b5a45");
      }
      const stair = core.kind === "stair";
      if (stair) stairNo += 1;
      ctx.fillStyle = stair ? "rgba(90, 90, 90, 0.18)" : "rgba(44, 74, 110, 0.16)";
      ctx.strokeStyle = selected ? "#1e1a16" : (stair ? "#555" : "#2c4a6e");
      ctx.lineWidth = (selected ? 2.6 : 1.8) / camera.scale;
      ctx.fillRect(core.x, core.y, core.w, core.d);
      ctx.strokeRect(core.x, core.y, core.w, core.d);
      // 저장된 interior는 코어를 옮기기 전 자리일 수 있어 지금 코어 기준으로 다시 계산(사용자 편집 반영)
      const interior = state.gridOnly !== false ? null : coreInteriorOf(core, state.aisles, state.plate?.blockRects);
      if (interior) drawCoreInterior(ctx, interior, camera.scale);
      if (interior && selected && itemSel && itemSel.index === index) {
        const items = (interior.elevators || []).concat(stairsOf(interior));
        const item = items.find((r) => r.label === itemSel.label);
        if (item) {
          ctx.save();
          ctx.strokeStyle = "#0f766e";
          ctx.lineWidth = 2 / camera.scale;
          ctx.strokeRect(item.x, item.y, item.w, item.d);
          const h = rotHandleOf(item);
          ctx.fillStyle = "#ffffff";
          ctx.beginPath();
          ctx.arc(h.x, h.y, h.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
          label(ctx, "↻", h.x, h.y, "#0f766e");
        }
      }
      if (false && interior && selected && state.tool === "core" && interior.door) {   // (r523) 문 손잡이 없앰
        // 선택한 코어: 끌 수 있는 문 손잡이
        const d = interior.door;
        ctx.fillStyle = "#0f766e";
        ctx.beginPath();
        ctx.arc(d.x + d.w / 2, d.y + d.d / 2, 0.45, 0, Math.PI * 2);
        ctx.fill();
      }
      const name = stair
        ? `계단 ${stairNo}`
        : (building ? building.name : `코어 ${index + 1}`);
      // 안에 승강기·계단이 그려져 있으면 이름은 코어 위쪽 바깥에 — 가운데 찍으면 계단 글자를 덮음
      const hasItems = interior && ((interior.elevators || []).length || stairsOf(interior).length);
      if (hasItems) label(ctx, name, core.x + core.w / 2, core.y + core.d + 9 / camera.scale + 0.15, stair ? "#444" : "#2c4a6e");
      else label(ctx, name, core.x + core.w / 2, core.y + core.d / 2, stair ? "#444" : "#2c4a6e");
    });

    // 코어 단계: 고른 기둥 격자(1점쇄선) + 교점 기둥 미리보기 — 코어를 칸에 맞춰 놓을 수 있게
    if (typeof document !== "undefined" && document.body.dataset.wizard === "6" && !(state.stalls && state.stalls.length)) {
      try {
        const { gx, gy } = coreGridLines(plate);
        ctx.save();
        ctx.strokeStyle = "rgba(100,116,139,0.55)";
        ctx.lineWidth = 1 / camera.scale;
        ctx.setLineDash([12 / camera.scale, 3 / camera.scale, 2 / camera.scale, 3 / camera.scale]);
        gx.forEach((x) => { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, plate.depth); ctx.stroke(); });
        gy.forEach((y) => { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(plate.width, y); ctx.stroke(); });
        ctx.setLineDash([]);
        const cw = plate.columnWidth || 0.5; const cd = plate.columnDepth || cw;
        ctx.fillStyle = "rgba(44,40,36,0.75)";
        // 엔진과 같게: 외벽 줄 위(외벽이 받음)·램프와 진입·도착 6m 안에는 기둥을 세우지 않는다
        const keep = rampKeepOut(state.ramps, plate);
        gx.forEach((x) => gy.forEach((y) => {
          if (x <= 0.7 || y <= 0.7 || x >= plate.width - 0.7 || y >= plate.depth - 0.7) return;
          const col = { x: x - cw / 2, y: y - cd / 2, w: cw, d: cd };
          if (keep.some((b) => col.x < b.x + b.w && col.x + col.w > b.x && col.y < b.y + b.d && col.y + col.d > b.y)) return;
          const inCore = state.cores.some((c) => x > c.x + 0.05 && x < c.x + c.w - 0.05 && y > c.y + 0.05 && y < c.y + c.d - 0.05);
          const removed = (state.removedCols || []).includes(`${Math.round(x * 100) / 100},${Math.round(y * 100) / 100}`);
          if (removed) {
            ctx.save(); ctx.strokeStyle = "rgba(185,28,28,0.8)"; ctx.lineWidth = 1.5 / camera.scale;
            line(ctx, col.x, col.y, col.x + cw, col.y + cd); line(ctx, col.x + cw, col.y, col.x, col.y + cd);
            ctx.restore();
          } else if (!inCore) ctx.fillRect(col.x, col.y, cw, cd);
        }));
        // 기둥 간격 치수: 주차장 밖 위(가로)·오른쪽(세로)
        {
          let maxX = plate.width; let maxY = plate.depth;
          state.ramps.forEach((ramp) => { try { const b = rampFootprint(ramp, plate); maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.d); } catch (e) { /* 없음 */ } });
          const ty = maxY + 2.4; const tx = maxX + 2.4; const tk = 0.35;
          const col = "#475569";
          ctx.strokeStyle = col; ctx.lineWidth = 1 / camera.scale;
          line(ctx, gx[0], ty, gx[gx.length - 1], ty);
          gx.forEach((x) => { line(ctx, x, ty - tk, x, ty + tk); line(ctx, x, plate.depth, x, ty - tk); });
          for (let i = 0; i + 1 < gx.length; i += 1) {
            const v = gx[i + 1] - gx[i];
            if (v >= 1.2) label(ctx, `${Math.round(v * 100) / 100}`, (gx[i] + gx[i + 1]) / 2, ty + 1.0, col);
          }
          line(ctx, tx, gy[0], tx, gy[gy.length - 1]);
          gy.forEach((y) => { line(ctx, tx - tk, y, tx + tk, y); line(ctx, plate.width, y, tx - tk, y); });
          for (let i = 0; i + 1 < gy.length; i += 1) {
            const v = gy[i + 1] - gy[i];
            if (v >= 1.2) label(ctx, `${Math.round(v * 100) / 100}`, tx + 1.6, (gy[i] + gy[i + 1]) / 2, col);
          }
        }
        ctx.restore();
      } catch (e) { /* 격자 없음 */ }
    }

    // (2026-12-01) 코어 단계: 고른 코어 크기 조절 손잡이 · 끄는 중 미리보기
    if (typeof document !== "undefined" && document.body.dataset.wizard === "6" && (state.corePlaced || state.coreSet)) {
      const sel = state.selection?.type === "core" ? state.cores[state.coreIndex] : null;
      const r = drag && drag.mode === "coreResize" ? drag.rect : sel;
      if (r) {
        ctx.save();
        if (drag && drag.mode === "coreResize") {
          ctx.fillStyle = "rgba(15, 118, 110, 0.18)";
          ctx.strokeStyle = "#0f766e"; ctx.lineWidth = 2.4 / camera.scale;
          ctx.setLineDash([6 / camera.scale, 4 / camera.scale]);
          ctx.fillRect(r.x, r.y, r.w, r.d); ctx.strokeRect(r.x, r.y, r.w, r.d); ctx.setLineDash([]);
          label(ctx, `${Math.round(r.w * 10) / 10} × ${Math.round(r.d * 10) / 10}m`, r.x + r.w / 2, r.y + r.d / 2, "#0f766e");
        }
        const hs = 9 / camera.scale;
        ctx.fillStyle = "#ffffff"; ctx.strokeStyle = "#0f766e"; ctx.lineWidth = 2 / camera.scale;
        [[r.x, r.y + r.d / 2], [r.x + r.w, r.y + r.d / 2], [r.x + r.w / 2, r.y], [r.x + r.w / 2, r.y + r.d], [r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.d], [r.x + r.w, r.y + r.d]].forEach(([hx, hy]) => {
          ctx.fillRect(hx - hs / 2, hy - hs / 2, hs, hs); ctx.strokeRect(hx - hs / 2, hy - hs / 2, hs, hs);
        });
        ctx.restore();
      }
    }
    // 코어 단계: 고른 크기 미리보기 · 목록에서 고른 코어 — 반투명으로 깜빡임
    if (typeof document !== "undefined" && document.body.dataset.wizard === "6") {
      const now = performance.now();
      const pulse = 0.5 + 0.5 * Math.sin(now / 170);
      const pv = state.corePreview;
      if (pv) {
        ctx.save();
        ctx.fillStyle = `rgba(15, 118, 110, ${0.12 + 0.3 * pulse})`;
        ctx.fillRect(pv.x, pv.y, pv.w, pv.d);
        ctx.strokeStyle = `rgba(15, 118, 110, ${0.45 + 0.55 * pulse})`;
        ctx.lineWidth = 2.4 / camera.scale;
        ctx.setLineDash([6 / camera.scale, 4 / camera.scale]);
        ctx.strokeRect(pv.x, pv.y, pv.w, pv.d);
        ctx.setLineDash([]);
        label(ctx, `${Math.round(pv.w * 10) / 10} × ${Math.round(pv.d * 10) / 10}m`, pv.x + pv.w / 2, pv.y + pv.d / 2, "#0f766e");
        ctx.restore();
      }
      const fl = state.coreFlash;
      const fc = fl && now < fl.until ? state.cores[fl.index] : null;
      if (fc) {
        ctx.save();
        ctx.fillStyle = `rgba(234, 179, 8, ${0.1 + 0.35 * pulse})`;
        ctx.fillRect(fc.x, fc.y, fc.w, fc.d);
        ctx.strokeStyle = `rgba(202, 138, 4, ${0.5 + 0.5 * pulse})`;
        ctx.lineWidth = 3 / camera.scale;
        ctx.strokeRect(fc.x, fc.y, fc.w, fc.d);
        ctx.restore();
      }
    }

    if (shown("column")) {
      state.columns.forEach((column) => {
        ctx.fillStyle = "#2c2824";
        ctx.fillRect(column.x, column.y, column.w, column.d);
      });
    }

    const external = state.ramps.some((ramp) => ramp.placement === "external");
    ctx.save();
    ctx.strokeStyle = "#1e1a16";
    ctx.lineWidth = 2 / camera.scale;
    if (external) ctx.setLineDash([0.6, 0.45]);
    ctx.beginPath();
    poly.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
    // 편집 중 꼭짓점·변 길이
    if (plateEditStep() && (state.plateShapeMode === "draw" || state.tool === "platePoly") && (state.parkPolygon || poly)) {
      const edit = state.parkPolygon || poly;
      const lens = edgeLengths(edit);
      edit.forEach((p, i) => {
        ctx.fillStyle = state.selection?.type === "plateVertex" && state.selection.index === i ? "#b42318" : "#1e1a16";
        ctx.beginPath();
        ctx.arc(p.x, p.y, 0.35, 0, Math.PI * 2);
        ctx.fill();
        const b = edit[(i + 1) % edit.length];
        const mx = (p.x + b.x) / 2;
        const my = (p.y + b.y) / 2;
        label(ctx, `${lens[i].toFixed(1)}m`, mx, my, "#475569");
      });
      if (edit.length >= 3) {
        label(ctx, `${polygonArea(edit).toFixed(0)}㎡`, edit.reduce((s, p) => s + p.x, 0) / edit.length,
          edit.reduce((s, p) => s + p.y, 0) / edit.length, "#1e1a16");
      }
    }

    const blockedOpenings = new Set(state.issues.filter((issue) => issue.type === "opening").map((issue) => issue.id));
    // 입구·출구가 같은 자리(겸용)면 글자 하나 «출입구»로 — 두 글자가 겹쳐 «출구»만 보이던 것
    const shared = (o) => state.openings.some((q) => q !== o && q.edge === o.edge && q.kind !== o.kind
      && Math.abs((q.t ?? q.at) - (o.t ?? o.at)) < 1.0);
    // (r528) 층간 램프 보기(B2 이하)에는 지상 출입구가 없음 → 출입구 표시·그 화살표 안 그림
    const lowerView = rampViewNow() === "lower";
    if (!lowerView) state.openings.forEach((opening) => {
      const blocked = blockedOpenings.has(opening.id);
      const both = shared(opening);
      if (both && opening.kind === "out") return;
      const color = blocked ? "#b42318" : opening.kind === "in" ? "#2f7a72" : "#b5522a";
      const text = both ? "출입구" : opening.kind === "in" ? "입구" : "출구";
      drawOpening(ctx, opening, color, text);
    });
    dimension(ctx, plate);
    // 기둥-칸 이격 치수(0.05m 등)는 확인용 — 화면에는 안 그림 (도면 sheet에서만 필요하면 그쪽에서)
    if (globalThis.__showClearance) drawClearance(ctx);
    drawRoute(ctx);
    if (gridLinesActive()) drawGridLines(ctx, plate);
  };

  canvas.addEventListener("pointerdown", (event) => {
    if (!state.plate) return;
    if (!Number.isFinite(camera.scale) || camera.scale <= 0) {
      fittedKey = "";
      fit(canvas.getBoundingClientRect());
    }
    const world = screenToWorld(canvas, event.clientX, event.clientY);
    if (!world) return;
    const prevItemSel = itemSel;
    itemSel = null;   // 다른 곳을 누르면 회전 버튼 숨김(아래에서 다시 고르면 유지)
    if ((document.body.dataset.wizard === "7" || document.body.dataset.wizard === "8") && event.shiftKey && event.button === 0) {
      const r = toggleStallAt(world);
      if (r) { planToast(r === "removed" ? "이 칸을 뺐어요. (Shift+클릭으로 되살리기)" : "칸을 되살렸어요."); return; }
    }
    if (event.button === 1 || event.button === 2 || state.tool === "pan") {
      drag = { mode: "pan", x: event.clientX, y: event.clientY, cx: camera.x, cy: camera.y };
      canvas.setPointerCapture(event.pointerId);
      return;
    }

    // (r525) 층간 U자 찍기 중: 첫 클릭 = 시작점, 두 번째 클릭 = 방향 확정
    if (uPlace && document.body.dataset.wizard !== "5") uPlace = null;   // 램프 단계를 벗어나면 찍기 끝
    if (uPlace && event.button === 0) {
      if (uPlace.phase === "start") {
        const hit = pickEdge(world, state.plate);
        if (!hit) { planToast("외곽선(벽) 가까이를 눌러 시작점을 찍어 주세요. (Esc 취소)"); return; }
        uPlace = { ...uPlace, phase: "dir", edge: hit.edge, s: Math.round(hit.t * 2) / 2 };
        const pv = uPreviewAt(world) || { dir: 1, t: uCenterFrom(uPlace.groundId, uPlace.edge, uPlace.s, 1) };
        moveLowerRamp(uPlace.groundId, uPlace.edge, pv.t, { live: true, uDir: pv.dir });
        planToast("마우스를 시작점의 한쪽으로 움직여 U자가 돌아갈 방향을 고르고, 한 번 더 클릭하면 확정돼요.");
        return;
      }
      const pv = uPreviewAt(world);
      const { groundId, edge } = uPlace;
      uPlace = null;
      if (pv) moveLowerRamp(groundId, edge, pv.t, { live: false, uDir: pv.dir });
      planToast("U자 층간 램프를 놓았어요. 두 끝(입구·출구)마다 차로가 이어져요.");
      return;
    }

    // (r516) 결과 «평면 편집» + 기둥선 켬: 기둥 중심선을 잡으면 그 줄(기둥 전부)을 끌어 옮김
    if (gridLinesActive() && event.button === 0) {
      const L = lineAt(world);
      if (L) {
        const rng = lineRange(L.axis, L.v);
        drag = { mode: "gridLine", axis: L.axis, v0: L.v, lo: rng.lo, hi: rng.hi, start: world, idx: rng.idx,
          orig: rng.idx.map((i) => ({ ...state.columns[i] })), cur: 0, warned: false };
        canvas.setPointerCapture(event.pointerId);
        draw();
        return;
      }
    }
    // 추천·결과 단계: 램프·코어·출입구는 못 끔(바꾸려면 「이전」으로 램프·코어 단계에서). 화면 이동만.
    if (document.body.dataset.wizard === "7" || document.body.dataset.wizard === "8") {
      const grabbed = hitGate(world, state.openings) || hitRampDetail(world) || state.cores.some((core) => hit(world, core));
      if (grabbed) planToast("추천·결과에서는 램프·코어를 옮길 수 없어요. 바꾸려면 「이전」으로 램프·코어 단계에 돌아가세요.");
      drag = { mode: "pan", x: event.clientX, y: event.clientY, cx: camera.x, cy: camera.y };
      canvas.setPointerCapture(event.pointerId);
      return;
    }
    // 코어 단계: Shift+클릭 = 격자 교점 기둥 빼기/되살리기(실제 도면처럼 기둥이 없는 교점)
    if (document.body.dataset.wizard === "6" && event.shiftKey && event.button === 0) {
      try {
        const { gx, gy } = coreGridLines(state.plate);
        let bx = null; let by = null; let bd = 1.0;
        gx.forEach((x) => gy.forEach((y) => { const d = Math.hypot(world.x - x, world.y - y); if (d < bd) { bd = d; bx = x; by = y; } }));
        if (bx != null) {
          const key = `${Math.round(bx * 100) / 100},${Math.round(by * 100) / 100}`;
          const list = (state.removedCols || []).slice();
          const i = list.indexOf(key);
          if (i >= 0) list.splice(i, 1); else list.push(key);
          state.removedCols = list;
          state.plate = { ...state.plate, removedCols: list };
          planToast(i >= 0 ? "기둥을 되살렸어요." : "이 교점 기둥을 뺐어요. (Shift+클릭으로 되살리기)");
          emit();
          return;
        }
      } catch (e) { /* 격자 없음 */ }
    }
    // (2026-12-01) 코어 단계: 고른 코어의 변을 끌어 가로·세로 크기 바꾸기(기둥 줄에 맞춰)
    if (document.body.dataset.wizard === "6" && (state.corePlaced || state.coreSet) && state.siteType !== "complex") {
      const side = coreEdgeAt(world);
      if (side) {
        const ci = side.index;
        selectCore(ci);
        selectItem({ type: "core", index: ci });
        const c = state.cores[ci];
        drag = { mode: "coreResize", index: ci, side: side.side, rect: { x: c.x, y: c.y, w: c.w, d: c.d }, orig: { x: c.x, y: c.y, w: c.w, d: c.d } };
        canvas.setPointerCapture(event.pointerId);
        return;
      }
    }
    // 코어 단계: 코어(안쪽 문·승강기·계단 포함)를 램프·출입구보다 먼저 잡는다. 램프는 램프 단계에서만 옮김.
    const coreStep = document.body.dataset.wizard === "6";
    const coreFirst = coreStep && state.tool === "core" && state.cores.some((core) => hit(world, core)
      || (core.interior && core.interior.door && Math.abs(world.x - (core.interior.door.x + core.interior.door.w / 2)) < 1 && Math.abs(world.y - (core.interior.door.y + core.interior.door.d / 2)) < 1));
    const opening = coreFirst ? null : hitGate(world, state.openings);
    if (opening && (state.tool === "entrance" || state.tool === "exit" || state.tool === "core")) {
      selectItem({ type: "opening", id: opening.id });
      drag = { mode: "opening", id: opening.id };
      canvas.setPointerCapture(event.pointerId);
      return;
    }

    // 다각형 편집 — 크기 단계(3)에서만. 램프 단계 클릭이 외곽 꼭짓점으로 찍히던 문제
    if (plateEditStep() && (state.tool === "platePoly" || state.plateShapeMode === "draw")) {
      const poly = (state.parkPolygon || []).slice();
      const hitV = poly.findIndex((p) => Math.hypot(p.x - world.x, p.y - world.y) < 0.6);
      if (event.button === 2 && hitV >= 0) {
        if (poly.length > 3) {
          poly.splice(hitV, 1);
          setParkPolygon(poly);
        }
        return;
      }
      if (hitV >= 0) {
        selectItem({ type: "plateVertex", index: hitV });
        drag = { mode: "plateVertex", index: hitV };
        canvas.setPointerCapture(event.pointerId);
        return;
      }
      // 변 길이 라벨(중점) 클릭 → 숫자 수정
      for (let i = 0; i < poly.length; i += 1) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        if (Math.hypot(world.x - mx, world.y - my) < 0.75) {
          const curL = Math.hypot(b.x - a.x, b.y - a.y);
          const raw = window.prompt(`변 ${i + 1} 길이 (m)`, curL.toFixed(1));
          const nextL = Number(raw);
          if (Number.isFinite(nextL) && nextL >= 6) {
            const ux = (b.x - a.x) / (curL || 1);
            const uy = (b.y - a.y) / (curL || 1);
            const j = (i + 1) % poly.length;
            poly[j] = { x: a.x + ux * nextL, y: a.y + uy * nextL };
            setParkPolygon(poly);
          }
          return;
        }
      }
      // 변 중간 → 점 추가
      let insertAt = -1;
      for (let i = 0; i < poly.length; i += 1) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        const t = nearestOnSeg(world, a, b);
        if (t.dist < 0.45 && t.u > 0.15 && t.u < 0.85) { insertAt = i + 1; break; }
      }
      if (insertAt >= 0) {
        const pt = snapPoint(world, 0.5, event.shiftKey && poly[insertAt - 1] ? poly[insertAt - 1] : null);
        poly.splice(insertAt, 0, pt);
        setParkPolygon(poly);
        selectItem({ type: "plateVertex", index: insertAt });
        return;
      }
      // 새 점 추가(미닫힘 편집)
      if (event.detail >= 2 && poly.length >= 3) {
        setParkPolygon(poly);
        return;
      }
      const pt = snapPoint(world, 0.5, event.shiftKey && poly.length ? poly[poly.length - 1] : null);
      if (poly.length >= 3 && Math.hypot(pt.x - poly[0].x, pt.y - poly[0].y) < 0.6) {
        setParkPolygon(poly);
        return;
      }
      poly.push(pt);
      state.parkPolygon = poly;
      state.platePolyError = "";
      selectItem({ type: "plateVertex", index: poly.length - 1 });
      emit();
      return;
    }

    // (2026-12-01) 램프 단계: 출입구 선(벽 위 / 외부형은 이격선 위 시작점)을 잡아도 출입 램프를 끌어 옮김
    if (document.body.dataset.wizard === "5" && state.rampStartSet && state.ramps.length && event.button === 0) {
      const r = state.ramps[0];
      const ext = (state.rampPlacement || "internal") === "external";
      const halfW = Math.max(3, (Number(r.width) || 6) / 2 + 0.5);
      let onGate = false;
      if (ext && Number.isFinite(r.x) && Number.isFinite(r.y)) {
        const h = ((Number(r.heading) || 0) * Math.PI) / 180;
        const ux = Math.cos(h); const uy = Math.sin(h);
        const dx = world.x - r.x; const dy = world.y - r.y;
        const along = Math.abs(dx * -uy + dy * ux); const cross = dx * ux + dy * uy;
        onGate = along <= halfW && cross >= -2 && cross <= 2;
      } else {
        const g = hitGate(world, (state.openings || []).filter((o) => o.kind === "in" || state.entranceMode === "integrated"));
        onGate = Boolean(g);
        if (!onGate) {
          const e = r.edge ?? r.legacy?.edge; const t = r.t ?? r.legacy?.t;
          if (e && Number.isFinite(t)) {
            const P = state.plate;
            const along = e === "n" || e === "s" ? world.x : world.y;
            const cross = e === "s" ? world.y : e === "n" ? P.depth - world.y : e === "w" ? world.x : P.width - world.x;
            onGate = Math.abs(along - t) <= halfW && cross >= -2.5 && cross <= 1.5;
          }
        }
      }
      if (onGate) {
        selectItem({ type: "ramp", id: r.id });
        drag = { mode: "ramp", id: r.id, edge: r.edge ?? r.legacy?.edge, internal: !ext, sx: event.clientX, sy: event.clientY, click: world };
        canvas.setPointerCapture(event.pointerId);
        return;
      }
    }
    const rampHit = coreStep ? null : hitRampDetail(world);
    if (rampHit && state.tool !== "entrance" && state.tool !== "exit") {
      if (rampHit.lower) {
        selectItem({ type: "lowerRamp", id: rampHit.groundId });
        drag = { mode: "lowerRamp", groundId: rampHit.groundId, edge: rampHit.ramp.edge };
        canvas.setPointerCapture(event.pointerId);
        return;
      }
      selectItem({ type: "ramp", id: rampHit.id, module: rampHit.module });
      const r = rampHit.ramp;
      // 외부·모듈·외곽 진입은 이격 띠까지 자유 이동
      // 내부형 출입 램프는 벽을 따라서만(평면 밖으로 못 나감)
      const internalEntry = (state.rampPlacement || "internal") !== "external" && !["outer9090", "outer180", "spiral"].includes(state.rampForm);
      const free = !internalEntry && Boolean(
        r?.modules?.length
        || r?.form === "spiral"
        || r?.form === "outer9090"
        || r?.form === "outer180"
        || state.rampForm === "spiral"
        || state.rampForm === "outer9090"
        || state.rampForm === "outer180"
        || (r?.placement || state.rampPlacement) === "external",
      );
      // 외부 회전형(U자·180°·나선, 모듈 없는 옛 형태)은 x·y가 없어 자유 끌기가 NaN이 됨 → 변을 따라 끌기
      const legacyOuter = !(r?.modules?.length) && ["outer9090", "outer180", "spiral"].includes(r?.form || state.rampForm);
      // (2026-11-29) 외부 출입 램프는 대지 이격선을 따라 끌기(모듈을 직접 고친 사슬 램프만 자유 끌기)
      // (외부 직선이 이격보다 길어 건물 안으로 들어오면 엔진이 mixed(내부 취급)로 바꿔 둠 — 그래도 외부 램프로 끌기)
      const extAlong = ((r?.placement || state.rampPlacement) === "external" || (r?.mixed && state.rampPlacement === "external"))
        && !(r?.modules?.length && usesModuleLayout(r, state.plate, null));
      if (free && !legacyOuter && !extAlong) {
        const ax = Number.isFinite(r.x) ? r.x : (rampFootprint(r, state.plate)?.x || 0);
        const ay = Number.isFinite(r.y) ? r.y : (rampFootprint(r, state.plate)?.y || 0);
        drag = { mode: "rampFree", id: rampHit.id, ox: world.x - ax, oy: world.y - ay };
      } else {
        drag = { mode: "ramp", id: rampHit.id, edge: r.edge ?? r.legacy?.edge, internal: internalEntry && !legacyOuter && !extAlong, sx: event.clientX, sy: event.clientY, click: world };
      }
      canvas.setPointerCapture(event.pointerId);
      return;
    }

    const coreHit = (document.body.dataset.wizard === "5" || (document.body.dataset.wizard === "6" && !state.corePlaced && state.siteType !== "complex")) ? -1 : state.cores.findIndex((core) => hit(world, core));
    // 선택된 코어 안의 문·승강기·계단을 끌어 옮기기
    if (state.tool === "core" && document.body.dataset.wizard !== "5" && state.selection?.type === "core") {
      const ci = state.coreIndex;
      const core = state.cores[ci];
      const it = core && coreInteriorOf(core, state.aisles, state.plate?.blockRects);
      if (it && prevItemSel && prevItemSel.index === ci) {
        const items0 = (it.elevators || []).concat(stairsOf(it));
        const sel = items0.find((r) => r.label === prevItemSel.label);
        if (sel) {
          const h = rotHandleOf(sel);
          if (Math.hypot(world.x - h.x, world.y - h.y) <= h.r + 0.15) {
            itemSel = prevItemSel;
            rotateCoreItem(ci, sel.label);
            return;
          }
        }
      }
      if (it) {
        const near = (r, pad) => world.x >= r.x - pad && world.x <= r.x + r.w + pad && world.y >= r.y - pad && world.y <= r.y + r.d + pad;
        if (false && it.door && near(it.door, 0.6)) {   // (r523) 문 끌기 없앰
          drag = { mode: "coreDoor", index: ci };
          canvas.setPointerCapture(event.pointerId);
          return;
        }
        const items = (it.elevators || []).concat(stairsOf(it));
        const item = items.find((r) => near(r, 0));
        // 승강기·계단은 «한 번 눌러 고른 뒤» 끌어야 따로 움직임. 안 고른 상태로 끌면 코어 전체가 움직임(코어 잡기 쉽게)
        if (item && !(prevItemSel && prevItemSel.index === ci && prevItemSel.label === item.label)) {
          const core0 = state.cores[ci];
          drag = { mode: "core", dx: world.x - core0.x, dy: world.y - core0.y, itemClick: { index: ci, label: item.label }, sx: event.clientX, sy: event.clientY };
          canvas.setPointerCapture(event.pointerId);
          return;
        }
        if (item) {
          itemSel = prevItemSel;
          drag = { mode: "coreItem", index: ci, label: item.label, ox: world.x - item.x, oy: world.y - item.y, w: item.w, d: item.d, sx: event.clientX, sy: event.clientY, moved: false };
          canvas.setPointerCapture(event.pointerId);
          return;
        }
      }
    }
    if (state.tool === "core" && coreHit >= 0) {
      selectCore(coreHit);
      selectItem({ type: "core", index: coreHit });
      const core = state.cores[coreHit];
      drag = { mode: "core", dx: world.x - core.x, dy: world.y - core.y };
      canvas.setPointerCapture(event.pointerId);
      return;
    }

    const edge = pickEdge(world, state.plate);
    if (edge && state.tool === "entrance") {
      placeOpening("in", edge.edge, edge.t);
      return;
    }
    if (edge && state.tool === "exit") {
      placeOpening("out", edge.edge, edge.t);
      return;
    }
    if (edge && state.tool === "ramp") {
      placeRamp(edge.edge, edge.t);
      return;
    }
    // 빈 곳 왼쪽 드래그 → 화면 이동 (안내문과 동일). 램프 단계에서 그냥 클릭하면 → 출입 램프 위치 찍기
    drag = { mode: "pan", x: event.clientX, y: event.clientY, cx: camera.x, cy: camera.y, click: world, button: event.button };
    canvas.setPointerCapture(event.pointerId);
  });

  canvas.addEventListener("pointerleave", () => { if (hoverScreen) { hoverScreen = null; draw(); } });
  canvas.addEventListener("pointermove", (event) => {
    const world = state.plate ? screenToWorld(canvas, event.clientX, event.clientY) : null;
    // (2026-12-01) 램프 단계: 마우스 위치 십자선
    if (typeof document !== "undefined" && document.body.dataset.wizard === "5" && world) {
      const r0 = canvas.getBoundingClientRect();
      hoverScreen = { x: event.clientX - r0.left, y: event.clientY - r0.top, world };
      if (!drag && !hoverRaf) hoverRaf = requestAnimationFrame(() => { hoverRaf = 0; draw(); });
    } else if (hoverScreen) hoverScreen = null;
    if (uPlace && document.body.dataset.wizard !== "5") uPlace = null;
    if (uPlace && uPlace.phase === "dir" && world && !drag) {
      const pv = uPreviewAt(world);
      const cur = state.lowerRampOverrides?.[uPlace.groundId];
      if (pv && !(cur && cur.t === pv.t && cur.uDir === pv.dir && cur.edge === uPlace.edge)) {
        moveLowerRamp(uPlace.groundId, uPlace.edge, pv.t, { live: true, uDir: pv.dir });
      }
    }
    const readout = document.getElementById("readout");
    if (world && Number.isFinite(world.x) && Number.isFinite(world.y)) {
      readout.textContent = `X ${world.x.toFixed(1)}  Y ${world.y.toFixed(1)} m`;
    } else if (readout) {
      readout.textContent = "";
    }
    if (typeof document !== "undefined" && document.body.dataset.wizard === "6" && !drag && world) {
      const side = (state.corePlaced || state.coreSet) ? coreEdgeAt(world) : null;
      canvas.style.cursor = side ? (side.side.length === 2 ? (side.side === "ne" || side.side === "sw" ? "nesw-resize" : "nwse-resize") : side.side === "w" || side.side === "e" ? "ew-resize" : "ns-resize") : "";
    } else if (canvas.style.cursor && !(drag && drag.mode === "coreResize")) canvas.style.cursor = "";
    if (!drag && world && gridLinesActive()) {
      const L = lineAt(world);
      canvas.style.cursor = L ? (L.axis === "x" ? "ew-resize" : "ns-resize") : "";
    }
    if (!drag || !world) return;
    if (drag.mode === "gridLine") {
      const raw = drag.axis === "x" ? world.x - drag.start.x : world.y - drag.start.y;
      let d = Math.max(drag.lo, Math.min(drag.hi, raw));
      d = d >= 0 ? Math.floor(d * 100 + 1e-6) / 100 : Math.ceil(d * 100 - 1e-6) / 100;   // 1cm 단위(범위 안쪽으로)
      const out = raw > drag.hi + 0.02 || raw < drag.lo - 0.02;
      if (out && !drag.warned) {
        planToast(`여기서 더 옮기면 기둥이 주차칸·차로·코어·램프에 닿아 배치가 바뀌어요. 이 줄은 ${fmtShift(drag.lo)} ~ ${fmtShift(drag.hi)}m까지만 옮길 수 있어요.`);
        drag.warned = true;
      } else if (!out) drag.warned = false;
      drag.cur = d;
      drag.idx.forEach((i, k) => {
        const o = drag.orig[k];
        state.columns[i] = drag.axis === "x" ? { ...o, x: Math.round((o.x + d) * 1000) / 1000 } : { ...o, y: Math.round((o.y + d) * 1000) / 1000 };
      });
      draw();
      return;
    }
    if (drag.mode === "coreResize") {
      const { gx, gy } = coreGridLines(state.plate);
      const o = drag.orig; const MIN = 3.5;
      // (2026-12-02) 기둥 줄 가까이(0.6m)면 줄에 붙고, 아니면 0.5m 단위로 자유롭게(칸보다 작게 줄이기 가능)
      const nearest = (lines, v, ok) => {
        const ln = lines.filter(ok).reduce((b, l) => (b == null || Math.abs(l - v) < Math.abs(b - v) ? l : b), null);
        if (ln != null && Math.abs(ln - v) <= 0.6) return ln;
        const r = Math.round(v * 2) / 2;
        if (ok(r)) return r;
        // 최소 크기(3.5m)보다 줄이려 하면 최소 크기에서 멈춤
        for (let k = 1; k <= 40; k += 1) { const a = r + k * 0.5; const b = r - k * 0.5; if (ok(a)) return a; if (ok(b)) return b; }
        return ln;
      };
      const r = { ...o };
      if (drag.side.includes("w")) { const v = nearest(gx, world.x, (l) => l <= o.x + o.w - MIN); if (v != null) { r.x = v; r.w = o.x + o.w - v; } }
      if (drag.side.includes("e")) { const v = nearest(gx, world.x, (l) => l >= o.x + MIN); if (v != null) r.w = v - o.x; }
      if (drag.side.includes("s")) { const v = nearest(gy, world.y, (l) => l <= o.y + o.d - MIN); if (v != null) { r.y = v; r.d = o.y + o.d - v; } }
      if (drag.side.includes("n")) { const v = nearest(gy, world.y, (l) => l >= o.y + MIN); if (v != null) r.d = v - o.y; }
      drag.rect = r;
      draw();
      return;
    }
    if (drag.mode === "pan") {
      const s = Number.isFinite(camera.scale) && camera.scale > 0 ? camera.scale : 12;
      camera.x = drag.cx - (event.clientX - drag.x) / s;
      camera.y = drag.cy + (event.clientY - drag.y) / s;
      draw();
      return;
    }
    if (drag.mode === "core") {
      if (drag.itemClick && !drag.moved) {
        if (Math.hypot(event.clientX - drag.sx, event.clientY - drag.sy) < 4) return;
        drag.moved = true;
      }
      updateCore({ x: world.x - drag.dx, y: world.y - drag.dy });
      return;
    }
    if (drag.mode === "coreDoor" || drag.mode === "coreItem") {
      const core = state.cores[drag.index];
      if (!core) return;
      const ed = { door: core.interiorEdit?.door ? { ...core.interiorEdit.door } : null, items: { ...(core.interiorEdit?.items || {}) } };
      if (drag.mode === "coreDoor") {
        // 가장 가까운 벽 + 그 벽 위 위치
        const dl = world.x - core.x; const dr = core.x + core.w - world.x;
        const db = world.y - core.y; const dt = core.y + core.d - world.y;
        const m = Math.min(Math.abs(dl), Math.abs(dr), Math.abs(db), Math.abs(dt));
        const side = m === Math.abs(db) ? "s" : m === Math.abs(dt) ? "n" : m === Math.abs(dl) ? "w" : "e";
        const u = side === "s" || side === "n" ? (world.x - core.x) / core.w : (world.y - core.y) / core.d;
        if (ed.door?.side && ed.door.side !== side) ed.items = {};   // 문 면이 바뀌면 안쪽 배치는 새 면 기준 기본값으로
        if (!ed.door && side !== (core.doorSide || side)) ed.items = {};
        ed.door = { side, u: Math.max(0, Math.min(1, u)) };
      } else {
        if (!drag.moved && Math.hypot(event.clientX - drag.sx, event.clientY - drag.sy) < 4) return;
        drag.moved = true;
        const rx = world.x - drag.ox - core.x;
        const ry = world.y - drag.oy - core.y;
        // 다른 승강기·계단과 겹치면 안 옮김
        const trial = { ...core, interiorEdit: { ...ed, items: { ...ed.items, [drag.label]: { ...(ed.items[drag.label] || {}), rx, ry } } } };
        const it = coreInteriorOf(trial, state.aisles, state.plate?.blockRects);
        const all = (it?.elevators || []).concat(stairsOf(it));
        const me = all.find((r) => r.label === drag.label);
        const clash = me && all.some((r) => r !== me && Math.min(me.x + me.w, r.x + r.w) - Math.max(me.x, r.x) > 0.02 && Math.min(me.y + me.d, r.y + r.d) - Math.max(me.y, r.y) > 0.02);
        if (clash) return;
        ed.items[drag.label] = { ...(ed.items[drag.label] || {}), rx: me ? me.x - core.x : rx, ry: me ? me.y - core.y : ry };
      }
      state.coreIndex = drag.index;
      updateCore({ interiorEdit: ed });
      return;
    }
    const edge = pickEdge(world, state.plate);
    if (drag.mode === "opening") {
      const current = state.openings.find((item) => item.id === drag.id);
      if (!current) return;
      moveOpening(drag.id, edge ? edge.edge : current.edge, edge ? edge.t : projectAlong(current.edge, world));
    }
    if (drag.mode === "plateVertex") {
      const poly = (state.parkPolygon || []).slice();
      if (!poly[drag.index]) return;
      const prev = poly[(drag.index - 1 + poly.length) % poly.length];
      poly[drag.index] = snapPoint(world, 0.5, event.shiftKey ? prev : null);
      state.parkPolygon = poly;
      emit();
      return;
    }
    if (drag.mode === "rampFree") {
      moveRampFree(drag.id, world.x - drag.ox, world.y - drag.oy, { live: true });
      return;
    }
    if (drag.mode === "ramp") {
      const current = state.ramps.find((item) => item.id === drag.id);
      if (!current) return;
      if (drag.internal) {
        // 평면 안으로 가둔 뒤 가장 가까운 벽·자리로
        const P = state.plate;
        const e = nearestWall({ x: Math.max(0, Math.min(P.width, world.x)), y: Math.max(0, Math.min(P.depth, world.y)) }, P);
        // (2026-12-01) 끄는 동안은 미리보기(윤곽)만 — 손을 떼면 그 자리로 옮기고 배치를 다시 계산
        if (Math.hypot(event.clientX - drag.sx, event.clientY - drag.sy) >= 4) { drag.preview = { edge: e.edge, t: Math.round(e.t * 2) / 2 }; draw(); }
      } else {
        // (2026-11-29) 외부 램프: 지상 시작점이 대지 이격선(점선) 위를 따라 미끄러지듯 — 모서리를 넘기면 다른 변으로.
        // 각 변마다 벽 길이 안으로 당긴 자리 중 포인터에서 이격선 위 점이 가장 가까운 변을 고른다.
        const P = state.plate;
        const m = P.siteMargin == null ? 20 : Number(P.siteMargin);
        const half = Math.max(1.5, (Number(current.width) || 6) / 2) + 0.3;
        let best = null;
        ["s", "n", "w", "e"].forEach((ed) => {
          const along = ed === "n" || ed === "s" ? P.width : P.depth;
          const raw = ed === "n" || ed === "s" ? world.x : world.y;
          const t = Math.max(half, Math.min(along - half, raw));
          const pt = ed === "s" ? { x: t, y: -m } : ed === "n" ? { x: t, y: P.depth + m } : ed === "w" ? { x: -m, y: t } : { x: P.width + m, y: t };
          const d = Math.hypot(world.x - pt.x, world.y - pt.y);
          if (!best || d < best.d) best = { edge: ed, t: Math.round(t * 10) / 10, d };
        });
        if (best && Math.hypot(event.clientX - drag.sx, event.clientY - drag.sy) >= 4) { drag.preview = { edge: best.edge, t: Math.round(best.t * 2) / 2, ext: true }; draw(); }
      }
    }
    if (drag.mode === "lowerRamp") {
      const hit = pickEdge(world, state.plate) || { edge: drag.edge, t: projectAlong(drag.edge, world) };
      moveLowerRamp(drag.groundId, hit.edge || drag.edge, hit.t, { live: true });
    }
  });

  canvas.addEventListener("pointerup", (event) => {
    if (drag?.mode === "gridLine") {
      const d = drag.cur || 0;
      if (Math.abs(d) >= 0.005) {
        addGridLineMove(drag.axis, drag.v0, drag.v0 + d);
        planToast(`기둥 줄을 ${drag.axis === "x" ? "좌우" : "위아래"}로 ${fmtShift(d)}m 옮겼어요.`);
      }
      drag = null;
      emit();
      return;
    }
    if (drag?.mode === "core" && drag.itemClick && Math.hypot(event.clientX - drag.sx, event.clientY - drag.sy) < 4) {
      itemSel = drag.itemClick;   // 그냥 클릭 → 그 승강기·계단 선택(↻ 회전 버튼)
      drag = null;
      draw();
      return;
    }
    if (drag?.mode === "coreItem") {
      itemSel = { index: drag.index, label: drag.label };   // 클릭(또는 끈 뒤)한 승강기·계단 옆에 회전 버튼
      drag = null;
      draw();
      return;
    }
    // 램프 단계 + 내부형: 빈 곳을 '클릭'(끌지 않음) → 가장 가까운 벽에서 출입 램프 시작
    if (drag?.mode === "pan" && drag.click && drag.button === 0 && event
      && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 4 && internalEntryEditable()) {
      const p = drag.click;
      const P = state.plate;
      const ext = (state.rampPlacement || "internal") === "external";
      // 내부: 평면 안 클릭 / 외부: 평면 밖(이격 띠)도 클릭 가능
      const tol = 3;   // 벽 바로 밖(3m)을 눌러도 그 벽으로
      const inside = p.x >= -tol && p.y >= -tol && p.x <= P.width + tol && p.y <= P.depth + tol;
      if (inside || ext) {
        const e = nearestWall({ x: Math.max(0, Math.min(P.width, p.x)), y: Math.max(0, Math.min(P.depth, p.y)) }, P);
        if (ext && !marginEntered(e.edge)) { planToast(`먼저 오른쪽 «대지와의 이격 거리»에 ${EDGE_KO[e.edge]}쪽 값을 넣어 주세요. 출입구는 그 이격선 위에 놓여요.`); drag = null; return; }
        const prevSet = state.rampStartSet; const prevEdge = state.roadEdge;
        state.rampStartSet = true;
        state.roadEdge = e.edge;   // 출입 램프가 붙은 변 = 차가 들어오는 쪽
        if (!tryMoveRamp(state.ramps[0].id, e.edge, e.t)) { state.rampStartSet = prevSet; state.roadEdge = prevEdge; emit(); }
      }
    }
    // 램프 단계: 램프 위를 그냥 클릭(안 끌고)해도 그 자리에서 가장 가까운 벽으로 시작점 찍기
    if (drag?.mode === "ramp" && (drag.internal || !state.rampStartSet) && drag.click && event && Math.hypot(event.clientX - drag.sx, event.clientY - drag.sy) < 4
      && internalEntryEditable() && !state.rampStartSet) {
      const P = state.plate;
      const p = drag.click;
      const e = nearestWall({ x: Math.max(0, Math.min(P.width, p.x)), y: Math.max(0, Math.min(P.depth, p.y)) }, P);
      if (state.rampPlacement === "external" && !marginEntered(e.edge)) { planToast(`먼저 오른쪽 «대지와의 이격 거리»에 ${EDGE_KO[e.edge]}쪽 값을 넣어 주세요. 출입구는 그 이격선 위에 놓여요.`); drag = null; return; }
      const prevEdge = state.roadEdge;
      state.rampStartSet = true;
      state.roadEdge = e.edge;
      if (!tryMoveRamp(drag.id, e.edge, e.t)) { state.rampStartSet = false; state.roadEdge = prevEdge; emit(); }
    }
    if (drag?.mode === "coreResize") {
      const r = drag.rect; const o = drag.orig;
      const changed = ["x", "y", "w", "d"].some((k) => Math.abs(r[k] - o[k]) > 0.01);
      const idx = drag.index;
      drag = null;
      canvas.style.cursor = "";
      if (changed) {
        const keep = rampKeepOut(state.ramps, state.plate);
        const hitsRamp = keep.some((b) => Math.min(r.x + r.w, b.x + b.w) - Math.max(r.x, b.x) > 0.05 && Math.min(r.y + r.d, b.y + b.d) - Math.max(r.y, b.y) > 0.05);
        const hitsCore = state.cores.some((c, j) => j !== idx && Math.min(r.x + r.w, c.x + c.w) - Math.max(r.x, c.x) > 0.05 && Math.min(r.y + r.d, c.y + c.d) - Math.max(r.y, c.y) > 0.05);
        if (hitsRamp || hitsCore) { planToast(hitsRamp ? "램프·진입 구역과 겹쳐서 그 크기로는 못 바꿔요." : "다른 코어와 겹쳐서 그 크기로는 못 바꿔요."); draw(); return; }
        state.coreIndex = idx;
        updateCore({ x: r.x, y: r.y, w: r.w, d: r.d, nx: undefined, ny: undefined, manualSize: true });
      } else draw();
      return;
    }
    // (2026-12-01) 끌어서 옮기기: 손을 뗀 자리로 한 번만 옮김
    if (drag?.mode === "ramp" && drag.preview) {
      const pv = drag.preview;
      const cur = state.ramps.find((item) => item.id === drag.id);
      const ce = cur ? (cur.edge ?? cur.legacy?.edge) : null; const ct = cur ? (cur.t ?? cur.legacy?.t) : null;
      if (cur && (pv.edge !== ce || Math.abs(pv.t - ct) >= 0.25)) {
        if (pv.ext && !marginEntered(pv.edge)) planToast(`먼저 오른쪽 «대지와의 이격 거리»에 ${EDGE_KO[pv.edge]}쪽 값을 넣어 주세요.`);
        else {
          const prevSet = state.rampStartSet; const prevEdge = state.roadEdge;
          state.rampStartSet = true; state.roadEdge = pv.edge;
          if (!tryMoveRamp(drag.id, pv.edge, pv.t)) { state.rampStartSet = prevSet; state.roadEdge = prevEdge; emit(); }
        }
      }
      drag = null;
      draw();
      return;
    }
    if (drag?.mode === "rampFree") {
      const cur = state.ramps.find((item) => item.id === drag.id);
      if (cur) state.rampStartSet = true;
      const extAuto = state.rampPlacement === "external" && cur?.autoForm;
      if (cur && internalEntryEditable() && cur.id === state.ramps[0]?.id && (extAuto || ((state.rampPlacement || "internal") !== "external" && !(cur.modules?.length > 1 && !cur.legacy)))) {
        // 내부 출입 램프를 끌어 놓으면: 시작점에 가까운 벽·자리로 다시 짜서 직선/90°를 새로 고름
        const e = nearestWall({ x: cur.x, y: cur.y }, state.plate);
        tryMoveRamp(cur.id, e.edge, e.t);
      } else if (cur) moveRampFree(drag.id, cur.x, cur.y, { live: false });
    }
    if (drag?.mode === "lowerRamp" && drag.groundId != null) {
      const ov = state.lowerRampOverrides?.[drag.groundId];
      if (ov) moveLowerRamp(drag.groundId, ov.edge || drag.edge, ov.t, { live: false });
    }
    if (drag?.mode === "plateVertex" && state.parkPolygon?.length >= 3) {
      setParkPolygon(state.parkPolygon);
    }
    drag = null;
  });

  function nearestOnSeg(p, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const L2 = dx * dx + dy * dy || 1;
    const u = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2));
    const x = a.x + u * dx;
    const y = a.y + u * dy;
    return { u, dist: Math.hypot(p.x - x, p.y - y), x, y };
  }

  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && uPlace) {
      const { groundId, prev } = uPlace;
      uPlace = null;
      if (prev && prev.edge) {
        state.lowerRampOverrides = { ...(state.lowerRampOverrides || {}), [groundId]: { ...prev } };
        moveLowerRamp(groundId, prev.edge, prev.t, { live: false, uDir: prev.uDir ?? null });
      }
      planToast("U자 찍기를 취소했어요.");
      return;
    }
    if (event.key !== "Delete" && event.key !== "Backspace") return;
    if (state.selection?.type !== "plateVertex") return;
    const poly = (state.parkPolygon || []).slice();
    const idx = state.selection.index;
    if (poly.length > 3 && idx >= 0 && idx < poly.length) {
      event.preventDefault();
      poly.splice(idx, 1);
      setParkPolygon(poly);
      selectItem(null);
    }
  });

  canvas.addEventListener("wheel", (event) => {
    if (!state.plate) return;
    event.preventDefault();
    if (!Number.isFinite(camera.scale) || camera.scale <= 0) {
      fittedKey = "";
      fit(canvas.getBoundingClientRect());
    }
    const before = screenToWorld(canvas, event.clientX, event.clientY);
    if (!before) return;
    const next = Math.max(4, Math.min(90, camera.scale * (event.deltaY > 0 ? 0.92 : 1.08)));
    if (!Number.isFinite(next)) return;
    camera.scale = next;
    const after = screenToWorld(canvas, event.clientX, event.clientY);
    if (!after) return;
    camera.x += before.x - after.x;
    camera.y += before.y - after.y;
    draw();
  }, { passive: false });

  // 터치 핀치 확대·축소
  let pinch = null;
  canvas.addEventListener("touchstart", (event) => {
    if (!state.plate || event.touches.length !== 2) return;
    event.preventDefault();
    const a = event.touches[0];
    const b = event.touches[1];
    pinch = {
      dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
      scale: camera.scale,
      midX: (a.clientX + b.clientX) / 2,
      midY: (a.clientY + b.clientY) / 2,
      cx: camera.x,
      cy: camera.y,
    };
    drag = null;
  }, { passive: false });
  canvas.addEventListener("touchmove", (event) => {
    if (!pinch || event.touches.length !== 2) return;
    event.preventDefault();
    const a = event.touches[0];
    const b = event.touches[1];
    const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    if (!(pinch.dist > 0) || !Number.isFinite(dist)) return;
    const before = screenToWorld(canvas, pinch.midX, pinch.midY);
    const next = Math.max(4, Math.min(90, pinch.scale * (dist / pinch.dist)));
    if (!Number.isFinite(next)) return;
    camera.scale = next;
    const midX = (a.clientX + b.clientX) / 2;
    const midY = (a.clientY + b.clientY) / 2;
    const after = screenToWorld(canvas, midX, midY);
    if (before && after) {
      camera.x += before.x - after.x;
      camera.y += before.y - after.y;
    }
    draw();
  }, { passive: false });
  canvas.addEventListener("touchend", () => { pinch = null; });
  canvas.addEventListener("touchcancel", () => { pinch = null; });

  canvas.addEventListener("contextmenu", (event) => event.preventDefault());

  document.getElementById("fit").addEventListener("click", () => {
    fittedKey = "";
    draw();
  });

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  // 스테이지(plan-view) 크기 변화도 잡아 램프 단계 확장 직후 맞춤이 빠지지 않게 한다.
  const host = canvas.parentElement;
  if (host) observer.observe(host);
  subscribe(draw);
  // 코어 미리보기·깜빡임이 있을 때만 계속 다시 그림
  let wasPulsing = false;
  const pulseTick = () => {
    const on = document.body.dataset.wizard === "6"
      && (state.corePreview || (state.coreFlash && performance.now() < state.coreFlash.until));
    if (on || wasPulsing) draw();
    wasPulsing = Boolean(on);
    requestAnimationFrame(pulseTick);
  };
  requestAnimationFrame(pulseTick);
  resize();
}

/** 다음 그리기에서 카메라 맞춤을 다시 계산한다(마법사 확장·탭 전환 후). */
export function invalidatePlanFit() {
  fittedKey = "";
  requestDraw();
}

function viewBounds() {
  const plate = state.plate;
  const m = siteMarginsOf({
    ...plate,
    siteMargin: plate.siteMargin != null ? plate.siteMargin : state.siteMargin,
    siteMargins: plate.siteMargins || state.siteMargins,
  });
  let minX = -Math.max(1, Number(m.w) || 1);
  let minY = -Math.max(1, Number(m.s) || 1);
  let maxX = Number(plate.width) + Math.max(1, Number(m.e) || 1);
  let maxY = Number(plate.depth) + Math.max(1, Number(m.n) || 1);
  (state.ramps || []).forEach((ramp) => {
    const box = rampFootprint(ramp, plate);
    if (!box) return;
    const x = Number(box.x);
    const y = Number(box.y);
    const w = Number(box.w);
    const d = Number(box.d);
    if (![x, y, w, d].every(Number.isFinite) || w <= 0 || d <= 0) return;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + d);
  });
  const width = Math.max(8, maxX - minX);
  const height = Math.max(8, maxY - minY);
  if (state.overlay.mode === "side") {
    return {
      width: width * 2,
      height,
      x: (minX + maxX) / 2,
      y: (minY + maxY) / 2,
    };
  }
  return { width, height, x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
}

function drawPreviewShell(ctx, rect) {
  const w = Math.max(18, Number(state.parkWidth) || 48);
  const d = Math.max(18, Number(state.parkDepth) || 42);
  const pad = 28;
  const scale = Math.min((rect.width - pad * 2) / w, (rect.height - pad * 2) / d);
  const ox = (rect.width - w * scale) / 2;
  const oy = (rect.height - d * scale) / 2;
  ctx.save();
  ctx.translate(ox, oy + d * scale);
  ctx.scale(scale, -scale);
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "#334155";
  ctx.lineWidth = 1.5 / scale;
  ctx.fillRect(0, 0, w, d);
  ctx.strokeRect(0, 0, w, d);
  // light bay hints
  const spacing = Math.max(5, Number(state.columnSpacing) || 8.1);
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 1 / scale;
  for (let x = spacing; x < w - 0.1; x += spacing) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, d);
    ctx.stroke();
  }
  for (let y = spacing; y < d - 0.1; y += spacing) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  // road edge accent
  const edge = state.roadEdge || "s";
  ctx.strokeStyle = "#0f766e";
  ctx.lineWidth = 4 / scale;
  ctx.beginPath();
  if (edge === "s") { ctx.moveTo(0, 0); ctx.lineTo(w, 0); }
  else if (edge === "n") { ctx.moveTo(0, d); ctx.lineTo(w, d); }
  else if (edge === "w") { ctx.moveTo(0, 0); ctx.lineTo(0, d); }
  else { ctx.moveTo(w, 0); ctx.lineTo(w, d); }
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = "#64748b";
  ctx.font = "12px Pretendard, Noto Sans KR, sans-serif";
  ctx.fillText(`${w} × ${d} m`, 14, rect.height - 14);
}

function fit(rect) {
  const bounds = viewBounds();
  const width = state.overlay.mode === "side" ? rect.width / 2 : rect.width;
  const bw = Math.max(8, Number(bounds.width) || 8);
  const bh = Math.max(8, Number(bounds.height) || 8);
  let scale = Math.min(width / (bw + 8), rect.height / (bh + 8));
  if (!Number.isFinite(scale) || scale <= 0) scale = 12;
  camera.scale = Math.max(0.5, Math.min(90, scale));
  camera.x = Number.isFinite(bounds.x) ? bounds.x : 0;
  camera.y = Number.isFinite(bounds.y) ? bounds.y : 0;
}

function screenToWorld(canvas, clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const s = Number.isFinite(camera.scale) && camera.scale > 0 ? camera.scale : 12;
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  const wx = (x - rect.width / 2) / s + camera.x;
  const wy = (rect.height / 2 - y) / s + camera.y;
  if (!Number.isFinite(wx) || !Number.isFinite(wy)) return null;
  return { x: wx, y: wy };
}

function hit(point, rect) {
  return point.x >= rect.x && point.x <= rect.x + rect.w && point.y >= rect.y && point.y <= rect.y + rect.d;
}

function hitGate(point, gates) {
  let best = null;
  let score = 1.6;
  gates.forEach((gate) => {
    const along = gate.edge === "n" || gate.edge === "s" ? point.x : point.y;
    let cross = 0;
    if (gate.edge === "s") cross = point.y;
    if (gate.edge === "n") cross = state.plate.depth - point.y;
    if (gate.edge === "w") cross = point.x;
    if (gate.edge === "e") cross = state.plate.width - point.x;
    if (cross < -0.3 || cross > 1.5) return;
    if (Math.abs(along - gate.t) > gate.width / 2 + 0.5) return;
    const dist = Math.abs(cross);
    if (dist < score) {
      score = dist;
      best = gate;
    }
  });
  return best;
}

// 램프 단계(5) · 내부형 · 출입 램프를 보고 있을 때만 '클릭으로 위치 찍기'
const EDGE_KO = { n: "북", s: "남", e: "동", w: "서" };
function marginEntered(edge) {
  const v = (state.siteMargins || {})[edge];
  return v != null && v !== "" && Number.isFinite(Number(v)) && Number(v) > 0;
}
function internalEntryEditable() {
  const w = typeof document !== "undefined" ? document.body.dataset.wizard : "";
  return w === "5" && state.plate && state.ramps?.length && (state.rampView || "entry") !== "lower";
}
function nearestWall(p, P) {
  const o = [
    { edge: "s", d: p.y, t: p.x }, { edge: "n", d: P.depth - p.y, t: p.x },
    { edge: "w", d: p.x, t: p.y }, { edge: "e", d: P.width - p.x, t: p.y },
  ].sort((a, b) => a.d - b.d)[0];
  return { edge: o.edge, t: Math.round(o.t * 10) / 10 };
}

// 램프(5)·코어(6) 단계에서만 보기 선택을 따름. 그 밖에는 둘 다.
function floorRampBlocks(plate) {
  const view = rampViewNow();
  if (view !== "lower" || !plate) return [];
  const lowerMode = state.lowerRampMode || (plate && plate.lowerRampMode) || "alternate";
  if (lowerMode === "same" && !Object.keys(state.lowerRampOverrides || {}).length) return [];
  const out = [];
  rampsForLevel(state.ramps, plate, 1, lowerMode, state.lowerRampOverrides).forEach((r) => {
    try {
      const sh = rampShape(r, plate);
      const pieces = (sh.pieces && sh.pieces.length) ? sh.pieces : [sh.footprint || rampFootprint(r, plate)];
      pieces.forEach((p) => { if (p && p.w > 0 && p.d > 0) out.push(p); });
    } catch (e) { /* 무시 */ }
  });
  return out;
}

function plateEditStep() {
  return typeof document !== "undefined" && document.body.dataset.wizard === "3";
}

function rampViewNow() {
  const w = typeof document !== "undefined" ? document.body.dataset.wizard : "";
  // 램프 단계에서 시작점을 아직 안 찍었으면 램프를 안 그림
  if (w === "5" && !state.rampStartSet) return "none";
  // 램프·코어·추천·결과: 층별(B1 출입 / B2↓ 층간)로 한 층씩
  return ["5", "6", "7", "8"].includes(w) ? (state.rampView || "entry") : "both";
}

function hitRamp(point) {
  const detail = hitRampDetail(point);
  return detail ? detail.ramp : null;
}

function hitRampDetail(point) {
  if (!state.plate) return null;
  // 층간 램프(초록 점선) 먼저 — 출입과 독립 선택
  const view = rampViewNow();
  const lowerMode = state.lowerRampMode || "alternate";
  const lowers = view === "entry" || view === "none" ? [] : rampsForLevel(state.ramps, state.plate, 1, lowerMode, state.lowerRampOverrides);
  for (const ramp of lowers) {
    const shape = rampShape(ramp, state.plate);
    const box = shape.footprint || rampFootprint(ramp, state.plate);
    if (box && hit(point, box)) {
      return {
        id: ramp.id,
        ramp,
        module: null,
        lower: true,
        groundId: ramp.groundId ?? (Number(ramp.id) - 1000),
      };
    }
  }
  for (const ramp of (view === "lower" || view === "none" ? [] : state.ramps)) {
    if (ramp.modules?.length) {
      const chain = buildChain(ramp);
      for (let i = chain.modules.length - 1; i >= 0; i -= 1) {
        const m = chain.modules[i];
        if (m.rects?.some((r) => hit(point, r)) || (m.polygon && pointInPoly(point, m.polygon))) {
          return { id: ramp.id, ramp, module: i };
        }
      }
    }
    // 외부 램프는 실제 그려진 모양(이격 띠 쪽) 기준으로 집기
    let box = null;
    try { box = rampShape(ramp, state.plate).footprint || null; } catch (e) { box = null; }
    if (hit(point, box || rampFootprint(ramp, state.plate)) || (box && hit(point, rampFootprint(ramp, state.plate)))) {
      return { id: ramp.id, ramp, module: null };
    }
  }
  const gate = hitGate(point, state.ramps);
  return gate ? { id: gate.id, ramp: gate, module: null } : null;
}

function pointInPoly(p, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const a = poly[i]; const b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

function slopeColor(slope) {
  const s = Math.max(0, Math.min(0.17, Number(slope) || 0));
  const t = s / 0.17;
  // 0% 초록 → 8.5% 노랑 → 17% 빨강
  const r = t < 0.5 ? Math.round(60 + t * 2 * 180) : Math.round(240 + (t - 0.5) * 2 * 15);
  const g = t < 0.5 ? Math.round(160 + t * 2 * 40) : Math.round(200 - (t - 0.5) * 2 * 160);
  const b = t < 0.5 ? Math.round(80 - t * 2 * 40) : Math.round(40 - (t - 0.5) * 2 * 20);
  return `rgba(${r},${g},${b},0.45)`;
}

function drawModuleRamp(ctx, ramp, plate, { selected, selMod, blocked, lower, camera }) {
  const legal = Number(plate.legalStalls) || Number(plate.stallRules?.legalStalls) || 0;
  const plan = slopePlan(ramp, { floorHeight: plate.floorHeight || 3.2, legalStalls: legal });
  const site = analyzeOnPlate(ramp, plate, { legalStalls: legal, blocks: plate.blockRects || [] });
  const chain = plan.chain || buildChain(ramp);
  // keepClear
  (site.keepClear || []).forEach((z) => {
    ctx.fillStyle = "rgba(60, 120, 200, 0.18)";
    ctx.strokeStyle = "rgba(60, 120, 200, 0.55)";
    ctx.lineWidth = 1 / camera.scale;
    ctx.fillRect(z.x, z.y, z.w, z.d);
    ctx.strokeRect(z.x, z.y, z.w, z.d);
    const name = z.role === "arrival" ? "도착 6m" : z.role === "top" ? "진입 6m" : z.role === "landing" ? "착지 6m" : "6m";
    label(ctx, name, z.x + z.w / 2, z.y + z.d / 2, "#2c5a8e");
  });
  (site.openings || []).forEach((op) => {
    ctx.strokeStyle = "#2f7a3e";
    ctx.lineWidth = 3.5 / camera.scale;
    const thick = 0.4;
    if (op.edge === "w") ctx.strokeRect(0, op.t - op.width / 2, thick, op.width);
    else if (op.edge === "e") ctx.strokeRect(plate.width - thick, op.t - op.width / 2, thick, op.width);
    else if (op.edge === "s") ctx.strokeRect(op.t - op.width / 2, 0, op.width, thick);
    else ctx.strokeRect(op.t - op.width / 2, plate.depth - thick, op.width, thick);
  });
  const err = blocked || (site.issues || []).some((i) => i.level === "error");
  chain.modules.forEach((m, i) => {
    const pm = (plan.perModule || [])[i] || {};
    const slope = pm.slope != null ? pm.slope : (plan.levels?.[0]?.pieces?.find((p) => p.module === i)?.slope);
    const fill = err ? "rgba(180, 40, 32, 0.35)" : slopeColor(slope);
    ctx.fillStyle = fill;
    ctx.strokeStyle = err ? "#b42318" : (selected && selMod === i ? "#1e1a16" : selected ? "#5a4a2a" : "#a8742a");
    ctx.lineWidth = (selected && selMod === i ? 3.2 : selected || err ? 2.4 : 1.5) / camera.scale;
    if (m.polygon && m.polygon.length >= 3) {
      ctx.beginPath();
      m.polygon.forEach((p, k) => (k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (m.rects?.[0]) {
      const r = m.rects[0];
      ctx.fillRect(r.x, r.y, r.w, r.d);
      ctx.strokeRect(r.x, r.y, r.w, r.d);
    }
    const pct = slope != null ? `${(slope * 100).toFixed(1)}%` : "";
    const mid = m.polygon?.[0] && m.polygon[Math.floor(m.polygon.length / 2)]
      ? { x: (m.start.x + m.end.x) / 2, y: (m.start.y + m.end.y) / 2 }
      : (m.rects?.[0] ? { x: m.rects[0].x + m.rects[0].w / 2, y: m.rects[0].y + m.rects[0].d / 2 } : m.start);
    if (mid && pct) label(ctx, pct, mid.x, mid.y, "#5a3d10");
  });
  // 시작점·방향
  if (chain.modules[0]) {
    const s = chain.modules[0].start;
    ctx.fillStyle = "#1e1a16";
    ctx.beginPath();
    ctx.arc(s.x, s.y, 0.45, 0, Math.PI * 2);
    ctx.fill();
    const rad = (s.h * Math.PI) / 180;
    if (typeof document !== "undefined" && document.body.dataset.wizard === "5") {
      drawBigArrow(ctx, s.x, s.y, { x: Math.cos(rad), y: Math.sin(rad) }, 4.5, "#1e1a16");
    } else {
    ctx.strokeStyle = "#1e1a16";
    ctx.lineWidth = 2 / camera.scale;
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(s.x + Math.cos(rad) * 2.5, s.y + Math.sin(rad) * 2.5);
    ctx.stroke();
    }
  }
}

function projectAlong(edge, point) {
  return edge === "n" || edge === "s" ? point.x : point.y;
}

function aisleMark(ctx, stall) {
  // (2026-11-29) 바퀴 멈춤(카스토퍼) — 칸 뒤쪽(차로 반대편)에서 0.6m 안쪽. 예전엔 차로 쪽(앞)에 그려 연석이 거꾸로 보였다.
  const b = 0.6;
  const s = 0.45;
  ctx.beginPath();
  if (stall.aisle === "n") line(ctx, stall.x + s, stall.y + b, stall.x + stall.w - s, stall.y + b);
  if (stall.aisle === "s") line(ctx, stall.x + s, stall.y + stall.d - b, stall.x + stall.w - s, stall.y + stall.d - b);
  if (stall.aisle === "e") line(ctx, stall.x + b, stall.y + s, stall.x + b, stall.y + stall.d - s);
  if (stall.aisle === "w") line(ctx, stall.x + stall.w - b, stall.y + s, stall.x + stall.w - b, stall.y + stall.d - s);
}

function drawRoute(ctx) {
  if (!shown("arrow")) return;
  const drives = state.drives || [];
  if (drives.length) {
    ctx.save();
    ctx.strokeStyle = "#8a4b12";
    ctx.fillStyle = "#8a4b12";
    ctx.lineWidth = 1.2 / camera.scale;
    const lowerView = rampViewNow() === "lower";
    drives.forEach((segment) => {
      if (lowerView && (segment.gate || segment.onRamp)) return;   // 지상 출입구에서 들어오는 화살표
      ctx.beginPath();
      ctx.moveTo(segment.x1, segment.y1);
      ctx.lineTo(segment.x2, segment.y2);
      ctx.stroke();
      const angle = Math.atan2(segment.y2 - segment.y1, segment.x2 - segment.x1);
      const size = 0.85;
      ctx.beginPath();
      ctx.moveTo(segment.x2, segment.y2);
      ctx.lineTo(segment.x2 - size * Math.cos(angle - 0.45), segment.y2 - size * Math.sin(angle - 0.45));
      ctx.lineTo(segment.x2 - size * Math.cos(angle + 0.45), segment.y2 - size * Math.sin(angle + 0.45));
      ctx.closePath();
      ctx.fill();
    });
    ctx.restore();
    return;
  }
  const points = state.route || [];
  if (points.length < 2) return;
  ctx.save();
  ctx.strokeStyle = "#8a4b12";
  ctx.fillStyle = "#8a4b12";
  ctx.lineWidth = 1.4 / camera.scale;
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1];
    const to = points[index];
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    const angle = Math.atan2(to.y - from.y, to.x - from.x);
    const size = 1.15;
    ctx.beginPath();
    ctx.moveTo(to.x, to.y);
    ctx.lineTo(to.x - size * Math.cos(angle - 0.45), to.y - size * Math.sin(angle - 0.45));
    ctx.lineTo(to.x - size * Math.cos(angle + 0.45), to.y - size * Math.sin(angle + 0.45));
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawOpening(ctx, opening, color, text) {
  // (2026-12-01) 램프를 아직 안 찍었으면(또는 내부↔외부를 바꿔 다시 찍어야 하면) 램프와 붙은 출입구도 안 그림
  if (!state.rampStartSet && state.entranceMode === "integrated") return;
  const point = edgePoint(opening.edge, opening.t, state.plate);
  const selected = state.selection?.type === "opening" && state.selection.id === opening.id;
  // (2026-12-01) 외부 출입 램프(사슬)는 출입구가 램프 시작점(대지 이격선)에 있음 → 거기에 그림
  const extRamp = (state.ramps || []).find((r) => state.rampPlacement === "external" && r.autoForm && Number.isFinite(r.x) && Number.isFinite(r.y)
    && (r.edge ?? r.legacy?.edge) === opening.edge);
  ctx.save();
  if (extRamp && state.entranceMode === "integrated") {
    ctx.translate(extRamp.x, extRamp.y);
    ctx.rotate(((Number(extRamp.heading) || 0) - 90) * Math.PI / 180);
  } else {
  ctx.translate(point.x, point.y);
  if (opening.edge === "n") ctx.rotate(Math.PI);
  if (opening.edge === "w") ctx.rotate(-Math.PI / 2);
  if (opening.edge === "e") ctx.rotate(Math.PI / 2);
  }
  ctx.fillStyle = color;
  ctx.fillRect(-opening.width / 2, -0.85, opening.width, 0.85);
  if (selected) {
    ctx.strokeStyle = "#1e1a16";
    ctx.lineWidth = 1.6 / camera.scale;
    ctx.strokeRect(-opening.width / 2, -0.85, opening.width, 0.85);
  }
  const lift = opening.kind === "in" ? -1.5 : -2.7;
  label(ctx, text, 0, lift, color);
  ctx.restore();
}

function hatchRect(ctx, x, y, w, d, fill) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, d);
  ctx.clip();
  ctx.fillStyle = fill;
  ctx.fillRect(x, y, w, d);
  ctx.strokeStyle = "rgba(107, 90, 69, 0.35)";
  ctx.lineWidth = 0.8 / (ctx.getTransform?.().a || 1);
  const step = 1.2;
  for (let t = -d; t < w + d; t += step) {
    ctx.beginPath();
    ctx.moveTo(x + t, y);
    ctx.lineTo(x + t + d, y + d);
    ctx.stroke();
  }
  ctx.restore();
}

/** 코어 안 승강기·계단 90° 회전(중심 유지). 돌리면 다른 것과 겹치면 안 돌림. */
function rotateCoreItem(ci, labelKey) {
  const core = state.cores[ci];
  if (!core) return;
  const it = coreInteriorOf(core, state.aisles, state.plate?.blockRects);
  const items = (it?.elevators || []).concat(stairsOf(it));
  const item = items.find((r) => r.label === labelKey);
  if (!item) return;
  const ed = { door: core.interiorEdit?.door ? { ...core.interiorEdit.door } : null, items: { ...(core.interiorEdit?.items || {}) } };
  const cur = ed.items[item.label] || {};
  const cx = item.x + item.w / 2; const cy = item.y + item.d / 2;
  ed.items[item.label] = { ...cur, rot: !cur.rot, rx: cx - item.d / 2 - core.x, ry: cy - item.w / 2 - core.y };
  const t = coreInteriorOf({ ...core, interiorEdit: ed }, state.aisles, state.plate?.blockRects);
  const all = (t?.elevators || []).concat(stairsOf(t));
  const me = all.find((r) => r.label === item.label);
  const clash = me && all.some((r) => r !== me && Math.min(me.x + me.w, r.x + r.w) - Math.max(me.x, r.x) > 0.02 && Math.min(me.y + me.d, r.y + r.d) - Math.max(me.y, r.y) > 0.02);
  if (clash) return;
  state.coreIndex = ci;
  updateCore({ interiorEdit: ed });
}
function rotHandleOf(item) {
  const r = Math.max(0.45, 11 / (camera.scale || 12));   // 화면에서 약 11px — 줌아웃해도 누를 수 있게
  return { x: item.x + item.w + r, y: item.y + item.d + r, r };
}

/** 내부 출입 램프 옮기기 — 평면 밖으로 튀어나오면 되돌리고 알림 */
const RAMP_SNAP_KEYS = ["ramps", "cores", "lowerRampOverrides", "rampStartSet", "roadEdge", "stalls", "aisles", "columns", "drives", "route", "issues", "metrics", "spec", "openings"];
function tryMoveRamp(id, edge, t) {
  const internal = (state.rampPlacement || "internal") !== "external";
  let snap = null;
  if (internal) {
    snap = {};
    RAMP_SNAP_KEYS.forEach((k) => { try { snap[k] = structuredClone(state[k]); } catch (e) { snap[k] = state[k]; } });
  }
  moveRamp(id, edge, t);
  if (!internal) return true;
  const r = state.ramps.find((item) => item.id === id);
  if (r && rampOutsidePlate(r, state.plate)) {
    Object.assign(state, snap);
    emit();
    planToast("램프가 평면 밖으로 튀어나와서 이 자리엔 둘 수 없어요. 다른 위치를 찍거나 평면을 키워 주세요.");
    return false;
  }
  return true;
}
let toastTimer = null;
function planToast(msg) {
  if (typeof document === "undefined") return;
  let el = document.getElementById("plan-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "plan-toast";
    el.className = "plan-toast";
    const host = document.getElementById("plan")?.parentElement || document.body;
    host.appendChild(el);
  }
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
}

// (2026-12-01) 램프를 끄는 동안 놓일 자리 윤곽
// (2026-12-01) 코어 단계: 포인터가 어느 코어의 어느 변(크기 조절 손잡이) 위인지 — 고른 코어 먼저
function coreEdgeAt(world) {
  const tol = Math.max(0.35, 9 / (camera.scale || 12));
  const order = state.cores.map((c, i) => i).sort((a, b) => (b === state.coreIndex) - (a === state.coreIndex));
  for (const i of order) {
    const c = state.cores[i];
    if (!c) continue;
    const inY = world.y >= c.y - tol && world.y <= c.y + c.d + tol;
    const inX = world.x >= c.x - tol && world.x <= c.x + c.w + tol;
    const nx = Math.abs(world.x - c.x) <= tol ? "w" : Math.abs(world.x - (c.x + c.w)) <= tol ? "e" : "";
    const ny = Math.abs(world.y - c.y) <= tol ? "s" : Math.abs(world.y - (c.y + c.d)) <= tol ? "n" : "";
    if (nx && ny) return { index: i, side: ny + nx };   // 모서리: 가로·세로 같이
    if (inY && Math.abs(world.x - c.x) <= tol) return { index: i, side: "w" };
    if (inY && Math.abs(world.x - (c.x + c.w)) <= tol) return { index: i, side: "e" };
    if (inX && Math.abs(world.y - c.y) <= tol) return { index: i, side: "s" };
    if (inX && Math.abs(world.y - (c.y + c.d)) <= tol) return { index: i, side: "n" };
  }
  return null;
}

// (2026-12-01) 램프 단계 십자선: 마우스가 가리키는 곳 + 램프 시작점이 붙을 벽 위 점
function drawCrosshair(ctx, rect) {
  if (!hoverScreen || typeof document === "undefined" || document.body.dataset.wizard !== "5" || !state.plate) return;
  const { x, y, world } = hoverScreen;
  ctx.save();
  ctx.strokeStyle = "rgba(15, 118, 110, 0.55)";
  ctx.lineWidth = 1;
  ctx.setLineDash([5, 4]);
  ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(rect.width, y + 0.5); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, rect.height); ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = "#0f766e"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x - 10, y); ctx.lineTo(x + 10, y); ctx.moveTo(x, y - 10); ctx.lineTo(x, y + 10); ctx.stroke();
  ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.stroke();
  // 내부형: 클릭하면 시작점이 붙을 가장 가까운 벽 위 점
  if ((state.rampPlacement || "internal") !== "external") {
    const P = state.plate;
    const e = nearestWall({ x: Math.max(0, Math.min(P.width, world.x)), y: Math.max(0, Math.min(P.depth, world.y)) }, P);
    const wp = edgePoint(e.edge, e.t, P);
    if (wp) {
      const sx = rect.width / 2 + (wp.x - camera.x) * camera.scale;
      const sy = rect.height / 2 - (wp.y - camera.y) * camera.scale;
      ctx.setLineDash([3, 3]); ctx.strokeStyle = "rgba(180, 83, 9, 0.8)"; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(sx, sy); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = "#b45309"; ctx.strokeStyle = "#fff"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(sx, sy, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
  }
  const txt = `X ${world.x.toFixed(1)}  Y ${world.y.toFixed(1)}`;
  ctx.font = "12px system-ui, sans-serif";
  const tw = ctx.measureText(txt).width;
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.fillRect(x + 12, y + 12, tw + 10, 18);
  ctx.fillStyle = "#0f766e";
  ctx.fillText(txt, x + 17, y + 25);
  ctx.restore();
}

function drawRampGhost(ctx, d, plate) {
  const cur = state.ramps.find((r) => r.id === d.id);
  if (!cur) return;
  const pv = d.preview;
  let rect = null; let start = null; let dir = null;
  const W = Number(cur.width) || 6;
  if (pv.ext) {
    const m = (plate.siteMargins && Number(plate.siteMargins[pv.edge])) || (plate.siteMargin == null ? 20 : Number(plate.siteMargin)) || 6;
    const L = Math.max(m, 6);
    if (pv.edge === "s") { rect = { x: pv.t - W / 2, y: -m, w: W, d: L }; start = { x: pv.t, y: -m }; dir = { x: 0, y: 1 }; }
    else if (pv.edge === "n") { rect = { x: pv.t - W / 2, y: plate.depth + m - L, w: W, d: L }; start = { x: pv.t, y: plate.depth + m }; dir = { x: 0, y: -1 }; }
    else if (pv.edge === "w") { rect = { x: -m, y: pv.t - W / 2, w: L, d: W }; start = { x: -m, y: pv.t }; dir = { x: 1, y: 0 }; }
    else { rect = { x: plate.width + m - L, y: pv.t - W / 2, w: L, d: W }; start = { x: plate.width + m, y: pv.t }; dir = { x: -1, y: 0 }; }
  } else {
    const g = { ...(cur.legacy || {}), ...cur, edge: pv.edge, t: pv.t };
    delete g.modules; delete g.x; delete g.y; delete g.heading; delete g.legacy;
    try { const sh = rampShape(g, plate); rect = sh.footprint || rampFootprint(g, plate); } catch (e) { rect = null; }
    const P = edgePoint(pv.edge, pv.t, plate);
    start = P;
    dir = pv.edge === "s" ? { x: 0, y: 1 } : pv.edge === "n" ? { x: 0, y: -1 } : pv.edge === "w" ? { x: 1, y: 0 } : { x: -1, y: 0 };
  }
  ctx.save();
  if (rect) {
    ctx.fillStyle = "rgba(15, 118, 110, 0.18)";
    ctx.strokeStyle = "#0f766e";
    ctx.lineWidth = 2.4 / camera.scale;
    ctx.setLineDash([6 / camera.scale, 4 / camera.scale]);
    ctx.fillRect(rect.x, rect.y, rect.w, rect.d);
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.d);
    ctx.setLineDash([]);
  }
  if (start && dir) drawBigArrow(ctx, start.x + dir.x * 1.2, start.y + dir.y * 1.2, dir, 5, "#0f766e");
  ctx.restore();
}
// 굵은 화살표(흰 테두리) — 어두운·밝은 바탕 어디서나 보이게
function drawBigArrow(ctx, x, y, dir, L, color) {
  const dx = dir.x; const dy = dir.y;
  const x1 = x + dx * L; const y1 = y + dy * L;
  const head = Math.min(1.8, L * 0.45); const hw = head * 0.6;
  const shaftEnd = { x: x1 - dx * head * 0.9, y: y1 - dy * head * 0.9 };
  ctx.save();
  ctx.lineCap = "round";
  [["#ffffff", 7], [color, 4]].forEach(([c, w]) => {
    ctx.strokeStyle = c; ctx.lineWidth = w / camera.scale;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(shaftEnd.x, shaftEnd.y); ctx.stroke();
  });
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - dx * head - dy * hw, y1 - dy * head + dx * hw);
  ctx.lineTo(x1 - dx * head + dy * hw, y1 - dy * head - dx * hw);
  ctx.closePath();
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 3 / camera.scale; ctx.stroke();
  ctx.fillStyle = color; ctx.fill();
  ctx.restore();
}

function drawRampTag(ctx, tag, cam) {
  if (!tag) return;
  // (2026-12-01) 램프 단계에서는 방향 화살표를 크게(흰 테두리)
  if (typeof document !== "undefined" && document.body.dataset.wizard === "5") {
    const L5 = 4.5;
    drawBigArrow(ctx, tag.x - tag.dir.x * L5 / 2, tag.y - tag.dir.y * L5 / 2, tag.dir, L5, "#1e1a16");
    label(ctx, tag.text, tag.x - tag.dir.y * 2.0, tag.y + tag.dir.x * 2.0, "#1e1a16");
    return;
  }
  const L = 2.2;
  const dx = tag.dir.x; const dy = tag.dir.y;
  const x0 = tag.x - dx * L / 2; const y0 = tag.y - dy * L / 2;
  const x1 = tag.x + dx * L / 2; const y1 = tag.y + dy * L / 2;
  ctx.save();
  ctx.strokeStyle = "#1e1a16";
  ctx.fillStyle = "#1e1a16";
  ctx.lineWidth = 1.6 / cam.scale;
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
  const hx = -dy * 0.45; const hy = dx * 0.45;
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x1 - dx * 0.8 + hx, y1 - dy * 0.8 + hy); ctx.lineTo(x1 - dx * 0.8 - hx, y1 - dy * 0.8 - hy); ctx.closePath(); ctx.fill();
  ctx.restore();
  label(ctx, tag.text, tag.x - dy * 1.4, tag.y + dx * 1.4, "#1e1a16");
}

function label(ctx, text, x, y, color, boxW, boxD) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, -1);
  ctx.fillStyle = color;
  // 칸(boxW×boxD m)이 주어지면 그 안에 들어가게 글자를 줄임 — 축소했을 때 EL·계단 글자가 서로 덮던 것
  let px = 13 / camera.scale;
  if (boxW && boxD) px = Math.min(px, boxD * 0.45, (boxW * 0.9) / Math.max(1, String(text).length * 0.62));
  ctx.font = `${px}px Segoe UI, Malgun Gothic, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

function line(ctx, x1, y1, x2, y2) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function drawClearance(ctx) {
  const mark = state.clearance;
  if (!mark || !(mark.gap > 0)) return;
  ctx.save();
  ctx.strokeStyle = "#9a3412";
  ctx.fillStyle = "#9a3412";
  ctx.lineWidth = 1.2 / camera.scale;
  line(ctx, mark.x1, mark.y, mark.x2, mark.y);
  line(ctx, mark.x1, mark.y - 0.18, mark.x1, mark.y + 0.18);
  line(ctx, mark.x2, mark.y - 0.18, mark.x2, mark.y + 0.18);
  label(ctx, `${mark.gap.toFixed(2)}m`, (mark.x1 + mark.x2) / 2, mark.y - 0.35, "#9a3412");
  ctx.restore();
}

function dimension(ctx, plate) {
  let minX = 0;
  let minY = 0;
  state.ramps.forEach((ramp) => {
    const box = rampFootprint(ramp, plate);
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
  });
  const y = minY - 2.4;
  const x = minX - 2.4;
  ctx.save();
  ctx.fillStyle = "#6f675f";
  ctx.strokeStyle = "#6f675f";
  ctx.lineWidth = 1 / camera.scale;
  line(ctx, 0, y, plate.width, y);
  line(ctx, x, 0, x, plate.depth);
  label(ctx, `${plate.width.toLocaleString("ko-KR")} m`, plate.width / 2, y - 1.2, "#6f675f");
  label(ctx, `${plate.depth.toLocaleString("ko-KR")} m`, x - 1.6, plate.depth / 2, "#6f675f");
  ctx.restore();
}

function drawSite(ctx, plate) {
  // 대지 이격: 점선으로 표시 (공통·방향별). 내부 램프면 코어 단계부터는 필요 없어 숨김(외부 램프만 이격 안에 놓임)
  const wz = typeof document !== "undefined" ? Number(document.body.dataset.wizard) : 0;
  const external = (state.ramps || []).some((r) => r.placement === "external") || state.rampPlacement === "external";
  if (wz >= 6 && !external) return;
  // (2026-12-01) 방향마다 직접 넣은 이격만 그림(안 넣은 면은 안 그림)
  const ent = state.siteMargins || {};
  const has = (k) => ent[k] != null && ent[k] !== "" && Number.isFinite(Number(ent[k])) && Number(ent[k]) > 0.05;
  if (!["n", "s", "e", "w"].some(has)) return;
  const m = { n: has("n") ? Number(ent.n) : 0, s: has("s") ? Number(ent.s) : 0, e: has("e") ? Number(ent.e) : 0, w: has("w") ? Number(ent.w) : 0 };
  const W = plate.width; const D = plate.depth;
  ctx.save();
  ctx.strokeStyle = "#64748b";
  ctx.fillStyle = "#64748b";
  ctx.lineWidth = 1.4 / camera.scale;
  ctx.setLineDash([1.8, 1.2]);
  ctx.beginPath();
  if (has("s")) { ctx.moveTo(-m.w, -m.s); ctx.lineTo(W + m.e, -m.s); }
  if (has("n")) { ctx.moveTo(-m.w, D + m.n); ctx.lineTo(W + m.e, D + m.n); }
  if (has("w")) { ctx.moveTo(-m.w, -m.s); ctx.lineTo(-m.w, D + m.n); }
  if (has("e")) { ctx.moveTo(W + m.e, -m.s); ctx.lineTo(W + m.e, D + m.n); }
  ctx.stroke();
  ctx.setLineDash([]);
  const fs = 12 / camera.scale;
  ctx.font = `${fs}px "Pretendard", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (has("s")) ctx.fillText(`이격 ${fmtM(m.s)}`, W / 2, -m.s / 2);
  if (has("n")) ctx.fillText(`이격 ${fmtM(m.n)}`, W / 2, D + m.n / 2);
  if (has("w")) {
    ctx.save();
    ctx.translate(-m.w / 2, D / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(`이격 ${fmtM(m.w)}`, 0, 0);
    ctx.restore();
  }
  if (has("e")) {
    ctx.save();
    ctx.translate(W + m.e / 2, D / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(`이격 ${fmtM(m.e)}`, 0, 0);
    ctx.restore();
  }
  // 주차장 외벽(실선)과 구분 — 다각형
  const poly = polygonFromPlate(plate);
  ctx.strokeStyle = "#1e293b";
  ctx.lineWidth = 2 / camera.scale;
  ctx.beginPath();
  poly.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

/** 균일 바깥 오프셋(마이터). 실패 시 bbox 확장. */
function offsetOutwardApprox(poly, dist) {
  if (!(dist > 0) || !poly?.length) return poly || [];
  const n = poly.length;
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const prev = poly[(i - 1 + n) % n];
    const cur = poly[i];
    const next = poly[(i + 1) % n];
    const e1 = { x: cur.x - prev.x, y: cur.y - prev.y };
    const e2 = { x: next.x - cur.x, y: next.y - cur.y };
    const L1 = Math.hypot(e1.x, e1.y) || 1;
    const L2 = Math.hypot(e2.x, e2.y) || 1;
    // CCW 오른쪽 = 바깥
    const n1 = { x: e1.y / L1, y: -e1.x / L1 };
    const n2 = { x: e2.y / L2, y: -e2.x / L2 };
    const bis = { x: n1.x + n2.x, y: n1.y + n2.y };
    const bl = Math.hypot(bis.x, bis.y);
    if (bl < 1e-6) {
      out.push({ x: cur.x + n1.x * dist, y: cur.y + n1.y * dist });
      continue;
    }
    const dot = Math.max(-0.999, Math.min(0.999, (n1.x * bis.x + n1.y * bis.y) / bl));
    const scale = dist / Math.max(0.2, dot);
    out.push({ x: cur.x + (bis.x / bl) * scale, y: cur.y + (bis.y / bl) * scale });
  }
  return out;
}

function fmtM(v) {
  const n = Number(v);
  return `${Number.isInteger(n) ? n : n.toFixed(1)}m`;
}

/** 코어 내부 승강기·계단·전실·출입문 표시. */
function drawCoreInterior(ctx, interior, scale) {
  if (!interior) return;
  const lw = 1.1 / (scale || 12);
  if (interior.lobby) {
    ctx.fillStyle = "rgba(255, 255, 255, 0.35)";
    ctx.fillRect(interior.lobby.x, interior.lobby.y, interior.lobby.w, interior.lobby.d);
  }
  (interior.elevators || []).forEach((el) => {
    ctx.fillStyle = "rgba(30, 30, 30, 0.55)";
    ctx.strokeStyle = "#1a1a1a";
    ctx.lineWidth = lw;
    ctx.fillRect(el.x, el.y, el.w, el.d);
    ctx.strokeRect(el.x, el.y, el.w, el.d);
    // 카 문 힌트
    ctx.strokeStyle = "#94a3b8";
    ctx.beginPath();
    ctx.moveTo(el.x + el.w * 0.15, el.y + el.d * 0.08);
    ctx.lineTo(el.x + el.w * 0.85, el.y + el.d * 0.08);
    ctx.stroke();
    label(ctx, el.label || "EL", el.x + el.w / 2, el.y + el.d / 2, "#f8fafc", el.w, el.d);
  });
  stairsOf(interior).forEach((st) => {
    ctx.fillStyle = "rgba(100, 116, 139, 0.25)";
    ctx.strokeStyle = "#475569";
    ctx.lineWidth = lw;
    ctx.fillRect(st.x, st.y, st.w, st.d);
    ctx.strokeRect(st.x, st.y, st.w, st.d);
    const steps = 5;
    ctx.strokeStyle = "#64748b";
    for (let i = 1; i < steps; i += 1) {
      const t = i / steps;
      ctx.beginPath();
      if (st.w >= st.d) {
        ctx.moveTo(st.x + st.w * t, st.y);
        ctx.lineTo(st.x + st.w * t, st.y + st.d);
      } else {
        ctx.moveTo(st.x, st.y + st.d * t);
        ctx.lineTo(st.x + st.w, st.y + st.d * t);
      }
      ctx.stroke();
    }
    label(ctx, st.label && st.label !== "ST" ? `계단${st.label.slice(2)}` : "계단", st.x + st.w / 2, st.y + st.d / 2, "#334155", st.w, st.d);
  });
  if (false && interior.door) {   // (r523) 문 표시 없앰
    const d = interior.door;
    ctx.strokeStyle = "#0f766e";
    ctx.lineWidth = 2.4 / (scale || 12);
    ctx.beginPath();
    if (d.w >= d.d) {
      ctx.moveTo(d.x, d.y + d.d / 2);
      ctx.lineTo(d.x + d.w, d.y + d.d / 2);
    } else {
      ctx.moveTo(d.x + d.w / 2, d.y);
      ctx.lineTo(d.x + d.w / 2, d.y + d.d);
    }
    ctx.stroke();
  }
}

// ── (2026-12-01) 램프 단계 대지 지도 ─────────────────────────────
// 크기 단계에서 지도 위에 그린 외곽(parkPolygonGeo)이 있으면 그 자리, 없으면 조회 지점에 주차장 가운데를 맞춤
const mapTiles = new Map();
let mapSource = 0;   // 0 = 브이월드, 1 = OSM.de, 2 = 없음
const MAP_SOURCES = [
  "https://xdworld.vworld.kr/2d/Base/service/{z}/{x}/{y}.png",
  "https://tile.openstreetmap.de/{z}/{x}/{y}.png",
];
function plateGeo(plate) {
  const c = state.demand && state.demand.sitePoint;
  if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.y)) return null;
  const g = state.parkPolygonGeo;
  const kx = 111320 * Math.cos((c.y * Math.PI) / 180);
  const ky = 110540;
  if (g && g.center && g.pts && g.pts.length >= 3 && state.parkPolygon && state.parkPolygon.length >= 3) {
    const xs = g.pts.map((p) => p[0]); const ys = g.pts.map((p) => p[1]);
    const w = Math.max(...xs) - Math.min(...xs); const d = Math.max(...ys) - Math.min(...ys);
    if (Math.abs(w - plate.width) < 0.6 && Math.abs(d - plate.depth) < 0.6) {
      const gkx = 111320 * Math.cos((g.center.y * Math.PI) / 180);
      return { lon0: g.center.x, lat0: g.center.y, kx: gkx, ky, ox: Math.min(...xs), oy: Math.min(...ys) };
    }
  }
  return { lon0: c.x, lat0: c.y, kx, ky, ox: -plate.width / 2, oy: -plate.depth / 2 };
}
function drawSiteMap(ctx, plate) {
  if (typeof document === "undefined" || document.body.dataset.wizard !== "5" || mapSource > 1) return false;
  const geo = plateGeo(plate);
  if (!geo) return false;
  const z = 19; const n = 2 ** z;
  const toLon = (x) => geo.lon0 + (x + geo.ox) / geo.kx;
  const toLat = (y) => geo.lat0 + (y + geo.oy) / geo.ky;
  const toX = (lon) => (lon - geo.lon0) * geo.kx - geo.ox;
  const toY = (lat) => (lat - geo.lat0) * geo.ky - geo.oy;
  const lon2x = (lon) => ((lon + 180) / 360) * n;
  const lat2y = (lat) => ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * n;
  const x2lon = (x) => (x / n) * 360 - 180;
  const y2lat = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  const pad = 70;
  const x0 = Math.floor(lon2x(toLon(-pad))); const x1 = Math.floor(lon2x(toLon(plate.width + pad)));
  const y0 = Math.floor(lat2y(toLat(plate.depth + pad))); const y1 = Math.floor(lat2y(toLat(-pad)));
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > 80) return false;
  const url = MAP_SOURCES[mapSource];
  let drew = false;
  ctx.save();
  for (let tx = x0; tx <= x1; tx += 1) {
    for (let ty = y0; ty <= y1; ty += 1) {
      const href = url.replace("{z}", z).replace("{x}", tx).replace("{y}", ty);
      let img = mapTiles.get(href);
      if (!img) {
        img = new Image();
        img.crossOrigin = "anonymous";   // 캔버스를 PNG로 저장할 수 있게(CORS 안 되는 곳은 다음 지도로)
        img.referrerPolicy = "no-referrer";
        img.onload = () => requestDraw();
        img.onerror = () => { if (MAP_SOURCES[mapSource] === url) { mapSource += 1; requestDraw(); } };
        img.src = href;
        mapTiles.set(href, img);
      }
      if (!(img.complete && img.naturalWidth)) continue;
      const lx = toX(x2lon(tx)); const rx = toX(x2lon(tx + 1));
      const ty0 = toY(y2lat(ty)); const ty1 = toY(y2lat(ty + 1));
      // 화면은 y가 위로(ctx.scale(1,-1)) — 타일은 위쪽(북)이 ty0
      ctx.save();
      ctx.translate(lx, ty0);
      ctx.scale(1, -1);
      ctx.globalAlpha = 0.9;
      ctx.drawImage(img, 0, 0, rx - lx, ty0 - ty1);
      ctx.restore();
      drew = true;
    }
  }
  ctx.restore();
  return drew;
}

function overlayImage() {
  const url = state.overlay?.url;
  if (!url) return null;
  if (!overlayCache.has(url)) {
    const image = new Image();
    image.src = url;
    image.onload = () => requestDraw();
    overlayCache.set(url, image);
  }
  const image = overlayCache.get(url);
  return image.complete && image.width ? image : null;
}

function drawOverlay(ctx, plate) {
  if (state.overlay.mode !== "overlay") return;
  const image = overlayImage();
  if (!image) return;
  const width = plate.width * (state.overlay.scale || 1);
  const height = width * (image.height / image.width);
  ctx.save();
  ctx.globalAlpha = state.overlay.opacity || 0.4;
  ctx.translate(state.overlay.x || 0, (state.overlay.y || 0) + height);
  ctx.scale(1, -1);
  ctx.drawImage(image, 0, 0, width, height);
  ctx.restore();
}

export function drawThumb(canvas, model) {
  const ctx = canvas.getContext("2d");
  const width = 154;
  const height = 96;
  const ratio = 2;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = "#f6f1e8";
  ctx.fillRect(0, 0, width, height);
  const plate = model.plate;
  if (!plate) return;
  const boxes = (model.ramps || []).map((ramp) => rampFootprint(ramp, plate));
  const minX = Math.min(0, ...boxes.map((box) => box.x));
  const minY = Math.min(0, ...boxes.map((box) => box.y));
  const maxX = Math.max(plate.width, ...boxes.map((box) => box.x + box.w));
  const maxY = Math.max(plate.depth, ...boxes.map((box) => box.y + box.d));
  const scale = Math.min((width - 10) / (maxX - minX), (height - 10) / (maxY - minY));
  ctx.translate(5 - minX * scale, height - 5 + minY * scale);
  ctx.scale(scale, -scale);
  ctx.fillStyle = "#fbfaf7";
  ctx.fillRect(0, 0, plate.width, plate.depth);
  ctx.fillStyle = "#eadcc4";
  (model.aisles || []).forEach((aisle) => ctx.fillRect(aisle.x, aisle.y, aisle.w, aisle.d));
  ctx.strokeStyle = "#8d877c";
  ctx.lineWidth = 1 / scale;
  (model.stalls || []).forEach((stall) => ctx.strokeRect(stall.x, stall.y, stall.w, stall.d));
  ctx.fillStyle = "rgba(44, 74, 110, 0.35)";
  (model.cores || []).forEach((core) => ctx.fillRect(core.x, core.y, core.w, core.d));
  ctx.fillStyle = "rgba(168, 116, 42, 0.45)";
  boxes.forEach((box) => ctx.fillRect(box.x, box.y, box.w, box.d));
  ctx.strokeStyle = "#1e1a16";
  ctx.setLineDash(model.ramps?.some((ramp) => ramp.placement === "external") ? [0.8, 0.5] : []);
  ctx.strokeRect(0, 0, plate.width, plate.depth);
}

function paintNorth(ctx, rect) {
  ctx.save();
  ctx.translate(rect.width - 42, 46);
  ctx.strokeStyle = "#1e1a16";
  ctx.fillStyle = "#1e1a16";
  ctx.beginPath();
  ctx.moveTo(0, 16);
  ctx.lineTo(0, -14);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, -16);
  ctx.lineTo(5, -6);
  ctx.lineTo(-5, -6);
  ctx.fill();
  ctx.font = "12px Segoe UI, Malgun Gothic, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("N", 0, -26);
  ctx.restore();
}


// ── (r516) 결과 «평면 편집»: 기둥선(기둥 중심을 이은 선) 보기·끌어 옮기기 ──
function gridLinesActive() {
  return typeof document !== "undefined" && document.body.dataset.wizard === "8" && Boolean(state.showGridLines)
    && state.resultTab !== "sheet" && state.resultTab !== "model" && (state.columns || []).length > 0;
}
function fmtShift(v) {
  const r = Math.round(v * 100) / 100;
  return `${r > 0 ? "+" : ""}${r.toFixed(2)}`;
}
/** 기둥 중심 x·y 값 묶음(같은 줄 = 중심 차 3cm 이내) */
function columnLines() {
  const group = (vals) => {
    const out = [];
    vals.slice().sort((a, b) => a - b).forEach((v) => {
      const last = out[out.length - 1];
      if (last && Math.abs(v - last.v) <= 0.03) { last.n += 1; } else out.push({ v, n: 1 });
    });
    return out;
  };
  const cols = state.columns || [];
  return {
    xs: group(cols.map((c) => c.x + c.w / 2)),
    ys: group(cols.map((c) => c.y + c.d / 2)),
  };
}
function lineAt(world) {
  const P = state.plate;
  if (!P || world.x < -0.5 || world.y < -0.5 || world.x > P.width + 0.5 || world.y > P.depth + 0.5) return null;
  const tol = Math.max(0.25, 7 / (camera.scale || 12));
  const { xs, ys } = columnLines();
  let best = null;
  xs.forEach((l) => { const dd = Math.abs(world.x - l.v); if (dd <= tol && (!best || dd < best.dd)) best = { axis: "x", v: l.v, dd }; });
  ys.forEach((l) => { const dd = Math.abs(world.y - l.v); if (dd <= tol && (!best || dd < best.dd)) best = { axis: "y", v: l.v, dd }; });
  return best;
}
/** 이 줄 기둥들이 배치(주차칸·차로·코어·램프·외벽)에 안 닿고 움직일 수 있는 범위 [lo, hi] */
function lineRange(axis, v) {
  const P = state.plate;
  const clr = P && P.minClear != null ? Number(P.minClear) : 0.05;
  const cols = state.columns || [];
  const idx = [];
  cols.forEach((c, i) => { const cc = axis === "x" ? c.x + c.w / 2 : c.y + c.d / 2; if (Math.abs(cc - v) <= 0.03) idx.push(i); });
  const obs = [];
  (state.stalls || []).forEach((r) => obs.push(r));
  (state.aisles || []).forEach((r) => obs.push(r));
  (state.cores || []).forEach((r) => obs.push(r));
  try {
    const mode = state.lowerRampMode || (P && P.lowerRampMode) || "alternate";
    [0, 1].forEach((lv) => rampsForLevel(state.ramps, P, lv, mode, state.lowerRampOverrides).forEach((r) => {
      let sh = null; try { sh = rampShape(r, P); } catch (e) { sh = null; }
      const pcs = sh && sh.pieces && sh.pieces.length ? sh.pieces : [sh && Number.isFinite(sh.x) ? sh : (sh && sh.footprint) || rampFootprint(r, P)];
      pcs.filter(Boolean).forEach((q) => obs.push(q));
    }));
  } catch (e) { /* 램프 없음 */ }
  let lo = -Infinity; let hi = Infinity;
  idx.forEach((i) => {
    const c = cols[i];
    const a0 = axis === "x" ? c.x : c.y; const a1 = a0 + (axis === "x" ? c.w : c.d);
    const b0 = axis === "x" ? c.y : c.x; const b1 = b0 + (axis === "x" ? c.d : c.w);
    lo = Math.max(lo, -a0); hi = Math.min(hi, (axis === "x" ? P.width : P.depth) - a1);   // 외벽 안
    obs.forEach((o) => {
      if (!o || !(o.w > 0) || !(o.d > 0)) return;
      const o0 = axis === "x" ? o.x : o.y; const o1 = o0 + (axis === "x" ? o.w : o.d);
      const p0 = axis === "x" ? o.y : o.x; const p1 = p0 + (axis === "x" ? o.d : o.w);
      if (Math.min(b1, p1) - Math.max(b0, p0) <= -clr + 1e-6) return;   // 옆으로 비켜 있음(움직여도 안 만남)
      if (o0 >= a1 - 1e-6) hi = Math.min(hi, o0 - clr - a1);
      else if (o1 <= a0 + 1e-6) lo = Math.max(lo, o1 + clr - a0);
      // 이미 겹쳐 있는 것(코어 벽 안 기둥 등)은 범위를 안 줄임
    });
  });
  if (!idx.length) { lo = 0; hi = 0; }
  return { idx, lo: Math.min(0, lo), hi: Math.max(0, hi) };
}
function drawGridLines(ctx, plate) {
  const { xs, ys } = columnLines();
  const active = drag && drag.mode === "gridLine" ? drag : null;
  ctx.save();
  ctx.lineWidth = 1.1 / camera.scale;
  ctx.setLineDash([0.9, 0.5]);
  ctx.strokeStyle = "rgba(196, 64, 48, 0.75)";
  const cur = (axis, v) => (active && active.axis === axis && Math.abs(active.v0 - v) <= 0.03 ? active.v0 + active.cur : v);
  xs.forEach((l) => { if (active && active.axis === "x" && Math.abs((active.v0 + active.cur) - l.v) <= 0.03) return; line(ctx, l.v, -0.8, l.v, plate.depth + 0.8); });
  ys.forEach((l) => { if (active && active.axis === "y" && Math.abs((active.v0 + active.cur) - l.v) <= 0.03) return; line(ctx, -0.8, l.v, plate.width + 0.8, l.v); });
  if (active) {
    const v = active.v0 + active.cur;
    ctx.setLineDash([]);
    ctx.lineWidth = 2.4 / camera.scale;
    ctx.strokeStyle = "#1f5fae";
    if (active.axis === "x") line(ctx, v, -0.8, v, plate.depth + 0.8); else line(ctx, -0.8, v, plate.width + 0.8, v);
    // 움직일 수 있는 범위(옅은 띠)
    ctx.fillStyle = "rgba(31, 95, 174, 0.08)";
    if (active.axis === "x") ctx.fillRect(active.v0 + active.lo, -0.8, active.hi - active.lo, plate.depth + 1.6);
    else ctx.fillRect(-0.8, active.v0 + active.lo, plate.width + 1.6, active.hi - active.lo);
    const lx = active.axis === "x" ? v : plate.width + 2.2;
    const ly = active.axis === "x" ? plate.depth + 1.8 : v;
    label(ctx, `${fmtShift(active.cur)} m`, lx, ly, "#1f5fae");
  }
  void cur;
  ctx.restore();
}
