// 海滨落日鹈鹕骑单车双轨舞台 SVG 布局常量与完整矢量结构
// 保留原版落日海岸、灯塔、帆船、棕榈路灯、石护栏与鹈鹕双骨单车细节，
// 并融入高对比原创几何光徽导轨、双判定环、音符层与打击特效层。

export const STAGE_LAYOUT = Object.freeze({
  viewBoxWidth: 1200,
  viewBoxHeight: 675,
  judgeX: 432,
  spawnX: 1244,
  upperY: 248,
  lowerY: 446,
  heroBaseX: 234,
  heroBaseY: 486,
  heroScale: 0.76,
  noteRadius: 27,
  holdRibbonHeight: 24,
  trackTravelDistance: 812
});

export function createStageSvgMarkup({ wrapSvg = false } = {}) {
  const {
    viewBoxWidth,
    viewBoxHeight,
    judgeX,
    upperY,
    lowerY,
    heroBaseX,
    heroBaseY,
    heroScale
  } = STAGE_LAYOUT;

  const trackStartX = judgeX - 38;
  const trackWidth = viewBoxWidth - trackStartX;
  const shadowCx = heroBaseX;
  const shadowCy = Math.round(heroBaseY + 88 * heroScale);
  const shadowRx = Math.round(195 * heroScale);
  const shadowRy = Math.round(15 * heroScale);

  const innerMarkup = `
      <defs>
        <!-- Sky & Sun Gradients (Original Coastal Sunset Palette) -->
        <linearGradient id="skyGrad" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#1d2b53" />
          <stop offset="28%" stop-color="#4b3d73" />
          <stop offset="56%" stop-color="#c85a64" />
          <stop offset="78%" stop-color="#ff965a" />
          <stop offset="100%" stop-color="#ffe184" />
        </linearGradient>

        <radialGradient id="sunGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#fff9d6" stop-opacity="1" />
          <stop offset="35%" stop-color="#ffd06b" stop-opacity="0.85" />
          <stop offset="70%" stop-color="#ff7a55" stop-opacity="0.3" />
          <stop offset="100%" stop-color="#ff7a55" stop-opacity="0" />
        </radialGradient>

        <linearGradient id="sunDisc" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#fffbe0" />
          <stop offset="55%" stop-color="#ffbe55" />
          <stop offset="100%" stop-color="#ff645b" />
        </linearGradient>

        <linearGradient id="seaGrad" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#e36968" />
          <stop offset="25%" stop-color="#8b4269" />
          <stop offset="65%" stop-color="#39335c" />
          <stop offset="100%" stop-color="#1e2243" />
        </linearGradient>

        <linearGradient id="roadGrad" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#433d58" />
          <stop offset="12%" stop-color="#332e45" />
          <stop offset="100%" stop-color="#1c1929" />
        </linearGradient>

        <linearGradient id="stoneWallGrad" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#f2c18d" />
          <stop offset="20%" stop-color="#a57982" />
          <stop offset="100%" stop-color="#564463" />
        </linearGradient>

        <!-- Pelican & Bicycle Gradients -->
        <linearGradient id="pelicanBodyGrad" x1="15%" y1="10%" x2="85%" y2="90%">
          <stop offset="0%" stop-color="#ffffff" />
          <stop offset="65%" stop-color="#f5ece0" />
          <stop offset="100%" stop-color="#d7c6b8" />
        </linearGradient>

        <linearGradient id="pelicanWingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#ffffff" />
          <stop offset="55%" stop-color="#efe3d5" />
          <stop offset="85%" stop-color="#7c7270" />
          <stop offset="100%" stop-color="#3b3537" />
        </linearGradient>

        <linearGradient id="beakTopGrad" x1="0%" y1="0%" x2="100%" y2="20%">
          <stop offset="0%" stop-color="#ffd966" />
          <stop offset="65%" stop-color="#ffa938" />
          <stop offset="100%" stop-color="#e85d3f" />
        </linearGradient>

        <linearGradient id="pouchGrad" x1="20%" y1="0%" x2="60%" y2="100%">
          <stop offset="0%" stop-color="#ffaa52" />
          <stop offset="45%" stop-color="#f26b4e" />
          <stop offset="100%" stop-color="#b83b48" />
        </linearGradient>

        <linearGradient id="webbedFootGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#ff9f38" />
          <stop offset="100%" stop-color="#d95326" />
        </linearGradient>

        <linearGradient id="frameTubeGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#3ae3c9" />
          <stop offset="50%" stop-color="#17a598" />
          <stop offset="100%" stop-color="#0b6468" />
        </linearGradient>

        <linearGradient id="chromeGrad" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#ffffff" />
          <stop offset="45%" stop-color="#cfd8e3" />
          <stop offset="100%" stop-color="#7e8c9c" />
        </linearGradient>

        <linearGradient id="scarfGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#ff4b5c" />
          <stop offset="50%" stop-color="#ff7657" />
          <stop offset="100%" stop-color="#ffbe55" />
        </linearGradient>

        <linearGradient id="fishGrad" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#5ab9ea" />
          <stop offset="55%" stop-color="#a8e6cf" />
          <stop offset="100%" stop-color="#f7f9fb" />
        </linearGradient>

        <linearGradient id="basketGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#e7a967" />
          <stop offset="100%" stop-color="#9e6230" />
        </linearGradient>

        <!-- Rhythm Lane & High-Contrast Geometric Glyph Gradients -->
        <linearGradient id="upperLaneBandGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#1d132b" stop-opacity="0" />
          <stop offset="8%" stop-color="#22132e" stop-opacity="0.34" />
          <stop offset="88%" stop-color="#201430" stop-opacity="0.28" />
          <stop offset="100%" stop-color="#1d132b" stop-opacity="0" />
        </linearGradient>

        <linearGradient id="lowerLaneBandGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#0d1b2c" stop-opacity="0" />
          <stop offset="8%" stop-color="#0d1e30" stop-opacity="0.38" />
          <stop offset="88%" stop-color="#0d1e30" stop-opacity="0.30" />
          <stop offset="100%" stop-color="#0d1b2c" stop-opacity="0" />
        </linearGradient>

        <linearGradient id="upperRailStrokeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#ffe5b4" stop-opacity="0.92" />
          <stop offset="45%" stop-color="#ff8152" stop-opacity="0.72" />
          <stop offset="100%" stop-color="#ff6b4a" stop-opacity="0.16" />
        </linearGradient>

        <linearGradient id="lowerRailStrokeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#d2fff9" stop-opacity="0.94" />
          <stop offset="45%" stop-color="#2ae5d5" stop-opacity="0.72" />
          <stop offset="100%" stop-color="#1ab7c7" stop-opacity="0.16" />
        </linearGradient>

        <linearGradient id="judgeTetherGrad" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#ff9966" stop-opacity="0.75" />
          <stop offset="50%" stop-color="#ffe8a8" stop-opacity="0.55" />
          <stop offset="100%" stop-color="#3bf0e0" stop-opacity="0.75" />
        </linearGradient>

        <!-- Upper Coral Warm-Orange Prism Gradients -->
        <linearGradient id="upperPrismOuterGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#ffb86c" />
          <stop offset="48%" stop-color="#ff6647" />
          <stop offset="100%" stop-color="#c9294b" />
        </linearGradient>

        <radialGradient id="upperPrismCoreGrad" cx="42%" cy="38%" r="60%">
          <stop offset="0%" stop-color="#ffffff" />
          <stop offset="48%" stop-color="#fff0c2" />
          <stop offset="100%" stop-color="#ff9852" />
        </radialGradient>

        <linearGradient id="upperHoldRibbonGrad" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#ffd599" stop-opacity="0.95" />
          <stop offset="18%" stop-color="#ff6f48" stop-opacity="0.76" />
          <stop offset="50%" stop-color="#ffab66" stop-opacity="0.58" />
          <stop offset="82%" stop-color="#ff5348" stop-opacity="0.76" />
          <stop offset="100%" stop-color="#ffd599" stop-opacity="0.95" />
        </linearGradient>

        <!-- Lower Sea-Cyan Crystal Disc Gradients -->
        <linearGradient id="lowerDiscOuterGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#8cfcf0" />
          <stop offset="48%" stop-color="#19d4c9" />
          <stop offset="100%" stop-color="#0b6f8f" />
        </linearGradient>

        <radialGradient id="lowerDiscCoreGrad" cx="42%" cy="38%" r="60%">
          <stop offset="0%" stop-color="#ffffff" />
          <stop offset="48%" stop-color="#d4fffb" />
          <stop offset="100%" stop-color="#35e5d8" />
        </radialGradient>

        <linearGradient id="lowerHoldRibbonGrad" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#d8fffb" stop-opacity="0.95" />
          <stop offset="18%" stop-color="#22dfd2" stop-opacity="0.76" />
          <stop offset="50%" stop-color="#6ef6ee" stop-opacity="0.56" />
          <stop offset="82%" stop-color="#13b4c4" stop-opacity="0.76" />
          <stop offset="100%" stop-color="#d8fffb" stop-opacity="0.95" />
        </linearGradient>

        <!-- Dual Chord Star-String & Golden Crown Gradients -->
        <linearGradient id="dualChordGrad" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#fff4c4" />
          <stop offset="28%" stop-color="#ffbe55" />
          <stop offset="50%" stop-color="#ffffff" />
          <stop offset="72%" stop-color="#ffd56b" />
          <stop offset="100%" stop-color="#d9fff9" />
        </linearGradient>

        <linearGradient id="dualBeamGrad" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#ffad5c" />
          <stop offset="22%" stop-color="#ffe78a" />
          <stop offset="50%" stop-color="#ffffff" />
          <stop offset="78%" stop-color="#ffe78a" />
          <stop offset="100%" stop-color="#5ff5ea" />
        </linearGradient>

        <linearGradient id="dualGoldCrownGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#fffbe0" />
          <stop offset="45%" stop-color="#ffd764" />
          <stop offset="100%" stop-color="#ff993b" />
        </linearGradient>

        <!-- Speed Halo & Strike Swoosh Gradients -->
        <radialGradient id="tireBoostGrad" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#7efcf0" stop-opacity="0.85" />
          <stop offset="55%" stop-color="#24d8cc" stop-opacity="0.35" />
          <stop offset="100%" stop-color="#24d8cc" stop-opacity="0" />
        </radialGradient>

        <linearGradient id="wingSlashGrad" x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#ff7854" stop-opacity="0" />
          <stop offset="50%" stop-color="#ffbe6b" stop-opacity="0.85" />
          <stop offset="100%" stop-color="#fff9e2" stop-opacity="0.95" />
        </linearGradient>

        <!-- Filters -->
        <filter id="softGlow" x="-25%" y="-25%" width="150%" height="150%">
          <feGaussianBlur stdDeviation="5" result="blur" />
          <feComposite in="SourceGraphic" in2="blur" operator="over" />
        </filter>

        <filter id="ringGlowCoral" x="-40%" y="-40%" width="180%" height="180%">
          <feDropShadow dx="0" dy="0" stdDeviation="5" flood-color="#ff6e48" flood-opacity="0.82" />
        </filter>

        <filter id="ringGlowCyan" x="-40%" y="-40%" width="180%" height="180%">
          <feDropShadow dx="0" dy="0" stdDeviation="5" flood-color="#28ebd9" flood-opacity="0.82" />
        </filter>

        <filter id="ringGlowGold" x="-40%" y="-40%" width="180%" height="180%">
          <feDropShadow dx="0" dy="0" stdDeviation="6" flood-color="#ffd86b" flood-opacity="0.9" />
        </filter>

        <filter id="dropShadow" x="-15%" y="-15%" width="130%" height="140%">
          <feDropShadow dx="0" dy="8" stdDeviation="6" flood-color="#120d24" flood-opacity="0.38" />
        </filter>

        <!-- Spokes Component for 1 Wheel (Radius 82) -->
        <g id="wheelStructure">
          <!-- Outer Dark Tire -->
          <circle cx="0" cy="0" r="82" fill="none" stroke="#23212c" stroke-width="11" />
          <!-- Vintage Cream Sidewall -->
          <circle cx="0" cy="0" r="75.5" fill="none" stroke="#fdf2dc" stroke-width="5.5" />
          <!-- Metallic Alloy Rim -->
          <circle cx="0" cy="0" r="71" fill="none" stroke="url(#chromeGrad)" stroke-width="3.5" />
          <circle cx="0" cy="0" r="68.5" fill="none" stroke="#536173" stroke-width="1" />
          <!-- 16 Spokes -->
          <g stroke="#e6edf5" stroke-width="1.35" stroke-linecap="round" opacity="0.88">
            <line x1="-68" y1="0" x2="68" y2="0" />
            <line x1="0" y1="-68" x2="0" y2="68" />
            <line x1="-48.1" y1="-48.1" x2="48.1" y2="48.1" />
            <line x1="-48.1" y1="48.1" x2="48.1" y2="-48.1" />
            <line x1="-62.8" y1="-26" x2="62.8" y2="26" />
            <line x1="-26" y1="-62.8" x2="26" y2="62.8" />
            <line x1="-62.8" y1="26" x2="62.8" y2="-26" />
            <line x1="-26" y1="62.8" x2="26" y2="-62.8" />
          </g>
          <!-- Brass Valve & Reflector -->
          <rect x="-2.2" y="61" width="4.4" height="7" rx="1" fill="#d99b38" />
          <rect x="-7" y="-54" width="14" height="6" rx="3" fill="#ff833a" stroke="#fff3d6" stroke-width="1" />
          <!-- Shiny Motion Glint -->
          <path d="M -52 -36 A 63 63 0 0 1 -20 -60" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" opacity="0.65" />
          <path d="M 52 36 A 63 63 0 0 1 20 60" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" opacity="0.65" />
        </g>

        <!-- Original High-Contrast Geometric Note Glyphs -->
        <!-- Upper Lane: Coral Warm-Orange Octagonal Prism Emblem -->
        <g id="upperPrismGlyph">
          <!-- High-contrast twilight halo for bright sunset legibility -->
          <polygon points="0,-32 22.6,-22.6 32,0 22.6,22.6 0,32 -22.6,22.6 -32,0 -22.6,-22.6" fill="#231026" opacity="0.72" />
          <!-- Outer luminous rim -->
          <polygon points="0,-27.5 19.4,-19.4 27.5,0 19.4,19.4 0,27.5 -19.4,19.4 -27.5,0 -19.4,-19.4" fill="url(#upperPrismOuterGrad)" stroke="#fff4dc" stroke-width="2.6" stroke-linejoin="round" />
          <!-- Faceted geometric bevel lines -->
          <polygon points="0,-21 15,-15 21,0 15,15 0,21 -15,15 -21,0 -15,-15" fill="none" stroke="#ffd89c" stroke-width="1.3" opacity="0.82" />
          <!-- Inner rotated diamond crystal core -->
          <polygon points="0,-16 14,0 0,16 -14,0" fill="url(#upperPrismCoreGrad)" stroke="#ffffff" stroke-width="1.4" stroke-linejoin="round" />
          <!-- Sharp 4-point star glint -->
          <path d="M 0 -9.5 L 2.3 -2.3 L 9.5 0 L 2.3 2.3 L 0 9.5 L -2.3 2.3 L -9.5 0 L -2.3 -2.3 Z" fill="#ffffff" />
        </g>

        <!-- Upper Hold End-Cap Prism Anchor -->
        <g id="upperHoldTailGlyph">
          <polygon points="0,-16 14,0 0,16 -14,0" fill="#261128" opacity="0.72" />
          <polygon points="0,-13 11.2,0 0,13 -11.2,0" fill="url(#upperPrismOuterGrad)" stroke="#fff4dc" stroke-width="2.2" stroke-linejoin="round" />
          <polygon points="0,-6 5.2,0 0,6 -5.2,0" fill="#fff9e6" />
        </g>

        <!-- Lower Lane: Sea-Cyan Concentric Crystal Disc Emblem -->
        <g id="lowerDiscGlyph">
          <!-- High-contrast deep marine halo -->
          <circle cx="0" cy="0" r="31.5" fill="#09192b" opacity="0.74" />
          <!-- Main crystal disc -->
          <circle cx="0" cy="0" r="26.5" fill="url(#lowerDiscOuterGrad)" stroke="#e0fffb" stroke-width="2.6" />
          <!-- Precision concentric arcs -->
          <path d="M -18 -9 A 20.2 20.2 0 0 1 18 -9" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" opacity="0.86" />
          <path d="M 18 9 A 20.2 20.2 0 0 1 -18 9" fill="none" stroke="#a6fff7" stroke-width="1.8" stroke-linecap="round" opacity="0.76" />
          <!-- Cardinal diamond ticks -->
          <line x1="-22.5" y1="0" x2="-16" y2="0" stroke="#ffffff" stroke-width="2" stroke-linecap="round" />
          <line x1="16" y1="0" x2="22.5" y2="0" stroke="#ffffff" stroke-width="2" stroke-linecap="round" />
          <line x1="0" y1="-22.5" x2="0" y2="-16" stroke="#ffffff" stroke-width="2" stroke-linecap="round" />
          <line x1="0" y1="16" x2="0" y2="22.5" stroke="#ffffff" stroke-width="2" stroke-linecap="round" />
          <!-- Radiant cyan-white core -->
          <circle cx="0" cy="0" r="12.2" fill="url(#lowerDiscCoreGrad)" stroke="#ffffff" stroke-width="1.6" />
          <circle cx="-3.2" cy="-3.2" r="3.4" fill="#ffffff" opacity="0.95" />
        </g>

        <!-- Lower Hold End-Cap Concentric Ring Anchor -->
        <g id="lowerHoldTailGlyph">
          <circle cx="0" cy="0" r="15.5" fill="#09192b" opacity="0.74" />
          <circle cx="0" cy="0" r="12.5" fill="url(#lowerDiscOuterGrad)" stroke="#e0fffb" stroke-width="2.2" />
          <circle cx="0" cy="0" r="5.5" fill="#ebfffd" />
        </g>

        <!-- Dual Chord Upper Emblem: Coral Prism + Golden Crown Ring + Downward Resonance Spike -->
        <g id="upperDualPrismGlyph">
          <!-- Deep twilight contrast halo -->
          <circle cx="0" cy="0" r="35" fill="#1d0e29" opacity="0.78" />
          <!-- Downward resonance chevron pointing to paired lower note -->
          <polygon points="-10,27 10,27 0,41" fill="#1d0e29" opacity="0.86" />
          <polygon points="-7.5,27 7.5,27 0,38" fill="url(#dualGoldCrownGrad)" stroke="#fffdf0" stroke-width="1.3" stroke-linejoin="round" />
          <!-- Double golden crown rim -->
          <polygon points="0,-32.5 23,-23 32.5,0 23,23 0,32.5 -23,23 -32.5,0 -23,-23" fill="none" stroke="url(#dualGoldCrownGrad)" stroke-width="3.2" stroke-linejoin="round" />
          <!-- Main coral octagonal prism body -->
          <polygon points="0,-26.5 18.7,-18.7 26.5,0 18.7,18.7 0,26.5 -18.7,18.7 -26.5,0 -18.7,-18.7" fill="url(#upperPrismOuterGrad)" stroke="#fff7dc" stroke-width="2.4" stroke-linejoin="round" />
          <!-- Golden faceted bevel -->
          <polygon points="0,-20 14.2,-14.2 20,0 14.2,14.2 0,20 -14.2,14.2 -20,0 -14.2,-14.2" fill="none" stroke="#ffe794" stroke-width="1.6" opacity="0.92" />
          <!-- Radiant gold-white diamond core -->
          <polygon points="0,-15.5 13.5,0 0,15.5 -13.5,0" fill="url(#upperPrismCoreGrad)" stroke="#ffffff" stroke-width="1.6" stroke-linejoin="round" />
          <path d="M 0 -10.5 L 2.6 -2.6 L 10.5 0 L 2.6 2.6 L 0 10.5 L -2.6 2.6 L -10.5 0 L -2.6 -2.6 Z" fill="#ffffff" />
        </g>

        <!-- Dual Chord Lower Emblem: Sea-Cyan Crystal Disc + Golden Crown Ring + Upward Resonance Spike -->
        <g id="lowerDualDiscGlyph">
          <!-- Deep marine contrast halo -->
          <circle cx="0" cy="0" r="35" fill="#081729" opacity="0.8" />
          <!-- Upward resonance chevron pointing to paired upper note -->
          <polygon points="-10,-27 10,-27 0,-41" fill="#081729" opacity="0.86" />
          <polygon points="-7.5,-27 7.5,-27 0,-38" fill="url(#dualGoldCrownGrad)" stroke="#fffdf0" stroke-width="1.3" stroke-linejoin="round" />
          <!-- Outer luminous golden crown ring -->
          <circle cx="0" cy="0" r="32" fill="none" stroke="url(#dualGoldCrownGrad)" stroke-width="3.2" />
          <!-- Main crystal disc body -->
          <circle cx="0" cy="0" r="25.5" fill="url(#lowerDiscOuterGrad)" stroke="#fff8dc" stroke-width="2.4" />
          <!-- Golden precision arcs -->
          <path d="M -17.5 -8.5 A 19.6 19.6 0 0 1 17.5 -8.5" fill="none" stroke="#fff4c4" stroke-width="2.1" stroke-linecap="round" opacity="0.92" />
          <path d="M 17.5 8.5 A 19.6 19.6 0 0 1 -17.5 8.5" fill="none" stroke="#ffe58a" stroke-width="1.9" stroke-linecap="round" opacity="0.88" />
          <!-- Cardinal gold-white ticks -->
          <line x1="-22" y1="0" x2="-15.5" y2="0" stroke="#fff7d6" stroke-width="2.1" stroke-linecap="round" />
          <line x1="15.5" y1="0" x2="22" y2="0" stroke="#fff7d6" stroke-width="2.1" stroke-linecap="round" />
          <line x1="0" y1="-22" x2="0" y2="-15.5" stroke="#fff7d6" stroke-width="2.1" stroke-linecap="round" />
          <line x1="0" y1="15.5" x2="0" y2="22" stroke="#fff7d6" stroke-width="2.1" stroke-linecap="round" />
          <!-- Radiant cyan-white core with star glint -->
          <circle cx="0" cy="0" r="12" fill="url(#lowerDiscCoreGrad)" stroke="#ffffff" stroke-width="1.6" />
          <path d="M 0 -7.5 L 2 -2 L 7.5 0 L 2 2 L 0 7.5 L -2 2 L -7.5 0 L -2 -2 Z" fill="#ffffff" />
        </g>
      </defs>

      <!-- ================= 1. SKY & CELESTIAL ================= -->
      <rect width="${viewBoxWidth}" height="460" fill="url(#skyGrad)" />

      <!-- Twinkling Early Evening Stars -->
      <g id="stars" fill="#fff9e6">
        <circle cx="140" cy="58" r="1.5" opacity="0.7" />
        <circle cx="290" cy="36" r="2" opacity="0.5" />
        <circle cx="480" cy="72" r="1.2" opacity="0.6" />
        <circle cx="670" cy="40" r="1.8" opacity="0.8" />
        <circle cx="890" cy="64" r="1.4" opacity="0.5" />
        <circle cx="1060" cy="48" r="2.2" opacity="0.75" />
        <circle cx="1130" cy="96" r="1.3" opacity="0.45" />
        <circle cx="70" cy="110" r="1.6" opacity="0.4" />
      </g>

      <!-- Setting Sun -->
      <g transform="translate(860, 290)">
        <circle cx="0" cy="0" r="240" fill="url(#sunGlow)" />
        <circle cx="0" cy="0" r="105" fill="url(#sunDisc)" />
      </g>

      <!-- Drifting Sunset Clouds -->
      <g id="cloudsBack" opacity="0.65">
        <g id="cloud1" transform="translate(150, 145)">
          <path d="M0,30 Q25,0 65,12 Q100,-12 140,15 Q175,8 190,30 Z" fill="#ff9e6d" />
        </g>
        <g id="cloud2" transform="translate(650, 110) scale(1.25)">
          <path d="M0,28 Q30,-2 75,10 Q115,-14 155,14 Q190,6 205,28 Z" fill="#f7836c" />
        </g>
        <g id="cloud3" transform="translate(1050, 165) scale(0.9)">
          <path d="M0,26 Q25,2 60,12 Q95,-8 130,14 Q160,10 175,26 Z" fill="#ffb870" />
        </g>
      </g>

      <!-- Distant Silhouetted Islands & Lighthouse -->
      <g id="distantCoast">
        <path d="M -20 365 Q 90 310 220 340 Q 320 300 430 350 Q 500 335 560 365 Z" fill="#493259" />
        <path d="M 880 365 Q 970 322 1060 338 Q 1140 315 1230 365 Z" fill="#422c52" />
        <!-- Lighthouse on far cape -->
        <g transform="translate(1042, 282)">
          <!-- Rotating Light Beam -->
          <g id="lighthouseBeam">
            <polygon points="6,6 -220,-42 -220,38" fill="url(#sunGlow)" opacity="0.32" />
            <polygon points="6,6 220,-38 220,42" fill="url(#sunGlow)" opacity="0.32" />
          </g>
          <polygon points="0,46 3,12 9,12 12,46" fill="#f9e6cf" />
          <polygon points="1,34 2,22 10,22 11,34" fill="#d94e4e" />
          <rect x="1.5" y="6" width="9" height="6" rx="1" fill="#ffd966" />
          <polygon points="0,6 6,0 12,6" fill="#2c1d38" />
        </g>
      </g>

      <!-- ================= 2. OCEAN & SHIMMER ================= -->
      <rect x="0" y="362" width="${viewBoxWidth}" height="125" fill="url(#seaGrad)" />

      <!-- Sun Reflection Shimmer on Sea -->
      <g id="seaShimmer" transform="translate(860, 368)" fill="#ffd875" opacity="0.78">
        <rect x="-95" y="4" width="190" height="3.5" rx="2" />
        <rect x="-82" y="13" width="164" height="3.5" rx="2" />
        <rect x="-105" y="23" width="210" height="4" rx="2" />
        <rect x="-70" y="34" width="140" height="4" rx="2" />
        <rect x="-90" y="46" width="180" height="4.5" rx="2" />
        <rect x="-58" y="60" width="116" height="4.5" rx="2" />
        <rect x="-75" y="75" width="150" height="5" rx="2.5" />
        <rect x="-45" y="92" width="90" height="5" rx="2.5" />
      </g>

      <!-- Animated Rolling Waves & Sailboats -->
      <g id="seaLayer"></g>

      <!-- Distant Flying Seagulls -->
      <g id="seagulls" fill="none" stroke="#3f274d" stroke-width="2.2" stroke-linecap="round">
        <path id="gull1" d="M 280 210 Q 290 198 300 208 Q 310 198 320 210" />
        <path id="gull2" d="M 330 226 Q 338 217 346 225 Q 354 217 362 226" />
        <path id="gull3" d="M 245 232 Q 252 224 259 231 Q 266 224 273 232" />
      </g>

      <!-- ================= 3. COASTAL PROMENADE & PALMS ================= -->
      <!-- Parallax Midground Palms & Lamps -->
      <g id="promenadeProps"></g>

      <!-- Stone Balustrade Wall -->
      <rect x="0" y="472" width="${viewBoxWidth}" height="14" fill="#ffdfb3" opacity="0.85" />
      <rect x="0" y="480" width="${viewBoxWidth}" height="38" fill="url(#stoneWallGrad)" />
      <g id="balustradePillars"></g>

      <!-- Promenade Road Surface -->
      <rect x="0" y="516" width="${viewBoxWidth}" height="159" fill="url(#roadGrad)" />
      <!-- Curb Highlight -->
      <line x1="0" y1="517" x2="${viewBoxWidth}" y2="517" stroke="#9987a8" stroke-width="2" />

      <!-- Moving Road Dashes & Pebbles -->
      <g id="roadDetails"></g>

      <!-- ================= 4. DUAL-LANE LUMINOUS RUNWAY GUIDES ================= -->
      <g id="rhythmTrackGuides">
        <!-- Vertical Judge Tether Hairline -->
        <line x1="${judgeX}" y1="${upperY + 38}" x2="${judgeX}" y2="${lowerY - 38}" stroke="url(#judgeTetherGrad)" stroke-width="2" stroke-dasharray="6 8" opacity="0.65" />

        <!-- Upper Air Lane Guide (Coral Warm-Orange) -->
        <g id="upperTrackGuide">
          <rect x="${trackStartX}" y="${upperY - 26}" width="${trackWidth}" height="52" rx="26" fill="url(#upperLaneBandGrad)" />
          <line x1="${judgeX + 28}" y1="${upperY - 26}" x2="${viewBoxWidth}" y2="${upperY - 26}" stroke="url(#upperRailStrokeGrad)" stroke-width="1.2" opacity="0.58" />
          <line x1="${judgeX + 28}" y1="${upperY + 26}" x2="${viewBoxWidth}" y2="${upperY + 26}" stroke="url(#upperRailStrokeGrad)" stroke-width="1.2" opacity="0.58" />
          <line id="upperTrackDash" x1="${judgeX + 34}" y1="${upperY}" x2="${viewBoxWidth}" y2="${upperY}" stroke="url(#upperRailStrokeGrad)" stroke-width="2.4" stroke-dasharray="14 18" stroke-linecap="round" opacity="0.72" />
        </g>

        <!-- Lower Coastal Lane Guide (Sea-Cyan) -->
        <g id="lowerTrackGuide">
          <rect x="${trackStartX}" y="${lowerY - 26}" width="${trackWidth}" height="52" rx="26" fill="url(#lowerLaneBandGrad)" />
          <line x1="${judgeX + 28}" y1="${lowerY - 26}" x2="${viewBoxWidth}" y2="${lowerY - 26}" stroke="url(#lowerRailStrokeGrad)" stroke-width="1.2" opacity="0.58" />
          <line x1="${judgeX + 28}" y1="${lowerY + 26}" x2="${viewBoxWidth}" y2="${lowerY + 26}" stroke="url(#lowerRailStrokeGrad)" stroke-width="1.2" opacity="0.58" />
          <line id="lowerTrackDash" x1="${judgeX + 34}" y1="${lowerY}" x2="${viewBoxWidth}" y2="${lowerY}" stroke="url(#lowerRailStrokeGrad)" stroke-width="2.4" stroke-dasharray="14 18" stroke-linecap="round" opacity="0.72" />
        </g>
      </g>

      <!-- ================= 5. HERO: PELICAN ON BICYCLE ================= -->
      <!-- Ground Contact Shadow -->
      <ellipse id="bikeShadow" cx="${shadowCx}" cy="${shadowCy}" rx="${shadowRx}" ry="${shadowRy}" fill="#120e1c" opacity="0.55" />

      <!-- Master Rig Group (Positioned Left for Spacious Dual-Lane Sight-Reading) -->
      <g id="pelicanBikeRig" transform="translate(${heroBaseX}, ${heroBaseY}) scale(${heroScale})">
        <!-- Dynamic Wind Speed Lines Behind Bike -->
        <g id="windStreaks" stroke="#fff5dc" stroke-linecap="round" opacity="0.55">
          <line id="streak1" x1="-310" y1="-120" x2="-225" y2="-120" stroke-width="2.6" />
          <line id="streak2" x1="-345" y1="-45" x2="-240" y2="-45" stroke-width="2.2" />
          <line id="streak3" x1="-295" y1="30" x2="-215" y2="30" stroke-width="2.5" />
          <line id="streak4" x1="-330" y1="-175" x2="-250" y2="-175" stroke-width="2" opacity="0" />
          <line id="streak5" x1="-320" y1="68" x2="-235" y2="68" stroke-width="2.2" opacity="0" />
        </g>

        <!-- Tire Speed Halo Overlay (Flashes on Lower-Lane Sprint) -->
        <g id="tireBoostGlow" opacity="0">
          <ellipse cx="-135" cy="18" rx="108" ry="64" fill="url(#tireBoostGrad)" />
          <ellipse cx="135" cy="18" rx="108" ry="64" fill="url(#tireBoostGrad)" />
        </g>

        <!-- ===== A. FAR LAYER: RIGHT LEG & FAR WING ===== -->
        <g id="farWingGroup" transform="translate(-18, -148)">
          <path d="M 10,0 C -35,-18 -85,-4 -105,28 C -75,34 -35,28 8,16 Z" fill="#dfd2c3" stroke="#5b5152" stroke-width="2.2" />
        </g>

        <!-- Right Leg (Far Side, slightly darker for depth) -->
        <g id="rightLegLayer">
          <line id="rThigh" x1="-68" y1="-110" x2="-25" y2="-50" stroke="#d9c7b8" stroke-width="16" stroke-linecap="round" />
          <line id="rShin" x1="-25" y1="-50" x2="-12" y2="12" stroke="#d97524" stroke-width="8.5" stroke-linecap="round" />
          <circle id="rKnee" cx="-25" cy="-50" r="6" fill="#e0822d" />
          <g id="rFoot">
            <path d="M -8,0 L 28,-4 C 33,-2 34,4 28,7 L -10,6 Z" fill="#d45b25" stroke="#7d2c10" stroke-width="1.8" stroke-linejoin="round" />
            <!-- Far Pedal Platform -->
            <rect x="-13" y="5" width="32" height="7" rx="3" fill="#2c303d" stroke="#8c97a8" stroke-width="1.5" />
          </g>
          <!-- Far Crank Arm -->
          <line id="rCrank" x1="-12" y1="12" x2="-12" y2="12" stroke="#8592a3" stroke-width="7" stroke-linecap="round" />
        </g>

        <!-- ===== B. BICYCLE WHEELS & FRAME ===== -->
        <!-- Rear Wheel (-135, 0) -->
        <g transform="translate(-135, 0)">
          <g id="rearWheelSpin">
            <use href="#wheelStructure" />
          </g>
          <!-- Rear Fender -->
          <path d="M -86 -12 A 86 86 0 0 1 72 -47" fill="none" stroke="url(#frameTubeGrad)" stroke-width="7" stroke-linecap="round" />
          <path d="M -86 -12 A 86 86 0 0 1 72 -47" fill="none" stroke="#9ff7e8" stroke-width="1.5" stroke-linecap="round" />
          <line x1="-84" y1="-10" x2="0" y2="0" stroke="#b6c2cf" stroke-width="2" />
        </g>

        <!-- Front Wheel (135, 0) -->
        <g transform="translate(135, 0)">
          <g id="frontWheelSpin">
            <use href="#wheelStructure" />
          </g>
          <!-- Front Fender -->
          <path d="M -76 -40 A 86 86 0 0 1 62 -60" fill="none" stroke="url(#frameTubeGrad)" stroke-width="7" stroke-linecap="round" />
          <path d="M -76 -40 A 86 86 0 0 1 62 -60" fill="none" stroke="#9ff7e8" stroke-width="1.5" stroke-linecap="round" />
          <line x1="-66" y1="-44" x2="0" y2="0" stroke="#b6c2cf" stroke-width="2" />
        </g>

        <!-- Upper Chassis Group (Suspends slightly on bounce) -->
        <g id="bikeChassis">
          <!-- Rear Luggage Rack & Pennant Flag -->
          <g id="rearRack">
            <!-- Flag Pole -->
            <path id="flagPole" d="M -165 -68 Q -180 -135 -188 -195" fill="none" stroke="#d8e2ed" stroke-width="3" stroke-linecap="round" />
            <circle cx="-188" cy="-195" r="4" fill="#ffbe55" />
            <!-- Fluttering Pennant -->
            <path id="pennantFlag" d="M -188 -193 Q -220 -184 -250 -192 L -240 -172 Q -215 -168 -186 -175 Z" fill="#ff5d68" stroke="#fff3e0" stroke-width="1.5" />
            <!-- Rack Bars -->
            <path d="M -168 -68 L -90 -68 L -52 -58" fill="none" stroke="url(#chromeGrad)" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" />
            <line x1="-152" y1="-68" x2="-135" y2="0" stroke="url(#chromeGrad)" stroke-width="4" stroke-linecap="round" />
            <!-- Small Rolled Picnic Blanket on Rack -->
            <rect x="-158" y="-85" width="46" height="16" rx="8" fill="#eb6440" stroke="#5c2214" stroke-width="2" />
            <line x1="-144" y1="-85" x2="-144" y2="-69" stroke="#f7d08a" stroke-width="3" />
            <line x1="-125" y1="-85" x2="-125" y2="-69" stroke="#f7d08a" stroke-width="3" />
          </g>

          <!-- Drive Chain & Rear Sprocket -->
          <g id="chainDrive">
            <circle cx="-135" cy="0" r="14" fill="#525d6e" stroke="#232832" stroke-width="2.5" />
            <!-- Upper & Lower Chain Runs -->
            <path d="M -135 -13 L -12 -14 L -12 38 L -135 13 Z" fill="none" stroke="#393e4a" stroke-width="3.5" stroke-linejoin="round" />
            <path id="chainAnimated" d="M -135 -13 L -12 -14 L -12 38 L -135 13 Z" fill="none" stroke="#8d99ab" stroke-width="2" stroke-dasharray="4 5" />
          </g>

          <!-- Main Vintage Step-Through Cruiser Frame -->
          <g id="frameTubes" stroke-linecap="round" stroke-linejoin="round">
            <!-- Chainstay -->
            <line x1="-135" y1="0" x2="-12" y2="12" stroke="url(#frameTubeGrad)" stroke-width="9" />
            <!-- Seatstay -->
            <path d="M -135 0 Q -95 -45 -56 -72" fill="none" stroke="url(#frameTubeGrad)" stroke-width="8" />
            <!-- Seat Tube -->
            <line x1="-12" y1="12" x2="-62" y2="-92" stroke="url(#frameTubeGrad)" stroke-width="11" />
            <!-- Curved Cruiser Top Tube -->
            <path d="M -54 -76 Q 22 -52 88 -94" fill="none" stroke="url(#frameTubeGrad)" stroke-width="9.5" />
            <!-- Swept Down Tube -->
            <path d="M -12 12 Q 52 -12 94 -76" fill="none" stroke="url(#frameTubeGrad)" stroke-width="11" />
            <!-- Head Tube -->
            <line x1="84" y1="-102" x2="98" y2="-68" stroke="url(#frameTubeGrad)" stroke-width="13" />
            <!-- Front Fork -->
            <path d="M 94 -72 Q 112 -32 135 0" fill="none" stroke="url(#frameTubeGrad)" stroke-width="9.5" />
            <!-- Frame Highlights & Cream Lugs -->
            <line x1="83" y1="-100" x2="97" y2="-68" stroke="#fdf2dc" stroke-width="3" opacity="0.6" />
            <circle cx="-135" cy="0" r="8" fill="url(#chromeGrad)" stroke="#2c3542" stroke-width="2" />
            <circle cx="135" cy="0" r="8" fill="url(#chromeGrad)" stroke="#2c3542" stroke-width="2" />
          </g>

          <!-- Seatpost & Sprung Leather Saddle -->
          <g id="saddleGroup">
            <line x1="-62" y1="-92" x2="-70" y2="-112" stroke="url(#chromeGrad)" stroke-width="7" stroke-linecap="round" />
            <!-- Saddle Springs -->
            <path d="M -82 -106 C -86 -110 -78 -114 -82 -118" fill="none" stroke="#9aa6b5" stroke-width="2.5" />
            <!-- Leather Saddle -->
            <path d="M -100 -118 C -102 -128 -78 -128 -44 -116 C -36 -113 -38 -106 -52 -106 C -70 -106 -96 -108 -100 -118 Z" fill="#7a3e21" stroke="#3d1b0a" stroke-width="2.5" />
            <circle cx="-90" cy="-115" r="2" fill="#e8c374" />
            <circle cx="-78" cy="-113" r="2" fill="#e8c374" />
          </g>

          <!-- Handlebar Stem & Cruiser Handlebars -->
          <g id="handlebarAssembly">
            <path d="M 84 -102 L 72 -146 Q 68 -160 50 -158 L 24 -148" fill="none" stroke="url(#chromeGrad)" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round" />
            <!-- Brass Bell -->
            <path d="M 52 -160 A 9 9 0 0 1 68 -160 Z" fill="#ffbe42" stroke="#8c5811" stroke-width="1.8" />
            <circle id="bellRipple" cx="60" cy="-168" r="8" fill="none" stroke="#ffe596" stroke-width="2.5" opacity="0" />
            <!-- Vintage Headlamp -->
            <g transform="translate(96, -116)">
              <!-- Warm Light Cone -->
              <polygon points="14,0 240,-45 240,65" fill="url(#sunGlow)" opacity="0.22" />
              <path d="M -6 -10 L 10 -13 L 10 13 L -6 10 A 10 10 0 0 1 -6 -10 Z" fill="url(#chromeGrad)" stroke="#3e4856" stroke-width="2" />
              <ellipse cx="10" cy="0" rx="3.5" ry="12" fill="#fff6b3" stroke="#d99b38" stroke-width="2" />
            </g>
          </g>

          <!-- Front Wicker Basket with Bouncing Fish -->
          <g id="frontBasket" transform="translate(114, -104)">
            <!-- Mounting Straps -->
            <rect x="-24" y="-18" width="8" height="18" rx="2" fill="#6b371c" />
            <!-- Jumping Little Silver Fish inside Basket -->
            <g id="basketFish" transform="translate(4, -26)">
              <!-- Fish Tail -->
              <polygon points="-14,-16 -24,-28 -11,-24 -6,-33 -4,-18" fill="#4aa3d6" stroke="#1e4d6b" stroke-width="1.8" stroke-linejoin="round" />
              <!-- Fish Body -->
              <path d="M -12 -14 C -16 -2 4 14 16 12 C 24 10 22 -8 8 -16 C 0 -20 -8 -20 -12 -14 Z" fill="url(#fishGrad)" stroke="#1e4d6b" stroke-width="2" />
              <circle cx="12" cy="-2" r="2.2" fill="#162636" />
              <circle cx="13" cy="-3" r="0.8" fill="#ffffff" />
              <!-- Water Droplets -->
              <circle cx="-18" cy="-34" r="2.5" fill="#b3ecff" />
              <circle cx="14" cy="-28" r="2" fill="#b3ecff" />
            </g>
            <!-- Wicker Basket Body -->
            <path d="M -22 -24 L 28 -24 L 21 20 C 20 25 15 28 10 28 L -10 28 C -15 28 -19 25 -20 20 Z" fill="url(#basketGrad)" stroke="#593315" stroke-width="2.5" stroke-linejoin="round" />
            <!-- Basket Weave Lines -->
            <line x1="-19" y1="-10" x2="25" y2="-10" stroke="#6e401b" stroke-width="2" />
            <line x1="-18" y1="4" x2="23" y2="4" stroke="#6e401b" stroke-width="2" />
            <line x1="-16" y1="16" x2="21" y2="16" stroke="#6e401b" stroke-width="2" />
            <line x1="-8" y1="-22" x2="-6" y2="26" stroke="#6e401b" stroke-width="2" />
            <line x1="6" y1="-22" x2="5" y2="26" stroke="#6e401b" stroke-width="2" />
            <line x1="18" y1="-22" x2="15" y2="26" stroke="#6e401b" stroke-width="2" />
            <!-- Basket Rim -->
            <rect x="-25" y="-28" width="56" height="7" rx="3.5" fill="#f0b675" stroke="#593315" stroke-width="2.2" />
          </g>

          <!-- Chainring / Crankset -->
          <g id="crankset" transform="translate(-12, 12)">
            <circle cx="0" cy="0" r="26" fill="#2d3442" stroke="url(#chromeGrad)" stroke-width="4" />
            <!-- Decorative Star Cutouts in Chainring -->
            <circle cx="0" cy="0" r="18" fill="none" stroke="#9aa8ba" stroke-width="3" stroke-dasharray="7 7" />
            <circle cx="0" cy="0" r="7" fill="url(#chromeGrad)" stroke="#3e4756" stroke-width="2" />
          </g>

          <!-- ===== C. PELICAN TORSO, HEAD, SCARF & POUCH ===== -->
          <g id="pelicanBodyGroup" transform="translate(-62, -142)">
            <!-- Tail Feathers -->
            <path d="M -42 22 C -68 18 -85 6 -92 -6 C -76 -12 -62 -8 -48 2 C -68 -10 -78 -22 -76 -30 C -58 -26 -42 -14 -32 4 Z" fill="url(#pelicanBodyGrad)" stroke="#4a4244" stroke-width="2.5" stroke-linejoin="round" />

            <!-- Plump Pelican Torso -->
            <path d="M -45 14 C -54 -18 -25 -56 18 -52 C 58 -48 82 -14 74 22 C 66 52 24 56 -12 46 C -34 40 -40 28 -45 14 Z" fill="url(#pelicanBodyGrad)" stroke="#4a4244" stroke-width="2.8" />

            <!-- Subtle Chest Feather Texture -->
            <path d="M 38 -18 Q 52 -10 46 4" fill="none" stroke="#d5c3b3" stroke-width="2.5" stroke-linecap="round" />
            <path d="M 24 -4 Q 38 4 32 18" fill="none" stroke="#d5c3b3" stroke-width="2.5" stroke-linecap="round" />
            <path d="M 48 2 Q 60 10 52 24" fill="none" stroke="#d5c3b3" stroke-width="2.5" stroke-linecap="round" />

            <!-- Flowing Striped Scarf Around Neck -->
            <g id="scarfGroup" transform="translate(46, -42)">
              <!-- Fluttering Scarf Tail Behind -->
              <path id="scarfTail1" d="M -8 4 C -55 -8 -105 12 -152 -4 C -145 14 -100 26 -48 16 Z" fill="url(#scarfGrad)" stroke="#6e1d26" stroke-width="2.2" stroke-linejoin="round" />
              <path id="scarfTail2" d="M -12 10 C -48 8 -88 30 -128 24 C -118 38 -78 40 -36 22 Z" fill="#ffbe55" stroke="#6e1d26" stroke-width="2" stroke-linejoin="round" />
            </g>

            <!-- Curved S-Neck & Head Group -->
            <g id="pelicanHeadNeck" transform="translate(52, -40)">
              <!-- Graceful S-Neck -->
              <path d="M -16 8 C 8 -14 14 -54 -2 -88 C -12 -110 -8 -134 14 -138 C 36 -142 46 -120 34 -94 C 22 -66 28 -22 14 12 Z" fill="url(#pelicanBodyGrad)" stroke="#4a4244" stroke-width="2.8" />

              <!-- Head Crown & Cheek -->
              <g id="pelicanHead" transform="translate(16, -124)">
                <!-- Cute Tuft Feathers on Back of Crown -->
                <path d="M -18 -8 C -34 -16 -44 -10 -46 -2 C -34 -2 -26 2 -20 6 C -36 2 -44 10 -42 16 C -30 14 -20 12 -14 12 Z" fill="#fff9f0" stroke="#4a4244" stroke-width="2.2" stroke-linejoin="round" />

                <!-- Elastic Throat Pouch (Gular Pouch - breathes/jiggles) -->
                <g id="throatPouch">
                  <path id="pouchPath" d="M 12 8 C 18 52 68 68 118 42 C 148 26 164 6 172 -2 L 14 -2 Z" fill="url(#pouchGrad)" stroke="#6e2219" stroke-width="2.5" stroke-linejoin="round" />
                  <!-- Pouch Crease Highlights -->
                  <path d="M 32 16 Q 78 42 138 14" fill="none" stroke="#ffbe78" stroke-width="2.2" stroke-linecap="round" opacity="0.65" />
                  <path d="M 45 28 Q 84 48 122 28" fill="none" stroke="#9e2a2b" stroke-width="1.8" stroke-linecap="round" opacity="0.5" />
                  <!-- Little Fish Tail Peeking Out of Beak Corner -->
                  <g id="beakFishTail" transform="translate(132, -2)">
                    <polygon points="0,0 18,-14 14,-2 25,4 6,6" fill="#48cae4" stroke="#1d3557" stroke-width="1.8" stroke-linejoin="round" />
                  </g>
                </g>

                <!-- Cranium -->
                <ellipse cx="-2" cy="-2" rx="24" ry="20" fill="url(#pelicanBodyGrad)" stroke="#4a4244" stroke-width="2.6" />

                <!-- Long Iconic Upper Beak -->
                <path d="M 14 -14 C 58 -16 124 -14 174 -4 C 182 -2 184 5 177 10 C 172 13 168 8 164 4 C 118 2 62 2 12 4 Z" fill="url(#beakTopGrad)" stroke="#6e2219" stroke-width="2.5" stroke-linejoin="round" />
                <!-- Beak Ridge Highlight -->
                <path d="M 22 -10 Q 95 -11 166 -2" fill="none" stroke="#fff3b0" stroke-width="2.5" stroke-linecap="round" opacity="0.8" />

                <!-- Expressive Eye & Aviator Goggles -->
                <circle cx="6" cy="-4" r="9" fill="#ffe8a3" />
                <circle cx="7" cy="-4" r="5.5" fill="#ffffff" stroke="#3a3235" stroke-width="1.8" />
                <circle cx="9" cy="-4" r="3" fill="#1d1e2c" />
                <circle cx="10" cy="-5.5" r="1.2" fill="#ffffff" />
                <!-- Rosy Cheek -->
                <ellipse cx="2" cy="6" rx="5.5" ry="3" fill="#ff756b" opacity="0.55" />

                <!-- Tiny Jaunty Sailor Cap & Aviator Goggles on Forehead -->
                <g transform="translate(-6, -18) rotate(-12)">
                  <!-- Cap Brim & Crown -->
                  <path d="M -20 2 C -24 -12 -6 -20 14 -16 C 24 -14 26 -2 18 4 Z" fill="#ffffff" stroke="#2b3a55" stroke-width="2.2" />
                  <path d="M -18 0 Q 2 4 20 2" fill="none" stroke="#1e2f4d" stroke-width="5" stroke-linecap="round" />
                  <circle cx="-2" cy="-16" r="3" fill="#ffbe42" stroke="#2b3a55" stroke-width="1.5" />
                  <!-- Brass Aviator Goggles Resting on Cap -->
                  <ellipse cx="10" cy="-3" rx="7" ry="5" fill="#56cfe1" stroke="#d99b38" stroke-width="2.5" />
                  <path d="M 8 -5 L 12 -1" stroke="#ffffff" stroke-width="1.5" stroke-linecap="round" />
                </g>
              </g>

              <!-- Cozy Scarf Collar Wrap -->
              <path d="M -22 0 C -6 10 18 10 26 -2 C 28 8 24 18 12 20 C -4 22 -22 16 -22 0 Z" fill="url(#scarfGrad)" stroke="#6e1d26" stroke-width="2.2" />
            </g>
          </g>
        </g>

        <!-- ===== D. NEAR LAYER: LEFT LEG & NEAR WING STEERING ===== -->
        <g id="leftLegLayer">
          <!-- Near Crank Arm -->
          <line id="lCrank" x1="-12" y1="12" x2="-12" y2="12" stroke="url(#chromeGrad)" stroke-width="8" stroke-linecap="round" />
          <circle cx="-12" cy="12" r="4" fill="#465061" />

          <!-- Fluffy Feather Hip Cover -->
          <ellipse id="lHipFluff" cx="-62" cy="-115" rx="20" ry="16" fill="url(#pelicanBodyGrad)" stroke="#4a4244" stroke-width="2.4" />

          <!-- Thigh & Orange Lower Leg -->
          <line id="lThigh" x1="-62" y1="-115" x2="-20" y2="-50" stroke="#fdf7f0" stroke-width="18" stroke-linecap="round" />
          <line id="lThighOutline" x1="-62" y1="-115" x2="-20" y2="-50" stroke="#4a4244" stroke-width="22" stroke-linecap="round" opacity="0.22" />
          <line id="lShin" x1="-20" y1="-50" x2="-12" y2="12" stroke="url(#webbedFootGrad)" stroke-width="9.5" stroke-linecap="round" />
          <circle id="lKnee" cx="-20" cy="-50" r="6.8" fill="#ff9f38" stroke="#8f3613" stroke-width="1.8" />

          <!-- Big Webbed Pelican Foot on Near Pedal -->
          <g id="lFoot">
            <path d="M -10,0 L 32,-6 C 38,-3 39,5 32,8 L 22,9 C 16,10 2,8 -12,6 Z" fill="url(#webbedFootGrad)" stroke="#8f3613" stroke-width="2" stroke-linejoin="round" />
            <!-- Webbing creases -->
            <line x1="2" y1="2" x2="26" y2="-1" stroke="#ffca7a" stroke-width="1.5" stroke-linecap="round" />
            <line x1="4" y1="5" x2="27" y2="4" stroke="#ffca7a" stroke-width="1.5" stroke-linecap="round" />
            <!-- Near Pedal Platform -->
            <rect x="-15" y="6" width="35" height="7.5" rx="3.5" fill="#2d3342" stroke="#d8e1ed" stroke-width="1.8" />
            <rect x="-8" y="8.5" width="21" height="2.5" rx="1" fill="#ff9233" />
          </g>
        </g>

        <!-- Near Wing Holding Cruiser Handlebar Grip / Sweeping on Air Strike -->
        <g id="nearWingLayer">
          <!-- Cruiser Handlebar Near Grip -->
          <line id="nearHandleGrip" x1="28" y1="-148" x2="8" y2="-142" stroke="#7a3e21" stroke-width="9" stroke-linecap="round" />
          <!-- Wing Articulated from Shoulder to Handlebar -->
          <g id="nearWingArticulated">
            <path id="nearWingPath" d="M -38 -164 C -68 -140 -52 -96 -6 -112 C 14 -118 22 -132 18 -144 C 8 -148 -6 -136 -14 -140 C -22 -144 -20 -162 -38 -164 Z" fill="url(#pelicanWingGrad)" stroke="#3b3537" stroke-width="2.6" stroke-linejoin="round" />
            <!-- Wing Feather Details -->
            <path id="nearWingDetail" d="M -42 -136 Q -24 -120 4 -126 M -36 -124 Q -16 -112 10 -122" fill="none" stroke="#595052" stroke-width="2" stroke-linecap="round" />
          </g>
        </g>

        <!-- Expressive Wing Air-Strike Swoosh Arc (Visible briefly on Upper Hits) -->
        <path id="wingStrikeArc" d="M 10 -240 Q 150 -255 215 -140" fill="none" stroke="url(#wingSlashGrad)" stroke-width="10" stroke-linecap="round" opacity="0" />
      </g>

      <!-- ================= 6. ORIGINAL GEOMETRIC JUDGE RECEPTORS ================= -->
      <g id="judgeRingsLayer">
        <!-- Upper Judge Receptor: Coral Warm-Orange Prism Star Ring -->
        <g id="upperJudgeRing" transform="translate(${judgeX}, ${upperY})">
          <!-- Dark twilight contrast backing -->
          <circle cx="0" cy="0" r="37" fill="#1e1026" opacity="0.56" />
          <!-- Press / Hit flash aura -->
          <circle id="upperJudgeFlash" cx="0" cy="0" r="38" fill="#ff9e66" opacity="0" filter="url(#ringGlowCoral)" />
          <!-- Rotating octagonal prism outer frame -->
          <g id="upperJudgeOuter" filter="url(#ringGlowCoral)">
            <polygon points="0,-35 24.7,-24.7 35,0 24.7,24.7 0,35 -24.7,24.7 -35,0 -24.7,-24.7" fill="none" stroke="#ffb375" stroke-width="3" stroke-linejoin="round" />
            <polygon points="0,-29 20.5,-20.5 29,0 20.5,20.5 0,29 -20.5,20.5 -29,0 -20.5,-20.5" fill="none" stroke="#fff2d6" stroke-width="1.3" stroke-dasharray="9 6" opacity="0.88" />
          </g>
          <!-- Inner star reticle -->
          <g id="upperJudgeCore">
            <polygon points="0,-16 14,0 0,16 -14,0" fill="none" stroke="#ffd8a8" stroke-width="1.8" opacity="0.85" />
            <line x1="-10" y1="0" x2="10" y2="0" stroke="#fff6e0" stroke-width="1.6" stroke-linecap="round" opacity="0.9" />
            <line x1="0" y1="-10" x2="0" y2="10" stroke="#fff6e0" stroke-width="1.6" stroke-linecap="round" opacity="0.9" />
            <circle cx="0" cy="0" r="3.4" fill="#fff9eb" />
          </g>
        </g>

        <!-- Lower Judge Receptor: Sea-Cyan Concentric Crystal Target Ring -->
        <g id="lowerJudgeRing" transform="translate(${judgeX}, ${lowerY})">
          <!-- Deep marine contrast backing -->
          <circle cx="0" cy="0" r="37" fill="#091a2c" opacity="0.58" />
          <!-- Press / Hit flash aura -->
          <circle id="lowerJudgeFlash" cx="0" cy="0" r="38" fill="#46f5e6" opacity="0" filter="url(#ringGlowCyan)" />
          <!-- Rotating concentric target outer arcs -->
          <g id="lowerJudgeOuter" filter="url(#ringGlowCyan)">
            <circle cx="0" cy="0" r="34.5" fill="none" stroke="#4df2e3" stroke-width="3" />
            <path d="M -25 -13 A 28 28 0 0 1 25 -13" fill="none" stroke="#dcfffb" stroke-width="1.8" stroke-linecap="round" opacity="0.9" />
            <path d="M 25 13 A 28 28 0 0 1 -25 13" fill="none" stroke="#dcfffb" stroke-width="1.8" stroke-linecap="round" opacity="0.9" />
            <line x1="-39" y1="0" x2="-31" y2="0" stroke="#c8fff9" stroke-width="2.4" stroke-linecap="round" />
            <line x1="31" y1="0" x2="39" y2="0" stroke="#c8fff9" stroke-width="2.4" stroke-linecap="round" />
            <line x1="0" y1="-39" x2="0" y2="-31" stroke="#c8fff9" stroke-width="2.4" stroke-linecap="round" />
            <line x1="0" y1="31" x2="0" y2="39" stroke="#c8fff9" stroke-width="2.4" stroke-linecap="round" />
          </g>
          <!-- Inner crystal target -->
          <g id="lowerJudgeCore">
            <circle cx="0" cy="0" r="16" fill="none" stroke="#9cfcf3" stroke-width="1.8" opacity="0.86" />
            <circle cx="0" cy="0" r="3.6" fill="#ebfffd" />
          </g>
        </g>
      </g>

      <!-- ================= 7. NOTES, HOLD RIBBONS & DUAL CHORDS ================= -->
      <g id="dualChordLayer"></g>
      <g id="holdRibbonLayer"></g>
      <g id="noteGlyphLayer"></g>

      <!-- ================= 8. HIT FX, PARTICLES & JUDGEMENT TEXT ================= -->
      <g id="fxLayer"></g>
      <g id="judgementLayer"></g>

      <!-- ================= 9. FOREGROUND FLOATING PARTICLES ================= -->
      <g id="foregroundParticles"></g>
  `;

  if (wrapSvg) {
    return `<svg id="scene" viewBox="0 0 ${viewBoxWidth} ${viewBoxHeight}" xmlns="http://www.w3.org/2000/svg">${innerMarkup}</svg>`;
  }
  return innerMarkup;
}
