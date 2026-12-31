// Rain street's shaders (rainStreet.ts draws them in this order):
// 1. DROPS: the water on the glass, each drop a small lens (normal, thickness, coverage).
// 2. STREET: the town, the cars and the people (rainStreetModels.ts, rainStreetDecor.ts), sharp. The lights are real light
//    sources: headlights light the road in a cone, cars cast shadows, tail lights, signals
//    and street lamps light their surroundings. Drawn twice: first upside down, small and
//    only what shines, which the wet road then reflects. Values above 1 are kept (HDR),
//    encoded in an ordinary RGBA texture.
// 3. BLUR: out of focus, one direction at a time (twice for the street behind the glass,
//    twice more, wider, for the bloom around the lights).
// 4. WINDOW: the blurred street behind the glass, the sharp one in the drops (as lenses),
//    the bloom, then the light values brought back to the screen's range.

import { COLOURED, MATERIAL } from "./rainStreetMesh";
import { CENTRE, EYE, LAMPS, MAX_CARS, ROADS } from "./rainStreetScene";
import { GLSL_HELPERS } from "./webgl";

const HDR = `
vec3 decode(vec4 c) { return c.rgb * c.a * 16.0; }
vec4 encode(vec3 h) { float m = max(max(h.r, h.g), max(h.b, 1.0)); return vec4(h / m, m / 16.0); }
`;

const vec2 = ([x, z]: readonly [number, number]) => `vec2(${x.toFixed(5)}, ${z.toFixed(5)})`;

// --- the drops -----------------------------------------------------------------------------

export const DROPS_VERTEX = `
attribute vec4 a_drop; // where on the glass, where in the lens (-1 to 1)
varying vec2 v_lens;
void main() { v_lens = a_drop.zw; gl_Position = vec4(a_drop.xy, 0.0, 1.0); }`;

/** Its slope (r, g), thickness (b), coverage (a, soft: drops merge). */
export const DROPS = `
precision mediump float;
varying vec2 v_lens;
void main() {
  float d = length(v_lens);
  if (d >= 1.0) discard;
  gl_FragColor = vec4(v_lens * 0.5 + 0.5, 1.0 - d * d, min(1.0, (1.0 - d) * 2.2));
}`;

// --- the street ----------------------------------------------------------------------------

/** The camera: at the window, looking level along z. NEAR and FAR: what it can see. */
const NEAR = 0.4;
const FAR = 80;

export const STREET_VERTEX = `
precision highp float;
attribute vec3 a_position;
attribute vec3 a_normal;
attribute vec2 a_part;       // material, tag
// The same for the whole mesh:
attribute vec4 a_pose;       // x, z, direction x, direction z
attribute vec4 a_info;       // a car: braking, paint r, g, b; a person: how light the coat, colour r, g, b
attribute float a_swing;     // a walker's legs, -1 to 1
uniform vec2 u_res;
uniform vec4 u_signals;      // 0 red, 1 orange, 2 green
uniform float u_flip;        // -1: as the wet road reflects it
varying vec3 v_position, v_normal;
varying vec3 v_part;         // material, tag, lit (a signal's lamp)
varying vec4 v_info;
varying vec2 v_ahead;        // the way it faces
vec3 turn(vec3 a) { return vec3(a.x * a_pose.w + a.z * a_pose.z, a.y, a.z * a_pose.w - a.x * a_pose.z); }
void main() {
  vec3 at = a_position;
  if (abs(a_part.x - ${MATERIAL.leg}.0) < 0.5) at.z += a_part.y * a_swing * max(0.0, 0.145 - at.y) * 0.45;
  vec3 p = turn(at) + vec3(a_pose.x, 0.0, a_pose.y);
  v_info = a_info;
  v_ahead = a_pose.zw;
  v_position = p;
  v_normal = turn(a_normal);
  float signal = floor(a_part.y / 3.0 + 0.01), lamp = a_part.y - signal * 3.0;
  float state = signal < 0.5 ? u_signals.x : signal < 1.5 ? u_signals.y : signal < 2.5 ? u_signals.z : u_signals.w;
  v_part = vec3(a_part, 0.0);
  if (abs(a_part.x - ${MATERIAL.signal}.0) < 0.5) v_part = vec3(a_part.x, lamp, abs(state - lamp) < 0.5 ? 1.0 : 0.0);
  float depth = p.z * ${((FAR + NEAR) / (FAR - NEAR)).toFixed(6)} - ${((2 * FAR * NEAR) / (FAR - NEAR)).toFixed(6)};
  gl_Position = vec4(2.0 * p.x * u_res.y / u_res.x, 2.0 * (p.y * u_flip - ${EYE.toFixed(2)}) + 0.1 * p.z, depth, p.z);
}`;

/** GLSL: is this fragment of that material? */
const is = (material: number) => `abs(v_part.x - ${material}.0) < 0.5`;

export const STREET = `${GLSL_HELPERS}${HDR}
uniform vec2 u_res;
uniform vec4 u_carPose[${MAX_CARS}];      // x, z, direction x, direction z
uniform vec4 u_carInfo[${MAX_CARS}];      // braking, paint r, g, b
uniform float u_carCount;
uniform float u_self;            // the car being drawn (-1: none)
uniform vec4 u_signalPose[4];    // x, z, facing x, facing z
uniform vec4 u_signalLight[4];   // its light: r, g, b, height
uniform vec4 u_lamps[${LAMPS}];         // street lamps: pole x, z, head x, z
uniform float u_time;
uniform float u_flip;
uniform sampler2D u_mirror;
varying vec3 v_position, v_normal, v_part;
varying vec4 v_info;
varying vec2 v_ahead;
const vec2 CENTRE = ${vec2(CENTRE)};
const vec2 ROAD_A = ${vec2(ROADS[0])};
const vec2 ROAD_B = ${vec2(ROADS[1])};

// How much of the light from a point reaches another past the cars, each taken as a rounded
// block: how close to its middle the way there passes, in half sizes (1: its surface).
float shadow(vec3 from, vec3 to, float source) {
  vec3 way = to - from;
  float lit = 1.0;
  for (int i = 0; i < ${MAX_CARS}; i++) {
    float n = float(i);
    if (n >= u_carCount) break;
    if (n == u_self || n == source) continue;
    vec4 pose = u_carPose[i];
    vec2 rel = from.xz - pose.xy;
    vec3 a = vec3(dot(rel, vec2(pose.w, -pose.z)), from.y - 0.12, dot(rel, pose.zw)) / vec3(0.15, 0.11, 0.35);
    vec3 b = vec3(dot(way.xz, vec2(pose.w, -pose.z)), way.y, dot(way.xz, pose.zw)) / vec3(0.15, 0.11, 0.35);
    vec3 c = a + b * clamp(-dot(a, b) / dot(b, b), 0.0, 1.0);
    c *= c;
    lit *= smoothstep(0.5, 1.7, dot(c, c));
  }
  return lit;
}

// One light on a surface: matt, and its reflection (shine, the sharper the higher the gloss).
vec3 lightOn(vec3 l, vec3 n, vec3 v, vec3 albedo, float gloss, float shine) {
  return albedo * max(dot(n, l), 0.0) + shine * pow(max(dot(n, normalize(l + v)), 0.0), gloss);
}

// The light reaching a surface: headlights (cones, with shadows), tail lights, street lamps
// (with shadows), lit signal lamps, and a faint night ambient.
vec3 lighting(vec3 p, vec3 n, vec3 v, vec3 albedo, float gloss, float shine) {
  vec3 col = albedo * vec3(0.05, 0.06, 0.09) * (0.45 + 0.55 * max(n.y, 0.0));
  vec3 off = p + n * 0.01;
  for (int i = 0; i < ${MAX_CARS}; i++) {
    if (float(i) >= u_carCount) break;
    if (float(i) == u_self) continue;
    vec4 pose = u_carPose[i];
    vec3 forward = vec3(pose.z, 0.0, pose.w);
    // Headlights: one cone from the front of the car, a little downwards.
    vec3 at = vec3(pose.x, 0.11, pose.y) + forward * 0.36;
    vec3 tl = at - p; float d = length(tl); vec3 l = tl / d;
    float reach = smoothstep(0.72, 0.93, dot(-l, forward * 0.995 + vec3(0.0, -0.0995, 0.0))) / (1.0 + d * d * 0.45);
    if (reach > 0.003) col += vec3(1.0, 0.94, 0.85) * 9.0 * reach * shadow(off, at, float(i)) * lightOn(l, n, v, albedo, gloss, shine);
    // Tail lights: a red glow behind it (brighter when braking).
    tl = vec3(pose.x, 0.13, pose.y) - forward * 0.36 - p; d = length(tl); l = tl / d;
    float behind = smoothstep(-0.2, 0.4, dot(l, forward)) / (1.0 + d * d * 6.0);
    if (behind > 0.004) col += vec3(1.0, 0.06, 0.04) * (0.15 + 0.45 * u_carInfo[i].x) * behind * lightOn(l, n, v, albedo, gloss, shine);
  }
  for (int i = 0; i < ${LAMPS}; i++) {
    vec3 at = vec3(u_lamps[i].z, 1.26, u_lamps[i].w);
    vec3 tl = at - p; float d = length(tl); vec3 l = tl / d;
    float reach = smoothstep(0.25, 0.7, l.y) / (1.0 + d * d * 0.55);      // it shines downwards
    if (reach > 0.004) col += vec3(1.0, 0.72, 0.42) * 3.0 * reach * shadow(off, at, -1.0) * lightOn(l, n, v, albedo, gloss, shine);
  }
  for (int i = 0; i < 4; i++) {
    vec4 s = u_signalPose[i];
    vec3 facing = vec3(s.z, 0.0, s.w);
    vec3 tl = vec3(s.x, u_signalLight[i].w, s.y) + facing * 0.06 - p; float d = length(tl); vec3 l = tl / d;
    float reach = smoothstep(-0.3, 0.5, dot(-l, facing)) / (1.0 + d * d * 3.0);     // lamps shine forwards
    if (reach > 0.004) col += u_signalLight[i].rgb * 0.5 * reach * lightOn(l, n, v, albedo, gloss, shine);
  }
  return col;
}

// What paint and glass reflect of the night around: a dark sky, the glow of the town low
// down, brighter here and there, the dark street below.
vec3 surroundings(vec3 r) {
  float town = exp(-abs(r.y - 0.12) * 7.0) * (0.6 + 0.4 * sin(r.x * 11.0) * sin(r.z * 9.0 + 1.0));
  return mix(vec3(0.012, 0.012, 0.014), vec3(0.03, 0.035, 0.055), smoothstep(-0.1, 0.5, r.y)) + vec3(0.34, 0.24, 0.15) * town;
}

// A colour of the rainbow (0 to 1: red, yellow, green, cyan, blue, pink), a little pale.
vec3 rainbow(float h) { return clamp(abs(fract(h + vec3(0.0, 0.667, 0.333)) * 6.0 - 3.0) - 1.0, 0.06, 1.0); }

void main() {
  vec3 p = v_position, eye = vec3(0.0, ${EYE.toFixed(2)}, 0.0);
  float mirrored = step(u_flip, 0.0);
  float away = length(p - eye);
  vec3 v = (eye - p) / away;
  vec3 n = normalize(v_normal);
  // What shines by itself.
  vec3 glow = vec3(0.0);
  float shining = 1.0;
  if (${is(MATERIAL.headlight)}) glow = vec3(1.0, 0.95, 0.86) * 15.0 * (0.25 + 0.75 * smoothstep(-0.2, 0.6, dot(n.xz, v_ahead)));
  else if (${is(MATERIAL.tailLight)}) glow = vec3(1.0, 0.035, 0.02) * (4.0 + 7.0 * v_info.x);
  else if (${is(MATERIAL.stopLight)}) glow = vec3(1.0, 0.035, 0.02) * (0.05 + 9.0 * v_info.x);
  else if (${is(MATERIAL.sign)}) glow = vec3(1.0, 0.8, 0.42) * 3.5;
  else if (${is(MATERIAL.plate)}) glow = vec3(0.35, 0.34, 0.28);
  else if (${is(MATERIAL.lamp)}) glow = vec3(1.0, 0.75, 0.48) * 9.0;
  else if (${is(MATERIAL.signal)}) {
    vec3 colour = v_part.y < 0.5 ? vec3(1.0, 0.08, 0.04) : v_part.y < 1.5 ? vec3(1.0, 0.42, 0.02) : vec3(0.12, 1.0, 0.28);
    glow = colour * mix(0.03, 7.0, v_part.z);
  } else if (${is(MATERIAL.bulb)}) {
    // Fairy lights: warm white, or a colour each; they twinkle a little.
    vec3 colour = v_part.y < ${COLOURED}.0 ? vec3(1.0, 0.66, 0.3) : rainbow(floor(mod(v_part.y, 5.0) + 0.5) * 0.2);
    glow = colour * (6.0 + 3.0 * sin(u_time * (0.8 + 1.7 * hash(vec2(v_part.y, 1.0))) + v_part.y * 2.4));
  } else if (${is(MATERIAL.neon)}) {
    // A neon sign: strokes, one of them faulty now and then.
    float seed = floor(v_part.y + 0.5);
    float stroke = smoothstep(0.15, 0.3, abs(fract(p.y * 9.0 + p.x * 2.0) - 0.5));
    float faulty = step(0.8, hash(vec2(seed, 9.0))) * step(0.55, hash(vec2(floor(u_time * 9.0), seed))) * step(0.6, noise(vec2(u_time * 0.4, seed)));
    glow = rainbow(seed * 0.382) * mix(0.6, 2.4, stroke) * (1.0 - 0.85 * faulty);
  } else if (${is(MATERIAL.advert)}) {
    // A lit poster, another one every few seconds.
    float turn = u_time / 7.0, poster = floor(turn);
    float change = smoothstep(0.9, 1.0, fract(turn));
    float height = v_part.y + 0.1 * sin(p.x * 30.0 + p.z * 30.0);
    vec3 now = rainbow(poster * 0.382), then = rainbow(poster * 0.382 + 0.382);
    vec3 colour = mix(mix(now, then, step(v_part.y, change)), vec3(0.8), 0.25);
    glow = mix(colour, vec3(1.0, 0.97, 0.9), step(0.62, height) * 0.7) * 1.7;
  } else if (${is(MATERIAL.warm)}) {
    glow = vec3(1.0, 0.7, 0.36) * 3.0;
  } else if (${is(MATERIAL.sky)}) {
    // The sky: dark, a little glow of the town low down.
    glow = mix(vec3(0.03, 0.025, 0.03), vec3(0.006, 0.008, 0.016), smoothstep(-0.02, 0.35, (p.y - eye.y) / p.z + 0.05));
  } else shining = 0.0;
  if (shining > 0.5) { gl_FragColor = encode(glow); return; }

  vec3 albedo = vec3(0.03, 0.03, 0.035);  // walls
  float gloss = 20.0, shine = 0.1, dim = 1.0, night = smoothstep(16.0, 34.0, away);
  vec3 added = vec3(0.0);
  if (${is(MATERIAL.windows)} || ${is(MATERIAL.shop)}) {
    vec2 wall = abs(n.x) > 0.5 ? vec2(p.z, p.y) : vec2(p.x, p.y);
    if (${is(MATERIAL.windows)}) {
      // A grid of windows, some lit, switching on and off now and then.
      vec2 cell = floor(wall / vec2(0.26, 0.32) + 0.001);
      vec2 inCell = fract(wall / vec2(0.26, 0.32) + 0.001);
      float window = step(0.22, inCell.x) * step(inCell.x, 0.78) * step(0.28, inCell.y) * step(inCell.y, 0.78);
      float period = 18.0 + 50.0 * hash(cell + v_part.y);
      float era = floor((u_time + hash(cell * 1.7 + v_part.y) * period) / period);
      float on = step(hash(cell + v_part.y * 3.1 + era * 17.0), 0.3);
      float room = hash(cell * 2.3 + v_part.y);
      vec3 inside = room < 0.7 ? vec3(1.0, 0.72, 0.42) : room < 0.9 ? vec3(0.75, 0.82, 1.0) : vec3(0.3, 0.45, 1.0);
      added = mix(vec3(0.01, 0.012, 0.02), inside * 1.6 * (0.7 + 0.3 * hash(cell + 5.0)), on) * window;
      dim = 1.0 - window;
    } else {
      // A shop on the ground floor: its window lit, a sign above.
      float bay = floor(wall.x / 0.6);
      vec3 tint = hue(vec3(1.0, 0.75, 0.45), (hash(vec2(bay, v_part.y)) - 0.5) * 0.7);
      float open = step(hash(vec2(bay + 3.0, v_part.y)), 0.65);
      float pane = step(0.08, fract(wall.x / 0.6)) * step(0.06, p.y) * step(p.y, 0.36);
      float sign = step(0.42, p.y) * step(p.y, 0.5) * step(0.2, fract(wall.x / 0.6)) * step(fract(wall.x / 0.6), 0.85);
      added = open * (tint * pane * (0.35 + 0.4 * hash(vec2(bay, v_part.y + 1.0))) + hue(tint, 4.0 * hash(vec2(v_part.y, bay))) * sign * 1.3);
    }
  } else if (${is(MATERIAL.ground)}) {
    // The wet road: asphalt on the two roads (darker, shinier), pavement around.
    vec2 rel = p.xz - CENTRE;
    float onA = abs(dot(rel, vec2(ROAD_A.y, -ROAD_A.x)));
    float onB = abs(dot(rel, vec2(ROAD_B.y, -ROAD_B.x)));
    float road = max(step(onA, 0.62), step(onB, 0.62));
    float along = abs(onA < 0.62 ? dot(rel, ROAD_A) : dot(rel, ROAD_B)), across = min(onA, onB);
    float marks = across < 0.02 && along > 1.1 && fract(along * 1.2) < 0.5 ? 1.0 : 0.0;
    marks = max(marks, road * step(0.65, along) * step(along, 0.82) * step(0.45, fract(across * 6.0)));  // crossings
    float kerb = step(across, 0.65) * (1.0 - road);
    float puddle = smoothstep(0.45, 0.7, noise(p.xz * 1.7));
    albedo = mix(vec3(0.09), vec3(0.05), road) + marks * 0.3 + kerb * 0.12;
    vec2 ripple = (vec2(noise(p.xz * 30.0), noise(p.xz * 30.0 + 7.0)) - 0.5) * (1.0 - puddle);
    n = normalize(vec3(ripple.x * 0.04, 1.0, ripple.y * 0.04));
    float wet = max(road * 0.8, puddle);
    gloss = mix(30.0, 160.0, max(road, puddle));
    shine = mix(0.25, 1.6, wet);
    // The street upside down in it, drawn out towards the window by the rough asphalt.
    vec2 at = gl_FragCoord.xy / u_res + ripple * vec2(0.012, 0.03);
    float spread = mix(0.03, 0.008, puddle);
    for (int i = -2; i <= 2; i++) added += decode(texture2D(u_mirror, at + vec2(0.0, float(i) * spread)));
    added *= 0.2 * max(wet, 0.45) * (0.04 + 0.96 * pow(1.0 - v.y, 5.0)) * 0.6;
    night = smoothstep(12.0, 30.0, away);
  } else if (${is(MATERIAL.paint)} || ${is(MATERIAL.glass)}) {
    float glass = step(1.5, v_part.x);
    albedo = mix(v_info.yzw, vec3(0.01), glass);
    gloss = 60.0; shine = 0.6;
    float edge = pow(1.0 - max(dot(n, v), 0.0), 4.0);
    added = surroundings(reflect(-v, n)) * mix(0.12 + 0.6 * edge, 0.35 + 0.65 * edge, glass);
  } else if (${is(MATERIAL.metal)}) {
    albedo = vec3(0.045); shine = 0.2;
  } else if (${is(MATERIAL.trim)} || ${is(MATERIAL.leg)}) {
    albedo = vec3(0.015); gloss = 10.0; shine = 0.05;
  } else if (${is(MATERIAL.leaves)}) {
    albedo = vec3(0.05, 0.085, 0.025) * (0.6 + 0.8 * hash(floor(p.xy * 45.0))); shine = 0.03;
  } else if (${is(MATERIAL.wood)}) {
    albedo = vec3(0.09, 0.05, 0.025);
  } else if (${is(MATERIAL.stripes)}) {
    albedo = mix(vec3(0.6, 0.05, 0.04), vec3(0.7), v_part.y);
    added = albedo * 0.35;                                    // the light of the stall through the cloth
  } else if (${is(MATERIAL.cloth)}) {
    albedo = mix(vec3(0.03, 0.03, 0.045), vec3(0.3, 0.24, 0.17), v_info.x * v_info.x);
  } else if (${is(MATERIAL.umbrella)}) {
    albedo = v_info.yzw; gloss = 40.0; shine = 0.25;
    added = albedo * 0.1;
  }
  // Reflected in the road: only what shines, and the faint rest.
  vec3 lit = mirrored > 0.5 ? albedo * 0.15 : lighting(p, n, v, albedo, gloss, shine);
  if (u_self >= 0.0) lit /= 1.0 + 0.8 * max(lit.r, max(lit.g, lit.b)); // a car right in headlights keeps its shape
  gl_FragColor = encode(mix(lit * dim + added, vec3(0.0), night));
}`;

export const STREET_ATTRIBUTES = ["a_position", "a_normal", "a_part", "a_pose", "a_info", "a_swing"];
export const STREET_UNIFORMS = [
  "u_res",
  "u_self",
  "u_flip",
  "u_mirror",
  "u_signals",
  "u_signalLight",
  "u_signalPose",
  "u_carPose",
  "u_carInfo",
  "u_carCount",
  "u_lamps",
  "u_time",
];

export const BLUR = `precision highp float;${HDR}
uniform sampler2D u_source; uniform vec2 u_res, u_step; uniform float u_spread; // the blur's size, in steps
void main() {
  vec2 tc = gl_FragCoord.xy / u_res;
  vec3 sum = vec3(0.0); float total = 0.0;
  for (int i = -8; i <= 8; i++) {
    float w = exp(-float(i * i) / (2.0 * u_spread * u_spread));
    sum += decode(texture2D(u_source, tc + u_step * float(i))) * w; total += w;
  }
  gl_FragColor = encode(sum / total);
}`;

export const BLUR_UNIFORMS = ["u_source", "u_res", "u_step", "u_spread"];

export const WINDOW = `${GLSL_HELPERS}${HDR}
uniform vec2 u_res; uniform sampler2D u_water, u_sharp, u_blurred, u_bloom;
vec2 tc(vec2 uv) { return clamp((uv * u_res.y + 0.5 * u_res) / u_res, 0.0, 1.0); }
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
  vec4 water = texture2D(u_water, gl_FragCoord.xy / u_res);
  float drop = smoothstep(0.3, 0.5, water.a);                               // overlapping drops merge
  vec3 lens = water.rgb / max(water.a, 0.001);
  vec2 normal = (lens.rg - 0.5) * 2.0;
  vec3 behind = decode(texture2D(u_blurred, tc(uv))) * 0.95;               // through the glass: blurred
  vec3 through = decode(texture2D(u_sharp, tc(uv - normal * (0.05 + 0.12 * lens.b)))); // a drop: a lens
  vec3 col = mix(behind, through, drop);
  col += max(decode(texture2D(u_bloom, tc(uv))) - 0.04, 0.0) * 0.9;        // bloom around the lights
  col *= 1.0 - 0.4 * drop * smoothstep(0.35, 1.0, length(normal));          // darker edges
  vec3 n = normalize(vec3(normal * 1.4, 0.6));
  col += vec3(0.85, 0.92, 1.0) * pow(max(dot(n, normalize(vec3(-0.45, 0.55, 0.7))), 0.0), 30.0) * drop * 0.6;
  col = 1.0 - exp(-col * 2.2);                                              // HDR to the screen
  col *= 1.0 - 0.35 * pow(length(uv * vec2(0.8, 1.0)), 2.0);
  gl_FragColor = vec4(col, 1.0);
}`;

export const WINDOW_UNIFORMS = ["u_res", "u_water", "u_sharp", "u_blurred", "u_bloom"];
