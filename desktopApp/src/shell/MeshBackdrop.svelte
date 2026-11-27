<script lang="ts">
  import { onMount } from 'svelte';
  import { useDesktopPreferences } from '@/desktop/preferences';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { useReducedMotion } from '@/data/spotify/canvas';
  import { GRID, meshPalette, type Rgb } from '@/lib/meshPalette';
  import { useDocumentVisible } from '@/lib/documentVisibility.svelte';

  let { artworkUrl, playing }: { artworkUrl: string | null; playing: boolean } = $props();

  const preferences = readableStore(useDesktopPreferences);
  const p = $derived($preferences.values);

  let canvasEl = $state<HTMLCanvasElement>();
  let fallback = $state(false);
  let generation = $state(0);

  const FRAME_MS = 1000 / 30;
  const FADE_MS = 1200;
  const FALLBACK: Rgb[] = Array.from({ length: GRID * GRID }, () => [52, 52, 56]);

  const BLOBS = Array.from({ length: GRID * GRID }, (_, i) => {
    const row = Math.floor(i / GRID);
    const col = i % GRID;
    const spread = (n: number) => -0.1 + ((n + 0.5) / GRID) * 1.2;
    const seed = (n: number) => (((Math.sin(i * 12.9898 + n * 78.233) * 43758.5453) % 1) + 1) % 1;
    return {
      x: spread(GRID - 1 - row),
      y: spread(col),
      phase: [seed(1), seed(2), seed(3)].map((v) => v * Math.PI * 2) as [number, number, number],
      speed: [0.07 + seed(4) * 0.06, 0.06 + seed(5) * 0.06, 0.05 + seed(6) * 0.04] as [
        number,
        number,
        number,
      ],
    };
  });

  function blobsAt(seconds: number): [number, number, number][] {
    return BLOBS.map(({ x, y, phase: [px, py, pr], speed: [sx, sy, sr] }) => [
      x + 0.16 * Math.sin(seconds * sx + px),
      y + 0.2 * Math.cos(seconds * sy + py),
      0.62 * (0.85 + 0.2 * Math.sin(seconds * sr + pr)),
    ]);
  }

  function mix(from: Rgb[], to: Rgb[], k: number): Rgb[] {
    return to.map((c, i) => c.map((v, j) => from[i]![j]! + (v - from[i]![j]!) * k) as Rgb);
  }

  function average(cells: Rgb[]): Rgb {
    const sum = cells.reduce<Rgb>((a, c) => [a[0] + c[0], a[1] + c[1], a[2] + c[2]], [0, 0, 0]);
    return sum.map((v) => v / cells.length) as Rgb;
  }

  interface Renderer {
    draw: (cells: Rgb[], seconds: number) => void;
    dispose: () => void;
  }

  const VERTEX = `attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;
  const FRAGMENT = `
precision highp float;
uniform vec2 uRes;
uniform vec3 uBase;
uniform vec3 uCol[${GRID * GRID}];
uniform vec3 uBlob[${GRID * GRID}];
uniform float uFrame;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031 + uFrame * 0.0137);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  float side = max(uRes.x, uRes.y);
  vec3 sum = pow(uBase, vec3(2.2)) * 0.35;
  float weight = 0.35;
  for (int i = 0; i < ${GRID * GRID}; i++) {
    float d = distance(px, uBlob[i].xy * uRes) / (uBlob[i].z * side);
    float w = exp(-4.0 * d * d);
    sum += pow(uCol[i], vec3(2.2)) * w;
    weight += w;
  }
  vec3 color = pow(sum / weight, vec3(1.0 / 2.2));
  color += (hash(gl_FragCoord.xy) + hash(gl_FragCoord.yx + 17.0) - 1.0) / 255.0;
  gl_FragColor = vec4(color, 1.0);
}`;

  function webglRenderer(canvas: HTMLCanvasElement): Renderer | null {
    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      powerPreference: 'low-power',
    });
    if (!gl) return null;
    const shader = (type: number, source: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (gl.getShaderParameter(s, gl.COMPILE_STATUS)) return s;
      gl.deleteShader(s);
      return null;
    };
    const vs = shader(gl.VERTEX_SHADER, VERTEX);
    const fs = shader(gl.FRAGMENT_SHADER, FRAGMENT);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return null;
    }
    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }

    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    const uRes = gl.getUniformLocation(program, 'uRes');
    const uBase = gl.getUniformLocation(program, 'uBase');
    const uFrame = gl.getUniformLocation(program, 'uFrame');
    const uCol = Array.from({ length: GRID * GRID }, (_, i) =>
      gl.getUniformLocation(program, `uCol[${i}]`),
    );
    const uBlob = Array.from({ length: GRID * GRID }, (_, i) =>
      gl.getUniformLocation(program, `uBlob[${i}]`),
    );
    const pLoc = gl.getAttribLocation(program, 'p');

    let frameCount = 0;

    return {
      draw(cells, seconds) {
        const w = canvas.clientWidth || 100;
        const h = canvas.clientHeight || 100;
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
        gl.viewport(0, 0, w, h);
        gl.useProgram(program);
        gl.bindBuffer(gl.ARRAY_BUFFER, quad);
        gl.enableVertexAttribArray(pLoc);
        gl.vertexAttribPointer(pLoc, 2, gl.FLOAT, false, 0, 0);

        gl.uniform2f(uRes, w, h);
        const base = average(cells);
        gl.uniform3f(uBase, base[0] / 255, base[1] / 255, base[2] / 255);
        gl.uniform1f(uFrame, frameCount++);

        cells.forEach((c, i) => {
          if (uCol[i]) gl.uniform3f(uCol[i], c[0] / 255, c[1] / 255, c[2] / 255);
        });
        blobsAt(seconds).forEach((b, i) => {
          if (uBlob[i]) gl.uniform3f(uBlob[i], b[0], b[1], b[2]);
        });
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      },
      dispose() {
        gl.deleteBuffer(quad);
        gl.deleteProgram(program);
      },
    };
  }

  const SMALL_WIDTH = 64;
  const SMALL_HEIGHT = 40;
  const css = ([r, g, b]: Rgb, a: number) => `rgb(${r | 0} ${g | 0} ${b | 0} / ${a})`;
  function canvasRenderer(canvas: HTMLCanvasElement): Renderer | null {
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) return null;
    canvas.width = SMALL_WIDTH;
    canvas.height = SMALL_HEIGHT;
    return {
      draw(cells, seconds) {
        context.fillStyle = css(average(cells), 1);
        context.fillRect(0, 0, SMALL_WIDTH, SMALL_HEIGHT);
        const side = Math.max(SMALL_WIDTH, SMALL_HEIGHT);
        blobsAt(seconds).forEach(([bx, by, reach], i) => {
          const x = bx * SMALL_WIDTH;
          const y = by * SMALL_HEIGHT;
          const color = cells[i]!;
          const gradient = context.createRadialGradient(x, y, 0, x, y, reach * side);
          gradient.addColorStop(0, css(color, 0.9));
          gradient.addColorStop(0.55, css(color, 0.35));
          gradient.addColorStop(1, css(color, 0));
          context.fillStyle = gradient;
          context.fillRect(0, 0, SMALL_WIDTH, SMALL_HEIGHT);
        });
      },
      dispose() {},
    };
  }

  const meshState = {
    from: FALLBACK,
    to: FALLBACK,
    fadeStart: -Infinity,
    seconds: 0,
    wake: () => {},
  };

  $effect(() => {
    if (!artworkUrl) return;
    let live = true;
    meshPalette(artworkUrl)
      .then((cells) => {
        if (!live) return;
        const now = performance.now();
        meshState.from =
          meshState.fadeStart === -Infinity
            ? cells
            : mix(meshState.from, meshState.to, Math.min(1, (now - meshState.fadeStart) / FADE_MS));
        meshState.to = cells;
        meshState.fadeStart = now;
        meshState.wake();
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  });

  const osReduced = useReducedMotion();
  const visible = useDocumentVisible();
  const still = $derived(osReduced.current || p.reduceAnimation || p.reduceDynamicBlur);
  const animate = $derived(playing && !still);

  $effect(() => {
    const el = canvasEl;
    if (!el) return;
    if (!visible.current) return;
    const moving = animate;
    const frozen = still;
    const renderer =
      fallback || p.playerTheme === 'legacy' ? canvasRenderer(el) : webglRenderer(el);
    if (!renderer) {
      if (!fallback) fallback = true;
      return;
    }

    let frame = 0;
    let last = performance.now();
    let drawn = -Infinity;

    const tick = (now: number) => {
      frame = 0;
      if (moving) meshState.seconds += Math.min(now - last, 100) / 1000;
      last = now;
      const fade = frozen ? 1 : Math.min(1, (now - meshState.fadeStart) / FADE_MS);
      if (now - drawn >= FRAME_MS - 1) {
        drawn = now;
        renderer.draw(
          fade < 1 ? mix(meshState.from, meshState.to, 1 - (1 - fade) ** 3) : meshState.to,
          meshState.seconds,
        );
      }
      if (moving || fade < 1) frame = requestAnimationFrame(tick);
    };

    meshState.wake = () => {
      if (!frame) {
        last = performance.now();
        frame = requestAnimationFrame(tick);
      }
    };

    const resized = new ResizeObserver(() => meshState.wake());
    resized.observe(el);

    const lost = (e: Event) => {
      e.preventDefault();
      generation++;
    };
    el.addEventListener('webglcontextlost', lost);
    meshState.wake();

    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      el.removeEventListener('webglcontextlost', lost);
      renderer.dispose();
      meshState.wake = () => {};
    };
  });
</script>

<div
  class="absolute inset-0 -z-1 overflow-hidden bg-[#343438] data-fallback:after:absolute data-fallback:after:inset-0 data-fallback:after:bg-grain data-fallback:after:opacity-6"
  aria-hidden="true"
  data-fallback={fallback || undefined}
>
  {#key `${generation}-${fallback}`}
    <canvas bind:this={canvasEl} class="absolute inset-0 size-full"></canvas>
  {/key}
</div>
