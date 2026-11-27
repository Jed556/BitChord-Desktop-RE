import { TOP_PICK_MOODS, type TopPickMoodId } from '@/data/music/topPicks';

const TWO_PI = Math.PI * 2;
const DEG = Math.PI / 180;

export interface CollagePalette {
  top: string;
  bottom: string;
  eyebrow: string;
}

export const COLLAGE_PALETTES: readonly CollagePalette[] = [
  { top: '#189E52', bottom: '#07401F', eyebrow: '#B8F5CE' },
  { top: '#1E6FD9', bottom: '#092B5C', eyebrow: '#C4DEFF' },
  { top: '#C84B20', bottom: '#4E1706', eyebrow: '#FFD4C2' },
  { top: '#7B2CBF', bottom: '#2A0B4A', eyebrow: '#E2C6FF' },
  { top: '#0D9488', bottom: '#053B36', eyebrow: '#B8F2EC' },
  { top: '#C2185B', bottom: '#4A0721', eyebrow: '#FFC4DC' },
];

export function collagePaletteFor(id: string): CollagePalette {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  return COLLAGE_PALETTES[Math.abs(hash) % COLLAGE_PALETTES.length]!;
}

// ---- Personal Station Art (TopPicksShelf.kt PersonalStationArt) -------------------

interface StationLayer {
  topY: number;
  bottomY: number;
  apexX: number;
  apexY: number;
  startColor: string;
  endColor: string;
}

function stationLayer(index: number, phase: number): StationLayer {
  const wave = Math.sin(TWO_PI * (phase + index * 0.19));
  switch (index) {
    case 0:
      return {
        topY: -0.04,
        bottomY: 0.94,
        apexX: 0.93 + 0.045 * wave,
        apexY: 0.45 + 0.025 * wave,
        startColor: '#FA233B',
        endColor: '#C50F38',
      };
    case 1:
      return {
        topY: 0.08 + 0.025 * wave,
        bottomY: 0.82 - 0.025 * wave,
        apexX: 0.8 + 0.055 * wave,
        apexY: 0.45 - 0.02 * wave,
        startColor: '#FD3850',
        endColor: '#D61840',
      };
    case 2:
      return {
        topY: 0.2 + 0.03 * wave,
        bottomY: 0.7 - 0.03 * wave,
        apexX: 0.65 + 0.06 * wave,
        apexY: 0.45 + 0.025 * wave,
        startColor: '#FF566B',
        endColor: '#E5234B',
      };
    default:
      return {
        topY: 0.31 + 0.035 * wave,
        bottomY: 0.59 - 0.035 * wave,
        apexX: 0.5 + 0.065 * wave,
        apexY: 0.45 - 0.02 * wave,
        startColor: '#FF7889',
        endColor: '#F43658',
      };
  }
}

export function drawPersonalStation(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  phase: number,
): void {
  const bg = ctx.createLinearGradient(0, 0, w, 0);
  bg.addColorStop(0, '#FA233B');
  bg.addColorStop(0.55, '#FB3B57');
  bg.addColorStop(1, '#FE5668');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  for (let index = 0; index < 4; index++) {
    const layer = stationLayer(index, phase);
    const grad = ctx.createLinearGradient(0, h * 0.45, w * layer.apexX, h * layer.apexY);
    grad.addColorStop(0, layer.startColor);
    grad.addColorStop(1, layer.endColor);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, h * layer.topY);
    ctx.lineTo(w * layer.apexX, h * layer.apexY);
    ctx.lineTo(0, h * layer.bottomY);
    ctx.closePath();
    ctx.fill();
  }
}

// ---- Discovery Station Art (TopPicksShelf.kt DiscoveryStationArt) -----------------

interface DiscoveryShard {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x3: number;
  y3: number;
  startColor: string;
  endColor: string;
}

function topShard(index: number, phase: number): DiscoveryShard {
  const w = Math.sin(TWO_PI * (phase + index * 0.21));
  switch (index) {
    case 0:
      return {
        x0: 0,
        y0: -0.02,
        x1: 1.02,
        y1: -0.02,
        x2: 1.02,
        y2: 0.18 + 0.04 * w,
        x3: 0.36 + 0.04 * w,
        y3: 0.3 + 0.03 * w,
        startColor: '#25106E',
        endColor: '#4338CA',
      };
    case 1:
      return {
        x0: 0.36 + 0.04 * w,
        y0: 0.3 + 0.03 * w,
        x1: 1.02,
        y1: 0.14 + 0.04 * w,
        x2: 1.02,
        y2: 0.32 + 0.045 * w,
        x3: 0.62 + 0.05 * w,
        y3: 0.4 + 0.025 * w,
        startColor: '#3B28B8',
        endColor: '#0EA5E9',
      };
    default:
      return {
        x0: 0.62 + 0.05 * w,
        y0: 0.4 + 0.025 * w,
        x1: 1.02,
        y1: 0.28 + 0.045 * w,
        x2: 1.02,
        y2: 0.45 + 0.03 * w,
        x3: 0.88 + 0.055 * w,
        y3: 0.45 + 0.02 * w,
        startColor: '#2563EB',
        endColor: '#2DD4BF',
      };
  }
}

function bottomShard(index: number, phase: number): DiscoveryShard {
  const s = topShard(index, phase);
  return {
    ...s,
    y0: 0.9 - s.y0,
    y1: 0.9 - s.y1,
    y2: 0.9 - s.y2,
    y3: 0.9 - s.y3,
  };
}

export function drawDiscoveryStation(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  phase: number,
): void {
  ctx.fillStyle = '#180848';
  ctx.fillRect(0, 0, w, h);

  for (let index = 0; index < 3; index++) {
    for (const shard of [topShard(index, phase), bottomShard(index, phase)]) {
      const grad = ctx.createLinearGradient(w * shard.x0, h * shard.y0, w, h * shard.y2);
      grad.addColorStop(0, shard.startColor);
      grad.addColorStop(1, shard.endColor);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(w * shard.x0, h * shard.y0);
      ctx.lineTo(w * shard.x1, h * shard.y1);
      ctx.lineTo(w * shard.x2, h * shard.y2);
      ctx.lineTo(w * shard.x3, h * shard.y3);
      ctx.closePath();
      ctx.fill();
    }
  }

  const arrowWave = Math.sin(TWO_PI * phase);
  const apexX = 0.88 + 0.055 * arrowWave;
  const apexY = 0.45 + 0.02 * arrowWave;
  const arrowGrad = ctx.createLinearGradient(0, h * 0.45, w * apexX, h * apexY);
  arrowGrad.addColorStop(0, '#AF52DE');
  arrowGrad.addColorStop(0.55, '#7828C8');
  arrowGrad.addColorStop(1, '#4B1096');
  ctx.fillStyle = arrowGrad;
  ctx.beginPath();
  ctx.moveTo(0, h * -0.02);
  ctx.lineTo(w * apexX, h * apexY);
  ctx.lineTo(0, h * 0.92);
  ctx.closePath();
  ctx.fill();
}

// ---- Mood Art & 28 Animated Vector Emblems (TopPicksShelf.kt drawEmblem) ----------

export function moodPeriodMs(mood: TopPickMoodId): number {
  switch (mood) {
    case 'ENERGY':
    case 'FITNESS':
    case 'SPORTS':
      return 4800;
    case 'LOVE':
    case 'PARTY':
    case 'GAMING':
      return 5200;
    case 'RELAX':
    case 'SLEEP':
    case 'WELLBEING':
      return 8500;
    default:
      return 6800;
  }
}

function setStroke(
  ctx: CanvasRenderingContext2D,
  strokeWidth: number,
  alpha = 1,
  cap: CanvasLineCap = 'round',
  join: CanvasLineJoin = 'round',
): void {
  ctx.strokeStyle = `rgba(255, 255, 255, ${Math.max(0, Math.min(1, alpha))})`;
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = cap;
  ctx.lineJoin = join;
}

function strokeCircle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  strokeWidth: number,
  alpha = 1,
): void {
  if (r <= 0) return;
  setStroke(ctx, strokeWidth, alpha);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TWO_PI);
  ctx.stroke();
}

function strokeArcDeg(
  ctx: CanvasRenderingContext2D,
  left: number,
  top: number,
  width: number,
  height: number,
  startDeg: number,
  sweepDeg: number,
  strokeWidth: number,
  alpha = 1,
): void {
  if (width <= 0 || height <= 0) return;
  setStroke(ctx, strokeWidth, alpha);
  ctx.beginPath();
  ctx.ellipse(
    left + width / 2,
    top + height / 2,
    width / 2,
    height / 2,
    0,
    startDeg * DEG,
    (startDeg + sweepDeg) * DEG,
    sweepDeg < 0,
  );
  ctx.stroke();
}

function strokeRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  strokeWidth: number,
  alpha = 1,
): void {
  setStroke(ctx, strokeWidth, alpha);
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.stroke();
}

function strokeLine(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  strokeWidth: number,
  alpha = 1,
): void {
  setStroke(ctx, strokeWidth, alpha);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function withScaleAt(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  px: number,
  py: number,
  fn: () => void,
): void {
  ctx.save();
  ctx.translate(px, py);
  ctx.scale(sx, sy);
  ctx.translate(-px, -py);
  fn();
  ctx.restore();
}

function withTransformAt(
  ctx: CanvasRenderingContext2D,
  opts: { tx?: number; ty?: number; rotDeg?: number; scale?: number; px: number; py: number },
  fn: () => void,
): void {
  ctx.save();
  if (opts.tx || opts.ty) ctx.translate(opts.tx ?? 0, opts.ty ?? 0);
  ctx.translate(opts.px, opts.py);
  if (opts.rotDeg) ctx.rotate(opts.rotDeg * DEG);
  if (opts.scale !== undefined && opts.scale !== 1) ctx.scale(opts.scale, opts.scale);
  ctx.translate(-opts.px, -opts.py);
  fn();
  ctx.restore();
}

function drawHeartOutline(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
  stroke: number,
  alpha = 1,
): void {
  setStroke(ctx, stroke, alpha);
  ctx.beginPath();
  ctx.moveTo(cx, cy + s * 0.23);
  ctx.bezierCurveTo(
    cx - s * 0.04,
    cy + s * 0.14,
    cx - s * 0.25,
    cy + s * 0.03,
    cx - s * 0.25,
    cy - s * 0.1,
  );
  ctx.bezierCurveTo(
    cx - s * 0.25,
    cy - s * 0.22,
    cx - s * 0.07,
    cy - s * 0.25,
    cx,
    cy - s * 0.11,
  );
  ctx.bezierCurveTo(
    cx + s * 0.07,
    cy - s * 0.25,
    cx + s * 0.25,
    cy - s * 0.22,
    cx + s * 0.25,
    cy - s * 0.1,
  );
  ctx.bezierCurveTo(
    cx + s * 0.25,
    cy + s * 0.03,
    cx + s * 0.04,
    cy + s * 0.14,
    cx,
    cy + s * 0.23,
  );
  ctx.closePath();
  ctx.stroke();
}

function drawSparkleStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  stroke: number,
  alpha = 1,
): void {
  const k = r * 0.26;
  setStroke(ctx, stroke, alpha);
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.quadraticCurveTo(cx + k, cy - k, cx + r, cy);
  ctx.quadraticCurveTo(cx + k, cy + k, cx, cy + r);
  ctx.quadraticCurveTo(cx - k, cy + k, cx - r, cy);
  ctx.quadraticCurveTo(cx - k, cy - k, cx, cy - r);
  ctx.closePath();
  ctx.stroke();
}

function drawMiniStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  stroke: number,
  alpha: number,
): void {
  strokeLine(ctx, cx - r, cy, cx + r, cy, stroke, alpha);
  strokeLine(ctx, cx, cy - r, cx, cy + r, stroke, alpha);
}

function drawZ(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  half: number,
  stroke: number,
  alpha = 1,
): void {
  setStroke(ctx, stroke, alpha);
  ctx.beginPath();
  ctx.moveTo(cx - half, cy - half);
  ctx.lineTo(cx + half, cy - half);
  ctx.lineTo(cx - half, cy + half);
  ctx.lineTo(cx + half, cy + half);
  ctx.stroke();
}

export function drawMoodArt(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  moodId: TopPickMoodId,
  phase: number,
  still = false,
): void {
  const mood = TOP_PICK_MOODS[moodId] ?? TOP_PICK_MOODS.FEEL_GOOD;
  ctx.fillStyle = mood.background;
  ctx.fillRect(0, 0, w, h);

  const s = Math.min(w, h);
  const stroke = s * 0.015;
  const cx = w * 0.5;
  const cy = h * (Math.abs(w - h) < 1 ? 0.46 : 0.42);
  const p = still ? 0 : phase;
  const wave = Math.sin(TWO_PI * p);
  const cosWave = Math.cos(TWO_PI * p);

  switch (moodId) {
    case 'ENERGY': {
      const scale = 1 + 0.055 * wave;
      withTransformAt(ctx, { rotDeg: 2.5 * wave, scale, px: cx, py: cy }, () => {
        setStroke(ctx, stroke * 1.15, 1);
        ctx.beginPath();
        ctx.moveTo(cx + s * 0.05, cy - s * 0.25);
        ctx.lineTo(cx - s * 0.14, cy + s * 0.02);
        ctx.lineTo(cx - s * 0.01, cy + s * 0.02);
        ctx.lineTo(cx - s * 0.06, cy + s * 0.25);
        ctx.lineTo(cx + s * 0.14, cy - s * 0.02);
        ctx.lineTo(cx + s * 0.01, cy - s * 0.02);
        ctx.closePath();
        ctx.stroke();
      });
      break;
    }

    case 'RELAX': {
      for (let row = -1; row <= 1; row++) {
        const y0 = cy + row * s * 0.1;
        const amp = s * 0.042;
        const left = cx - s * 0.26;
        const span = s * 0.52;
        const rowShift = p * TWO_PI + row * 0.9;
        setStroke(ctx, stroke * 1.15, 0.95 - Math.abs(row) * 0.12);
        ctx.beginPath();
        const steps = 32;
        for (let step = 0; step <= steps; step++) {
          const t = step / steps;
          const x = left + span * t;
          const y = y0 + Math.sin(t * TWO_PI * 1.5 + rowShift) * amp;
          if (step === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      break;
    }

    case 'FEELING_BLUE': {
      const dropY = cy - s * 0.05 + s * 0.022 * wave;
      const r = s * 0.12;
      setStroke(ctx, stroke * 1.15, 1);
      ctx.beginPath();
      ctx.moveTo(cx, dropY - s * 0.19);
      ctx.quadraticCurveTo(cx + r * 1.15, dropY - s * 0.02, cx + r, dropY + s * 0.06);
      ctx.bezierCurveTo(
        cx + r,
        dropY + s * 0.15,
        cx - r,
        dropY + s * 0.15,
        cx - r,
        dropY + s * 0.06,
      );
      ctx.quadraticCurveTo(cx - r * 1.15, dropY - s * 0.02, cx, dropY - s * 0.19);
      ctx.closePath();
      ctx.stroke();

      const ripple1 = 1 + 0.12 * ((1 + wave) * 0.5);
      const ripple2 = 1 + 0.12 * ((1 - wave) * 0.5);
      strokeArcDeg(
        ctx,
        cx - s * 0.17 * ripple1,
        cy + s * 0.16,
        s * 0.34 * ripple1,
        s * 0.06,
        10,
        160,
        stroke * 0.95,
        0.75,
      );
      strokeArcDeg(
        ctx,
        cx - s * 0.24 * ripple2,
        cy + s * 0.21,
        s * 0.48 * ripple2,
        s * 0.075,
        15,
        150,
        stroke * 0.85,
        0.48,
      );
      break;
    }

    case 'FEEL_GOOD': {
      const coreR = s * (0.115 + 0.008 * wave);
      strokeCircle(ctx, cx, cy, coreR, stroke * 1.15, 1);
      const rot = p * 45;
      for (let i = 0; i < 8; i++) {
        const a = (i * 45 + rot) * DEG;
        const pulse = i % 2 === 0 ? wave : -wave;
        const r0 = s * 0.16;
        const r1 = s * (0.235 + 0.018 * pulse);
        strokeLine(
          ctx,
          cx + Math.cos(a) * r0,
          cy + Math.sin(a) * r0,
          cx + Math.cos(a) * r1,
          cy + Math.sin(a) * r1,
          stroke * 1.15,
          1,
        );
      }
      break;
    }

    case 'FOCUS': {
      const rOuter = s * (0.23 + 0.014 * wave);
      const rMid = s * (0.145 - 0.01 * wave);
      const rInner = s * (0.06 + 0.008 * cosWave);
      strokeCircle(ctx, cx, cy, rOuter, stroke * 1.1, 0.95);
      strokeCircle(ctx, cx, cy, rMid, stroke * 1.05, 0.85);
      strokeCircle(ctx, cx, cy, rInner, stroke * 1.15, 1);
      const tickIn = rOuter - s * 0.03;
      const tickOut = rOuter + s * 0.03;
      for (let i = 0; i < 4; i++) {
        const a = i * 90 * DEG;
        strokeLine(
          ctx,
          cx + Math.cos(a) * tickIn,
          cy + Math.sin(a) * tickIn,
          cx + Math.cos(a) * tickOut,
          cy + Math.sin(a) * tickOut,
          stroke,
          0.85,
        );
      }
      break;
    }

    case 'HEARTBREAK': {
      const scale = 1 + 0.035 * wave;
      withScaleAt(ctx, scale, scale, cx, cy, () => {
        drawHeartOutline(ctx, cx, cy, s, stroke * 1.15, 1);
        setStroke(ctx, stroke * 1.1, 1);
        ctx.beginPath();
        ctx.moveTo(cx + s * 0.01, cy - s * 0.11);
        ctx.lineTo(cx - s * 0.035, cy - s * 0.02);
        ctx.lineTo(cx + s * 0.03, cy + s * 0.055);
        ctx.lineTo(cx - s * 0.02, cy + s * 0.14);
        ctx.lineTo(cx, cy + s * 0.22);
        ctx.stroke();
      });
      break;
    }

    case 'LOVE': {
      const beat = Math.pow(Math.max(0, Math.sin(TWO_PI * p)), 3);
      const scale = 1 + 0.075 * beat;
      withScaleAt(ctx, scale, scale, cx, cy, () => {
        drawHeartOutline(ctx, cx, cy, s, stroke * 1.15, 1);
      });
      const echoScale = 1.18 + 0.09 * beat;
      withScaleAt(ctx, echoScale, echoScale, cx, cy, () => {
        drawHeartOutline(ctx, cx, cy, s, stroke * 0.85, 0.38);
      });
      break;
    }

    case 'AFTER_HOURS': {
      const outerR = s * 0.19;
      withTransformAt(ctx, { rotDeg: 4 * wave, px: cx, py: cy }, () => {
        strokeArcDeg(
          ctx,
          cx - outerR,
          cy - outerR,
          outerR * 2,
          outerR * 2,
          45,
          255,
          stroke * 1.15,
          1,
        );
        const innerR = outerR * 0.78;
        strokeArcDeg(
          ctx,
          cx + s * 0.065 - innerR,
          cy - s * 0.04 - innerR,
          innerR * 2,
          innerR * 2,
          72,
          210,
          stroke * 1.05,
          0.92,
        );
      });
      drawMiniStar(
        ctx,
        cx + s * 0.16,
        cy - s * 0.13,
        s * (0.028 + 0.007 * wave),
        stroke * 0.95,
        0.92,
      );
      drawMiniStar(
        ctx,
        cx + s * 0.21,
        cy + s * 0.02,
        s * (0.019 - 0.005 * wave),
        stroke * 0.85,
        0.72,
      );
      break;
    }

    case 'ALONE_TIME': {
      const scale = 1 + 0.03 * wave;
      withScaleAt(ctx, scale, scale, cx, cy, () => {
        const bandR = s * 0.19;
        strokeArcDeg(
          ctx,
          cx - bandR,
          cy - bandR + s * 0.02,
          bandR * 2,
          bandR * 2,
          180,
          180,
          stroke * 1.15,
          1,
        );
        const cupW = s * 0.065;
        const cupH = s * 0.13;
        strokeRoundRect(
          ctx,
          cx - bandR - cupW * 0.45,
          cy - s * 0.01,
          cupW,
          cupH,
          cupW * 0.45,
          stroke * 1.15,
          1,
        );
        strokeRoundRect(
          ctx,
          cx + bandR - cupW * 0.55,
          cy - s * 0.01,
          cupW,
          cupH,
          cupW * 0.45,
          stroke * 1.15,
          1,
        );
      });
      break;
    }

    case 'CHILL': {
      const r = s * (0.21 + 0.01 * wave);
      const rot = p * 30;
      for (let i = 0; i < 3; i++) {
        const a = (i * 60 + rot) * DEG;
        const dx = Math.cos(a) * r;
        const dy = Math.sin(a) * r;
        strokeLine(ctx, cx - dx, cy - dy, cx + dx, cy + dy, stroke * 1.1, 1);
        for (const sign of [-1, 1]) {
          const bx = cx + dx * 0.62 * sign;
          const by = cy + dy * 0.62 * sign;
          for (const branchSign of [-1, 1]) {
            const ba = a + (branchSign * 45 + (sign < 0 ? 180 : 0)) * DEG;
            strokeLine(
              ctx,
              bx,
              by,
              bx + Math.cos(ba) * s * 0.055,
              by + Math.sin(ba) * s * 0.055,
              stroke * 0.95,
              0.9,
            );
          }
        }
      }
      break;
    }

    case 'COMMUTING': {
      const topY = cy - s * 0.19;
      const botY = cy + s * 0.21;
      strokeLine(ctx, cx - s * 0.055, topY, cx - s * 0.22, botY, stroke * 1.15, 1);
      strokeLine(ctx, cx + s * 0.055, topY, cx + s * 0.22, botY, stroke * 1.15, 1);
      for (let i = 0; i < 3; i++) {
        const t0 = (i + p) % 3;
        const yA = topY + (botY - topY) * ((t0 * 0.28) / 0.9);
        const yB = Math.min(botY, yA + s * 0.065);
        if (yA < botY - s * 0.02) {
          strokeLine(ctx, cx, yA, cx, yB, stroke * 1.05, 0.9);
        }
      }
      break;
    }

    case 'EATING_COOKING': {
      const baseY = cy + s * 0.13;
      const domeR = s * 0.18;
      strokeArcDeg(
        ctx,
        cx - domeR,
        baseY - domeR,
        domeR * 2,
        domeR * 2,
        180,
        180,
        stroke * 1.15,
        1,
      );
      strokeLine(ctx, cx - s * 0.23, baseY, cx + s * 0.23, baseY, stroke * 1.15, 1);
      strokeCircle(ctx, cx, baseY - domeR - s * 0.028, s * 0.024, stroke * 1.05, 1);
      for (let col = -1; col <= 1; col++) {
        const sx = cx + col * s * 0.085;
        const sy0 = baseY - domeR - s * 0.07;
        setStroke(ctx, stroke * 0.95, 0.85);
        ctx.beginPath();
        ctx.moveTo(sx, sy0);
        ctx.quadraticCurveTo(
          sx + s * 0.022 * Math.sin(TWO_PI * p + col),
          sy0 - s * 0.045,
          sx,
          sy0 - s * 0.09,
        );
        ctx.stroke();
      }
      break;
    }

    case 'EVENING': {
      const horizonY = cy + s * 0.07;
      const sunR = s * (0.15 + 0.008 * wave);
      strokeArcDeg(
        ctx,
        cx - sunR,
        horizonY - sunR,
        sunR * 2,
        sunR * 2,
        180,
        180,
        stroke * 1.15,
        1,
      );
      strokeLine(ctx, cx - s * 0.25, horizonY, cx + s * 0.25, horizonY, stroke * 1.15, 1);
      strokeLine(
        ctx,
        cx - s * (0.17 + 0.015 * wave),
        horizonY + s * 0.06,
        cx + s * (0.17 + 0.015 * wave),
        horizonY + s * 0.06,
        stroke,
        0.78,
      );
      strokeLine(
        ctx,
        cx - s * (0.1 - 0.012 * wave),
        horizonY + s * 0.115,
        cx + s * (0.1 - 0.012 * wave),
        horizonY + s * 0.115,
        stroke * 0.9,
        0.55,
      );
      break;
    }

    case 'FITNESS': {
      const lift = s * 0.02 * wave;
      withTransformAt(ctx, { ty: -lift, rotDeg: 2 * wave, px: cx, py: cy }, () => {
        strokeLine(ctx, cx - s * 0.12, cy, cx + s * 0.12, cy, stroke * 1.2, 1);
        const outerW = s * 0.045;
        const outerH = s * 0.2;
        const innerW = s * 0.04;
        const innerH = s * 0.13;
        for (const sign of [-1, 1]) {
          const ix = cx + sign * s * 0.14 - (sign > 0 ? 0 : innerW);
          const ox = cx + sign * s * 0.195 - (sign > 0 ? 0 : outerW);
          strokeRoundRect(ctx, ix, cy - innerH / 2, innerW, innerH, innerW * 0.4, stroke * 1.1, 1);
          strokeRoundRect(
            ctx,
            ox,
            cy - outerH / 2,
            outerW,
            outerH,
            outerW * 0.4,
            stroke * 1.1,
            0.92,
          );
        }
      });
      break;
    }

    case 'GAMING': {
      const scale = 1 + 0.035 * wave;
      withScaleAt(ctx, scale, scale, cx, cy, () => {
        const px = cx - s * 0.1;
        const arm = s * 0.105;
        const half = s * 0.034;
        setStroke(ctx, stroke * 1.15, 1);
        ctx.beginPath();
        ctx.moveTo(px - half, cy - arm);
        ctx.lineTo(px + half, cy - arm);
        ctx.lineTo(px + half, cy - half);
        ctx.lineTo(px + arm, cy - half);
        ctx.lineTo(px + arm, cy + half);
        ctx.lineTo(px + half, cy + half);
        ctx.lineTo(px + half, cy + arm);
        ctx.lineTo(px - half, cy + arm);
        ctx.lineTo(px - half, cy + half);
        ctx.lineTo(px - arm, cy + half);
        ctx.lineTo(px - arm, cy - half);
        ctx.lineTo(px - half, cy - half);
        ctx.closePath();
        ctx.stroke();

        strokeCircle(ctx, cx + s * 0.15, cy - s * 0.045, s * 0.036, stroke * 1.15, 1);
        strokeCircle(ctx, cx + s * 0.085, cy + s * 0.045, s * 0.036, stroke * 1.15, 0.9);
      });
      break;
    }

    case 'HOME': {
      const scale = 1 + 0.028 * wave;
      withScaleAt(ctx, scale, scale, cx, cy, () => {
        const roofW = s * 0.22;
        const eaveY = cy - s * 0.02;
        const baseY = cy + s * 0.19;
        setStroke(ctx, stroke * 1.15, 1);
        ctx.beginPath();
        ctx.moveTo(cx - roofW, eaveY);
        ctx.lineTo(cx, cy - s * 0.21);
        ctx.lineTo(cx + roofW, eaveY);
        ctx.stroke();

        const wallW = s * 0.165;
        ctx.beginPath();
        ctx.moveTo(cx - wallW, eaveY - s * 0.01);
        ctx.lineTo(cx - wallW, baseY);
        ctx.lineTo(cx + wallW, baseY);
        ctx.lineTo(cx + wallW, eaveY - s * 0.01);
        ctx.stroke();

        const winS = s * 0.075;
        strokeRoundRect(
          ctx,
          cx - winS / 2,
          cy + s * 0.035,
          winS,
          winS,
          s * 0.015,
          stroke,
          0.9,
        );
      });
      break;
    }

    case 'MORNING': {
      const horizonY = cy + s * 0.11;
      const sunR = s * (0.135 + 0.008 * wave);
      strokeArcDeg(
        ctx,
        cx - sunR,
        horizonY - sunR,
        sunR * 2,
        sunR * 2,
        180,
        180,
        stroke * 1.15,
        1,
      );
      strokeLine(ctx, cx - s * 0.24, horizonY, cx + s * 0.24, horizonY, stroke * 1.15, 1);
      for (let i = 0; i < 5; i++) {
        const a = (195 + i * 37.5) * DEG;
        const r0 = sunR + s * 0.038;
        const r1 = r0 + s * (0.055 + 0.012 * Math.sin(TWO_PI * p + i));
        strokeLine(
          ctx,
          cx + Math.cos(a) * r0,
          horizonY + Math.sin(a) * r0,
          cx + Math.cos(a) * r1,
          horizonY + Math.sin(a) * r1,
          stroke * 1.05,
          0.95,
        );
      }
      break;
    }

    case 'MOTIVATION': {
      const poleX = cx - s * 0.14;
      strokeLine(ctx, poleX, cy - s * 0.22, poleX, cy + s * 0.23, stroke * 1.15, 1);
      const topY = cy - s * 0.2;
      const flagH = s * 0.18;
      const flagW = s * 0.28;
      const flutter = s * 0.022 * wave;
      setStroke(ctx, stroke * 1.15, 1);
      ctx.beginPath();
      ctx.moveTo(poleX, topY);
      ctx.quadraticCurveTo(
        poleX + flagW * 0.5,
        topY + flutter,
        poleX + flagW,
        topY + flagH * 0.5,
      );
      ctx.quadraticCurveTo(
        poleX + flagW * 0.5,
        topY + flagH + flutter,
        poleX,
        topY + flagH,
      );
      ctx.stroke();
      break;
    }

    case 'OUTDOORS': {
      const baseY = cy + s * 0.18;
      setStroke(ctx, stroke * 1.15, 1);
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.25, baseY);
      ctx.lineTo(cx - s * 0.05, cy - s * 0.19);
      ctx.lineTo(cx + s * 0.06, cy + s * 0.02);
      ctx.lineTo(cx + s * 0.14, cy - s * 0.1);
      ctx.lineTo(cx + s * 0.26, baseY);
      ctx.closePath();
      ctx.stroke();
      strokeCircle(
        ctx,
        cx + s * 0.16,
        cy - s * 0.19,
        s * (0.042 + 0.005 * wave),
        stroke * 1.05,
        0.92,
      );
      break;
    }

    case 'PARTY': {
      drawSparkleStar(
        ctx,
        cx - s * 0.04,
        cy - s * 0.01,
        s * (0.19 + 0.018 * wave),
        stroke * 1.15,
        1,
      );
      drawSparkleStar(
        ctx,
        cx + s * 0.16,
        cy - s * 0.14,
        s * (0.075 - 0.01 * wave),
        stroke,
        0.9,
      );
      drawSparkleStar(
        ctx,
        cx + s * 0.14,
        cy + s * 0.14,
        s * (0.055 + 0.008 * cosWave),
        stroke * 0.9,
        0.78,
      );
      break;
    }

    case 'SLEEP': {
      const drift = s * 0.015 * wave;
      drawZ(ctx, cx - s * 0.08, cy + s * 0.09 + drift, s * 0.095, stroke * 1.15, 1);
      drawZ(ctx, cx + s * 0.05, cy - s * 0.04 - drift * 0.6, s * 0.068, stroke * 1.05, 0.88);
      drawZ(ctx, cx + s * 0.15, cy - s * 0.15 + drift * 0.8, s * 0.045, stroke * 0.95, 0.72);
      break;
    }

    case 'SOCIAL': {
      const bob = s * 0.014 * wave;
      strokeRoundRect(
        ctx,
        cx - s * 0.22,
        cy - s * 0.16 + bob,
        s * 0.28,
        s * 0.2,
        s * 0.055,
        stroke * 1.15,
        1,
      );
      strokeRoundRect(
        ctx,
        cx - s * 0.04,
        cy - s * 0.02 - bob,
        s * 0.26,
        s * 0.19,
        s * 0.055,
        stroke * 1.05,
        0.88,
      );
      break;
    }

    case 'SPORTS': {
      const scale = 1 + 0.032 * wave;
      withScaleAt(ctx, scale, scale, cx, cy, () => {
        const cupW = s * 0.24;
        const topY = cy - s * 0.19;
        strokeLine(ctx, cx - cupW / 2, topY, cx + cupW / 2, topY, stroke * 1.15, 1);
        strokeArcDeg(
          ctx,
          cx - cupW / 2,
          topY - cupW * 0.15,
          cupW,
          cupW * 1.1,
          0,
          180,
          stroke * 1.15,
          1,
        );
        const handleR = s * 0.055;
        strokeArcDeg(
          ctx,
          cx - cupW / 2 - handleR,
          topY + s * 0.02,
          handleR * 2,
          handleR * 2,
          90,
          180,
          stroke,
          0.9,
        );
        strokeArcDeg(
          ctx,
          cx + cupW / 2 - handleR,
          topY + s * 0.02,
          handleR * 2,
          handleR * 2,
          -90,
          180,
          stroke,
          0.9,
        );
        const stemTop = topY + cupW * 0.4;
        const baseY = cy + s * 0.21;
        strokeLine(ctx, cx, stemTop, cx, baseY, stroke * 1.15, 1);
        strokeLine(ctx, cx - s * 0.1, baseY, cx + s * 0.1, baseY, stroke * 1.15, 1);
      });
      break;
    }

    case 'SUMMERTIME': {
      const scale = 1 + 0.03 * wave;
      withScaleAt(ctx, scale, scale, cx, cy, () => {
        const lensW = s * 0.17;
        const lensH = s * 0.13;
        const gap = s * 0.035;
        strokeRoundRect(
          ctx,
          cx - gap - lensW,
          cy - lensH / 2,
          lensW,
          lensH,
          lensH * 0.35,
          stroke * 1.15,
          1,
        );
        strokeRoundRect(
          ctx,
          cx + gap,
          cy - lensH / 2,
          lensW,
          lensH,
          lensH * 0.35,
          stroke * 1.15,
          1,
        );
        strokeLine(
          ctx,
          cx - gap,
          cy - lensH * 0.18,
          cx + gap,
          cy - lensH * 0.18,
          stroke * 1.15,
          1,
        );
        strokeLine(
          ctx,
          cx - gap - lensW,
          cy - lensH * 0.2,
          cx - gap - lensW - s * 0.04,
          cy - lensH * 0.35,
          stroke * 1.1,
          0.9,
        );
        strokeLine(
          ctx,
          cx + gap + lensW,
          cy - lensH * 0.2,
          cx + gap + lensW + s * 0.04,
          cy - lensH * 0.35,
          stroke * 1.1,
          0.9,
        );
      });
      break;
    }

    case 'HOLIDAY': {
      const scale = 1 + 0.03 * wave;
      withScaleAt(ctx, scale, scale, cx, cy, () => {
        setStroke(ctx, stroke * 1.15, 1);
        ctx.beginPath();
        ctx.moveTo(cx, cy - s * 0.21);
        ctx.lineTo(cx - s * 0.13, cy - s * 0.03);
        ctx.lineTo(cx - s * 0.06, cy - s * 0.03);
        ctx.lineTo(cx - s * 0.19, cy + s * 0.14);
        ctx.lineTo(cx + s * 0.19, cy + s * 0.14);
        ctx.lineTo(cx + s * 0.06, cy - s * 0.03);
        ctx.lineTo(cx + s * 0.13, cy - s * 0.03);
        ctx.closePath();
        ctx.stroke();

        strokeLine(ctx, cx, cy + s * 0.14, cx, cy + s * 0.22, stroke * 1.15, 1);
        drawMiniStar(ctx, cx, cy - s * 0.245, s * 0.025, stroke, 0.95);
      });
      break;
    }

    case 'WEEKEND': {
      const r = s * 0.032;
      const spacing = s * 0.068;
      for (let i = 0; i < 7; i++) {
        const x = cx + (i - 3) * spacing;
        const weekend = i >= 5;
        const lift = weekend ? s * 0.028 * (0.6 + 0.4 * wave) : 0;
        const rad = weekend ? r * 1.25 : r * 0.85;
        strokeCircle(ctx, x, cy - lift, rad, stroke * (weekend ? 1.15 : 0.95), weekend ? 1 : 0.6);
      }
      break;
    }

    case 'WELLBEING': {
      const baseY = cy + s * 0.1;
      const hPet = s * (0.24 + 0.012 * wave);
      const wPet = s * 0.095;
      setStroke(ctx, stroke * 1.15, 1);
      ctx.beginPath();
      ctx.moveTo(cx, baseY);
      ctx.quadraticCurveTo(cx - wPet, baseY - hPet * 0.55, cx, baseY - hPet);
      ctx.quadraticCurveTo(cx + wPet, baseY - hPet * 0.55, cx, baseY);
      ctx.closePath();
      ctx.stroke();

      for (const sign of [-1, 1]) {
        setStroke(ctx, stroke * 1.05, 0.9);
        ctx.beginPath();
        ctx.moveTo(cx, baseY);
        ctx.quadraticCurveTo(
          cx + sign * s * 0.04,
          baseY - hPet * 0.65,
          cx + sign * s * 0.19,
          baseY - hPet * 0.55,
        );
        ctx.quadraticCurveTo(cx + sign * s * 0.18, baseY - s * 0.01, cx, baseY);
        ctx.closePath();
        ctx.stroke();
      }
      break;
    }

    case 'WORK': {
      const scale = 1 + 0.025 * wave;
      withScaleAt(ctx, scale, scale, cx, cy, () => {
        const bw = s * 0.36;
        const bh = s * 0.25;
        const top = cy - bh * 0.38;
        strokeRoundRect(ctx, cx - bw / 2, top, bw, bh, s * 0.035, stroke * 1.15, 1);
        const hw = s * 0.13;
        const hh = s * 0.065;
        strokeArcDeg(
          ctx,
          cx - hw / 2,
          top - hh,
          hw,
          hh * 2,
          180,
          180,
          stroke * 1.15,
          1,
        );
        strokeLine(
          ctx,
          cx - bw / 2,
          top + bh * 0.45,
          cx + bw / 2,
          top + bh * 0.45,
          stroke,
          0.85,
        );
      });
      break;
    }
  }
}
