// Rain street's shaders (rainStreet.ts draws them in this order):
// 1. STREET: the crossroads (rainStreetScene.ts), sharp, ray marched in 3D. The lights are
//    real light sources: headlights light the road in a cone, cars cast shadows, tail lights,
//    signals and street lamps light their surroundings, the wet road reflects them. Values
//    above 1 are kept (HDR), encoded in an ordinary RGBA texture.
// 2. BLUR: out of focus, one direction at a time (twice for the street behind the glass,
//    twice more, wider, for the bloom around the lights).
// 3. WINDOW: the blurred street behind the glass, the sharp one in the drops (as lenses),
//    the bloom, then the light values brought back to the screen's range.

import { CENTRE, EYE, ROADS } from "./rainStreetScene";
import { GLSL_HELPERS } from "./webgl";

const HDR = `
vec3 decode(vec4 c) { return c.rgb * c.a * 16.0; }
vec4 encode(vec3 h) { float m = max(max(h.r, h.g), max(h.b, 1.0)); return vec4(h / m, m / 16.0); }
`;

const vec2 = ([x, z]: readonly [number, number]) => `vec2(${x.toFixed(5)}, ${z.toFixed(5)})`;

export const STREET = `${GLSL_HELPERS}${HDR}
uniform vec2 u_res;
uniform vec4 u_carPose[12];      // x, z, direction x, direction z
uniform vec4 u_carInfo[12];      // braking, paint r, g, b
uniform float u_carCount;
uniform vec4 u_signalPose[4];    // x, z, facing x, facing z
uniform vec4 u_signalState[4];   // 0 red, 1 orange, 2 green
uniform vec4 u_lamps[8];         // street lamps: pole x, z, head x, z
uniform vec4 u_buildings[16];    // x, z, half width, half depth
uniform vec4 u_buildingInfo[16]; // height, seed
uniform float u_time;
const float EYE = ${EYE.toFixed(2)};
const vec2 CENTRE = ${vec2(CENTRE)};
const vec2 ROAD_A = ${vec2(ROADS[0])};
const vec2 ROAD_B = ${vec2(ROADS[1])};

float box(vec3 p, vec3 b, float r) { vec3 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r; }
float pole(vec3 p, float h, float r) { vec2 d = abs(vec2(length(p.xz), p.y - h * 0.5)) - vec2(r, h * 0.5); return min(max(d.x, d.y), 0.0) + length(max(d, 0.0)); }

// In a car's own frame: x to its right, z forward.
vec3 carFrame(vec3 p, vec4 pose) { vec2 rel = p.xz - pose.xy; return vec3(dot(rel, vec2(pose.w, -pose.z)), p.y, dot(rel, pose.zw)); }
// Distance and material: 1 body, 2 headlight, 3 tail light, 9 tyre.
vec2 car(vec3 p, vec4 pose) {
  vec3 q = carFrame(p, pose);
  vec2 res = vec2(min(box(q - vec3(0.0, 0.11, 0.0), vec3(0.15, 0.065, 0.33), 0.05),
                      box(q - vec3(0.0, 0.215, -0.03), vec3(0.13, 0.06, 0.17), 0.055)), 1.0);
  vec3 w = vec3(abs(q.x) - 0.13, q.y - 0.055, abs(q.z) - 0.2);
  float tyre = max(length(w.yz) - 0.055, abs(w.x) - 0.03);
  if (tyre < res.x) res = vec2(tyre, 9.0);
  float head = length(vec3(abs(q.x) - 0.1, q.y - 0.11, q.z - 0.315)) - 0.032;
  if (head < res.x) res = vec2(head, 2.0);
  float tail = length(vec3(abs(q.x) - 0.11, q.y - 0.13, q.z + 0.315)) - 0.028;
  if (tail < res.x) res = vec2(tail, 3.0);
  return res;
}
// A signal: pole, head, three lamps (5 red, 6 orange, 7 green) facing the traffic; 4: metal.
vec2 signalShape(vec3 p, vec4 s) {
  vec3 q = p - vec3(s.x, 0.0, s.y);
  vec3 l = vec3(dot(q.xz, vec2(s.w, -s.z)), q.y, dot(q.xz, s.zw));
  vec2 res = vec2(min(pole(vec3(l.x, q.y, l.z + 0.045), 0.62, 0.016), box(l - vec3(0.0, 0.7, 0.0), vec3(0.05, 0.135, 0.03), 0.012)), 4.0);
  for (int k = 0; k < 3; k++) {
    float lamp = length(l - vec3(0.0, 0.79 - float(k) * 0.09, 0.028)) - 0.026;
    if (lamp < res.x) res = vec2(lamp, 5.0 + float(k));
  }
  return res;
}
// A street lamp: pole and arm (10 metal), the lamp under the head (11, it shines).
vec2 lampShape(vec3 p, vec4 l) {
  vec3 base = vec3(l.x, 0.0, l.y), head = vec3(l.z, 1.32, l.w);
  float d = pole(p - base, 1.36, 0.022);
  vec3 a = vec3(l.x, 1.33, l.y), ab = head - a;
  float h = clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0);
  d = min(d, length(p - a - ab * h) - 0.016);
  d = min(d, box(p - head, vec3(0.09, 0.025, 0.06), 0.02));
  vec2 res = vec2(d, 10.0);
  float glassPart = box(p - head + vec3(0.0, 0.03, 0.0), vec3(0.07, 0.01, 0.045), 0.01);
  if (glassPart < res.x) res = vec2(glassPart, 11.0);
  return res;
}

bool sphere(vec3 ro, vec3 rd, vec3 c, float r, out float near, out float far) {
  vec3 oc = ro - c; float b = dot(oc, rd); float h = b * b - dot(oc, oc) + r * r;
  near = 0.0; far = 0.0;
  if (h < 0.0) return false;
  h = sqrt(h); near = -b - h; far = -b + h;
  return far > 0.0;
}

// How much of the light from a point reaches another past the cars (soft shadows).
float shadow(vec3 from, vec3 to) {
  vec3 dir = to - from; float len = length(dir); dir /= len;
  float lit = 1.0;
  for (int i = 0; i < 12; i++) {
    if (float(i) >= u_carCount) break;
    vec4 pose = u_carPose[i];
    float a, b;
    if (!sphere(from, dir, vec3(pose.x, 0.15, pose.y), 0.42, a, b)) continue;
    float t = max(a, 0.02);
    float end = min(b, len - 0.05);
    for (int s = 0; s < 20; s++) {
      if (t > end) break;
      float h = car(from + dir * t, pose).x;
      lit = min(lit, clamp(10.0 * h / t, 0.0, 1.0));
      if (lit < 0.01) return 0.0;
      t += max(h, 0.015);
    }
  }
  return lit;
}

// The light reaching a surface: headlights (cones, with shadows), tail lights, street lamps
// (with shadows), lit signal lamps, and a faint night ambient.
vec3 lighting(vec3 p, vec3 n, vec3 v, vec3 albedo, float shininess, float shine) {
  vec3 col = albedo * vec3(0.05, 0.06, 0.09) * (0.45 + 0.55 * max(n.y, 0.0));
  vec3 sky = normalize(vec3(-0.3, 1.0, 0.4));
  col += shine * 0.04 * vec3(0.5, 0.6, 0.8) * pow(max(dot(n, normalize(sky + v)), 0.0), shininess * 0.5);
  for (int i = 0; i < 12; i++) {
    if (float(i) >= u_carCount) break;
    vec4 pose = u_carPose[i];
    vec3 forward = vec3(pose.z, 0.0, pose.w);
    // Headlights: one cone from the front of the car, a little downwards.
    vec3 at = vec3(pose.x, 0.11, pose.y) + forward * 0.36;
    vec3 tl = at - p; float d = length(tl); vec3 l = tl / d;
    float cone = smoothstep(0.72, 0.93, dot(-l, normalize(forward + vec3(0.0, -0.1, 0.0))));
    float reach = cone / (1.0 + d * d * 0.12);
    if (reach > 0.003) {
      float lit = shadow(p + n * 0.01, at);
      vec3 h = normalize(l + v);
      vec3 warm = vec3(1.0, 0.94, 0.85) * 14.0 * reach * lit;
      col += warm * (albedo * max(dot(n, l), 0.0) + shine * pow(max(dot(n, h), 0.0), shininess));
    }
    // Tail lights: a red glow behind it (brighter when braking).
    vec3 back = vec3(pose.x, 0.13, pose.y) - forward * 0.36;
    tl = back - p; d = length(tl); l = tl / d;
    float behind = smoothstep(-0.2, 0.4, dot(-l, -forward)) / (1.0 + d * d * 6.0);
    vec3 red = vec3(1.0, 0.06, 0.04) * (0.15 + 0.45 * u_carInfo[i].x) * behind;
    vec3 h2 = normalize(l + v);
    col += red * (albedo * max(dot(n, l), 0.0) + shine * pow(max(dot(n, h2), 0.0), shininess));
  }
  for (int i = 0; i < 8; i++) {
    vec4 lamp = u_lamps[i];
    vec3 at = vec3(lamp.z, 1.26, lamp.w);
    vec3 tl = at - p; float d = length(tl); vec3 l = tl / d;
    float reach = smoothstep(0.25, 0.7, l.y) / (1.0 + d * d * 0.55);      // it shines downwards
    if (reach > 0.004) {
      float lit = shadow(p + n * 0.01, at);
      vec3 h = normalize(l + v);
      col += vec3(1.0, 0.72, 0.42) * 3.0 * reach * lit * (albedo * max(dot(n, l), 0.0) + shine * pow(max(dot(n, h), 0.0), shininess));
    }
  }
  for (int i = 0; i < 4; i++) {
    vec4 s = u_signalPose[i];
    float state = u_signalState[i].x;
    vec3 colour = state < 0.5 ? vec3(1.0, 0.08, 0.04) : state < 1.5 ? vec3(1.0, 0.42, 0.02) : vec3(0.12, 1.0, 0.28);
    float height = state < 0.5 ? 0.79 : state < 1.5 ? 0.7 : 0.61;
    vec3 at = vec3(s.x, height, s.y) + vec3(s.z, 0.0, s.w) * 0.06;
    vec3 tl = at - p; float d = length(tl); vec3 l = tl / d;
    float facing = smoothstep(-0.3, 0.5, dot(-l, vec3(s.z, 0.0, s.w)));     // lamps shine forwards
    vec3 h = normalize(l + v);
    col += colour * 0.5 * facing / (1.0 + d * d * 3.0) * (albedo * max(dot(n, l), 0.0) + shine * pow(max(dot(n, h), 0.0), shininess));
  }
  return col;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
  vec3 ro = vec3(0.0, EYE, 0.0);
  vec3 rd = normalize(vec3(uv.x, uv.y - 0.05, 1.0));
  float best = rd.y < 0.0 ? -ro.y / rd.y : 1e5;     // the ground
  float material = 0.0;
  vec4 pose = vec4(0.0), info = vec4(0.0);
  float kind = 0.0;                                   // 0 ground, 1 car, 2 signal, 3 lamp, 4 building
  vec3 face = vec3(0.0);
  // The buildings: boxes, found exactly.
  for (int i = 0; i < 16; i++) {
    vec4 b = u_buildings[i];
    if (b.z <= 0.0) continue;
    vec3 lo = vec3(b.x - b.z, 0.0, b.y - b.w), hi = vec3(b.x + b.z, u_buildingInfo[i].x, b.y + b.w);
    vec3 t0 = (lo - ro) / rd, t1 = (hi - ro) / rd;
    vec3 tn = min(t0, t1), tf = max(t0, t1);
    float enter = max(max(tn.x, tn.y), tn.z), leave = min(min(tf.x, tf.y), tf.z);
    if (enter < leave && enter > 0.0 && enter < best) {
      best = enter; kind = 4.0; info = u_buildingInfo[i]; pose = b;
      face = enter == tn.x ? vec3(-sign(rd.x), 0.0, 0.0) : enter == tn.z ? vec3(0.0, 0.0, -sign(rd.z)) : vec3(0.0, 1.0, 0.0);
    }
  }
  // The cars, signals and lamps: ray marched, each only where its bounding sphere is.
  for (int i = 0; i < 12; i++) {
    if (float(i) >= u_carCount) break;
    vec4 c = u_carPose[i];
    float a, b;
    if (!sphere(ro, rd, vec3(c.x, 0.15, c.y), 0.42, a, b) || a > best) continue;
    float t = max(a, 0.0);
    for (int s = 0; s < 48; s++) {
      vec2 h = car(ro + rd * t, c);
      if (h.x < 0.0008 * t) { if (t < best) { best = t; material = h.y; pose = c; info = u_carInfo[i]; kind = 1.0; } break; }
      t += h.x;
      if (t > b || t > best) break;
    }
  }
  for (int i = 0; i < 4; i++) {
    vec4 c = u_signalPose[i];
    float a, b;
    if (!sphere(ro, rd, vec3(c.x, 0.45, c.y), 0.5, a, b) || a > best) continue;
    float t = max(a, 0.0);
    for (int s = 0; s < 48; s++) {
      vec2 h = signalShape(ro + rd * t, c);
      if (h.x < 0.0008 * t) { if (t < best) { best = t; material = h.y; pose = c; info = u_signalState[i]; kind = 2.0; } break; }
      t += h.x;
      if (t > b || t > best) break;
    }
  }
  for (int i = 0; i < 8; i++) {
    vec4 c = u_lamps[i];
    float a, b;
    if (!sphere(ro, rd, vec3((c.x + c.z) * 0.5, 0.7, (c.y + c.w) * 0.5), 0.8, a, b) || a > best) continue;
    float t = max(a, 0.0);
    for (int s = 0; s < 48; s++) {
      vec2 h = lampShape(ro + rd * t, c);
      if (h.x < 0.0008 * t) { if (t < best) { best = t; material = h.y; pose = c; kind = 3.0; } break; }
      t += h.x;
      if (t > b || t > best) break;
    }
  }

  vec3 col;
  if (best > 1e4) {
    // The sky: dark, a little glow of the town low down.
    col = mix(vec3(0.03, 0.025, 0.03), vec3(0.006, 0.008, 0.016), smoothstep(-0.02, 0.35, uv.y));
  } else {
    vec3 p = ro + rd * best;
    vec3 v = -rd;
    if (kind > 3.5) {
      // A building: dark walls, a grid of windows, some lit, switching on and off now and then.
      vec2 wall = abs(face.x) > 0.5 ? vec2(p.z, p.y) : vec2(p.x, p.y);
      vec2 cell = floor(wall / vec2(0.26, 0.32));
      vec2 inCell = fract(wall / vec2(0.26, 0.32));
      float window = step(0.22, inCell.x) * step(inCell.x, 0.78) * step(0.28, inCell.y) * step(inCell.y, 0.78)
                   * step(0.5, p.y) * step(p.y, info.x - 0.15) * (1.0 - step(0.5, face.y));
      float period = 18.0 + 50.0 * hash(cell + info.y);
      float era = floor((u_time + hash(cell * 1.7 + info.y) * period) / period);
      float on = step(hash(cell + info.y * 3.1 + era * 17.0), 0.3);
      float room = hash(cell * 2.3 + info.y);
      vec3 inside = room < 0.7 ? vec3(1.0, 0.72, 0.42) : room < 0.9 ? vec3(0.75, 0.82, 1.0) : vec3(0.3, 0.45, 1.0);
      col = lighting(p, face, v, vec3(0.03, 0.03, 0.035), 20.0, 0.1);
      col = mix(col, inside * 1.6 * (0.7 + 0.3 * hash(cell + 5.0)) * on + vec3(0.01, 0.012, 0.02) * (1.0 - on), window);
      col = mix(col, vec3(0.0), smoothstep(16.0, 34.0, best));
    } else if (kind > 2.5) {
      // A street lamp: metal, and the lamp itself.
      col = material > 10.5 ? vec3(1.0, 0.75, 0.48) * 9.0 : vec3(0.03);
    } else if (kind < 0.5) {
      // The wet road: asphalt on the two roads (darker, shinier), pavement around.
      vec2 rel = p.xz - CENTRE;
      float onA = abs(dot(rel, vec2(ROAD_A.y, -ROAD_A.x)));
      float onB = abs(dot(rel, vec2(ROAD_B.y, -ROAD_B.x)));
      float road = max(step(onA, 0.62), step(onB, 0.62));
      float along = onA < 0.62 ? dot(rel, ROAD_A) : dot(rel, ROAD_B);
      float centreLine = (onA < 0.02 || onB < 0.02) && abs(along) > 1.1 && fract(along * 1.2) < 0.5 ? 1.0 : 0.0;
      float puddle = smoothstep(0.45, 0.7, noise(p.xz * 1.7));
      vec3 albedo = mix(vec3(0.09), vec3(0.05), road) + centreLine * 0.35;
      vec2 ripple = (vec2(noise(p.xz * 30.0), noise(p.xz * 30.0 + 7.0)) - 0.5) * 0.04 * (1.0 - puddle);
      vec3 n = normalize(vec3(ripple.x, 1.0, ripple.y));
      col = lighting(p, n, v, albedo, mix(30.0, 160.0, max(road, puddle)), mix(0.25, 1.6, max(road * 0.8, puddle)));
      // Under the cars: darker.
      float under = 1.0;
      for (int i = 0; i < 12; i++) {
        if (float(i) >= u_carCount) break;
        under = min(under, clamp(car(p + vec3(0.0, 0.05, 0.0), u_carPose[i]).x / 0.12, 0.0, 1.0));
      }
      col *= 0.35 + 0.65 * under;
      col = mix(col, vec3(0.0), smoothstep(12.0, 30.0, best));     // into the night
    } else {
      vec3 e = vec3(0.002, 0.0, 0.0);
      vec3 n;
      if (kind < 1.5) n = normalize(vec3(car(p + e.xyy, pose).x - car(p - e.xyy, pose).x, car(p + e.yxy, pose).x - car(p - e.yxy, pose).x, car(p + e.yyx, pose).x - car(p - e.yyx, pose).x));
      else n = normalize(vec3(signalShape(p + e.xyy, pose).x - signalShape(p - e.xyy, pose).x, signalShape(p + e.yxy, pose).x - signalShape(p - e.yxy, pose).x, signalShape(p + e.yyx, pose).x - signalShape(p - e.yyx, pose).x));
      if (material < 1.5) col = lighting(p, n, v, info.yzw, 40.0, 0.6);                     // paint
      else if (material < 2.5) col = vec3(1.0, 0.95, 0.85) * 12.0;                             // headlight
      else if (material < 3.5) col = vec3(1.0, 0.08, 0.05) * (2.0 + 4.0 * info.x);           // tail light
      else if (material < 4.5) col = lighting(p, n, v, vec3(0.05), 20.0, 0.3);               // metal
      else if (material > 8.5) col = lighting(p, n, v, vec3(0.015), 10.0, 0.05);             // tyre
      else {
        // A signal lamp: lit (bright) or not (dark glass).
        float k = material - 5.0;
        vec3 colour = k < 0.5 ? vec3(1.0, 0.08, 0.04) : k < 1.5 ? vec3(1.0, 0.42, 0.02) : vec3(0.12, 1.0, 0.28);
        float lit = abs(info.x - (2.0 - k)) < 0.5 ? 1.0 : 0.0;
        col = colour * mix(0.03, 7.0, lit);
      }
    }
  }
  gl_FragColor = encode(col);
}`;

export const STREET_UNIFORMS = [
  "u_res",
  "u_carPose",
  "u_carInfo",
  "u_carCount",
  "u_signalPose",
  "u_signalState",
  "u_lamps",
  "u_buildings",
  "u_buildingInfo",
  "u_time",
];

export const BLUR = `precision highp float;${HDR}
uniform sampler2D u_source; uniform vec2 u_res, u_step;
void main() {
  vec2 tc = gl_FragCoord.xy / u_res;
  vec3 sum = vec3(0.0); float total = 0.0;
  for (int i = -8; i <= 8; i++) {
    float w = exp(-float(i * i) / 24.0);
    sum += decode(texture2D(u_source, tc + u_step * float(i))) * w; total += w;
  }
  gl_FragColor = encode(sum / total);
}`;

export const BLUR_UNIFORMS = ["u_source", "u_res", "u_step"];

export const WINDOW = `${GLSL_HELPERS}${HDR}
uniform vec2 u_res; uniform sampler2D u_water, u_sharp, u_blurred, u_bloom;
vec2 tc(vec2 uv) { return clamp((uv * u_res.y + 0.5 * u_res) / u_res, 0.0, 1.0); }
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
  vec4 water = texture2D(u_water, gl_FragCoord.xy / u_res);
  float drop = smoothstep(0.3, 0.5, water.a);                               // overlapping drops merge
  vec2 normal = (water.rg - 0.5) * 2.0;
  normal.y = -normal.y;                                                     // the map is drawn top down
  vec3 behind = decode(texture2D(u_blurred, tc(uv))) * 0.95;               // through the glass: blurred
  vec3 through = decode(texture2D(u_sharp, tc(uv - normal * (0.05 + 0.12 * water.b)))); // a drop: a lens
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
