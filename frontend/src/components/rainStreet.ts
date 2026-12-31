// Rain street: the rainy window's drops (rainOnGlass.ts, more of them the more intense the
// music) in front of a crossroads at night, out of focus behind the glass and sharp in each
// drop. The street (rainStreetScene.ts) is drawn in 3D (small meshes, rainStreetModels.ts,
// lit in rainStreetShaders.ts), which costs more than the rainy window's lights: a style of
// its own, so the lighter one stays.
//
// Each frame: the drops, at half the canvas' size; the street upside down and small (what
// the wet road reflects), then sharp, at most about 1280 pixels wide (it is blurred anyway,
// and only small parts are seen sharp, in the drops); blurred at a quarter of the canvas,
// then at an eighth for the bloom; then the window over the whole canvas. A device whose
// WebGL cannot hold the street shader (too few uniforms on some phones) gets the rainy
// window. All stands still while paused.

import { MusicFeel } from "./musicFeel";
import { type Drop, MOST_DROPS, RainOnGlass } from "./rainOnGlass";
import { personMeshes } from "./rainStreetDecor";
import { FLOATS } from "./rainStreetMesh";
import { carMeshes, townMesh } from "./rainStreetModels";
import { People } from "./rainStreetPeople";
import { Crossroads, GREEN, ORANGE } from "./rainStreetScene";
import {
  BLUR,
  BLUR_UNIFORMS,
  DROPS,
  DROPS_VERTEX,
  STREET,
  STREET_ATTRIBUTES,
  STREET_UNIFORMS,
  STREET_VERTEX,
  WINDOW,
  WINDOW_UNIFORMS,
} from "./rainStreetShaders";
import { rainyWindow } from "./rainyWindow";
import type { Frame, Renderer } from "./visualizerFrame";
import { linkProgram } from "./webgl";

interface Pass {
  program: WebGLProgram;
  attributes: number[];
  uniforms: Record<string, WebGLUniformLocation | null>;
}

interface Target {
  texture: WebGLTexture | null;
  framebuffer: WebGLFramebuffer | null;
  depth: WebGLRenderbuffer | null;
  width: number;
  height: number;
}

interface Targets {
  water: Target;
  mirror: Target; // the street as the road reflects it
  sharp: Target;
  blurA: Target; // across, then down
  blurB: Target;
  bloomA: Target;
  bloomB: Target;
}

/** A mesh in the buffer of all of them: its first corner, and how many. */
type Part = readonly [first: number, count: number];

interface Pipeline {
  gl: WebGLRenderingContext;
  drops: Pass;
  street: Pass;
  blur: Pass;
  pane: Pass; // the window itself
  quad: WebGLBuffer | null;
  meshes: WebGLBuffer | null;
  crowd: WebGLBuffer | null; // the people of one kind in sight, written before they are drawn
  instances: ANGLE_instanced_arrays | null;
  dropCorners: WebGLBuffer | null; // written at each frame
  dropIndices: WebGLBuffer | null;
  town: Part;
  cars: Part[]; // per model
  persons: Part[]; // per model
  targets: Targets | null;
  width: number;
  height: number;
}

const SHARP_WIDTH = 1280; // the street drawn at most this wide
const BLUR_SIZE = 0.0105; // of the height (standard deviation): out of focus, the cars still made out
const BLOOM_SIZE = 0.058; // the glow around the lights, much wider
/** Per state of a signal (RED, ORANGE, GREEN): its light's colour, and how high it is. */
const SIGNAL_LIGHTS = [
  [1, 0.08, 0.04, 0.79],
  [1, 0.42, 0.02, 0.7],
  [0.12, 1, 0.28, 0.61],
] as const;

// --- setting up ----------------------------------------------------------------------------

function pass(
  gl: WebGLRenderingContext,
  fragment: string,
  uniforms: string[],
  label: string,
  vertex?: string,
  attributes = ["p"],
): Pass | null {
  const program = linkProgram(gl, fragment, label, vertex);
  if (!program) return null;
  return {
    program,
    attributes: attributes.map((name) => gl.getAttribLocation(program, name)),
    uniforms: Object.fromEntries(uniforms.map((name) => [name, gl.getUniformLocation(program, name)])),
  };
}

function target(gl: WebGLRenderingContext, width: number, height: number, deep = false): Target {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  const framebuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  let depth: WebGLRenderbuffer | null = null;
  if (deep) {
    depth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { texture, framebuffer, depth, width, height };
}

function setUp(canvas: HTMLCanvasElement, crossroads: Crossroads): Pipeline | null {
  const gl = canvas.getContext("webgl", { antialias: false });
  if (!gl) return null;
  const street = pass(gl, STREET, STREET_UNIFORMS, "Rain street", STREET_VERTEX, STREET_ATTRIBUTES);
  const drops = pass(gl, DROPS, [], "Rain street drops", DROPS_VERTEX, ["a_drop"]);
  const blur = pass(gl, BLUR, BLUR_UNIFORMS, "Rain street blur");
  const pane = pass(gl, WINDOW, WINDOW_UNIFORMS, "Rain street window");
  if (!street || !drops || !blur || !pane) return null;

  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

  // All the meshes in one buffer, one after the other.
  const cars = carMeshes();
  const all = [townMesh(crossroads), ...cars, ...personMeshes()];
  const meshes = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, meshes);
  gl.bufferData(gl.ARRAY_BUFFER, all.reduce((sum, mesh) => sum + mesh.byteLength, 0), gl.STATIC_DRAW);
  let floats = 0;
  const [town = [0, 0] as const, ...others] = all.map((mesh): Part => {
    gl.bufferSubData(gl.ARRAY_BUFFER, floats * 4, mesh);
    floats += mesh.length;
    return [(floats - mesh.length) / FLOATS, mesh.length / FLOATS];
  });

  const crowd = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, crowd);
  gl.bufferData(gl.ARRAY_BUFFER, MOST_PEOPLE * PERSON * 4, gl.DYNAMIC_DRAW);
  const instances = gl.getExtension("ANGLE_instanced_arrays");

  const dropCorners = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, dropCorners);
  gl.bufferData(gl.ARRAY_BUFFER, MOST_DROPS * DROP_FLOATS * 4, gl.DYNAMIC_DRAW);
  const indices = new Uint16Array(MOST_DROPS * 6);
  for (let i = 0; i < MOST_DROPS; i++) indices.set([0, 1, 2, 2, 1, 3].map((corner) => i * 4 + corner), i * 6);
  const dropIndices = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, dropIndices);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  return {
    gl,
    drops,
    street,
    blur,
    pane,
    quad,
    meshes,
    crowd,
    instances,
    dropCorners,
    dropIndices,
    town,
    cars: others.slice(0, cars.length),
    persons: others.slice(cars.length),
    targets: null,
    width: 0,
    height: 0,
  };
}

/** The render targets for this canvas size (made again when it changes). */
function resize(pipeline: Pipeline, width: number, height: number): Targets {
  if (pipeline.targets && pipeline.width === width && pipeline.height === height) return pipeline.targets;
  releaseTargets(pipeline);
  const { gl } = pipeline;
  const scale = Math.min(0.5, SHARP_WIDTH / width);
  const sized = (by: number, deep = false) =>
    target(gl, Math.max(1, Math.round(width * by)), Math.max(1, Math.round(height * by)), deep);
  pipeline.targets = {
    water: sized(0.5),
    mirror: sized(scale / 4, true),
    sharp: sized(scale, true),
    blurA: sized(scale / 2),
    blurB: sized(scale / 2),
    bloomA: sized(scale / 4),
    bloomB: sized(scale / 4),
  };
  pipeline.width = width;
  pipeline.height = height;
  return pipeline.targets;
}

function releaseTargets(pipeline: Pipeline): void {
  const { gl } = pipeline;
  for (const { texture, framebuffer, depth } of Object.values(pipeline.targets ?? {}) as Target[]) {
    gl.deleteTexture(texture);
    gl.deleteFramebuffer(framebuffer);
    gl.deleteRenderbuffer(depth);
  }
  pipeline.targets = null;
}

/** Gives the graphics memory back. The canvas can still be set up again (React's strict mode does). */
function release(pipeline: Pipeline): void {
  const { gl } = pipeline;
  releaseTargets(pipeline);
  for (const { program } of [pipeline.drops, pipeline.street, pipeline.blur, pipeline.pane]) gl.deleteProgram(program);
  for (const buffer of [pipeline.quad, pipeline.meshes, pipeline.crowd, pipeline.dropCorners, pipeline.dropIndices]) gl.deleteBuffer(buffer);
}

// --- each frame ----------------------------------------------------------------------------

const DROP_FLOATS = 16; // four corners: where on the canvas (x, y), where in the lens (x, y)

/**
 * The corners of each drop's lens, in the canvas' -1..1 coordinates (y up); running drops
 * stretch a little. Returns how many drops were written.
 */
export function writeDrops(drops: readonly Drop[], width: number, height: number, out: Float32Array): number {
  const unit = height / 540;
  const count = Math.min(drops.length, Math.floor(out.length / DROP_FLOATS));
  let at = 0;
  for (let i = 0; i < count; i++) {
    const drop = drops[i];
    if (!drop) break;
    const stretch = 1 + Math.min(0.5, drop.vy / (500 * unit));
    const halfWidth = drop.r / Math.sqrt(stretch);
    const tall = drop.r * 2 * stretch;
    const top = drop.y - tall * 0.6;
    const left = ((drop.x - halfWidth) / width) * 2 - 1;
    const right = ((drop.x + halfWidth) / width) * 2 - 1;
    const up = 1 - (top / height) * 2;
    const down = 1 - ((top + tall) / height) * 2;
    for (let corner = 0; corner < 4; corner++) {
      const [east, north] = [corner & 1, corner >> 1];
      out[at++] = east ? right : left;
      out[at++] = north ? up : down;
      out[at++] = east ? 1 : -1;
      out[at++] = north ? 1 : -1;
    }
  }
  return count;
}

/** The numbers per corner of each attribute, in each kind of buffer. */
const QUAD = [2] as const;
const DROP = [4] as const;
const MESH = [3, 3, 2] as const; // position, normal, material and tag (FLOATS in all)

function use(gl: WebGLRenderingContext, buffer: WebGLBuffer | null, { program, attributes }: Pass, sizes: readonly number[]): void {
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  // The attributes left on by a pass with more of them would still be checked, buffer and all.
  for (let i = 0; i < STREET_ATTRIBUTES.length; i++) if (!attributes.includes(i)) gl.disableVertexAttribArray(i);
  const stride = sizes.reduce((sum, size) => sum + size, 0) * 4;
  let offset = 0;
  attributes.forEach((attribute, i) => {
    const size = sizes[i];
    if (!size) return; // not in this buffer
    gl.enableVertexAttribArray(attribute);
    gl.vertexAttribPointer(attribute, size, gl.FLOAT, false, stride, offset);
    offset += size * 4;
  });
}

function into(gl: WebGLRenderingContext, { framebuffer, width, height }: Target): void {
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.viewport(0, 0, width, height);
}

/** Could something of this size there be on screen? (x to the right, z ahead of the eye.) */
export function inSight(x: number, z: number, size: number, aspect: number): boolean {
  return z > -size && Math.abs(x) < (z * aspect) / 2 + size * (1 + aspect / 2);
}

const PERSON = 9; // numbers per person: where and which way (4), look (4), the legs' swing
const MOST_PEOPLE = 40;
const crowdData = new Float32Array(MOST_PEOPLE * PERSON);

/** The people in sight: each kind at once, where the browser can (all but very old ones). */
function drawPeople({ gl, instances, persons, crowd }: Pipeline, people: People, attributes: readonly number[], aspect: number): void {
  const { pose, look, swing, model } = people;
  if (instances) {
    gl.bindBuffer(gl.ARRAY_BUFFER, crowd);
    attributes.forEach((attribute, i) => {
      gl.enableVertexAttribArray(attribute);
      gl.vertexAttribPointer(attribute, i < 2 ? 4 : 1, gl.FLOAT, false, PERSON * 4, i * 16);
      instances.vertexAttribDivisorANGLE(attribute, 1);
    });
  }
  persons.forEach((part, kind) => {
    let count = 0;
    for (let i = 0; i < people.count && count < MOST_PEOPLE; i++) {
      const at = i * 4;
      if (model[i] !== kind || !inSight(pose[at] ?? 0, pose[at + 1] ?? 0, 0.2, aspect)) continue;
      for (let k = 0; k < 4; k++) {
        crowdData[count * PERSON + k] = pose[at + k] ?? 0;
        crowdData[count * PERSON + 4 + k] = look[at + k] ?? 0;
      }
      crowdData[count * PERSON + 8] = swing[i] ?? 0;
      count++;
    }
    if (count === 0) return;
    if (instances) {
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, crowdData.subarray(0, count * PERSON));
      instances.drawArraysInstancedANGLE(gl.TRIANGLES, part[0], part[1], count);
      return;
    }
    for (let i = 0; i < count; i++) {
      const at = i * PERSON;
      attributes.forEach((attribute, k) => gl.vertexAttrib4fv(attribute, crowdData.subarray(at + k * 4, at + k * 4 + 4)));
      gl.drawArrays(gl.TRIANGLES, part[0], part[1]);
    }
  });
  if (!instances) return;
  for (const attribute of attributes) {
    instances.vertexAttribDivisorANGLE(attribute, 0);
    gl.disableVertexAttribArray(attribute);
  }
}

/** The town, the cars and the people, into this target; `flip` -1: upside down, only what shines. */
function drawStreet(pipeline: Pipeline, crossroads: Crossroads, people: People, to: Target, flip: 1 | -1): void {
  const { gl, street, town, cars } = pipeline;
  const { u_res, u_flip, u_self } = street.uniforms;
  const [, , , a_pose = 3, a_info = 4, a_swing = 5] = street.attributes;
  const aspect = to.width / to.height;
  into(gl, to);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.uniform2f(u_res ?? null, to.width, to.height);
  gl.uniform1f(u_flip ?? null, flip);
  // The cars first: what they hide of the town is then not shaded.
  const { carPose: pose, carInfo: info } = crossroads;
  for (let i = 0; i < crossroads.carCount; i++) {
    const part = cars[crossroads.carModel[i] ?? 0];
    if (!part) continue;
    const at = i * 4;
    if (!inSight(pose[at] ?? 0, pose[at + 1] ?? 0, 0.45, aspect)) continue;
    gl.vertexAttrib4f(a_pose, pose[at] ?? 0, pose[at + 1] ?? 0, pose[at + 2] ?? 0, pose[at + 3] ?? 1);
    gl.vertexAttrib4f(a_info, info[at] ?? 0, info[at + 1] ?? 0, info[at + 2] ?? 0, info[at + 3] ?? 0);
    gl.uniform1f(u_self ?? null, i);
    gl.drawArrays(gl.TRIANGLES, part[0], part[1]);
  }
  gl.uniform1f(u_self ?? null, -1);
  if (flip > 0) drawPeople(pipeline, people, [a_pose, a_info, a_swing], aspect); // they do not shine: not in the road
  gl.vertexAttrib4f(a_pose, 0, 0, 0, 1);
  gl.drawArrays(gl.TRIANGLES, town[0], town[1]);
}

export function rainStreet(): Renderer {
  let pipeline: Pipeline | null = null;
  let canvasDrawn: HTMLCanvasElement | null = null;
  let fallback: Renderer | null = null;
  const feel = new MusicFeel();
  const glass = new RainOnGlass();
  const crossroads = new Crossroads();
  const people = new People();
  const dropCorners = new Float32Array(MOST_DROPS * DROP_FLOATS);
  const signalLight = new Float32Array(16); // r, g, b, height
  let time = 0;

  const draw = (frame: Frame): void => {
    if (fallback) return fallback(frame);
    const { canvas, width, height, playing } = frame;
    if (canvas !== canvasDrawn) {
      canvasDrawn = canvas;
      pipeline = setUp(canvas, crossroads);
      if (!pipeline) {
        fallback = rainyWindow(); // the street is too much for this device
        return fallback(frame);
      }
    }
    if (!pipeline || width < 1 || height < 1) return;
    const targets = resize(pipeline, width, height);
    const { water, mirror, sharp, blurA, blurB, bloomA, bloomB } = targets;
    if (glass.width !== water.width || glass.height !== water.height) {
      const first = glass.height === 0;
      glass.resize(water.width, water.height);
      if (first) glass.wet();
    }
    const dt = Math.min(0.1, frame.elapsed / 1000);
    feel.update(frame, dt);
    if (playing) {
      time += dt;
      glass.step(dt, feel.intensity);
      crossroads.step(dt, feel.intensity);
      people.step(dt, crossroads.clock);
    }
    crossroads.place();
    people.place();

    const { gl, quad, drops, street, blur, pane } = pipeline;

    // 1. The water on the glass (kept multiplied by its coverage).
    const count = writeDrops(glass.drops, water.width, water.height, dropCorners);
    use(gl, pipeline.dropCorners, drops, DROP);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, dropCorners.subarray(0, count * DROP_FLOATS));
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, pipeline.dropIndices);
    into(gl, water);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawElements(gl.TRIANGLES, count * 6, gl.UNSIGNED_SHORT, 0);
    gl.disable(gl.BLEND);

    // 2. The street: as the road reflects it, then sharp.
    use(gl, pipeline.meshes, street, MESH);
    const s = street.uniforms;
    crossroads.signalState.forEach((state, i) => {
      signalLight.set(SIGNAL_LIGHTS[state === GREEN ? 2 : state === ORANGE ? 1 : 0], i * 4);
    });
    gl.uniform4fv(s.u_carPose ?? null, crossroads.carPose);
    gl.uniform4fv(s.u_carInfo ?? null, crossroads.carInfo);
    gl.uniform1f(s.u_carCount ?? null, crossroads.carCount);
    gl.uniform4fv(s.u_signalPose ?? null, crossroads.signalPose);
    gl.uniform4fv(s.u_signalLight ?? null, signalLight);
    gl.uniform4fv(s.u_signals ?? null, crossroads.signalState);
    gl.uniform4fv(s.u_lamps ?? null, crossroads.lamps);
    gl.uniform1f(s.u_time ?? null, time);
    gl.uniform1i(s.u_mirror ?? null, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.enable(gl.DEPTH_TEST);
    gl.bindTexture(gl.TEXTURE_2D, null); // not read from while it is drawn
    drawStreet(pipeline, crossroads, people, mirror, -1);
    gl.bindTexture(gl.TEXTURE_2D, mirror.texture);
    drawStreet(pipeline, crossroads, people, sharp, 1);
    gl.disable(gl.DEPTH_TEST);

    // 3. Out of focus (across, then down), then the bloom, wider, from the blurred street.
    use(gl, quad, blur, QUAD);
    const b = blur.uniforms;
    gl.uniform1i(b.u_source ?? null, 0);
    const smear = (from: Target, to: Target, size: number, down: boolean) => {
      // Steps of whole texels: between them, the encoded light does not mix evenly (stripes).
      const spread = Math.max(0.5, size * from.height);
      const step = Math.ceil(spread / 3.2);
      into(gl, to);
      gl.bindTexture(gl.TEXTURE_2D, from.texture);
      gl.uniform2f(b.u_res ?? null, to.width, to.height);
      gl.uniform2f(b.u_step ?? null, down ? 0 : step / from.width, down ? step / from.height : 0);
      gl.uniform1f(b.u_spread ?? null, spread / step);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    smear(sharp, blurA, BLUR_SIZE, false);
    smear(blurA, blurB, BLUR_SIZE, true);
    smear(blurB, bloomA, BLOOM_SIZE, false);
    smear(bloomA, bloomB, BLOOM_SIZE, true);

    // 4. The window, over the whole canvas.
    use(gl, quad, pane, QUAD);
    const u = pane.uniforms;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    [water, sharp, blurB, bloomB].forEach((source, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, source.texture);
    });
    gl.uniform1i(u.u_water ?? null, 0);
    gl.uniform1i(u.u_sharp ?? null, 1);
    gl.uniform1i(u.u_blurred ?? null, 2);
    gl.uniform1i(u.u_bloom ?? null, 3);
    gl.uniform2f(u.u_res ?? null, width, height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // Unbound: the next frame draws into them.
    for (let unit = 3; unit >= 0; unit--) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
  };

  return Object.assign(draw, {
    dispose() {
      if (pipeline) release(pipeline);
      pipeline = null;
      canvasDrawn = null;
      fallback?.dispose?.();
    },
  });
}
