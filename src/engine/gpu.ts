import { signal } from '@preact/signals';
import { ctx2d, makeCanvas } from '../lib/util';
import { type Adjust, NEUTRAL, adjustPixels, normalised } from './color';

/**
 * Colour pass: WebGPU first, WebGL2 where WebGPU is missing, and plain pixels as a last resort.
 * The result is a canvas that stays valid only until the next call, so draw it straight away.
 */
export type ColorSource = HTMLCanvasElement | OffscreenCanvas | ImageBitmap;
export interface Processed {
  image: CanvasImageSource;
  w: number;
  h: number;
}
interface Tile {
  x: number;
  y: number;
  fullW: number;
  fullH: number;
}
interface Backend {
  name: 'WebGPU' | 'WebGL2' | 'CPU';
  maxSize: number;
  run(src: ColorSource, w: number, h: number, a: Adjust, tile: Tile): CanvasImageSource;
}

export const backendName = signal<Backend['name']>('CPU');
/** Increments when the backend changes under us, so views can redraw. */
export const backendEpoch = signal(0);
let backend: Backend = cpuBackend();

const WGSL = /* wgsl */ `
struct U { p: array<vec4f, 4>, tile: vec4f };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var tex: texture_2d<f32>;
struct V { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  let q = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return V(vec4f(q.x * 2.0 - 1.0, 1.0 - q.y * 2.0, 0.0, 1.0), q);
}
@fragment fn fs(in: V) -> @location(0) vec4f {
  let c = textureLoad(tex, vec2i(in.pos.xy), 0);
  let ex = u.p[0].x; let br = u.p[0].y; let co = u.p[0].z; let hi = u.p[0].w;
  let sh = u.p[1].x; let sa = u.p[1].y; let vi = u.p[1].z; let te = u.p[1].w;
  let ti = u.p[2].x; let hu = u.p[2].y; let se = u.p[2].z; let fa = u.p[2].w;
  let vg = u.p[3].x;
  let W = vec3f(0.2126, 0.7152, 0.0722);
  var r = c.rgb * exp2(ex) * vec3f(1.0 + 0.2 * te, 1.0 - 0.15 * ti, 1.0 - 0.2 * te);
  let k = select(1.0 + co * 0.8, 1.0 + co, co >= 0.0);
  r = (r + br * 0.3 - 0.5) * k + 0.5;
  var l = dot(r, W);
  r += sh * 0.3 * (1.0 - smoothstep(0.0, 0.6, l)) + hi * 0.3 * smoothstep(0.4, 1.0, l);
  l = dot(r, W);
  let spread = clamp(max(r.r, max(r.g, r.b)) - min(r.r, min(r.g, r.b)), 0.0, 1.0);
  let s = max(0.0, 1.0 + sa + vi * (1.0 - spread) * 0.8 * min(1.0, 1.0 + sa));
  r = vec3f(l) + (r - l) * s;
  if (hu != 0.0) {
    let y = dot(r, vec3f(0.299, 0.587, 0.114));
    let i = dot(r, vec3f(0.596, -0.274, -0.322));
    let q = dot(r, vec3f(0.211, -0.523, 0.312));
    let i2 = i * cos(hu) - q * sin(hu);
    let q2 = i * sin(hu) + q * cos(hu);
    r = vec3f(y + 0.956 * i2 + 0.621 * q2, y - 0.272 * i2 - 0.647 * q2, y - 1.106 * i2 + 1.703 * q2);
  }
  let sep = vec3f(dot(r, vec3f(0.393, 0.769, 0.189)), dot(r, vec3f(0.349, 0.686, 0.168)), dot(r, vec3f(0.272, 0.534, 0.131)));
  r = mix(r, sep, se);
  r = r * (1.0 - 0.25 * fa) + 0.13 * fa;
  let d = (u.tile.xy + in.pos.xy) / u.tile.zw - 0.5;
  r *= 1.0 - vg * smoothstep(0.3, 0.75, length(d));
  return vec4f(clamp(r, vec3f(0.0), vec3f(1.0)) * c.a, c.a);
}`;

const GLSL = /* glsl */ `#version 300 es
precision highp float;
uniform vec4 p[4];
uniform vec4 tile;
uniform float height;
uniform sampler2D tex;
out vec4 o;
void main() {
  vec2 pos = vec2(gl_FragCoord.x, height - gl_FragCoord.y);
  vec4 c = texelFetch(tex, ivec2(pos), 0);
  float ex = p[0].x, br = p[0].y, co = p[0].z, hi = p[0].w;
  float sh = p[1].x, sa = p[1].y, vi = p[1].z, te = p[1].w;
  float ti = p[2].x, hu = p[2].y, se = p[2].z, fa = p[2].w, vg = p[3].x;
  vec3 W = vec3(0.2126, 0.7152, 0.0722);
  vec3 r = c.rgb * exp2(ex) * vec3(1.0 + 0.2 * te, 1.0 - 0.15 * ti, 1.0 - 0.2 * te);
  float k = co >= 0.0 ? 1.0 + co : 1.0 + co * 0.8;
  r = (r + br * 0.3 - 0.5) * k + 0.5;
  float l = dot(r, W);
  r += sh * 0.3 * (1.0 - smoothstep(0.0, 0.6, l)) + hi * 0.3 * smoothstep(0.4, 1.0, l);
  l = dot(r, W);
  float spread = clamp(max(r.r, max(r.g, r.b)) - min(r.r, min(r.g, r.b)), 0.0, 1.0);
  float s = max(0.0, 1.0 + sa + vi * (1.0 - spread) * 0.8 * min(1.0, 1.0 + sa));
  r = vec3(l) + (r - l) * s;
  if (hu != 0.0) {
    float y = dot(r, vec3(0.299, 0.587, 0.114));
    float i = dot(r, vec3(0.596, -0.274, -0.322));
    float q = dot(r, vec3(0.211, -0.523, 0.312));
    float i2 = i * cos(hu) - q * sin(hu);
    float q2 = i * sin(hu) + q * cos(hu);
    r = vec3(y + 0.956 * i2 + 0.621 * q2, y - 0.272 * i2 - 0.647 * q2, y - 1.106 * i2 + 1.703 * q2);
  }
  vec3 sep = vec3(dot(r, vec3(0.393, 0.769, 0.189)), dot(r, vec3(0.349, 0.686, 0.168)), dot(r, vec3(0.272, 0.534, 0.131)));
  r = mix(r, sep, se);
  r = r * (1.0 - 0.25 * fa) + 0.13 * fa;
  vec2 d = (tile.xy + pos) / tile.zw - 0.5;
  r *= 1.0 - vg * smoothstep(0.3, 0.75, length(d));
  o = vec4(clamp(r, 0.0, 1.0) * c.a, c.a);
}`;

function uniforms(a: Adjust, t: Tile): Float32Array<ArrayBuffer> {
  const u = new Float32Array(20);
  u.set(normalised(a));
  u.set([t.x, t.y, t.fullW, t.fullH], 16);
  return u;
}

/* WebGPU types are not in every TypeScript DOM lib yet, so this backend is typed loosely. */
/* eslint-disable @typescript-eslint/no-explicit-any */
async function webgpuBackend(onLost: () => void): Promise<Backend | null> {
  const gpu = (navigator as any).gpu;
  if (!gpu) return null;
  const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return null;
  const maxSize = Math.min(adapter.limits.maxTextureDimension2D, 8192);
  const device = await adapter.requestDevice();
  device.lost.then((info: any) => info.reason !== 'destroyed' && onLost());
  const module = device.createShaderModule({ code: WGSL });
  const format = 'rgba8unorm';
  const pipeline = await device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: { module, entryPoint: 'vs' },
    fragment: { module, entryPoint: 'fs', targets: [{ format }] },
    primitive: { topology: 'triangle-list' },
  });
  const ubo = device.createBuffer({ size: 80, usage: 0x40 | 0x8 });
  const canvas = makeCanvas(1, 1);
  const context = canvas.getContext('webgpu') as any;
  if (!context) return null;
  context.configure({ device, format, alphaMode: 'premultiplied' });
  let texture: any = null;
  return {
    name: 'WebGPU',
    maxSize,
    run(source, w, h, a, tile) {
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      if (!texture || texture.width !== w || texture.height !== h) {
        texture?.destroy();
        texture = device.createTexture({ size: [w, h], format, usage: 0x2 | 0x4 | 0x10 });
      }
      device.queue.copyExternalImageToTexture({ source }, { texture, premultipliedAlpha: false }, [w, h]);
      device.queue.writeBuffer(ubo, 0, uniforms(a, tile));
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: ubo } },
          { binding: 1, resource: texture.createView() },
        ],
      });
      const enc = device.createCommandEncoder();
      const pass = enc.beginRenderPass({
        colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.draw(3);
      pass.end();
      device.queue.submit([enc.finish()]);
      return canvas;
    },
  };
}

function webglBackend(onLost: () => void): Backend | null {
  const canvas = makeCanvas(1, 1);
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false });
  if (!gl) return null;
  const compile = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    return s;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, `#version 300 es
void main(){ vec2 q = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(q * 2.0 - 1.0, 0.0, 1.0); }`));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, GLSL));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  const at = (n: string) => gl.getUniformLocation(prog, n);
  const loc = { p: at('p'), tile: at('tile'), height: at('height') };
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
  for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
  canvas.addEventListener('webglcontextlost', onLost);
  return {
    name: 'WebGL2',
    maxSize: Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), 8192),
    run(src, w, h, a, tile) {
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      gl.viewport(0, 0, w, h);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      const u = uniforms(a, tile);
      gl.uniform4fv(loc.p, u.subarray(0, 16));
      gl.uniform4fv(loc.tile, u.subarray(16));
      gl.uniform1f(loc.height, h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return canvas;
    },
  };
}

function cpuBackend(): Backend {
  let canvas: HTMLCanvasElement | null = null;
  return {
    name: 'CPU',
    maxSize: 4096,
    run(src, w, h, a, tile) {
      canvas ??= makeCanvas(w, h);
      canvas.width = w;
      canvas.height = h;
      const ctx = ctx2d(canvas, { willReadFrequently: true });
      ctx.drawImage(src, 0, 0);
      const img = ctx.getImageData(0, 0, w, h);
      adjustPixels(img.data, w, h, a, tile);
      ctx.putImageData(img, 0, 0);
      return canvas;
    },
  };
}

function use(b: Backend) {
  backend = b;
  backendName.value = b.name;
  backendEpoch.value++;
}

/** Some drivers accept every call and still hand back an empty canvas, so check a real pixel before trusting one. */
function works(b: Backend): boolean {
  const src = makeCanvas(4, 4);
  const ctx = ctx2d(src);
  ctx.fillStyle = 'rgb(200, 100, 50)';
  ctx.fillRect(0, 0, 4, 4);
  const adjust = { ...NEUTRAL, contrast: 20, temperature: 30, hue: 20 };
  const read = (backend: Backend) => {
    const out = ctx2d(makeCanvas(4, 4));
    out.drawImage(backend.run(src, 4, 4, adjust, { x: 0, y: 0, fullW: 4, fullH: 4 }), 0, 0);
    return out.getImageData(1, 1, 1, 1).data;
  };
  const expected = read(cpuBackend());
  return read(b).every((v, i) => Math.abs(v - expected[i]) <= 6);
}

export async function initGpu(prefer?: string | null) {
  const cpu = () => use(cpuBackend());
  const gl = () => {
    try {
      const b = webglBackend(cpu);
      if (b && works(b)) return use(b);
    } catch (e) {
      console.warn('WebGL2 unavailable', e);
    }
    cpu();
  };
  if (prefer === 'cpu') return cpu();
  if (prefer === 'webgl') return gl();
  try {
    const b = await webgpuBackend(gl);
    if (b && works(b)) return use(b);
  } catch (e) {
    console.warn('WebGPU unavailable', e);
  }
  gl();
}

/** Applies adjustments. Images beyond the GPU's texture limit are processed in tiles. */
export function applyColor(src: ColorSource, a: Adjust): Processed {
  const w = src.width;
  const h = src.height;
  const max = backend.maxSize;
  if (w <= max && h <= max) return { image: backend.run(src, w, h, a, { x: 0, y: 0, fullW: w, fullH: h }), w, h };
  const out = makeCanvas(w, h);
  const ctx = ctx2d(out);
  const size = Math.min(4096, max);
  for (let y = 0; y < h; y += size) {
    for (let x = 0; x < w; x += size) {
      const tw = Math.min(size, w - x);
      const th = Math.min(size, h - y);
      const tile = makeCanvas(tw, th);
      ctx2d(tile).drawImage(src, x, y, tw, th, 0, 0, tw, th);
      ctx.drawImage(backend.run(tile, tw, th, a, { x, y, fullW: w, fullH: h }), x, y);
    }
  }
  return { image: out, w, h };
}
