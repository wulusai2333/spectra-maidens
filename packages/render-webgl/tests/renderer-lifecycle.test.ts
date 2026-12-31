import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRenderSnapshot } from '@danmaku/core';
import { WebGLDanmakuRenderer } from '../src/renderer';

interface FakeGlCounters {
  createShader: number;
  deleteShader: number;
  createProgram: number;
  deleteProgram: number;
  createVao: number;
  deleteVao: number;
  createBuffer: number;
  deleteBuffer: number;
  drawCalls: number;
}

function createFakeWebGL2(opts: {
  failVertexAt?: number;
  failFragmentAt?: number;
  failLinkAt?: number;
} = {}) {
  const counters: FakeGlCounters = {
    createShader: 0,
    deleteShader: 0,
    createProgram: 0,
    deleteProgram: 0,
    createVao: 0,
    deleteVao: 0,
    createBuffer: 0,
    deleteBuffer: 0,
    drawCalls: 0,
  };
  let vertexCount = 0;
  let fragmentCount = 0;
  let linkCount = 0;
  let contextLostFlag = false;

  const gl: Record<string, unknown> = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406,
    BLEND: 0x0be2,
    SCISSOR_TEST: 0x0c11,
    ONE: 1,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE_MINUS_SRC_COLOR: 0x0301,
    TRIANGLE_STRIP: 0x0005,
    TRIANGLES: 0x0004,
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    isContextLost: () => contextLostFlag,
    createShader: (type: number) => {
      counters.createShader++;
      if (type === 0x8b31) {
        vertexCount++;
        return { kind: 'vs', n: vertexCount };
      }
      fragmentCount++;
      return { kind: 'fs', n: fragmentCount };
    },
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: (sh: { kind: string; n: number }) => {
      if (sh.kind === 'vs' && opts.failVertexAt && sh.n === opts.failVertexAt) return false;
      if (sh.kind === 'fs' && opts.failFragmentAt && sh.n === opts.failFragmentAt) return false;
      return true;
    },
    getShaderInfoLog: () => 'injected compile failure',
    deleteShader: () => {
      counters.deleteShader++;
    },
    createProgram: () => {
      counters.createProgram++;
      return { kind: 'prog', n: counters.createProgram };
    },
    attachShader: () => {},
    linkProgram: () => {
      linkCount++;
    },
    getProgramParameter: () => {
      if (opts.failLinkAt && linkCount === opts.failLinkAt) return false;
      return true;
    },
    getProgramInfoLog: () => 'injected link failure',
    deleteProgram: () => {
      counters.deleteProgram++;
    },
    getUniformLocation: () => ({}),
    createVertexArray: () => {
      counters.createVao++;
      return { kind: 'vao', n: counters.createVao };
    },
    deleteVertexArray: () => {
      counters.deleteVao++;
    },
    bindVertexArray: () => {},
    createBuffer: () => {
      counters.createBuffer++;
      return { kind: 'buf', n: counters.createBuffer };
    },
    deleteBuffer: () => {
      counters.deleteBuffer++;
    },
    bindBuffer: () => {},
    bufferData: () => {},
    bufferSubData: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    vertexAttribDivisor: () => {},
    viewport: () => {},
    enable: () => {},
    disable: () => {},
    blendFunc: () => {},
    scissor: () => {},
    useProgram: () => {},
    uniform1f: () => {},
    uniform1i: () => {},
    uniform2f: () => {},
    uniform3f: () => {},
    uniform4f: () => {},
    activeTexture: () => {},
    bindTexture: () => {},
    drawArrays: () => {
      counters.drawCalls++;
    },
    drawArraysInstanced: () => {
      counters.drawCalls++;
    },
  };

  return {
    gl,
    counters,
    setContextLost: (lost: boolean) => {
      contextLostFlag = lost;
    },
  };
}

function createFakeCanvas(gl: Record<string, unknown>) {
  const listeners = new Map<string, Array<(e: unknown) => void>>();
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => gl,
    addEventListener: (type: string, fn: (e: unknown) => void) => {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener: (type: string, fn: (e: unknown) => void) => {
      const list = listeners.get(type) ?? [];
      listeners.set(type, list.filter((f) => f !== fn));
    },
    emit: (type: string, event: unknown = { preventDefault: () => {} }) => {
      for (const fn of listeners.get(type) ?? []) fn(event);
    },
  };
  return canvas;
}

describe('WebGLDanmakuRenderer Resource Cleanup & Context Recovery (P2-04)', () => {
  let nowMs = 1000;

  beforeEach(() => {
    nowMs = 1000;
    vi.stubGlobal('window', {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 1,
      matchMedia: () => ({ matches: false }),
    });
    vi.stubGlobal('navigator', { userAgent: 'Vitest' });
    vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('deletes Program and all Shaders with zero leaks when 1st, 2nd, 3rd, or 4th program fails during construction', () => {
    const failureConfigs = [
      { failVertexAt: 1 },
      { failFragmentAt: 1 },
      { failLinkAt: 1 },
      { failVertexAt: 2 },
      { failFragmentAt: 3 },
      { failLinkAt: 4 },
    ];
    for (const cfg of failureConfigs) {
      const { gl, counters } = createFakeWebGL2(cfg);
      const canvas = createFakeCanvas(gl);
      expect(() => new WebGLDanmakuRenderer(canvas as unknown as HTMLCanvasElement)).toThrow();
      expect(counters.deleteShader, JSON.stringify(cfg)).toBe(counters.createShader);
      expect(counters.deleteProgram, JSON.stringify(cfg)).toBe(counters.createProgram);
      expect(counters.deleteVao, JSON.stringify(cfg)).toBe(counters.createVao);
      expect(counters.deleteBuffer, JSON.stringify(cfg)).toBe(counters.createBuffer);
    }
  });

  it('cleans up partial resources on transient context-restore failure and automatically recovers on retry', () => {
    // 4 programs are created during initial initGlResources(); fail the 6th vertex shader (2nd program during 1st restore!)
    const { gl, counters, setContextLost } = createFakeWebGL2({ failVertexAt: 6 });
    const canvas = createFakeCanvas(gl);
    const renderer = new WebGLDanmakuRenderer(canvas as unknown as HTMLCanvasElement);
    const snap = createRenderSnapshot({
      sigils: 16,
      units: 32,
      beams: 32,
      allied: 64,
      hostile: 64,
      orbitals: 8,
    });

    // Context lost -> render skips drawing
    setContextLost(true);
    canvas.emit('webglcontextlost');
    const drawsBefore = counters.drawCalls;
    renderer.render(snap, 1 / 60);
    expect(counters.drawCalls).toBe(drawsBefore);

    // Context restored fires, but 2nd shader fails transiently -> partial 1st program must be cleaned up!
    setContextLost(false);
    const progBeforeRestore = counters.createProgram;
    const delProgBeforeRestore = counters.deleteProgram;
    canvas.emit('webglcontextrestored');
    expect(counters.createProgram).toBe(progBeforeRestore + 2);
    expect(counters.deleteProgram).toBe(delProgBeforeRestore + 2);

    // Advance past retry backoff -> next render() retries restore, succeeds, and resumes drawing!
    nowMs += 500;
    renderer.render(snap, 1 / 60);
    expect(counters.drawCalls).toBeGreaterThan(drawsBefore);

    renderer.dispose();
  });
});
