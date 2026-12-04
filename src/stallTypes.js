// 장애인전용·확장형·친환경차 구획 배정 (업로드에 원본이 없어 API 맞춤 최소 구현).
// 전체 베이 재분할 로직은 원본 stallTypes.js가 필요합니다.

const STALL_W = 2.5;
const DISABLED_W = 3.3;

function ceilRate(total, rate) {
  if (!rate || total <= 0) return 0;
  return Math.max(1, Math.ceil(total * rate));
}

/**
 * 조건(stallRules) → 목표 칸 수.
 * placedStalls(한 층 배치 수)가 있으면 그걸 분모로 비율을 잡는다.
 * (법정 대수 300 × 30% = 90을 층당 75칸과 비교하던 "75/300" 오류 방지)
 * placed가 없을 때만 legalStalls로 추정한다.
 */
export function stallRuleTargets(rules = {}) {
  rules = rules || {};
  const legalDeclared = Math.max(0, Number(rules.legalStalls) || 0);
  const placed = Math.max(0, Number(rules.placedStalls) || 0);
  const base = placed > 0 ? placed : legalDeclared;
  // 적용 여부(50대 이상 등)는 층당이 아니라 전체 규모로 판단 — 층당 42대·법정 112대면 확장형·전기차 대상
  const scale = Math.max(base, legalDeclared);
  const disabledOn = rules.disabled !== false && scale >= 10;
  const disabledRate = disabledOn ? Math.min(0.04, Math.max(0.02, Number(rules.disabledRate) || 0.02)) : 0;
  const disabled = disabledOn ? ceilRate(base, disabledRate) : 0;

  const extendedRate = scale >= 50 ? 0.3 : 0;
  const extended = extendedRate ? Math.ceil(base * extendedRate) : 0;

  let ecoRate = 0;
  if (rules.ecoMode === "on") ecoRate = Math.min(0.2, Math.max(0.01, Number(rules.ecoRate) || 0.05));
  else if (rules.ecoMode === "off") ecoRate = 0;
  else if (rules.ecoAuto || (rules.ecoMode === "auto" && scale >= 50)) {
    ecoRate = Math.min(0.2, Math.max(0.01, Number(rules.ecoRate) || 0.05));
  }
  const eco = ecoRate && scale >= 50 ? ceilRate(base, ecoRate) : 0;

  return {
    disabled,
    extended,
    eco,
    disabledRate,
    extendedRate,
    ecoRate,
    legalStalls: legalDeclared || base,
    baseStalls: base,
  };
}

function emptyCounts() {
  return { general: 0, disabled: 0, extended: 0, eco: 0, parallel: 0, total: 0 };
}

/** 칸 목록을 세어 목표와 비교 */
export function tallyStallTypes(stalls = [], targets = stallRuleTargets()) {
  const counts = emptyCounts();
  for (const stall of stalls) {
    const type = stall.type || (stall.parallel ? "parallel" : "general");
    if (counts[type] == null) counts[type] = 0;
    counts[type] += 1;
    counts.total += 1;
  }
  const shortages = [];
  const need = (have, want, label) => {
    if (want > have) shortages.push(`${label} ${have}/${want}`);
  };
  need(counts.disabled || 0, targets.disabled || 0, "장애인전용");
  need(counts.extended || 0, targets.extended || 0, "확장형");
  need(counts.eco || 0, targets.eco || 0, "친환경차");
  return { counts, targets, shortages };
}

/** (r502) 칸 폭(짧은 변)이 확장형 기준 2.6m 이상인지 */
function isWide(stall) {
  return Math.min(Number(stall.w) || 0, Number(stall.d) || 0) >= 2.6 - 0.01;
}

function dist2(ax, ay, bx, by) {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

/** 동 코어(kind !== "stair")만. 없으면 전체 코어. */
function buildingCoreEntries(cores = [], blockRects = []) {
  const building = cores
    .map((c, index) => ({ core: c, index }))
    .filter((e) => (e.core.kind || "building") !== "stair");
  const use = building.length ? building : cores.map((c, index) => ({ core: c, index }));
  return use.map((e) => {
    const block = e.core.buildingId != null
      ? blockRects.find((b) => b.buildingId === e.core.buildingId)
      : null;
    // 장애인 칸은 코어 «출입문»에서 가까워야 함 → 문이 있으면 문 가운데를 기준점으로
    const door = !block && e.core.interior && e.core.interior.door;
    if (door && Number.isFinite(door.x)) {
      return { index: e.index, x: door.x + door.w / 2, y: door.y + door.d / 2 };
    }
    const anchor = block || e.core;
    return {
      index: e.index,
      x: anchor.x + anchor.w / 2,
      y: anchor.y + anchor.d / 2,
    };
  });
}

/**
 * 일반형으로 채워진 칸에 유형을 붙인다.
 * 동 코어가 2개 이상이고 장애인 목표가 동 수 이상이면 먼저 동마다 1대씩 배분.
 */
export function assignStallTypes(stalls = [], typeRules = stallRuleTargets(), opts = {}) {
  const targets = typeRules || stallRuleTargets();
  const list = stalls.map((s) => ({ ...s, type: s.type || (s.parallel ? "parallel" : "general") }));
  const anchors = buildingCoreEntries(opts.cores || [], (opts.plate && opts.plate.blockRects) || opts.blockRects || []);
  const scored = list
    .map((stall, index) => {
      const sx = stall.x + stall.w / 2;
      const sy = stall.y + stall.d / 2;
      let near = index;
      let nearCore = 0;
      if (anchors.length) {
        let best = Infinity;
        anchors.forEach((a) => {
          const d = dist2(sx, sy, a.x, a.y);
          if (d < best) {
            best = d;
            near = d;
            nearCore = a.index;
          }
        });
      }
      return { index, near, nearCore, stall };
    })
    .sort((a, b) => a.near - b.near);

  let disabledLeft = targets.disabled || 0;
  let ecoLeft = targets.eco || 0;
  let extendedLeft = targets.extended || 0;
  const used = new Set();
  // (2026-11-30) 장애인 칸은 법정 폭 3.3m — 일반 칸(2.5m) 이름만 바꾸지 않고, 옆 일반 칸과 합쳐
  // 3.3m 칸으로 만든다(남는 폭은 비움). 합칠 칸이 없으면 장애인으로 쓰지 않는다.
  const horizRow = (st) => st.d >= st.w;   // 칸 폭이 x방향(가로 줄)
  const widenDisabled = (idx, prefer = null) => {
    const st = list[idx];
    const narrow = horizRow(st) ? st.w : st.d;
    if (narrow + 0.01 >= DISABLED_W) return true;
    // prefer: 이미 놓인 장애인 칸 쪽 변을 그대로 두고 반대쪽 이웃과 합침(장애인 칸끼리 붙게)
    const order = [];
    for (let j = 0; j < list.length; j += 1) order.push(j);
    if (prefer) {
      const side = (nb) => (horizRow(st) ? (nb.x > st.x ? "r" : "l") : (nb.y > st.y ? "u" : "dn"));
      order.sort((a, b) => (side(list[a]) === prefer ? 0 : 1) - (side(list[b]) === prefer ? 0 : 1));
    }
    // 옆이 비어 있으면(앞서 합친 칸이 남긴 1.7m 등) 이웃을 없애지 않고 그쪽으로만 넓힘
    const cols = opts.columns || [];
    const freeRect = (r) => !list.some((o, k) => k !== idx && !o._drop && Math.min(r.x + r.w, o.x + o.w) - Math.max(r.x, o.x) > 0.02 && Math.min(r.y + r.d, o.y + o.d) - Math.max(r.y, o.y) > 0.02)
      && !cols.some((c) => Math.min(r.x + r.w, c.x + c.w) - Math.max(r.x, c.x) > 0.02 && Math.min(r.y + r.d, c.y + c.d) - Math.max(r.y, c.y) > 0.02)
      // (r502) 코어·막힌 구역 쪽으로도 넓히지 않음(장애인 칸이 코어를 침범하던 문제)
      && !(opts.cores || []).concat((opts.plate && opts.plate.blockRects) || opts.blockRects || [], opts.avoid || []).some((c) => c && Math.min(r.x + r.w, c.x + c.w) - Math.max(r.x, c.x) > 0.02 && Math.min(r.y + r.d, c.y + c.d) - Math.max(r.y, c.y) > 0.02);
    const grow = DISABLED_W - narrow;
    const dirs = prefer ? [prefer, ...["r", "l", "u", "dn"].filter((d) => d !== prefer)] : ["r", "l", "u", "dn"];
    for (const dir of dirs) {
      if (horizRow(st) !== (dir === "r" || dir === "l")) continue;
      const r = { x: st.x, y: st.y, w: st.w, d: st.d };
      if (dir === "r") r.w = DISABLED_W;
      else if (dir === "l") { r.x = st.x - grow; r.w = DISABLED_W; }
      else if (dir === "u") r.d = DISABLED_W;
      else { r.y = st.y - grow; r.d = DISABLED_W; }
      if (freeRect(r)) { Object.assign(st, { x: Math.round(r.x * 1000) / 1000, y: Math.round(r.y * 1000) / 1000, w: r.w, d: r.d }); return true; }
    }
    for (const j of order) {
      if (j === idx || used.has(j) || list[j]._drop) continue;
      const nb = list[j];
      if ((nb.type && nb.type !== "general") || horizRow(nb) !== horizRow(st)) continue;
      if (horizRow(st)) {
        if (Math.abs(nb.y - st.y) > 0.05 || Math.abs(nb.d - st.d) > 0.05) continue;
        const touch = Math.abs(nb.x - (st.x + st.w)) < 0.05 ? "r" : Math.abs(nb.x + nb.w - st.x) < 0.05 ? "l" : null;
        if (!touch || st.w + nb.w + 0.01 < DISABLED_W) continue;
        if (touch === "l") st.x = Math.round((st.x + st.w - DISABLED_W) * 1000) / 1000;
        st.w = DISABLED_W;
      } else {
        if (Math.abs(nb.x - st.x) > 0.05 || Math.abs(nb.w - st.w) > 0.05) continue;
        const touch = Math.abs(nb.y - (st.y + st.d)) < 0.05 ? "u" : Math.abs(nb.y + nb.d - st.y) < 0.05 ? "dn" : null;
        if (!touch || st.d + nb.d + 0.01 < DISABLED_W) continue;
        if (touch === "dn") st.y = Math.round((st.y + st.d - DISABLED_W) * 1000) / 1000;
        st.d = DISABLED_W;
      }
      nb._drop = true;
      used.add(j);
      return true;
    }
    return false;
  };

  const markDisabled = (item, { skipReach = false } = {}) => {
    const stall = list[item.index];
    if (stall.parallel || stall.type === "parallel") return false;
    if (!skipReach && opts.reach && !opts.reach(stall)) return false;
    if (Math.min(stall.w, stall.d) + 0.01 < STALL_W || stall._drop) return false;
    if (!widenDisabled(item.index)) return false;
    stall.type = "disabled";
    stall.nearCore = item.nearCore;
    used.add(item.index);
    return true;
  };

  // (r505) 장애인 칸은 «기둥 칸 단위»로: 같은 줄에 맞닿은 일반 칸 묶음(= 기둥 사이 한 칸, 보통 7.5~7.8m)을 통째로 다시 나눠
  //   코어 쪽 끝부터 3.3m 장애인 칸을 넣고(7.5m면 2대), 남는 폭은 원래 폭 칸으로 채움. 한 칸씩 넓히다 생기던 빈 틈·끼인 칸 없앰.
  //   코어에 가까운 기둥 칸부터, 동이 여러 개면 동마다 번갈아.
  if (disabledLeft > 0 && anchors.length) {
    const blocks0 = (opts.plate && opts.plate.blockRects) || opts.blockRects || [];
    const inBlock = (st) => blocks0.some((b) => Math.min(st.x + st.w, b.x + b.w) - Math.max(st.x, b.x) > 0.05 && Math.min(st.y + st.d, b.y + b.d) - Math.max(st.y, b.y) > 0.05);
    const horiz = (st) => st.d >= st.w;
    const rows = new Map();
    list.forEach((st, i) => {
      if (st._drop || used.has(i) || st.type !== "general" || st.parallel || inBlock(st)) return;
      if (Math.min(st.w, st.d) + 0.01 < STALL_W) return;
      const k = horiz(st) ? `h|${st.y.toFixed(2)}|${st.d.toFixed(2)}` : `v|${st.x.toFixed(2)}|${st.w.toFixed(2)}`;
      if (!rows.has(k)) rows.set(k, []);
      rows.get(k).push(i);
    });
    const segs = [];
    rows.forEach((idx, k) => {
      const h = k[0] === "h";
      const pos = (i) => (h ? list[i].x : list[i].y);
      const len = (i) => (h ? list[i].w : list[i].d);
      idx.sort((a, b) => pos(a) - pos(b));
      let run = [];
      const flush = () => {
        if (!run.length) return;
        const p0 = pos(run[0]); const p1 = pos(run[run.length - 1]) + len(run[run.length - 1]);
        if (p1 - p0 + 1e-6 >= DISABLED_W) segs.push({ h, ids: run.slice(), p0, p1, w0: Math.min(...run.map(len)) });
        run = [];
      };
      idx.forEach((i) => { if (run.length && Math.abs(pos(run[run.length - 1]) + len(run[run.length - 1]) - pos(i)) > 0.05) flush(); run.push(i); });
      flush();
    });
    const segDist = (sg, a) => {
      const st = list[sg.ids[0]];
      const x0 = sg.h ? sg.p0 : st.x; const x1 = sg.h ? sg.p1 : st.x + st.w;
      const y0 = sg.h ? st.y : sg.p0; const y1 = sg.h ? st.y + st.d : sg.p1;
      return Math.hypot(Math.max(0, x0 - a.x, a.x - x1), Math.max(0, y0 - a.y, a.y - y1));
    };
    const quota = anchors.map(() => 0);
    for (let q = 0; q < disabledLeft; q += 1) quota[q % anchors.length] += 1;
    const usedSeg = new Set();
    const r3 = (v) => Math.round(v * 1000) / 1000;
    let guard = 0;
    while (disabledLeft > 0 && guard < 200) {
      guard += 1;
      let progressed = false;
      anchors.forEach((a, ai) => {
        if (quota[ai] <= 0 || disabledLeft <= 0) return;
        // (r506) 코어에 가까운 기둥 칸부터 그대로(짧아서 1대만 들어가는 칸도) — 코어 바로 옆 칸을 건너뛰고 확장형이 차지하던 문제
        const cand = segs.filter((sg) => !usedSeg.has(sg) && (!opts.reach || opts.reach(list[sg.ids[0]])))
          .map((sg) => ({ sg, d: segDist(sg, a) })).sort((p, q) => p.d - q.d);
        if (!cand.length) return;
        const sg = cand[0].sg;
        usedSeg.add(sg);
        const S = sg.p1 - sg.p0;
        const kMax = Math.floor((S + 1e-6) / DISABLED_W);
        const k = Math.min(quota[ai], disabledLeft, kMax);
        if (k <= 0) return;
        // 코어 쪽 끝에서부터
        const first = list[sg.ids[0]];
        const mid = sg.p0 + S / 2;
        const aPos = sg.h ? a.x : a.y;
        const fromStart = aPos <= mid;
        const restLen = S - k * DISABLED_W;
        const m = Math.floor((restLen + 1e-6) / sg.w0);
        const pieces = [];
        if (fromStart) {
          for (let t = 0; t < k; t += 1) pieces.push({ at: sg.p0 + t * DISABLED_W, w: DISABLED_W, dis: true });
          const st0 = sg.p0 + k * DISABLED_W + (restLen - m * sg.w0);
          for (let t = 0; t < m; t += 1) pieces.push({ at: st0 + t * sg.w0, w: sg.w0, dis: false });
        } else {
          for (let t = 0; t < m; t += 1) pieces.push({ at: sg.p0 + t * sg.w0, w: sg.w0, dis: false });
          const st0 = sg.p1 - k * DISABLED_W;
          for (let t = 0; t < k; t += 1) pieces.push({ at: st0 + t * DISABLED_W, w: DISABLED_W, dis: true });
        }
        sg.ids.forEach((id, t) => {
          const st = list[id];
          const pc = pieces[t];
          if (!pc) { st._drop = true; used.add(id); return; }
          if (sg.h) { st.x = r3(pc.at); st.w = pc.w; st.y = first.y; st.d = first.d; } else { st.y = r3(pc.at); st.d = pc.w; st.x = first.x; st.w = first.w; }
          if (pc.dis) { st.type = "disabled"; st.nearCore = a.index; used.add(id); }
          else { st.type = "general"; delete st.wide; }
        });
        if (globalThis.__dbgDis) console.log('[dis] anchor', ai, [a.x.toFixed(1), a.y.toFixed(1)], 'seg', sg.h, sg.p0.toFixed(2), sg.p1.toFixed(2), 'n', sg.ids.length, 'k', k, 'm', m, 'from', fromStart, pieces.map((pc) => (pc.dis ? 'D' : 'g') + pc.at.toFixed(2)).join(' '));
        quota[ai] -= k; disabledLeft -= k;
        progressed = true;
      });
      if (!progressed) break;
    }
  }

  // 동별 최소 1대(목표 ≥ 동 코어 수일 때): 각 동 코어에 가장 가까운 후보부터.
  // 동 아래 막기로 차로가 잘린 뒤 reach가 엄격하면 동별 1대가 빠질 수 있어, 1차 배분은 reach를 건너뛴다.
  const blocks = (opts.plate && opts.plate.blockRects) || opts.blockRects || [];
  const overlapsBlock = (stall) => blocks.some((b) => {
    const ox = Math.min(stall.x + stall.w, b.x + b.w) - Math.max(stall.x, b.x);
    const oy = Math.min(stall.y + stall.d, b.y + b.d) - Math.max(stall.y, b.y);
    return ox > 0.05 && oy > 0.05;
  });
  if (anchors.length >= 2 && disabledLeft >= anchors.length) {
    for (const anchor of anchors) {
      if (disabledLeft <= 0) break;
      const ranked = scored
        .filter((item) => !used.has(item.index) && !overlapsBlock(list[item.index]))
        .map((item) => {
          const stall = list[item.index];
          const sx = stall.x + stall.w / 2;
          const sy = stall.y + stall.d / 2;
          return { item, dist: dist2(sx, sy, anchor.x, anchor.y) };
        })
        .sort((a, b) => a.dist - b.dist);
      for (const { item } of ranked) {
        if (markDisabled({ ...item, nearCore: anchor.index }, { skipReach: true })) {
          disabledLeft -= 1;
          break;
        }
      }
    }
  }

  const eligible = (item) => {
    if (used.has(item.index)) return false;
    const stall = list[item.index];
    if (stall.parallel || stall.type === "parallel") return false;
    if (opts.reach && !opts.reach(stall)) return false;
    return true;
  };
  // 1) 장애인: 첫 칸은 코어 출입문에서 가장 가까운 칸, 그다음부터는 이미 놓인 장애인 칸에 가장 가까운 칸
  //    (2026-12-01 장애인 구역은 한곳에 붙여서 — 흩어지지 않게)
  const cen = (st) => ({ x: st.x + st.w / 2, y: st.y + st.d / 2 });
  const placedDis = list.filter((st) => st.type === "disabled").map(cen);
  // (r503) 동이 여러 개면 남은 장애인 칸을 동마다 번갈아(각 동 코어 옆에 붙여서) — 한 동 옆에 길게 늘어서지 않게
  if (anchors.length >= 2) {
    const groups = anchors.map((a) => list.filter((st) => st.type === "disabled" && st.nearCore === a.index).map(cen));
    let guard = 0;
    while (disabledLeft > 0 && guard < 400) {
      guard += 1;
      let progressed = false;
      for (let ai = 0; ai < anchors.length && disabledLeft > 0; ai += 1) {
        const a = anchors[ai]; const g = groups[ai];
        const cand = scored.filter((item) => {
          if (!eligible(item)) return false;
          const st = list[item.index];
          return !(Math.min(st.w, st.d) + 0.01 < STALL_W || st._drop || used.has(item.index) || overlapsBlock(st));
        }).map((it) => {
          const c = cen(list[it.index]);
          const dg = g.length ? Math.min(...g.map((p) => Math.hypot(p.x - c.x, p.y - c.y))) : Math.hypot(a.x - c.x, a.y - c.y);
          return { it, d: dg + 0.15 * Math.hypot(a.x - c.x, a.y - c.y) };
        }).sort((p, q) => p.d - q.d).map((o) => o.it);
        for (const item of cand.slice(0, 40)) {
          const stall = list[item.index];
          let prefer = null;
          if (g.length) {
            const c = cen(stall);
            const p = g.reduce((u, v) => (Math.hypot(u.x - c.x, u.y - c.y) <= Math.hypot(v.x - c.x, v.y - c.y) ? u : v));
            prefer = horizRow(stall) ? (p.x < c.x ? "r" : "l") : (p.y < c.y ? "u" : "dn");
          }
          if (!widenDisabled(item.index, prefer)) continue;
          stall.type = "disabled";
          stall.nearCore = a.index;
          used.add(item.index);
          g.push(cen(stall)); placedDis.push(cen(stall));
          disabledLeft -= 1;
          progressed = true;
          break;
        }
      }
      if (!progressed) break;
    }
  }
  while (disabledLeft > 0) {
    let cand = scored.filter((item) => {
      if (!eligible(item)) return false;
      const st = list[item.index];
      return !(Math.min(st.w, st.d) + 0.01 < STALL_W || st._drop || used.has(item.index));
    });
    if (!cand.length) break;
    if (placedDis.length) {
      const dmin = (it) => { const c = cen(list[it.index]); return Math.min(...placedDis.map((p) => Math.hypot(p.x - c.x, p.y - c.y))); };
      cand = cand.map((it) => ({ it, d: dmin(it) })).sort((a, b) => a.d - b.d || a.it.near - b.it.near).map((o) => o.it);
    }
    let done = false;
    for (const item of cand.slice(0, 40)) {
      const stall = list[item.index];
      let prefer = null;
      if (placedDis.length) {
        const c = cen(stall);
        const p = placedDis.reduce((a, b) => (Math.hypot(a.x - c.x, a.y - c.y) <= Math.hypot(b.x - c.x, b.y - c.y) ? a : b));
        prefer = horizRow(stall) ? (p.x < c.x ? "r" : "l") : (p.y < c.y ? "u" : "dn");
      }
      if (!widenDisabled(item.index, prefer)) continue;
      stall.type = "disabled";
      stall.nearCore = item.nearCore;
      used.add(item.index);
      placedDis.push(cen(stall));
      disabledLeft -= 1;
      done = true;
      break;
    }
    if (!done) break;
  }
  // 2) 친환경차(전기차 충전): 한 구역에 몰아서 — 램프 도착점(없으면 코어)에 가장 가까운 칸을 시작으로,
  //    같은 줄(같은 방향) 옆 칸부터 붙여 나간다(충전기 배선·구획 표시가 한곳에 모이도록).
  if (ecoLeft > 0) {
    // (2026-12-02) 충전기를 칸 뒤 벽에 다니까 뒤가 외벽(또는 코어 벽)인 칸 우선 — 모자랄 때만 다른 칸도
    const P = opts.plate;
    const backOnWall = (st) => {
      if (!P) return false;
      const W = Number(P.width) || 0; const D = Number(P.depth) || 0; const tol = 1.0;
      const back = st.aisle === "n" ? { k: "y", v: st.y, lo: st.x, hi: st.x + st.w, side: "s" }
        : st.aisle === "s" ? { k: "y", v: st.y + st.d, lo: st.x, hi: st.x + st.w, side: "n" }
          : st.aisle === "e" ? { k: "x", v: st.x, lo: st.y, hi: st.y + st.d, side: "w" }
            : st.aisle === "w" ? { k: "x", v: st.x + st.w, lo: st.y, hi: st.y + st.d, side: "e" } : null;
      if (!back) return false;
      if (back.side === "s" && back.v <= tol) return true;
      if (back.side === "n" && back.v >= D - tol) return true;
      if (back.side === "w" && back.v <= tol) return true;
      if (back.side === "e" && back.v >= W - tol) return true;
      // 코어 벽에 등을 댄 칸
      return (opts.cores || []).some((c) => {
        if (back.k === "y") {
          const edge = back.side === "s" ? c.y + c.d : c.y;
          return Math.abs(edge - back.v) <= 0.4 && Math.min(back.hi, c.x + c.w) - Math.max(back.lo, c.x) >= 1.5;
        }
        const edge = back.side === "w" ? c.x + c.w : c.x;
        return Math.abs(edge - back.v) <= 0.4 && Math.min(back.hi, c.y + c.d) - Math.max(back.lo, c.y) >= 1.5;
      });
    };
    // (r502) 친환경은 2.6m(확장형 가능) 칸을 되도록 남겨 둠 — 일반 폭 칸으로 충분하면 그쪽에서
    const all0 = scored.filter(eligible);
    const narrow0 = all0.filter((it) => !isWide(list[it.index]));
    const pool0 = narrow0.length >= ecoLeft ? narrow0 : all0;
    const wallPool = pool0.filter((it) => backOnWall(list[it.index]));
    const pool = wallPool.length >= ecoLeft ? wallPool : pool0;
    const ctr = (it) => { const st = list[it.index]; return { x: st.x + st.w / 2, y: st.y + st.d / 2, rowX: st.d > st.w }; };
    const gap = (a, b) => {   // 칸 사이 거리: 같은 방향이면 그대로, 다르면 조금 멀게
      const p = ctr(a); const q = ctr(b);
      return Math.hypot(p.x - q.x, p.y - q.y) + (p.rowX === q.rowX ? 0 : 3);
    };
    const clusterFrom = (seed) => pool
      .map((it) => ({ it, d: it === seed ? 0 : gap(seed, it) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, ecoLeft);
    // 시작 후보: 램프 도착점(opts.ecoAnchor)이 있으면 거기서, 없으면 코어에서 가까운 칸 몇 개 →
    // 그중 주변 칸이 가장 빽빽하게 모이는(이웃 거리 합이 작은) 칸으로
    const A = opts.ecoAnchor;
    const near = A && Number.isFinite(A.x)
      ? pool.slice().sort((a, b) => { const pa = ctr(a); const pb = ctr(b); return dist2(pa.x, pa.y, A.x, A.y) - dist2(pb.x, pb.y, A.x, A.y); })
      : pool.slice();
    let best = null;
    near.slice(0, 10).forEach((seed, rank) => {
      const cl = clusterFrom(seed);
      const spread = cl.reduce((sum, c) => sum + c.d, 0) + rank * 0.5;
      if (!best || spread < best.spread) best = { cl, spread };
    });
    if (best) {
      for (const { it } of best.cl) {
        if (ecoLeft <= 0) break;
        list[it.index].type = "eco";
        used.add(it.index);
        ecoLeft -= 1;
      }
    }
  }
  // 3) 확장형: 폭 2.6m 이상인 칸(넓힌 기둥 줄의 칸)은 전부 확장형 — 줄 단위로 확장형 구역이 됨(30%를 넘어도 됨).
  //    2.5m 칸에 이름만 붙이지 않음 — 모자라면 아래 4)에서 3→2로 바꾸거나 «확장형 부족»으로 남김
  //    (r507) 넓힌 기둥 줄(간격 ≈ 2.6×3+기둥) 안의 칸만 먼저 전부 확장형 — 벽 끝·코어 옆처럼 우연히 2.6m가 들어간 칸은
  //    일반 칸으로 두고, 그래도 모자랄 때만 코어 가까운 순으로 확장형(확장형이 여기저기 흩어지지 않게 한 줄로)
  if ((targets.extended || 0) > 0) {
    const colW = Number((opts.plate && opts.plate.columnWidth) || 0.5);
    const STRIP_MIN = 3 * 2.6 + colW - 0.06;
    // 칸이 속한 기둥 줄(방향+기둥칸 번호). 같은 줄 = 위에서 아래까지 한 기둥칸
    const stripOf = (st) => {
      const h = st.d >= st.w;
      const lines = h ? opts.gridX : opts.gridY;
      if (!lines || lines.length < 2) return null;
      const c = h ? st.x + st.w / 2 : st.y + st.d / 2;
      for (let i = 0; i + 1 < lines.length; i += 1) if (c >= lines[i] - 1e-6 && c <= lines[i + 1] + 1e-6) return { key: (h ? "x" : "y") + i, wide: lines[i + 1] - lines[i] >= STRIP_MIN };
      return null;
    };
    const strips = new Map();
    for (const item of scored) {
      if (!eligible(item)) continue;
      const stall = list[item.index];
      if (!isWide(stall) || stall.type !== "general") continue;
      const sp = stripOf(stall); if (!sp) continue;
      if (!strips.has(sp.key)) strips.set(sp.key, { items: [], near: Infinity, wide: sp.wide });
      const g = strips.get(sp.key); g.items.push(item); g.near = Math.min(g.near, item.near);
    }
    // 2.6m 칸이 3대 이상 들어간 줄만 "줄"로 봄.
    // (r544) 넓힌 기둥 줄은 위 벽 줄부터 아래 벽 줄까지 «통째로» 확장형 — 줄 일부만 확장형으로 하고 위·아래 끝을 일반 칸으로 남기지 않음.
    //   필요 대수를 채우는 줄 묶음 중 남는 대수가 가장 적은 것(같으면 줄 수 적은 것 → 코어 가까운 것). 남는 건 30%를 넘어도 그대로 둠.
    //   그래서 필요 없는 줄(예: 코어 밑 줄)은 2.6m 일반 칸으로 남음.
    const order = [...strips.values()].filter((g) => g.wide && g.items.length >= 3).sort((p, q) => p.near - q.near);
    let pick = null;
    if (order.length && order.length <= 14) {
      const need = Math.max(0, extendedLeft);
      for (let m = 1; m < (1 << order.length); m += 1) {
        let sum = 0; let cnt = 0; let nearSum = 0;
        for (let i = 0; i < order.length; i += 1) if (m & (1 << i)) { sum += order[i].items.length; cnt += 1; nearSum += order[i].near; }
        if (sum < need) continue;
        const sc = [sum - need, cnt, nearSum];
        if (!pick || sc[0] < pick.sc[0] || (sc[0] === pick.sc[0] && (sc[1] < pick.sc[1] || (sc[1] === pick.sc[1] && sc[2] < pick.sc[2])))) pick = { m, sc };
      }
    }
    const chosen = pick ? order.filter((g, i) => pick.m & (1 << i)) : order;   // 다 써도 모자라면 전부
    for (const g of chosen) {
      if (!pick && extendedLeft <= 0) break;
      for (const item of g.items) { list[item.index].type = "extended"; list[item.index].extStrip = true; extendedLeft -= 1; }
    }
    // 통째 줄로 정한 건 남아도 덜어내지 않음
    if (pick && extendedLeft < 0) extendedLeft = 0;
    // (r508) 층당 필요한 대수보다 많이 정해졌으면 남는 만큼 일반 칸으로 — 옆에 확장형이 없는 외톨이 칸부터, 그다음 코어에서 먼 칸부터
    if (extendedLeft < 0) {
      const ext = scored.filter((it) => list[it.index].type === "extended");
      const touch = (a, b) => {
        const gx = Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w);
        const gy = Math.max(a.y, b.y) - Math.min(a.y + a.d, b.y + b.d);
        return gx <= 0.15 && gy <= 0.15 && (gx < -0.3 || gy < -0.3);
      };
      const nb = (it) => ext.filter((o) => o !== it && list[o.index].type === "extended" && touch(list[it.index], list[o.index])).length;
      while (extendedLeft < 0) {
        const live = ext.filter((it) => list[it.index].type === "extended");
        if (!live.length) break;
        live.sort((p, q) => (nb(p) - nb(q)) || (q.near - p.near));
        list[live[0].index].type = "general"; extendedLeft += 1;
      }
    }
    if (!globalThis.__extStripOnly) roundUpPartialBays(list);
    // 그래도 모자라면 남은 2.6m 칸을 코어 가까운 순으로(줄 넓히기 비교 중에는 안 함)
    for (const item of scored) {
      if (extendedLeft <= 0 || globalThis.__extStripOnly) break;
      if (!eligible(item)) continue;
      const stall = list[item.index];
      if (isWide(stall) && stall.type === "general") { stall.type = "extended"; extendedLeft -= 1; }
    }
    if (!globalThis.__extStripOnly) {
      const before = list.filter((st) => st.type === "extended").length;
      roundUpPartialBays(list);
      extendedLeft -= list.filter((st) => st.type === "extended").length - before;
    }
  }

  // 4) (r502) 그래도 확장형이 모자라면: 같은 줄에 맞닿은 일반 칸 3대(2.5m×3)를 2.6m 확장형 2대로 바꿈(코어 가까운 순)
  //    — 이름만 붙이지 않고 실제 폭을 맞춤. 바꾼 만큼 대수가 줄어든 채로 다른 안과 비교된다.
  if (extendedLeft > 0 && opts.convertExtended !== false) {
    const EW = 2.6;
    const horiz = (st) => st.d >= st.w;
    const rows = new Map();
    list.forEach((st, i) => {
      if (st._drop || used.has(i) || st.type !== "general" || isWide(st) || st.parallel) return;
      const k = horiz(st) ? `h|${st.y.toFixed(2)}|${st.d.toFixed(2)}` : `v|${st.x.toFixed(2)}|${st.w.toFixed(2)}`;
      if (!rows.has(k)) rows.set(k, []);
      rows.get(k).push(i);
    });
    const nearOf = new Map(scored.map((it) => [it.index, it.near]));
    const groups = [];
    rows.forEach((idx, k) => {
      const h = k[0] === "h";
      const pos = (i) => (h ? list[i].x : list[i].y);
      const len = (i) => (h ? list[i].w : list[i].d);
      idx.sort((a, b) => pos(a) - pos(b));
      for (let t = 0; t + 2 < idx.length;) {
        const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]];
        const touch = (p, q) => Math.abs(pos(p) + len(p) - pos(q)) < 0.05;
        if (touch(a, b) && touch(b, c)) {
          const span = pos(c) + len(c) - pos(a);
          if (span + 1e-6 >= 2 * EW) { groups.push({ h, ids: [a, b, c], p0: pos(a), span, near: Math.min(nearOf.get(a) ?? 1e9, nearOf.get(b) ?? 1e9, nearOf.get(c) ?? 1e9) }); t += 3; continue; }
        }
        t += 1;
      }
    });
    groups.sort((g1, g2) => g1.near - g2.near);
    for (const g of groups) {
      if (extendedLeft <= 0) break;
      const pad = (g.span - 2 * EW) / 2;
      const r3 = (v) => Math.round(v * 1000) / 1000;
      [0, 1].forEach((q) => {
        const st = list[g.ids[q]];
        const at = r3(g.p0 + pad + q * EW);
        if (g.h) { st.x = at; st.w = EW; } else { st.y = at; st.d = EW; }
        st.type = "extended";
        st.converted = true;
        used.add(g.ids[q]);
      });
      list[g.ids[2]]._drop = true;
      extendedLeft -= 2;
    }
  }

  for (let i = list.length - 1; i >= 0; i -= 1) if (list[i]._drop) list.splice(i, 1);
  const tally = tallyStallTypes(list, targets);
  return { stalls: list, counts: tally.counts, targets: tally.targets, shortages: tally.shortages };
}


/** (r515) 칸을 마지막에 걸러 낸 뒤 확장형이 필요 대수보다 많으면 남는 만큼 일반 칸으로 — 옆에 확장형이 없는 외톨이부터, 그다음 코어에서 먼 칸부터 */
/**
 * (r531) 한 기둥칸(같은 줄에서 기둥 없이 맞닿아 이어진 칸들) 안에 확장형과 일반 칸이 섞여 있으면,
 * 그 칸들이 모두 2.6m 폭이면 통째로 확장형으로 — 남는 확장형을 줄이다 가운데 한 칸만 외톨이로 남는 것 방지(30%를 넘어도 됨).
 */
export function roundUpPartialBays(list) {
  const along = (st) => Math.min(st.w, st.d);
  const horiz = (st) => st.d >= st.w;   // 칸이 세로로 길면 줄은 가로(x)로 이어짐
  const rows = new Map();
  list.forEach((st) => {
    if (!st || st._drop || st.parallel || (st.type !== "general" && st.type !== "extended")) return;
    const h = horiz(st);
    const k = h ? `h|${st.y.toFixed(2)}|${st.d.toFixed(2)}` : `v|${st.x.toFixed(2)}|${st.w.toFixed(2)}`;
    if (!rows.has(k)) rows.set(k, []);
    rows.get(k).push(st);
  });
  rows.forEach((arr, k) => {
    const h = k[0] === "h";
    const pos = (st) => (h ? st.x : st.y);
    const len = (st) => (h ? st.w : st.d);
    arr.sort((a, b) => pos(a) - pos(b));
    let run = [];
    const flush = () => {
      if (run.length >= 2 && run.some((st) => st.type === "extended") && run.some((st) => st.type === "general") && run.every((st) => along(st) >= 2.59)) {
        run.forEach((st) => { st.type = "extended"; });
      }
      run = [];
    };
    arr.forEach((st) => {
      const prev = run[run.length - 1];
      if (prev && Math.abs(pos(prev) + len(prev) - pos(st)) > 0.05) flush();
      run.push(st);
    });
    flush();
  });
  return list;
}

export function trimExtendedTo(list, target, cores = []) {
  const ext = list.filter((st) => st.type === "extended");
  let over = ext.length - Math.max(0, target || 0);
  if (over <= 0) return roundUpPartialBays(list);
  const touch = (a, b) => {
    const gx = Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w);
    const gy = Math.max(a.y, b.y) - Math.min(a.y + a.d, b.y + b.d);
    return gx <= 0.15 && gy <= 0.15 && (gx < -0.3 || gy < -0.3);
  };
  const near = (st) => {
    if (!cores.length) return 0;
    const cx = st.x + st.w / 2; const cy = st.y + st.d / 2;
    return Math.min(...cores.map((c) => Math.hypot(Math.max(c.x - cx, 0, cx - (c.x + c.w)), Math.max(c.y - cy, 0, cy - (c.y + c.d)))));
  };
  while (over > 0) {
    // (r544) 넓힌 기둥 줄을 통째로 확장형으로 한 칸(extStrip)은 줄이 깨지지 않게 덜어내지 않음
    const live = list.filter((st) => st.type === "extended" && !st.extStrip);
    if (!live.length) break;
    const nb = (st) => live.filter((o) => o !== st && touch(st, o)).length;
    live.sort((p, q) => (nb(p) - nb(q)) || (near(q) - near(p)));
    live[0].type = "general";
    over -= 1;
  }
  return roundUpPartialBays(list);
}
