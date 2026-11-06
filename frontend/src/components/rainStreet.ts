// Rain street: the rainy window's drops (rainOnGlass.ts, more of them the more intense the
// music) in front of a crossroads at night, out of focus behind the glass and sharp in each
// drop. The street (rainStreetScene.ts) is drawn in 3D (rainStreetShaders.ts), which costs
// far more than the rainy window's lights: a style of its own, so the lighter one stays.
//
// Each frame: the street, sharp, at most about 1280 pixels wide (it is blurred anyway, and
// only small parts are seen sharp, in the drops); blurred at a quarter of the canvas, then
// at an eighth for the bloom; then the window over the whole canvas. A device whose WebGL
// cannot hold the street shader (too few uniforms on some phones) gets the rainy window.
// All stands still while paused.

import { MusicFeel } from "./musicFeel";
import { RainOnGlass } from "./rainOnGlass";
import { Crossroads } from "./rainStreetScene";
import { BLUR, BLUR_UNIFORMS, STREET, STREET_UNIFORMS, WINDOW, WINDOW_UNIFORMS } from "./rainStreetShaders";
import { lens, rainyWindow } from "./rainyWindow";
import type { Frame, Renderer } from "./visualizerFrame";
import { linkProgram } from "./webgl";

interface Pass {
  program: WebGLProgram;
  position: number;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

interface Target {
  texture: WebGLTexture | null;
  framebuffer: WebGLFramebuffer | null;
  width: number;
  height: number;
}

interface Pipeline {
  gl: WebGLRenderingContext;
  street: Pass;
  blur: Pass;
  pane: Pass; // the window itself
  quad: WebGLBuffer | null;
  water: WebGLTexture | null;
  targets: Target[]; // sharp, blurred (across, down), bloom (across, down)
  width: number;
  height: number;
}

const SHARP_WIDTH = 1280; // the street drawn at most this wide
const BLUR_SIZE = 0.012; // of the height: out of focus
const BLOOM_SIZE = 0.05; // the glow around the lights, much wider

function pass(gl: WebGLRenderingContext, fragment: string, uniforms: string[], label: string): Pass | null {
  const program = linkProgram(gl, fragment, label);
  if (!program) return null;
  return {
    program,
    position: gl.getAttribLocation(program, "p"),
    uniforms: Object.fromEntries(uniforms.map((name) => [name, gl.getUniformLocation(program, name)])),
  };
}

function texture(gl: WebGLRenderingContext): WebGLTexture | null {
  const created = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, created);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return created;
}

function target(gl: WebGLRenderingContext, width: number, height: number): Target {
  const created = texture(gl);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  const framebuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, created, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { texture: created, framebuffer, width, height };
}

function setUp(canvas: HTMLCanvasElement): Pipeline | null {
  const gl = canvas.getContext("webgl", { antialias: false });
  if (!gl) return null;
  const street = pass(gl, STREET, STREET_UNIFORMS, "Rain street");
  const blur = pass(gl, BLUR, BLUR_UNIFORMS, "Rain street blur");
  const pane = pass(gl, WINDOW, WINDOW_UNIFORMS, "Rain street window");
  if (!street || !blur || !pane) return null;
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  return { gl, street, blur, pane, quad, water: texture(gl), targets: [], width: 0, height: 0 };
}

/** The render targets for this canvas size (made again when it changes). */
function resize(pipeline: Pipeline, width: number, height: number): void {
  const { gl } = pipeline;
  if (pipeline.width === width && pipeline.height === height) return;
  for (const old of pipeline.targets) {
    gl.deleteTexture(old.texture);
    gl.deleteFramebuffer(old.framebuffer);
  }
  const scale = Math.min(0.5, SHARP_WIDTH / width);
  const size = (divide: number): [number, number] => [
    Math.max(1, Math.round((width * scale) / divide)),
    Math.max(1, Math.round((height * scale) / divide)),
  ];
  pipeline.targets = [size(1), size(2), size(2), size(4), size(4)].map(([w, h]) => target(gl, w, h));
  pipeline.width = width;
  pipeline.height = height;
}

function use(gl: WebGLRenderingContext, quad: WebGLBuffer | null, { program, position }: Pass): void {
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
}

export function rainStreet(): Renderer {
  let pipeline: Pipeline | null = null;
  let canvasDrawn: HTMLCanvasElement | null = null;
  let fallback: Renderer | null = null;
  const feel = new MusicFeel();
  const glass = new RainOnGlass();
  const crossroads = new Crossroads();
  // The water map: half the canvas' resolution, as in the rainy window.
  const map = document.createElement("canvas");
  const mapContext = map.getContext("2d");
  const drop = lens(64);
  let time = 0;

  return (frame: Frame) => {
    if (fallback) return fallback(frame);
    const { canvas, width, height, playing } = frame;
    if (canvas !== canvasDrawn) {
      canvasDrawn = canvas;
      pipeline = setUp(canvas);
      if (!pipeline) {
        fallback = rainyWindow(); // the street is too much for this device
        return fallback(frame);
      }
    }
    if (!pipeline || !mapContext || width < 1 || height < 1) return;
    resize(pipeline, width, height);
    const mapWidth = Math.max(1, Math.round(width / 2));
    const mapHeight = Math.max(1, Math.round(height / 2));
    if (map.width !== mapWidth || map.height !== mapHeight) {
      map.width = mapWidth;
      map.height = mapHeight;
      const first = glass.height === 0;
      glass.resize(mapWidth, mapHeight);
      if (first) glass.wet();
    }
    const dt = Math.min(0.1, frame.elapsed / 1000);
    feel.update(frame, dt);
    if (playing) {
      time += dt;
      glass.step(dt, feel.intensity);
      crossroads.step(dt, feel.intensity);
    }
    crossroads.place();

    // The water map: each drop a lens; running drops stretch a little.
    mapContext.clearRect(0, 0, mapWidth, mapHeight);
    const unit = mapHeight / 540;
    for (const d of glass.drops) {
      const stretch = 1 + Math.min(0.5, d.vy / (500 * unit));
      const w = (d.r * 2) / Math.sqrt(stretch);
      const h = d.r * 2 * stretch;
      mapContext.drawImage(drop, d.x - w / 2, d.y - h * 0.6, w, h);
    }

    const { gl, quad, street, blur, pane, targets } = pipeline;
    const [sharp, blurA, blurB, bloomA, bloomB] = targets;
    if (!sharp || !blurA || !blurB || !bloomA || !bloomB) return;

    // 1. The street, sharp.
    use(gl, quad, street);
    const s = street.uniforms;
    gl.bindFramebuffer(gl.FRAMEBUFFER, sharp.framebuffer);
    gl.viewport(0, 0, sharp.width, sharp.height);
    gl.uniform2f(s.u_res ?? null, sharp.width, sharp.height);
    gl.uniform4fv(s.u_carPose ?? null, crossroads.carPose);
    gl.uniform4fv(s.u_carInfo ?? null, crossroads.carInfo);
    gl.uniform1f(s.u_carCount ?? null, crossroads.carCount);
    gl.uniform4fv(s.u_signalPose ?? null, crossroads.signalPose);
    gl.uniform4fv(s.u_signalState ?? null, crossroads.signalState);
    gl.uniform4fv(s.u_lamps ?? null, crossroads.lamps);
    gl.uniform4fv(s.u_buildings ?? null, crossroads.buildings);
    gl.uniform4fv(s.u_buildingInfo ?? null, crossroads.buildingInfo);
    gl.uniform1f(s.u_time ?? null, time);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 2. Out of focus (across, then down), then the bloom, wider, from the blurred street.
    use(gl, quad, blur);
    const b = blur.uniforms;
    const across = height / width; // a step across, in texture units, as long as one down
    const steps: [Target, Target, number, number][] = [
      [sharp, blurA, (BLUR_SIZE / 3) * across, 0],
      [blurA, blurB, 0, BLUR_SIZE / 3],
      [blurB, bloomA, (BLOOM_SIZE / 3) * across, 0],
      [bloomA, bloomB, 0, BLOOM_SIZE / 3],
    ];
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(b.u_source ?? null, 0);
    for (const [from, to, x, y] of steps) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.framebuffer);
      gl.viewport(0, 0, to.width, to.height);
      gl.bindTexture(gl.TEXTURE_2D, from.texture);
      gl.uniform2f(b.u_res ?? null, to.width, to.height);
      gl.uniform2f(b.u_step ?? null, x, y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // 3. The window, over the whole canvas.
    use(gl, quad, pane);
    const u = pane.uniforms;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, pipeline.water);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, map);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, sharp.texture);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, blurB.texture);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, bloomB.texture);
    gl.uniform1i(u.u_water ?? null, 0);
    gl.uniform1i(u.u_sharp ?? null, 1);
    gl.uniform1i(u.u_blurred ?? null, 2);
    gl.uniform1i(u.u_bloom ?? null, 3);
    gl.uniform2f(u.u_res ?? null, width, height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);
  };
}
