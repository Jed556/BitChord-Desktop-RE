import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { state } from '@/lib/reactivity.svelte';

const mocks = vi.hoisted(() => ({
  palette: [
    [120, 40, 200],
    [90, 50, 170],
    [60, 30, 140],
    [150, 70, 210],
    [100, 45, 180],
    [80, 35, 160],
    [140, 60, 190],
    [110, 55, 175],
    [95, 42, 165],
  ] as [number, number, number][],
}));

vi.mock('@/lib/meshPalette', () => ({
  GRID: 3,
  meshPalette: vi.fn(async () => mocks.palette),
}));

import MeshBackdrop from '@/shell/MeshBackdrop.svelte';

interface MockWebglRecorder {
  loseContext: ReturnType<typeof vi.fn>;
  drawArrays: ReturnType<typeof vi.fn>;
  createdContexts: number;
}

function installCanvasMock({ failFirstWebgl = false } = {}): MockWebglRecorder {
  let remainingFailures = failFirstWebgl ? 1 : 0;
  const loseContext = vi.fn();
  const drawArrays = vi.fn();
  const recorder: MockWebglRecorder = { loseContext, drawArrays, createdContexts: 0 };

  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((kind: string) => {
    if (kind === 'webgl') {
      if (remainingFailures > 0) {
        remainingFailures--;
        return null;
      }
      recorder.createdContexts++;
      return {
        VERTEX_SHADER: 1,
        FRAGMENT_SHADER: 2,
        COMPILE_STATUS: 3,
        LINK_STATUS: 4,
        ARRAY_BUFFER: 5,
        STATIC_DRAW: 6,
        FLOAT: 7,
        TRIANGLE_STRIP: 8,
        createShader: () => ({}),
        shaderSource: vi.fn(),
        compileShader: vi.fn(),
        getShaderParameter: () => true,
        deleteShader: vi.fn(),
        createProgram: () => ({}),
        attachShader: vi.fn(),
        linkProgram: vi.fn(),
        getProgramParameter: () => true,
        deleteProgram: vi.fn(),
        createBuffer: () => ({}),
        bindBuffer: vi.fn(),
        bufferData: vi.fn(),
        deleteBuffer: vi.fn(),
        getUniformLocation: () => ({}),
        getAttribLocation: () => 0,
        viewport: vi.fn(),
        useProgram: vi.fn(),
        enableVertexAttribArray: vi.fn(),
        vertexAttribPointer: vi.fn(),
        uniform2f: vi.fn(),
        uniform3f: vi.fn(),
        uniform1f: vi.fn(),
        drawArrays,
        getExtension: (name: string) => (name === 'WEBGL_lose_context' ? { loseContext } : null),
      } as unknown as WebGLRenderingContext;
    }
    if (kind === '2d') {
      return {
        fillStyle: '',
        fillRect: vi.fn(),
        createRadialGradient: () => ({ addColorStop: vi.fn() }),
      } as unknown as CanvasRenderingContext2D;
    }
    return null;
  }) as typeof HTMLCanvasElement.prototype.getContext);

  return recorder;
}

let app: ReturnType<typeof mount> | undefined;
let target: HTMLDivElement;

beforeEach(() => {
  target = document.createElement('div');
  document.body.append(target);
});

afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  target?.remove();
  vi.restoreAllMocks();
});

describe('MeshBackdrop', () => {
  it('keeps the WebGL context alive when pausing/resuming and draws synchronously on restore without falling back to low-res 2D', async () => {
    const gl = installCanvasMock();
    const playing = state(true);
    const artworkUrl = state<string | null>('https://example.com/art.jpg');

    app = mount(MeshBackdrop, {
      target,
      props: {
        get artworkUrl() {
          return artworkUrl.current;
        },
        get playing() {
          return playing.current;
        },
      },
    });
    flushSync();
    await Promise.resolve();
    await Promise.resolve();

    const wrapper = target.firstElementChild as HTMLElement;
    expect(wrapper.dataset.fallback).toBeUndefined();
    expect(gl.createdContexts).toBe(1);
    expect(gl.drawArrays).toHaveBeenCalled();
    expect(wrapper.style.backgroundColor).toBeTruthy();

    playing.current = false;
    flushSync();
    playing.current = true;
    flushSync();
    expect(gl.loseContext).not.toHaveBeenCalled();
    expect(gl.createdContexts).toBe(1);
    expect(wrapper.dataset.fallback).toBeUndefined();

    // Entering low-memory hidden mode tears down the canvas; restoring mounts a fresh WebGL canvas immediately.
    window.dispatchEvent(new CustomEvent('bitchord:window-visibility', { detail: { hidden: true } }));
    flushSync();
    expect(gl.loseContext).toHaveBeenCalledOnce();
    expect(target.querySelector('canvas')).toBeNull();

    const drawsBeforeRestore = gl.drawArrays.mock.calls.length;
    window.dispatchEvent(new CustomEvent('bitchord:window-visibility', { detail: { hidden: false } }));
    flushSync();
    expect(target.querySelector('canvas')).not.toBeNull();
    expect(gl.createdContexts).toBe(2);
    expect(gl.drawArrays.mock.calls.length).toBeGreaterThan(drawsBeforeRestore);
    expect(wrapper.dataset.fallback).toBeUndefined();
  });

  it('retries WebGL on transient failure rather than locking into low-res 2D fallback', async () => {
    const gl = installCanvasMock({ failFirstWebgl: true });
    let nextRafId = 1;
    const queued = new Map<number, FrameRequestCallback>();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      const id = nextRafId++;
      queued.set(id, cb);
      return id;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      queued.delete(id);
    });

    app = mount(MeshBackdrop, {
      target,
      props: { artworkUrl: 'https://example.com/art.jpg', playing: true },
    });
    flushSync();

    const wrapper = target.firstElementChild as HTMLElement;
    expect(wrapper.dataset.fallback).toBeUndefined();
    expect(gl.createdContexts).toBe(0);

    const callbacks = [...queued.values()];
    queued.clear();
    callbacks.forEach((cb) => cb(performance.now()));
    flushSync();

    expect(wrapper.dataset.fallback).toBeUndefined();
    expect(gl.createdContexts).toBe(1);
    expect(gl.drawArrays).toHaveBeenCalled();
  });

  it('tears down the WebGL context when hidden prop is true and restores immediately on reveal', async () => {
    const gl = installCanvasMock();
    const hidden = state(false);

    app = mount(MeshBackdrop, {
      target,
      props: {
        artworkUrl: 'https://example.com/art.jpg',
        playing: true,
        get hidden() {
          return hidden.current;
        },
      },
    });
    flushSync();
    await Promise.resolve();
    await Promise.resolve();

    expect(gl.createdContexts).toBe(1);
    expect(target.querySelector('canvas')).not.toBeNull();

    hidden.current = true;
    flushSync();
    expect(gl.loseContext).toHaveBeenCalledOnce();
    expect(target.querySelector('canvas')).toBeNull();

    hidden.current = false;
    flushSync();
    expect(target.querySelector('canvas')).not.toBeNull();
    expect(gl.createdContexts).toBe(2);
  });
});
