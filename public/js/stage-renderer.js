// 落日海岸双轨舞台渲染器：2-Bone IK 鹈鹕单车动画、角色打击联动、
// DOM 对象池音符/长按丝带/双押星弦渲染、几何冲击波与判定飘字特效。

import { DUAL_SYNC_WINDOW_MS } from "/shared/chart-schema.js";
import { STAGE_LAYOUT, createStageSvgMarkup } from "./stage-markup.js";

const SVG_NS = "http://www.w3.org/2000/svg";

const BB_X = -12;
const BB_Y = 12;
const CRANK_R = 25;
const THIGH_L = 70;
const SHIN_L = 74;

const JUDGEMENT_STYLES = Object.freeze({
  perfect: { label: "PERFECT", fill: "#fff2a8", stroke: "#4a1e2e" },
  great: { label: "GREAT", fill: "#6ff7ea", stroke: "#0c2b3c" },
  good: { label: "GOOD", fill: "#ffad66", stroke: "#3b1b1e" },
  miss: { label: "MISS", fill: "#ff6b7d", stroke: "#2d0e1a" }
});

function createSvgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, val] of Object.entries(attrs)) {
    el.setAttribute(key, String(val));
  }
  return el;
}

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

// 2-Bone Inverse Kinematics Solver for Pelican Legs (Preserved from original art)
function solveLegIK(hx, hy, fx, fy, L1, L2) {
  const dx = fx - hx;
  const dy = fy - hy;
  let dist = Math.hypot(dx, dy);
  const maxReach = L1 + L2 - 0.5;
  const minReach = Math.abs(L1 - L2) + 0.5;
  if (dist > maxReach) dist = maxReach;
  if (dist < minReach) dist = minReach;

  const baseAngle = Math.atan2(dy, dx);
  const cosA = (L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist);
  const clampedCos = Math.max(-1, Math.min(1, cosA));
  const angleOffset = Math.acos(clampedCos);

  // Knee bends forward toward positive X
  const thighAngle = baseAngle - angleOffset;
  return {
    kx: hx + L1 * Math.cos(thighAngle),
    ky: hy + L1 * Math.sin(thighAngle)
  };
}

export function createPelicanStage(svgEl) {
  if (!svgEl) {
    throw new Error("createPelicanStage 需要有效的 SVG 容器元素");
  }

  svgEl.setAttribute("viewBox", `0 0 ${STAGE_LAYOUT.viewBoxWidth} ${STAGE_LAYOUT.viewBoxHeight}`);
  svgEl.setAttribute("preserveAspectRatio", "xMidYMid meet");
  svgEl.innerHTML = createStageSvgMarkup({ wrapSvg: false });

  const q = (selector) => svgEl.querySelector(selector);

  // ---------- 1. Procedural Background Elements (Preserved from original) ----------
  const balustradeGroup = q("#balustradePillars");
  const pillars = [];
  const pillarSpacing = 60;
  for (let i = 0; i < 22; i++) {
    const g = createSvgEl("g");
    const x = i * pillarSpacing;
    g.innerHTML = `
      <rect x="-7" y="484" width="14" height="28" rx="4" fill="#d9a78b" />
      <rect x="-9" y="482" width="18" height="5" rx="2" fill="#fce0be" />
      <rect x="-9" y="509" width="18" height="5" rx="2" fill="#856275" />
    `;
    g.setAttribute("transform", `translate(${x}, 0)`);
    balustradeGroup.appendChild(g);
    pillars.push({ el: g, x });
  }

  const roadDetails = q("#roadDetails");
  const roadDashes = [];
  for (let i = 0; i < 10; i++) {
    const rect = createSvgEl("rect", {
      x: i * 140,
      y: 588,
      width: 68,
      height: 5,
      rx: 2.5,
      fill: "#ffd685",
      opacity: 0.45
    });
    roadDetails.appendChild(rect);
    roadDashes.push({ el: rect, x: i * 140 });
  }

  const promenadeProps = q("#promenadeProps");
  const midProps = [
    { type: "palm", x: 180, scale: 0.92 },
    { type: "lamp", x: 430, scale: 1.0 },
    { type: "palm", x: 760, scale: 1.08 },
    { type: "lamp", x: 1040, scale: 1.0 },
    { type: "palm", x: 1320, scale: 0.85 }
  ];

  midProps.forEach((item) => {
    const g = createSvgEl("g", { transform: `translate(${item.x}, 482)` });
    if (item.type === "palm") {
      g.innerHTML = `
        <g transform="scale(${item.scale})">
          <path d="M 0 0 Q -14 -90 12 -185 Q 20 -185 18 -180 Q -2 -90 12 0 Z" fill="#352344" />
          <g transform="translate(14, -182)" fill="#2d1e3b">
            <path d="M 0 0 Q -48 -24 -86 12 Q -42 -4 0 4 Z" />
            <path d="M 0 0 Q -32 -48 -72 -32 Q -32 -24 0 2 Z" />
            <path d="M 0 0 Q 12 -52 62 -44 Q 24 -26 0 2 Z" />
            <path d="M 0 0 Q 48 -26 88 8 Q 42 -6 0 4 Z" />
            <path d="M 0 0 Q 34 8 64 38 Q 24 14 0 4 Z" />
          </g>
        </g>
      `;
    } else {
      g.innerHTML = `
        <g>
          <rect x="-4" y="-175" width="8" height="175" rx="2" fill="#2a2138" />
          <path d="M 0 -168 Q 24 -185 38 -164" fill="none" stroke="#2a2138" stroke-width="4.5" stroke-linecap="round" />
          <circle cx="38" cy="-156" r="24" fill="url(#sunGlow)" opacity="0.55" />
          <circle cx="38" cy="-156" r="8" fill="#fff6cc" stroke="#2a2138" stroke-width="2" />
        </g>
      `;
    }
    promenadeProps.appendChild(g);
    item.el = g;
  });

  const seaLayer = q("#seaLayer");
  // Subtle rolling wave highlights
  const waveCrests = [];
  for (let i = 0; i < 6; i++) {
    const wave = createSvgEl("path", {
      d: "M 0 0 Q 22 -3 44 0 Q 66 3 88 0",
      fill: "none",
      stroke: "#ffc999",
      "stroke-width": 1.6,
      "stroke-linecap": "round",
      opacity: 0.28
    });
    const wx = i * 220 + 60;
    const wy = 398 + (i % 3) * 24;
    wave.setAttribute("transform", `translate(${wx}, ${wy})`);
    seaLayer.appendChild(wave);
    waveCrests.push({ el: wave, x: wx, y: wy, speed: 24 + (i % 3) * 8 });
  }

  const boats = [
    { x: 220, y: 382, scale: 0.75, speed: 12 },
    { x: 690, y: 372, scale: 0.55, speed: 8 },
    { x: 1080, y: 390, scale: 0.85, speed: 15 }
  ];
  boats.forEach((b) => {
    const g = createSvgEl("g", { transform: `translate(${b.x}, ${b.y})` });
    g.innerHTML = `
      <g transform="scale(${b.scale})">
        <polygon points="-18,0 18,0 12,7 -12,7" fill="#332042" />
        <polygon points="-2,-2 -2,-36 -18,-5" fill="#ffd89c" opacity="0.88" />
        <polygon points="1,-2 1,-32 15,-5" fill="#f4978e" opacity="0.85" />
      </g>
    `;
    seaLayer.appendChild(g);
    b.el = g;
  });

  const particleGroup = q("#foregroundParticles");
  const ambientMotes = Array.from({ length: 16 }, (_, i) => {
    const c = createSvgEl("circle", {
      r: (1.5 + (i % 3) * 1.1).toFixed(1),
      fill: "#ffefc2",
      opacity: 0.52
    });
    particleGroup.appendChild(c);
    return {
      el: c,
      x: (i * 83) % 1200,
      y: 180 + ((i * 57) % 420),
      speed: 35 + (i % 5) * 18,
      phase: i * 0.9
    };
  });

  // ---------- 2. DOM References for Pelican Rig & Stage Layers ----------
  const rigEl = q("#pelicanBikeRig");
  const bikeShadow = q("#bikeShadow");
  const rearWheelSpin = q("#rearWheelSpin");
  const frontWheelSpin = q("#frontWheelSpin");
  const bikeChassis = q("#bikeChassis");
  const chainAnimated = q("#chainAnimated");
  const tireBoostGlow = q("#tireBoostGlow");
  const wingStrikeArc = q("#wingStrikeArc");

  const lCrank = q("#lCrank");
  const rCrank = q("#rCrank");
  const lThigh = q("#lThigh");
  const lThighOutline = q("#lThighOutline");
  const lShin = q("#lShin");
  const lKnee = q("#lKnee");
  const lFoot = q("#lFoot");
  const lHipFluff = q("#lHipFluff");

  const rThigh = q("#rThigh");
  const rShin = q("#rShin");
  const rKnee = q("#rKnee");
  const rFoot = q("#rFoot");

  const pelicanBodyGroup = q("#pelicanBodyGroup");
  const pelicanHeadNeck = q("#pelicanHeadNeck");
  const throatPouch = q("#throatPouch");
  const beakFishTail = q("#beakFishTail");
  const scarfTail1 = q("#scarfTail1");
  const scarfTail2 = q("#scarfTail2");
  const farWingGroup = q("#farWingGroup");
  const nearWingLayer = q("#nearWingLayer");
  const nearWingArticulated = q("#nearWingArticulated");
  const basketFish = q("#basketFish");
  const pennantFlag = q("#pennantFlag");
  const bellRipple = q("#bellRipple");

  const windStreakEls = [
    q("#streak1"),
    q("#streak2"),
    q("#streak3"),
    q("#streak4"),
    q("#streak5")
  ];

  const lighthouseBeam = q("#lighthouseBeam");
  const cloud1 = q("#cloud1");
  const cloud2 = q("#cloud2");
  const cloud3 = q("#cloud3");
  const gulls = [q("#gull1"), q("#gull2"), q("#gull3")];

  const rhythmTrackGuides = q("#rhythmTrackGuides");
  const upperTrackDash = q("#upperTrackDash");
  const lowerTrackDash = q("#lowerTrackDash");

  const judgeRingsLayer = q("#judgeRingsLayer");
  const upperJudgeRing = q("#upperJudgeRing");
  const upperJudgeOuter = q("#upperJudgeOuter");
  const upperJudgeCore = q("#upperJudgeCore");
  const upperJudgeFlash = q("#upperJudgeFlash");

  const lowerJudgeRing = q("#lowerJudgeRing");
  const lowerJudgeOuter = q("#lowerJudgeOuter");
  const lowerJudgeCore = q("#lowerJudgeCore");
  const lowerJudgeFlash = q("#lowerJudgeFlash");

  const dualChordLayer = q("#dualChordLayer");
  const upperWingGuidePath = q("#upperWingGuidePath");
  const lowerWingGuidePath = q("#lowerWingGuidePath");
  let upperWingGuideOpacity = 0;
  let lowerWingGuideOpacity = 0;
  const holdRibbonLayer = q("#holdRibbonLayer");
  const noteGlyphLayer = q("#noteGlyphLayer");
  const fxLayer = q("#fxLayer");
  const judgementLayer = q("#judgementLayer");

  // ---------- 3. Reusable SVG Object Pools ----------
  const glyphPool = [];
  function acquireGlyphNode(index) {
    if (index < glyphPool.length) return glyphPool[index];
    const g = createSvgEl("g", { display: "none" });
    const dualHalo = createSvgEl("circle", {
      cx: 0,
      cy: 0,
      r: 34,
      fill: "none",
      stroke: "#ffe484",
      "stroke-width": 2.6,
      "stroke-dasharray": "7 5",
      opacity: 0.92,
      display: "none"
    });
    const use = createSvgEl("use", { href: "#upperPrismGlyph" });
    g.appendChild(dualHalo);
    g.appendChild(use);
    noteGlyphLayer.appendChild(g);
    const entry = { g, dualHalo, use, visible: false, href: "#upperPrismGlyph", dualVisible: false };
    glyphPool.push(entry);
    return entry;
  }

  const holdPool = [];
  function acquireHoldNode(index) {
    if (index < holdPool.length) return holdPool[index];
    const g = createSvgEl("g", { display: "none" });
    const backing = createSvgEl("rect", {
      rx: 13,
      ry: 13,
      fill: "#181024",
      opacity: 0.64
    });
    const ribbon = createSvgEl("rect", {
      rx: 11,
      ry: 11,
      fill: "url(#upperHoldRibbonGrad)",
      stroke: "#fff2d6",
      "stroke-width": 1.6
    });
    const flowLine = createSvgEl("line", {
      stroke: "#ffffff",
      "stroke-width": 2.4,
      "stroke-dasharray": "10 12",
      "stroke-linecap": "round",
      opacity: 0.85
    });
    const tailUse = createSvgEl("use", { href: "#upperHoldTailGlyph" });
    g.appendChild(backing);
    g.appendChild(ribbon);
    g.appendChild(flowLine);
    g.appendChild(tailUse);
    holdRibbonLayer.appendChild(g);
    const entry = {
      g,
      backing,
      ribbon,
      flowLine,
      tailUse,
      visible: false,
      lane: "upper"
    };
    holdPool.push(entry);
    return entry;
  }

  const dualPool = [];
  function acquireDualNode(index) {
    if (index < dualPool.length) return dualPool[index];
    const g = createSvgEl("g", { display: "none" });
    const glowLine = createSvgEl("line", {
      stroke: "#ffcf66",
      "stroke-width": 7,
      "stroke-linecap": "round",
      opacity: 0.34
    });
    const coreLine = createSvgEl("line", {
      stroke: "url(#dualChordGrad)",
      "stroke-width": 2.6,
      "stroke-linecap": "round",
      opacity: 0.96
    });
    const star = createSvgEl("polygon", {
      points: "0,-9 2.6,-2.6 9,0 2.6,2.6 0,9 -2.6,2.6 -9,0 -2.6,-2.6",
      fill: "#fff9dc",
      stroke: "#ffb84d",
      "stroke-width": 1.2
    });
    g.appendChild(glowLine);
    g.appendChild(coreLine);
    g.appendChild(star);
    dualChordLayer.appendChild(g);
    const entry = { g, glowLine, coreLine, star, visible: false };
    dualPool.push(entry);
    return entry;
  }

  const sameLanePool = [];
  function acquireSameLaneNode(index) {
    if (index < sameLanePool.length) return sameLanePool[index];
    const g = createSvgEl("g", { display: "none", "pointer-events": "none" });
    const glow = createSvgEl("line", { stroke: "#ffbd83", "stroke-width": 5, "stroke-linecap": "round", opacity: 0.28 });
    const core = createSvgEl("line", { stroke: "#fff0d8", "stroke-width": 1.5, "stroke-linecap": "round", opacity: 0.88 });
    g.appendChild(glow);
    g.appendChild(core);
    dualChordLayer.appendChild(g);
    const entry = { g, glow, core, visible: false, lane: "upper" };
    sameLanePool.push(entry);
    return entry;
  }

  // Hit FX Shockwaves, Particles & Floating Judgement Labels
  const activeWaves = [];
  const wavePool = [];
  function spawnWave({ x, y, kind, maxRadius = 86, duration = 0.34, stroke = "#ffbe78" }) {
    let item = wavePool.pop();
    if (!item) {
      const g = createSvgEl("g");
      const oct = createSvgEl("polygon", {
        points: "0,-32 22.6,-22.6 32,0 22.6,22.6 0,32 -22.6,22.6 -32,0 -22.6,-22.6",
        fill: "none",
        "stroke-linejoin": "round"
      });
      const circle = createSvgEl("circle", { cx: 0, cy: 0, r: 32, fill: "none" });
      const chordLine = createSvgEl("line", {
        x1: 0,
        y1: STAGE_LAYOUT.upperY,
        x2: 0,
        y2: STAGE_LAYOUT.lowerY,
        stroke: "#ffe896",
        "stroke-linecap": "round"
      });
      g.appendChild(oct);
      g.appendChild(circle);
      g.appendChild(chordLine);
      fxLayer.appendChild(g);
      item = { g, oct, circle, chordLine };
    }
    item.g.setAttribute("display", "inline");
    item.oct.setAttribute("display", kind === "prism" ? "inline" : "none");
    item.circle.setAttribute("display", kind === "disc" ? "inline" : "none");
    item.chordLine.setAttribute("display", kind === "dual" ? "inline" : "none");

    if (kind === "prism") {
      item.oct.setAttribute("stroke", stroke);
    } else if (kind === "disc") {
      item.circle.setAttribute("stroke", stroke);
    } else if (kind === "dual") {
      item.chordLine.setAttribute("x1", x);
      item.chordLine.setAttribute("x2", x);
      item.chordLine.setAttribute("stroke", stroke);
    }

    activeWaves.push({
      item,
      x,
      y,
      kind,
      maxRadius,
      age: 0,
      duration,
      spinDir: Math.random() > 0.5 ? 1 : -1
    });
  }

  const activeParticles = [];
  const particlePool = [];
  function spawnParticle({ x, y, vx, vy, color, shape = "diamond", size = 6, duration = 0.48, gravity = 260 }) {
    if (activeParticles.length >= 90) return;
    let item = particlePool.pop();
    if (!item) {
      const g = createSvgEl("g");
      const diamond = createSvgEl("polygon", { points: "0,-6 4.5,0 0,6 -4.5,0" });
      const feather = createSvgEl("ellipse", { cx: 0, cy: 0, rx: 7.5, ry: 2.8 });
      g.appendChild(diamond);
      g.appendChild(feather);
      fxLayer.appendChild(g);
      item = { g, diamond, feather };
    }
    item.g.setAttribute("display", "inline");
    if (shape === "feather") {
      item.diamond.setAttribute("display", "none");
      item.feather.setAttribute("display", "inline");
      item.feather.setAttribute("fill", color);
    } else {
      item.feather.setAttribute("display", "none");
      item.diamond.setAttribute("display", "inline");
      item.diamond.setAttribute("fill", color);
    }
    activeParticles.push({
      item,
      x,
      y,
      vx,
      vy,
      size,
      gravity,
      age: 0,
      duration,
      rot: Math.random() * 360,
      vrot: (Math.random() - 0.5) * 420
    });
  }

  const activeLabels = [];
  const labelPool = [];
  function spawnJudgementLabel(lane, judgement, deltaMs) {
    const style = JUDGEMENT_STYLES[judgement] || JUDGEMENT_STYLES.good;
    let item = labelPool.pop();
    if (!item) {
      const g = createSvgEl("g");
      const mainText = createSvgEl("text", {
        x: 0,
        y: 0,
        "text-anchor": "middle",
        "font-family": '"Segoe UI", "PingFang SC", system-ui, sans-serif',
        "font-weight": "900",
        "font-size": "22",
        "letter-spacing": "1.6",
        "paint-order": "stroke",
        "stroke-width": "5",
        "stroke-linejoin": "round"
      });
      const subText = createSvgEl("text", {
        x: 0,
        y: 17,
        "text-anchor": "middle",
        "font-family": '"Segoe UI", "PingFang SC", system-ui, sans-serif',
        "font-weight": "700",
        "font-size": "11.5",
        "letter-spacing": "1.4",
        "paint-order": "stroke",
        "stroke-width": "3.5",
        "stroke-linejoin": "round"
      });
      g.appendChild(mainText);
      g.appendChild(subText);
      judgementLayer.appendChild(g);
      item = { g, mainText, subText };
    }

    item.g.setAttribute("display", "inline");
    item.mainText.textContent = style.label;
    item.mainText.setAttribute("fill", style.fill);
    item.mainText.setAttribute("stroke", style.stroke);

    // Show tiny FAST / LATE hint for non-miss hits outside tight ±18ms center
    let subLabel = "";
    let subFill = "#ffffff";
    if (judgement !== "miss" && Number.isFinite(deltaMs) && Math.abs(deltaMs) >= 18) {
      if (deltaMs < 0) {
        subLabel = "FAST";
        subFill = "#7ef4ff";
      } else {
        subLabel = "LATE";
        subFill = "#ff9d76";
      }
    }
    item.subText.textContent = subLabel;
    item.subText.setAttribute("fill", subFill);
    item.subText.setAttribute("stroke", "#1d1428");
    item.subText.setAttribute("display", subLabel ? "inline" : "none");

    const baseY = lane === "upper" ? STAGE_LAYOUT.upperY - 52 : STAGE_LAYOUT.lowerY - 52;
    activeLabels.push({
      item,
      x: STAGE_LAYOUT.judgeX + 4,
      y: baseY,
      age: 0,
      duration: 0.56
    });
  }

  // ---------- 4. Stage Animation & Interaction State ----------
  let pedalAngle = 0;
  let wheelAngle = 0;
  let animClock = 0;
  let bellTimer = 0;
  let idlePreview = false;

  // Pelican physical action state (Air jump vs Ground sprint)
  let heroJumpY = 0; // negative = up in air
  let heroJumpVel = 0;
  let heroBoostX = 0;
  let heroPitch = 0;
  let wingSlashTimer = 0;
  let sprintTimer = 0;
  let fishBoostTimer = 0;
  let missStumbleTimer = 0;
  let smoothedSpeedMult = 1.0;

  // Ring visual pulses & press states
  const ringState = {
    upper: { pressed: false, flash: 0, scaleBoost: 0, holdSparkClock: 0, holding: false },
    lower: { pressed: false, flash: 0, scaleBoost: 0, holdSparkClock: 0, holding: false }
  };

  function emitBurstParticles(x, y, lane, judgement, isDual) {
    const isUpper = lane === "upper";
    const count = isDual ? 14 : judgement === "perfect" ? 10 : judgement === "great" ? 7 : 5;
    const palette = isDual
      ? ["#fff8c9", "#ffd266", "#ff8d5c", "#5ff7e9"]
      : isUpper
        ? ["#fff6d4", "#ffb86c", "#ff6d4d", "#ffe3c2"]
        : ["#ebfffd", "#6ef7ec", "#1cd6cb", "#a3e8ff"];

    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.42;
      const speed = 115 + Math.random() * 195;
      const isFeather = (isUpper || isDual) && i % 3 === 0;
      spawnParticle({
        x: x + (Math.random() - 0.5) * 8,
        y: y + (Math.random() - 0.5) * 8,
        vx: Math.cos(angle) * speed - 35,
        vy: Math.sin(angle) * speed - (isFeather ? 45 : 20),
        color: isFeather ? "#fff8ee" : palette[i % palette.length],
        shape: isFeather ? "feather" : "diamond",
        size: isFeather ? 1.05 : 0.8 + Math.random() * 0.65,
        duration: isFeather ? 0.62 : 0.42 + Math.random() * 0.16,
        gravity: isFeather ? 120 : 280
      });
    }
  }

  function emitHoldSpark(lane) {
    const x = STAGE_LAYOUT.judgeX;
    const y = lane === "upper" ? STAGE_LAYOUT.upperY : STAGE_LAYOUT.lowerY;
    const colors = lane === "upper" ? ["#fff4cc", "#ff9852", "#ff6148"] : ["#e6fffd", "#55f5e8", "#1cc9cf"];
    for (let i = 0; i < 2; i++) {
      spawnParticle({
        x: x + (Math.random() - 0.5) * 10,
        y: y + (Math.random() - 0.5) * 14,
        vx: -110 - Math.random() * 130,
        vy: (Math.random() - 0.5) * 150,
        color: colors[Math.floor(Math.random() * colors.length)],
        shape: "diamond",
        size: 0.65 + Math.random() * 0.4,
        duration: 0.3,
        gravity: 90
      });
    }
  }

  function triggerBell() {
    bellTimer = 1.0;
    fishBoostTimer = Math.max(fishBoostTimer, 0.72);
  }

  function triggerPressFeedback(lane, pressed = true) {
    const rs = ringState[lane];
    if (!rs) return;
    rs.pressed = Boolean(pressed);
    if (pressed) {
      rs.scaleBoost = Math.max(rs.scaleBoost, 0.14);
      rs.flash = Math.max(rs.flash, 0.45);
    }
  }

  function triggerHit(lane, judgement = "perfect", options = {}) {
    const normalizedOptions =
      typeof options === "boolean" ? { isDual: options } : options || {};
    const { isDual = false, deltaMs = 0, isHoldTail = false } = normalizedOptions;

    const rs = ringState[lane];
    const judgeY = lane === "upper" ? STAGE_LAYOUT.upperY : STAGE_LAYOUT.lowerY;

    spawnJudgementLabel(lane, judgement, isHoldTail ? 0 : deltaMs);

    if (judgement === "miss") {
      missStumbleTimer = 0.28;
      if (rs) {
        rs.flash = 0.25;
      }
      return;
    }

    if (rs) {
      rs.flash = 1.0;
      rs.scaleBoost = judgement === "perfect" ? 0.34 : 0.24;
    }

    // Visual shockwaves & particles
    if (lane === "upper") {
      spawnWave({
        x: STAGE_LAYOUT.judgeX,
        y: judgeY,
        kind: "prism",
        maxRadius: judgement === "perfect" ? 92 : 76,
        duration: 0.34,
        stroke: isDual ? "#ffe58a" : "#ff9b5e"
      });
    } else {
      spawnWave({
        x: STAGE_LAYOUT.judgeX,
        y: judgeY,
        kind: "disc",
        maxRadius: judgement === "perfect" ? 92 : 76,
        duration: 0.34,
        stroke: isDual ? "#ffe58a" : "#3ff2e4"
      });
    }

    if (isDual) {
      spawnWave({
        x: STAGE_LAYOUT.judgeX,
        y: (STAGE_LAYOUT.upperY + STAGE_LAYOUT.lowerY) / 2,
        kind: "dual",
        duration: 0.36,
        stroke: "#ffe68c"
      });
      triggerBell();
    }

    emitBurstParticles(STAGE_LAYOUT.judgeX, judgeY, lane, judgement, isDual);

    // Hero Pelican Choreography (Coupled deeply to lane)
    if (lane === "upper") {
      // Smooth elastic leap toward upper air lane + expressive wing sweep
      const targetPeakY = -168;
      if (heroJumpY > targetPeakY + 25) {
        heroJumpVel = Math.min(heroJumpVel, -680);
      } else {
        heroJumpVel = -300;
      }
      wingSlashTimer = 0.34;
      heroBoostX = Math.max(heroBoostX, 18);
      if (isDual) {
        sprintTimer = Math.max(sprintTimer, 0.32);
      }
    } else {
      // Low aerodynamic ground sprint + jumping basket fish + tire glow burst
      if (heroJumpY < -10) {
        // Swift downward swoop back to promenade road
        heroJumpVel = Math.max(heroJumpVel, 540);
      }
      sprintTimer = Math.max(sprintTimer, 0.42);
      fishBoostTimer = Math.max(fishBoostTimer, 0.48);
      heroBoostX = Math.max(heroBoostX, 28);
    }
  }

  function setIdlePreview(enabled) {
    idlePreview = Boolean(enabled);
    if (rhythmTrackGuides) {
      rhythmTrackGuides.setAttribute("opacity", idlePreview ? "0.28" : "1");
    }
    if (judgeRingsLayer) {
      judgeRingsLayer.setAttribute("opacity", idlePreview ? "0.35" : "1");
    }
  }

  function getLayoutMetrics() {
    return { ...STAGE_LAYOUT };
  }

  function resetEffects() {
    upperWingGuideOpacity = 0;
    lowerWingGuideOpacity = 0;
    upperWingGuidePath.setAttribute("opacity", "0");
    lowerWingGuidePath.setAttribute("opacity", "0");
    heroJumpY = 0;
    heroJumpVel = 0;
    heroBoostX = 0;
    heroPitch = 0;
    wingSlashTimer = 0;
    sprintTimer = 0;
    fishBoostTimer = 0;
    missStumbleTimer = 0;
    bellTimer = 0;
    smoothedSpeedMult = 1.0;

    for (const lane of ["upper", "lower"]) {
      ringState[lane].pressed = false;
      ringState[lane].flash = 0;
      ringState[lane].scaleBoost = 0;
      ringState[lane].holding = false;
      ringState[lane].holdSparkClock = 0;
    }

    while (activeWaves.length > 0) {
      const w = activeWaves.pop();
      w.item.g.setAttribute("display", "none");
      wavePool.push(w.item);
    }
    while (activeParticles.length > 0) {
      const p = activeParticles.pop();
      p.item.g.setAttribute("display", "none");
      particlePool.push(p.item);
    }
    while (activeLabels.length > 0) {
      const l = activeLabels.pop();
      l.item.g.setAttribute("display", "none");
      labelPool.push(l.item);
    }

    for (const entry of glyphPool) {
      if (entry.visible) {
        entry.g.setAttribute("display", "none");
        entry.visible = false;
      }
    }
    for (const entry of holdPool) {
      if (entry.visible) {
        entry.g.setAttribute("display", "none");
        entry.visible = false;
      }
    }
    for (const entry of dualPool) {
      if (entry.visible) {
        entry.g.setAttribute("display", "none");
        entry.visible = false;
      }
    }
    for (const entry of sameLanePool) {
      if (entry.visible) {
        entry.g.setAttribute("display", "none");
        entry.visible = false;
      }
    }
  }

  // ---------- 5. Pooled Note, Hold Ribbon & Dual Chord Renderer ----------
  function renderNotes(notesRenderState = [], currentTimeMs = 0, approachMs = 1500) {
    const safeApproach = Math.max(300, Number(approachMs) || 1500);
    const { judgeX, spawnX, upperY, lowerY, holdRibbonHeight } = STAGE_LAYOUT;
    const travelDist = spawnX - judgeX;
    const halfH = holdRibbonHeight / 2;

    const timeToX = (ms) => judgeX + ((ms - currentTimeMs) / safeApproach) * travelDist;

    let glyphIdx = 0;
    let holdIdx = 0;
    let dualIdx = 0;
    let sameLaneIdx = 0;
    let hasUpperWing = false;
    let hasLowerWing = false;

    const mergeSpan = travelDist * 0.36;
    const mergeStartX = judgeX + mergeSpan;
    const computeWingY = (lane, x) => {
      const yBase = lane === "upper" ? upperY : lowerY;
      const offset = (lane === "upper" ? -1 : 1) * STAGE_LAYOUT.wingOffsetY;
      if (x >= mergeStartX) return yBase + offset;
      if (x < judgeX) return yBase;
      const t = clamp((x - judgeX) / mergeSpan, 0, 1);
      const ease = t * t * (3 - 2 * t);
      return yBase + offset * ease;
    };

    let upperHoldingNow = false;
    let lowerHoldingNow = false;

    const dualCandidatesUpper = [];
    const dualCandidatesLower = [];
    const sameLaneCandidates = { upper: [], lower: [] };

    for (let i = 0; i < notesRenderState.length; i++) {
      const note = notesRenderState[i];
      if (!note) continue;
      if (note.state === "hit" || note.state === "missed" || note.state === "skipped") {
        continue;
      }

      const isUpper = note.lane === "upper";
      const laneY = isUpper ? upperY : lowerY;
      const headX = timeToX(note.timeMs);
      const noteY = note.slot === 1 ? computeWingY(note.lane, headX) : laneY;
      const noteVisible = headX <= spawnX + 90 && headX >= judgeX - 180;
      if (note.slot === 1 && noteVisible) {
        if (isUpper) hasUpperWing = true;
        else hasLowerWing = true;
      }
      if ((noteVisible || note.state === "holding") && note.hasSameLanePartner && (note.state === "pending" || note.state === "holding")) {
        sameLaneCandidates[note.lane].push({
          note,
          x: note.state === "holding" && note.type === "hold" ? judgeX : headX,
          y: note.slot === 1 ? noteY : laneY
        });
      }

      if (note.type === "hold") {
        const endMs = note.timeMs + (note.durationMs || 0);
        const tailX = timeToX(endMs);
        const isHolding = note.state === "holding";

        // Visibility culling
        if (headX > spawnX + 90 || tailX < judgeX - 180) continue;

        if (isHolding) {
          if (isUpper) upperHoldingNow = true;
          else lowerHoldingNow = true;
        }

        // Clamp ribbon left edge to judgeX while actively holding
        const ribbonStartX = isHolding ? judgeX : headX;
        const ribbonEndX = Math.max(ribbonStartX, tailX);
        const ribbonWidth = Math.max(4, ribbonEndX - ribbonStartX);

        const hNode = acquireHoldNode(holdIdx++);
        if (!hNode.visible) {
          hNode.g.setAttribute("display", "inline");
          hNode.visible = true;
        }
        if (hNode.lane !== note.lane) {
          hNode.lane = note.lane;
          hNode.ribbon.setAttribute(
            "fill",
            isUpper ? "url(#upperHoldRibbonGrad)" : "url(#lowerHoldRibbonGrad)"
          );
          hNode.ribbon.setAttribute("stroke", isUpper ? "#fff2d6" : "#d8fffb");
          hNode.backing.setAttribute("fill", isUpper ? "#231026" : "#09192b");
          hNode.tailUse.setAttribute(
            "href",
            isUpper ? "#upperHoldTailGlyph" : "#lowerHoldTailGlyph"
          );
        }

        hNode.backing.setAttribute("x", (ribbonStartX - 2).toFixed(1));
        hNode.backing.setAttribute("y", (laneY - halfH - 3).toFixed(1));
        hNode.backing.setAttribute("width", (ribbonWidth + 4).toFixed(1));
        hNode.backing.setAttribute("height", (holdRibbonHeight + 6).toFixed(1));

        hNode.ribbon.setAttribute("x", ribbonStartX.toFixed(1));
        hNode.ribbon.setAttribute("y", (laneY - halfH).toFixed(1));
        hNode.ribbon.setAttribute("width", ribbonWidth.toFixed(1));
        hNode.ribbon.setAttribute("height", holdRibbonHeight.toFixed(1));
        hNode.ribbon.setAttribute("opacity", isHolding ? "1" : "0.9");

        hNode.flowLine.setAttribute("x1", (ribbonStartX + 4).toFixed(1));
        hNode.flowLine.setAttribute("y1", laneY);
        hNode.flowLine.setAttribute("x2", Math.max(ribbonStartX + 4, ribbonEndX - 4).toFixed(1));
        hNode.flowLine.setAttribute("y2", laneY);
        hNode.flowLine.setAttribute(
          "stroke-dashoffset",
          ((animClock * (isHolding ? 150 : 75)) % 22).toFixed(1)
        );

        hNode.tailUse.setAttribute(
          "transform",
          `translate(${ribbonEndX.toFixed(1)}, ${laneY})`
        );

        // Render head glyph (locked at judgeX with glowing pulse when holding)
        const gNode = acquireGlyphNode(glyphIdx++);
        if (!gNode.visible) {
          gNode.g.setAttribute("display", "inline");
          gNode.visible = true;
        }
        const targetHref = note.slot === 1
          ? (isUpper ? "#upperWingTapGlyph" : "#lowerWingTapGlyph")
          : (isUpper ? "#upperPrismGlyph" : "#lowerDiscGlyph");
        if (gNode.href !== targetHref) {
          gNode.use.setAttribute("href", targetHref);
          gNode.href = targetHref;
        }
        const showDual = Boolean(note.isDual) && note.slot === 0 && !isHolding;
        if (gNode.dualVisible !== showDual) {
          gNode.dualHalo.setAttribute("display", showDual ? "inline" : "none");
          gNode.dualVisible = showDual;
        }
        const drawX = isHolding ? judgeX : headX;
        const holdScale = isHolding ? 1.08 + Math.sin(animClock * 26) * 0.06 : 1.0;
        const spinDeg = isUpper ? Math.sin(animClock * 4 + i) * 6 : (animClock * 48) % 360;
        gNode.g.setAttribute(
          "transform",
          `translate(${drawX.toFixed(1)}, ${laneY}) scale(${holdScale.toFixed(3)})`
        );
        gNode.use.setAttribute("transform", `rotate(${spinDeg.toFixed(1)})`);

        if (showDual) {
          if (isUpper) dualCandidatesUpper.push({ x: headX, timeMs: note.timeMs });
          else dualCandidatesLower.push({ x: headX, timeMs: note.timeMs });
        }
      } else {
        // Tap note
        if (headX > spawnX + 90 || headX < judgeX - 180) continue;

        const gNode = acquireGlyphNode(glyphIdx++);
        if (!gNode.visible) {
          gNode.g.setAttribute("display", "inline");
          gNode.visible = true;
        }
        const targetHref = note.slot === 1
          ? (isUpper ? "#upperWingTapGlyph" : "#lowerWingTapGlyph")
          : (isUpper ? "#upperPrismGlyph" : "#lowerDiscGlyph");
        if (gNode.href !== targetHref) {
          gNode.use.setAttribute("href", targetHref);
          gNode.href = targetHref;
        }
        const showDual = Boolean(note.isDual) && note.slot === 0;
        if (gNode.dualVisible !== showDual) {
          gNode.dualHalo.setAttribute("display", showDual ? "inline" : "none");
          gNode.dualVisible = showDual;
        }

        let rotation;
        if (note.slot === 1) {
          const mergeT = clamp((headX - judgeX) / mergeSpan, 0, 1);
          const slope = STAGE_LAYOUT.wingOffsetY * 6 * mergeT * (1 - mergeT) / mergeSpan;
          rotation = (isUpper ? 1 : -1) * Math.min(14, Math.atan(slope) * 180 / Math.PI);
        } else {
          rotation = isUpper
            ? Math.sin(animClock * 3.5 + note.timeMs * 0.01) * 7
            : ((animClock * 54 + note.timeMs * 0.05) % 360);
        }
        gNode.g.setAttribute("transform", `translate(${headX.toFixed(1)}, ${noteY.toFixed(1)})`);
        gNode.use.setAttribute("transform", `rotate(${rotation.toFixed(1)})`);

        if (showDual) {
          if (isUpper) dualCandidatesUpper.push({ x: headX, timeMs: note.timeMs });
          else dualCandidatesLower.push({ x: headX, timeMs: note.timeMs });
        }
      }
    }

    // Update holding indicators for continuous sparks & hero posture
    ringState.upper.holding = upperHoldingNow;
    ringState.lower.holding = lowerHoldingNow;

    const guideStep = 0.08;
    upperWingGuideOpacity = lerp(upperWingGuideOpacity, hasUpperWing ? 0.58 : 0, guideStep);
    lowerWingGuideOpacity = lerp(lowerWingGuideOpacity, hasLowerWing ? 0.58 : 0, guideStep);
    upperWingGuidePath.setAttribute("opacity", upperWingGuideOpacity.toFixed(3));
    lowerWingGuidePath.setAttribute("opacity", lowerWingGuideOpacity.toFixed(3));

    for (const lane of ["upper", "lower"]) {
      const entries = sameLaneCandidates[lane];
      const usedWings = new Set();
      for (let a = 0; a < entries.length; a++) {
        const first = entries[a];
        if (first.note.slot !== 0) continue;
        const mate = entries.find((item) => item.note.slot === 1 && !usedWings.has(item) &&
          Math.abs(item.note.timeMs - first.note.timeMs) <= DUAL_SYNC_WINDOW_MS);
        if (!mate) continue;
        usedWings.add(mate);
        const connector = acquireSameLaneNode(sameLaneIdx++);
        if (!connector.visible) {
          connector.g.setAttribute("display", "inline");
          connector.visible = true;
        }
        const color = lane === "upper" ? ["#ffbd83", "#fff0d8"] : ["#79eee5", "#efffff"];
        connector.glow.setAttribute("stroke", color[0]);
        connector.core.setAttribute("stroke", color[1]);
        connector.glow.setAttribute("x1", first.x.toFixed(1));
        connector.glow.setAttribute("y1", first.y.toFixed(1));
        connector.glow.setAttribute("x2", mate.x.toFixed(1));
        connector.glow.setAttribute("y2", mate.y.toFixed(1));
        connector.core.setAttribute("x1", first.x.toFixed(1));
        connector.core.setAttribute("y1", first.y.toFixed(1));
        connector.core.setAttribute("x2", mate.x.toFixed(1));
        connector.core.setAttribute("y2", mate.y.toFixed(1));
      }
    }

    // Render Dual Chord Golden Star-Strings between paired visible notes
    const usedLower = new Set();
    for (let u = 0; u < dualCandidatesUpper.length; u++) {
      const up = dualCandidatesUpper[u];
      for (let l = 0; l < dualCandidatesLower.length; l++) {
        if (usedLower.has(l)) continue;
        const lo = dualCandidatesLower[l];
        if (Math.abs(up.timeMs - lo.timeMs) <= DUAL_SYNC_WINDOW_MS) {
          usedLower.add(l);
          const dNode = acquireDualNode(dualIdx++);
          if (!dNode.visible) {
            dNode.g.setAttribute("display", "inline");
            dNode.visible = true;
          }
          const midX = (up.x + lo.x) * 0.5;
          const midY = (upperY + lowerY) * 0.5;
          dNode.glowLine.setAttribute("x1", up.x.toFixed(1));
          dNode.glowLine.setAttribute("y1", upperY + 26);
          dNode.glowLine.setAttribute("x2", lo.x.toFixed(1));
          dNode.glowLine.setAttribute("y2", lowerY - 26);

          dNode.coreLine.setAttribute("x1", up.x.toFixed(1));
          dNode.coreLine.setAttribute("y1", upperY + 26);
          dNode.coreLine.setAttribute("x2", lo.x.toFixed(1));
          dNode.coreLine.setAttribute("y2", lowerY - 26);

          const starPulse = 0.85 + Math.sin(animClock * 11) * 0.2;
          dNode.star.setAttribute(
            "transform",
            `translate(${midX.toFixed(1)}, ${midY.toFixed(1)}) scale(${starPulse.toFixed(2)})`
          );
          break;
        }
      }
    }

    // Hide unused pooled nodes
    for (let i = glyphIdx; i < glyphPool.length; i++) {
      if (glyphPool[i].visible) {
        glyphPool[i].g.setAttribute("display", "none");
        glyphPool[i].visible = false;
      }
    }
    for (let i = holdIdx; i < holdPool.length; i++) {
      if (holdPool[i].visible) {
        holdPool[i].g.setAttribute("display", "none");
        holdPool[i].visible = false;
      }
    }
    for (let i = dualIdx; i < dualPool.length; i++) {
      if (dualPool[i].visible) {
        dualPool[i].g.setAttribute("display", "none");
        dualPool[i].visible = false;
      }
    }
    for (let i = sameLaneIdx; i < sameLanePool.length; i++) {
      if (sameLanePool[i].visible) {
        sameLanePool[i].g.setAttribute("display", "none");
        sameLanePool[i].visible = false;
      }
    }
  }

  // ---------- 6. Main Per-Frame Stage Update ----------
  function update(rawDt, state = {}) {
    const dt = clamp(Number.isFinite(rawDt) ? rawDt : 0.016, 0.001, 0.05);
    const {
      combo = 0,
      isPlaying = false,
      playbackRate = 1.0,
      holdingUpper = ringState.upper.holding,
      holdingLower = ringState.lower.holding
    } = state;

    // Smooth combo breeze momentum (visual atmosphere only; never alters scoring)
    let comboWindTier = 0;
    if (combo >= 100) comboWindTier = 3;
    else if (combo >= 50) comboWindTier = 2;
    else if (combo >= 25) comboWindTier = 1;

    const targetSpeed =
      (idlePreview ? 0.82 : isPlaying ? 1.0 : 0.86) *
      clamp(playbackRate, 0.5, 1.6) *
      (1 + comboWindTier * 0.13 + (sprintTimer > 0 ? 0.35 : 0) + (holdingLower ? 0.18 : 0));

    smoothedSpeedMult = lerp(smoothedSpeedMult, targetSpeed, clamp(dt * 5.5, 0, 1));
    const effectiveSpeed = smoothedSpeedMult;

    animClock += dt * effectiveSpeed;
    pedalAngle += dt * 4.9 * effectiveSpeed;
    wheelAngle += dt * 335 * effectiveSpeed;

    // 1. Hero Air-Jump & Ground-Sprint Physics
    if (holdingUpper) {
      // Hover smoothly near upper lane while holding an air ribbon
      const hoverTarget = -152 + Math.sin(animClock * 10) * 6;
      heroJumpY = lerp(heroJumpY, hoverTarget, clamp(dt * 12, 0, 1));
      heroJumpVel = 0;
    } else {
      // Elastic ballistic arc back to coastal promenade
      const gravity = 2450;
      heroJumpVel += gravity * dt;
      heroJumpY += heroJumpVel * dt;
      if (heroJumpY > 0) {
        heroJumpY = 0;
        heroJumpVel = 0;
      }
      if (heroJumpY < -192) {
        heroJumpY = -192;
        if (heroJumpVel < 0) heroJumpVel *= 0.25;
      }
    }

    sprintTimer = Math.max(0, sprintTimer - dt);
    wingSlashTimer = Math.max(0, wingSlashTimer - dt);
    fishBoostTimer = Math.max(0, fishBoostTimer - dt);
    missStumbleTimer = Math.max(0, missStumbleTimer - dt);
    heroBoostX = lerp(heroBoostX, holdingLower ? 16 : 0, clamp(dt * 7.5, 0, 1));

    const airRatio = clamp(-heroJumpY / 168, 0, 1);
    const targetPitch =
      airRatio * -11.5 +
      (sprintTimer > 0 || holdingLower ? 3.8 : 0) +
      (missStumbleTimer > 0 ? Math.sin(missStumbleTimer * 44) * 3.5 : 0);
    heroPitch = lerp(heroPitch, targetPitch, clamp(dt * 14, 0, 1));

    // 2. Wheels & Drive Chain
    rearWheelSpin.setAttribute("transform", `rotate(${(wheelAngle % 360).toFixed(1)})`);
    frontWheelSpin.setAttribute("transform", `rotate(${(wheelAngle % 360).toFixed(1)})`);
    chainAnimated.setAttribute("stroke-dashoffset", ((-animClock * 44) % 18).toFixed(2));

    // Tire boost halo on lower-lane ground sprints
    const tireGlowOpacity = clamp(
      (sprintTimer > 0 ? sprintTimer * 1.9 : 0) + (holdingLower ? 0.55 : 0),
      0,
      0.85
    );
    tireBoostGlow.setAttribute("opacity", tireGlowOpacity.toFixed(2));

    // 3. Chassis Suspension & Rig Placement
    const bounceY = Math.sin(pedalAngle * 2) * (3.2 * (1 - airRatio * 0.6));
    const chassisPitch = Math.cos(pedalAngle * 2) * 0.65;
    bikeChassis.setAttribute(
      "transform",
      `translate(0, ${bounceY.toFixed(2)}) rotate(${chassisPitch.toFixed(2)})`
    );

    const roadDriftX = Math.sin(animClock * 1.1) * 6;
    const rigX = STAGE_LAYOUT.heroBaseX + roadDriftX + heroBoostX;
    const rigY = STAGE_LAYOUT.heroBaseY + heroJumpY;
    rigEl.setAttribute(
      "transform",
      `translate(${rigX.toFixed(2)}, ${rigY.toFixed(2)}) rotate(${heroPitch.toFixed(2)}) scale(${STAGE_LAYOUT.heroScale})`
    );

    // Shadow responds naturally to jump height
    const baseShadowRx = 195 * STAGE_LAYOUT.heroScale;
    const baseShadowRy = 15 * STAGE_LAYOUT.heroScale;
    const shadowScale = 1 - airRatio * 0.42;
    bikeShadow.setAttribute("cx", rigX.toFixed(2));
    bikeShadow.setAttribute("rx", ((baseShadowRx - bounceY * 1.6) * shadowScale).toFixed(1));
    bikeShadow.setAttribute("ry", (baseShadowRy * shadowScale).toFixed(1));
    bikeShadow.setAttribute("opacity", (0.55 * (1 - airRatio * 0.52)).toFixed(2));

    // 4. 2-Bone IK Pedaling Legs (Near Left & Far Right)
    const hipNearX = -62;
    const hipNearY = -115 + bounceY;
    const hipFarX = -66;
    const hipFarY = -114 + bounceY;

    const lPx = BB_X + CRANK_R * Math.cos(pedalAngle);
    const lPy = BB_Y + CRANK_R * Math.sin(pedalAngle);
    const lJoint = solveLegIK(hipNearX, hipNearY, lPx, lPy, THIGH_L, SHIN_L);

    lCrank.setAttribute("x2", lPx.toFixed(2));
    lCrank.setAttribute("y2", lPy.toFixed(2));
    lHipFluff.setAttribute("cy", hipNearY.toFixed(2));

    lThigh.setAttribute("x1", hipNearX);
    lThigh.setAttribute("y1", hipNearY.toFixed(2));
    lThigh.setAttribute("x2", lJoint.kx.toFixed(2));
    lThigh.setAttribute("y2", lJoint.ky.toFixed(2));

    lThighOutline.setAttribute("x1", hipNearX);
    lThighOutline.setAttribute("y1", hipNearY.toFixed(2));
    lThighOutline.setAttribute("x2", lJoint.kx.toFixed(2));
    lThighOutline.setAttribute("y2", lJoint.ky.toFixed(2));

    lShin.setAttribute("x1", lJoint.kx.toFixed(2));
    lShin.setAttribute("y1", lJoint.ky.toFixed(2));
    lShin.setAttribute("x2", lPx.toFixed(2));
    lShin.setAttribute("y2", lPy.toFixed(2));

    lKnee.setAttribute("cx", lJoint.kx.toFixed(2));
    lKnee.setAttribute("cy", lJoint.ky.toFixed(2));

    const lFootTilt = Math.sin(pedalAngle) * 10;
    lFoot.setAttribute(
      "transform",
      `translate(${lPx.toFixed(2)}, ${lPy.toFixed(2)}) rotate(${lFootTilt.toFixed(2)})`
    );

    const rAngle = pedalAngle + Math.PI;
    const rPx = BB_X + CRANK_R * Math.cos(rAngle);
    const rPy = BB_Y + CRANK_R * Math.sin(rAngle);
    const rJoint = solveLegIK(hipFarX, hipFarY, rPx, rPy, THIGH_L, SHIN_L);

    rCrank.setAttribute("x2", rPx.toFixed(2));
    rCrank.setAttribute("y2", rPy.toFixed(2));

    rThigh.setAttribute("x1", hipFarX);
    rThigh.setAttribute("y1", hipFarY.toFixed(2));
    rThigh.setAttribute("x2", rJoint.kx.toFixed(2));
    rThigh.setAttribute("y2", rJoint.ky.toFixed(2));

    rShin.setAttribute("x1", rJoint.kx.toFixed(2));
    rShin.setAttribute("y1", rJoint.ky.toFixed(2));
    rShin.setAttribute("x2", rPx.toFixed(2));
    rShin.setAttribute("y2", rPy.toFixed(2));

    rKnee.setAttribute("cx", rJoint.kx.toFixed(2));
    rKnee.setAttribute("cy", rJoint.ky.toFixed(2));

    const rFootTilt = Math.sin(rAngle) * 10;
    rFoot.setAttribute(
      "transform",
      `translate(${rPx.toFixed(2)}, ${rPy.toFixed(2)}) rotate(${rFootTilt.toFixed(2)})`
    );

    // 5. Pelican Secondary Motion + Strike Choreography
    const sprintLean = sprintTimer > 0 || holdingLower ? 7.5 : 0;
    const airLean = airRatio * -4.5;
    const bodyTilt = Math.sin(pedalAngle * 2 - 0.4) * 2.4 + sprintLean + airLean;
    pelicanBodyGroup.setAttribute(
      "transform",
      `translate(-62, -142) rotate(${bodyTilt.toFixed(2)})`
    );

    const headNod = Math.sin(pedalAngle * 2 - 1.1) * 3.8 - airRatio * 5 + (sprintTimer > 0 ? 3.5 : 0);
    pelicanHeadNeck.setAttribute(
      "transform",
      `translate(52, -40) rotate(${headNod.toFixed(2)})`
    );

    const pouchJiggle = Math.sin(pedalAngle * 2 - 1.6) * 0.085 + airRatio * 0.06;
    const pouchScaleY = 1 + pouchJiggle;
    const pouchScaleX = 1 - pouchJiggle * 0.35;
    throatPouch.setAttribute(
      "transform",
      `scale(${pouchScaleX.toFixed(3)}, ${pouchScaleY.toFixed(3)})`
    );

    const tailWiggle = Math.sin(animClock * 14) * 12;
    beakFishTail.setAttribute(
      "transform",
      `translate(132, -2) rotate(${tailWiggle.toFixed(1)})`
    );

    const scarfLift = -airRatio * 14 - comboWindTier * 3;
    const scarfWave1 = Math.sin(animClock * 9.5) * (5 + comboWindTier * 1.4) + scarfLift;
    const scarfWave2 = Math.cos(animClock * 11.5) * (6 + comboWindTier * 1.6) + scarfLift * 0.8;
    scarfTail1.setAttribute("transform", `rotate(${scarfWave1.toFixed(2)})`);
    scarfTail2.setAttribute("transform", `rotate(${scarfWave2.toFixed(2)})`);
    pennantFlag.setAttribute(
      "transform",
      `translate(-188, -184) rotate(${(Math.sin(animClock * 12.5) * (5 + comboWindTier * 1.8) + scarfLift * 0.4).toFixed(2)}) translate(188, 184)`
    );

    // Expressive Near & Far Wing Articulation (Sweeps open during upper hits/holds)
    nearWingLayer.setAttribute("transform", `translate(0, ${(bounceY * 0.85).toFixed(2)})`);
    const wingOpen = clamp(
      (wingSlashTimer / 0.34) * 1.0 + (holdingUpper ? 0.65 + Math.sin(animClock * 18) * 0.12 : 0),
      0,
      1.15
    );
    if (wingOpen > 0.01) {
      const wingRot = -wingOpen * 52;
      const wingScale = 1 + wingOpen * 0.16;
      nearWingArticulated.setAttribute(
        "transform",
        `translate(-38, -164) rotate(${wingRot.toFixed(1)}) scale(${wingScale.toFixed(2)}) translate(38, 164)`
      );
    } else {
      nearWingArticulated.removeAttribute("transform");
    }

    if (wingSlashTimer > 0) {
      const slashProgress = 1 - wingSlashTimer / 0.34;
      wingStrikeArc.setAttribute("opacity", ((1 - slashProgress) * 0.92).toFixed(2));
      wingStrikeArc.setAttribute(
        "transform",
        `translate(${(slashProgress * 18).toFixed(1)}, ${(-slashProgress * 12).toFixed(1)})`
      );
    } else {
      wingStrikeArc.setAttribute("opacity", "0");
    }

    const farWingFlap = Math.sin(pedalAngle * 2) * 5 - wingOpen * 38;
    farWingGroup.setAttribute(
      "transform",
      `translate(-18, ${(-148 + bounceY).toFixed(2)}) rotate(${farWingFlap.toFixed(2)})`
    );

    // 6. Bell Ripple & Jumping Silver Fish in Front Basket
    let fishJumpY = Math.abs(Math.sin(pedalAngle)) * -6;
    let fishRot = Math.cos(pedalAngle * 2) * 8;

    if (fishBoostTimer > 0) {
      const fPhase = clamp(fishBoostTimer / 0.48, 0, 1);
      fishJumpY -= Math.sin(fPhase * Math.PI) * 24;
      fishRot += Math.sin(fPhase * Math.PI * 4) * 18;
    }

    if (bellTimer > 0) {
      bellTimer = Math.max(0, bellTimer - dt * 1.9);
      const ringPhase = (1 - bellTimer) * Math.PI * 3;
      fishJumpY -= Math.sin((1 - bellTimer) * Math.PI) * 20;
      fishRot += Math.sin(ringPhase * 2) * 18;
      bellRipple.setAttribute("r", (6 + (1 - bellTimer) * 28).toFixed(1));
      bellRipple.setAttribute("opacity", bellTimer.toFixed(2));
    } else {
      bellRipple.setAttribute("opacity", "0");
    }

    basketFish.setAttribute(
      "transform",
      `translate(4, ${(-26 + fishJumpY).toFixed(2)}) rotate(${fishRot.toFixed(1)})`
    );

    // 7. Judge Receptor Ring Breathing, Rotation & Hold Sparks
    const updateRing = (lane, outerEl, coreEl, flashEl, baseScaleY) => {
      const rs = ringState[lane];
      rs.flash = Math.max(0, rs.flash - dt * 4.4);
      rs.scaleBoost = lerp(rs.scaleBoost, rs.pressed || rs.holding ? 0.08 : 0, clamp(dt * 16, 0, 1));

      const ringScale = 1 + rs.scaleBoost + (rs.holding ? Math.sin(animClock * 24) * 0.04 : 0);
      const rotDir = lane === "upper" ? 1 : -1;
      const rotSpeed = rs.holding ? 68 : 20 + comboWindTier * 6;
      const outerRot = (animClock * rotSpeed * rotDir) % 360;

      outerEl.setAttribute(
        "transform",
        `scale(${ringScale.toFixed(3)}) rotate(${outerRot.toFixed(1)})`
      );
      coreEl.setAttribute(
        "transform",
        `scale(${(1 + rs.scaleBoost * 0.7).toFixed(3)}) rotate(${(-outerRot * 0.6).toFixed(1)})`
      );
      flashEl.setAttribute(
        "opacity",
        clamp(rs.flash * 0.75 + (rs.pressed ? 0.22 : 0) + (rs.holding ? 0.34 : 0), 0, 0.9).toFixed(2)
      );

      if (rs.holding) {
        rs.holdSparkClock += dt;
        if (rs.holdSparkClock >= 0.055) {
          rs.holdSparkClock = 0;
          emitHoldSpark(lane);
        }
      } else {
        rs.holdSparkClock = 0;
      }
      return baseScaleY;
    };

    updateRing("upper", upperJudgeOuter, upperJudgeCore, upperJudgeFlash, STAGE_LAYOUT.upperY);
    updateRing("lower", lowerJudgeOuter, lowerJudgeCore, lowerJudgeFlash, STAGE_LAYOUT.lowerY);

    // Subtle track guide stream flow
    const dashOffset = (animClock * 95) % 32;
    upperTrackDash.setAttribute("stroke-dashoffset", dashOffset.toFixed(1));
    lowerTrackDash.setAttribute("stroke-dashoffset", dashOffset.toFixed(1));

    // 8. Parallax Coastal Environment
    const groundSpeed = 240 * effectiveSpeed;

    for (let i = 0; i < pillars.length; i++) {
      const p = pillars[i];
      p.x -= groundSpeed * dt;
      if (p.x < -60) p.x += pillars.length * pillarSpacing;
      p.el.setAttribute("transform", `translate(${p.x.toFixed(1)}, 0)`);
    }

    for (let i = 0; i < roadDashes.length; i++) {
      const d = roadDashes[i];
      d.x -= groundSpeed * 1.15 * dt;
      if (d.x < -100) d.x += roadDashes.length * 140;
      d.el.setAttribute("x", d.x.toFixed(1));
    }

    for (let i = 0; i < midProps.length; i++) {
      const m = midProps[i];
      m.x -= groundSpeed * 0.45 * dt;
      if (m.x < -160) m.x += 1480;
      m.el.setAttribute("transform", `translate(${m.x.toFixed(1)}, 482)`);
    }

    for (let i = 0; i < waveCrests.length; i++) {
      const w = waveCrests[i];
      w.x -= w.speed * effectiveSpeed * dt;
      if (w.x < -110) w.x = 1240;
      const wy = w.y + Math.sin(animClock * 2 + i) * 1.6;
      w.el.setAttribute("transform", `translate(${w.x.toFixed(1)}, ${wy.toFixed(1)})`);
    }

    for (let i = 0; i < boats.length; i++) {
      const b = boats[i];
      b.x -= b.speed * effectiveSpeed * dt;
      if (b.x < -60) b.x = 1260;
      const bob = Math.sin(animClock * 2.2 + i) * 2.2;
      const rock = Math.cos(animClock * 1.8 + i) * 2.5;
      b.el.setAttribute(
        "transform",
        `translate(${b.x.toFixed(1)}, ${(b.y + bob).toFixed(1)}) rotate(${rock.toFixed(1)})`
      );
    }

    // Lighthouse sweep & gentle cloud/gull drift
    if (lighthouseBeam) {
      const sweep = Math.sin(animClock * 0.55) * 12;
      lighthouseBeam.setAttribute("transform", `rotate(${sweep.toFixed(2)} 6 6)`);
    }
    if (cloud1 && cloud2 && cloud3) {
      cloud1.setAttribute("transform", `translate(${(150 + Math.sin(animClock * 0.14) * 22).toFixed(1)}, 145)`);
      cloud2.setAttribute("transform", `translate(${(650 + Math.cos(animClock * 0.12) * 26).toFixed(1)}, 110) scale(1.25)`);
      cloud3.setAttribute("transform", `translate(${(1050 + Math.sin(animClock * 0.15 + 1) * 18).toFixed(1)}, 165) scale(0.9)`);
    }
    for (let i = 0; i < gulls.length; i++) {
      const g = gulls[i];
      if (!g) continue;
      const gy = Math.sin(animClock * 2.6 + i * 1.4) * 4;
      const gx = Math.cos(animClock * 0.7 + i) * 6;
      g.setAttribute("transform", `translate(${gx.toFixed(1)}, ${gy.toFixed(1)})`);
    }

    // Wind Speed Streaks behind bike (scales smoothly with combo breeze tier)
    const activeStreakCount = comboWindTier >= 2 ? 5 : 3;
    for (let i = 0; i < windStreakEls.length; i++) {
      const st = windStreakEls[i];
      if (!st) continue;
      if (i >= activeStreakCount) {
        st.setAttribute("opacity", "0");
        continue;
      }
      const offset = (animClock * (380 + comboWindTier * 65) + i * 95) % 190;
      const baseAlpha = 0.34 + (effectiveSpeed - 0.9) * 0.32 + comboWindTier * 0.08;
      st.setAttribute("transform", `translate(${(-offset).toFixed(1)}, 0)`);
      st.setAttribute("opacity", clamp((1 - offset / 190) * baseAlpha, 0, 0.88).toFixed(2));
    }

    // Foreground Golden Dust Motes
    for (let i = 0; i < ambientMotes.length; i++) {
      const pt = ambientMotes[i];
      pt.x -= pt.speed * effectiveSpeed * dt;
      if (pt.x < -20) pt.x = 1220;
      const py = pt.y + Math.sin(animClock * 2.5 + pt.phase) * 12;
      pt.el.setAttribute("cx", pt.x.toFixed(1));
      pt.el.setAttribute("cy", py.toFixed(1));
    }

    // 9. Advance Active Hit FX (Shockwaves, Particles & Floating Labels)
    for (let i = activeWaves.length - 1; i >= 0; i--) {
      const w = activeWaves[i];
      w.age += dt;
      if (w.age >= w.duration) {
        w.item.g.setAttribute("display", "none");
        wavePool.push(w.item);
        activeWaves.splice(i, 1);
        continue;
      }
      const t = w.age / w.duration;
      const easeOut = 1 - Math.pow(1 - t, 3);
      const alpha = (1 - t).toFixed(2);
      if (w.kind === "prism") {
        const scale = 0.85 + easeOut * (w.maxRadius / 32);
        const rot = easeOut * 36 * w.spinDir;
        w.item.oct.setAttribute(
          "transform",
          `translate(${w.x}, ${w.y}) scale(${scale.toFixed(2)}) rotate(${rot.toFixed(1)})`
        );
        w.item.oct.setAttribute("stroke-width", (4.5 * (1 - t * 0.7)).toFixed(2));
        w.item.oct.setAttribute("opacity", alpha);
      } else if (w.kind === "disc") {
        const radius = 26 + easeOut * (w.maxRadius - 26);
        w.item.circle.setAttribute("cx", w.x);
        w.item.circle.setAttribute("cy", w.y);
        w.item.circle.setAttribute("r", radius.toFixed(1));
        w.item.circle.setAttribute("stroke-width", (4.5 * (1 - t * 0.7)).toFixed(2));
        w.item.circle.setAttribute("opacity", alpha);
      } else if (w.kind === "dual") {
        w.item.chordLine.setAttribute("stroke-width", (12 * (1 - easeOut * 0.78)).toFixed(2));
        w.item.chordLine.setAttribute("opacity", alpha);
      }
    }

    for (let i = activeParticles.length - 1; i >= 0; i--) {
      const p = activeParticles[i];
      p.age += dt;
      if (p.age >= p.duration) {
        p.item.g.setAttribute("display", "none");
        particlePool.push(p.item);
        activeParticles.splice(i, 1);
        continue;
      }
      const t = p.age / p.duration;
      p.vy += p.gravity * dt;
      p.vx *= 1 - dt * 1.4;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vrot * dt;

      const scale = p.size * (1 - t * 0.45);
      p.item.g.setAttribute(
        "transform",
        `translate(${p.x.toFixed(1)}, ${p.y.toFixed(1)}) rotate(${p.rot.toFixed(1)}) scale(${scale.toFixed(2)})`
      );
      p.item.g.setAttribute("opacity", (1 - t).toFixed(2));
    }

    for (let i = activeLabels.length - 1; i >= 0; i--) {
      const l = activeLabels[i];
      l.age += dt;
      if (l.age >= l.duration) {
        l.item.g.setAttribute("display", "none");
        labelPool.push(l.item);
        activeLabels.splice(i, 1);
        continue;
      }
      const t = l.age / l.duration;
      const pop = t < 0.14 ? 0.8 + (t / 0.14) * 0.34 : 1.14 - Math.min(0.14, (t - 0.14) * 0.35);
      const floatY = l.y - Math.pow(t, 0.7) * 34;
      const alpha = t < 0.65 ? 1 : 1 - (t - 0.65) / 0.35;
      l.item.g.setAttribute(
        "transform",
        `translate(${l.x.toFixed(1)}, ${floatY.toFixed(1)}) scale(${pop.toFixed(3)})`
      );
      l.item.g.setAttribute("opacity", clamp(alpha, 0, 1).toFixed(2));
    }
  }

  // Initial pose paint so stage looks alive immediately before first loop tick
  update(0.016, { combo: 0, isPlaying: false });

  return {
    update,
    renderNotes,
    triggerHit,
    triggerPressFeedback,
    triggerBell,
    setIdlePreview,
    getLayoutMetrics,
    resetEffects
  };
}
