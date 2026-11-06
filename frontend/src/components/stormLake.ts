// Storm on the lake: night at the edge of a lake, rain falling, all following the music's
// intensity (musicFeel.ts). The water is computed: each point of the surface has its waves
// (swell, chop, the rings of the raindrops) and reflects the sky in the direction they send
// the light, so the moon, the clouds, the hills and the lightning are really mirrored, and
// the moon's path is the glints of the waves facing it. Calm: a drizzle, a smooth lake, a
// long shimmering moon path. Intense: slanted rain, rough water, the moon behind the
// clouds, lightning on the strongest kicks. Times are accumulated: nothing jumps when the
// intensity changes, and all stands still while paused.

import { MusicFeel } from "./musicFeel";
import type { Frame, Renderer } from "./visualizerFrame";
import { GLSL_HELPERS, rgb, shaderProgram, type ShaderProgram } from "./webgl";

const FRAGMENT = `${GLSL_HELPERS}
uniform vec2 u_res;
uniform float u_time, u_phase, u_intensity, u_bass, u_kick, u_flash;
uniform vec3 u_accent;
const vec3 MOON = vec3(0.2136, 0.1068, 0.9710);   // normalize(0.22, 0.11, 1.0): low over the lake

float streaks(vec2 uv, float density, float speed, float slant, float scale, float seed) {
  uv.x += uv.y * slant;
  vec2 p = uv * vec2(scale, scale * 0.12) + vec2(0.0, u_phase * speed);
  vec2 cell = floor(p);
  float on = step(1.0 - density, hash(cell + seed));
  vec2 f = fract(p);
  float x = abs(f.x - 0.2 - 0.6 * hash(cell * 1.3 + seed));
  return smoothstep(0.06, 0.0, x) * smoothstep(0.0, 0.4, f.y) * smoothstep(1.0, 0.6, f.y) * on;
}

// The sky in a direction (also what the water reflects).
vec3 sky(vec3 d, float I) {
  float x = d.x / d.z, e = d.y / d.z;          // where it is on a screen in front of us
  vec3 top = mix(vec3(0.02, 0.03, 0.06), vec3(0.035, 0.04, 0.05), I);
  vec3 c = mix(hue(u_accent, 2.6) * 0.1, top, smoothstep(0.0, 0.45, e));
  float clouds = fbm(vec2(x * 1.6 + u_phase * 0.05, e * 4.0));
  float cover = mix(0.25, 0.85, I);              // the storm closes the sky
  float cloudy = smoothstep(1.0 - cover, 1.15 - cover, clouds);
  float m = max(dot(d, MOON), 0.0);
  vec3 moon = vec3(1.0, 0.97, 0.9) * smoothstep(0.99955, 0.99968, m) * 3.0      // the disc
            + vec3(0.55, 0.65, 0.85) * pow(m, 300.0) * 0.6                      // its halo
            + u_accent * pow(m, 25.0) * 0.12;                                   // the glow in the sky
  c += moon * (1.0 - cloudy * 0.95);
  c = mix(c, vec3(0.06, 0.065, 0.075) + u_accent * 0.02 + pow(m, 20.0) * vec3(0.12) * (1.0 - I), cloudy * 0.85);
  c += vec3(0.75, 0.8, 0.95) * u_flash * (0.6 + 0.6 * clouds);                  // lightning in the clouds
  // The hills on the far shore hide what is behind them.
  float hills = 0.012 + 0.05 * fbm(vec2(x * 2.2, 3.0));
  if (e < hills) c = vec3(0.008, 0.01, 0.016) + vec3(0.1, 0.11, 0.13) * u_flash;
  return c;
}

// The rings of the raindrops on the surface (world coordinates, metres).
float rings(vec2 p, float I) {
  vec2 q = p * 1.4;
  vec2 cell = floor(q);
  float total = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = cell + vec2(float(x), float(y));
    float h = hash(c);
    float active = smoothstep(h - 0.1, h + 0.1, mix(0.12, 0.95, I));
    if (active <= 0.0) continue;
    float period = 0.8 + 1.4 * hash(c * 1.7);
    float t = u_time + h * period;
    float age = mod(t, period);
    vec2 centre = c + 0.2 + 0.6 * hash2(c + floor(t / period));
    float d = length(q - centre);
    float r = age * 0.6;
    total += sin((d - r) * 45.0) * smoothstep(0.08, 0.0, abs(d - r)) * exp(-age * 2.5) * smoothstep(0.6, 0.3, r) * active;
  }
  return total * 0.005;
}

// The height of the water: swell, chop (both rougher in the storm) and rain rings.
float water(vec2 p, float I) {
  float rough = mix(0.6, 1.8, I);
  float t = u_phase;
  float h = 0.030 * sin(dot(p, vec2(0.80, 0.60)) * 1.3 + t * 1.1)
          + 0.020 * sin(dot(p, vec2(-0.50, 0.87)) * 2.1 + t * 1.6)
          + 0.012 * sin(dot(p, vec2(0.95, -0.30)) * 3.7 + t * 2.3)
          + 0.006 * sin(dot(p, vec2(0.20, 0.98)) * 7.3 + t * 3.4)
          + 0.004 * sin(dot(p, vec2(-0.90, 0.40)) * 13.0 + t * 4.6)
          + 0.008 * (noise(p * 3.0 + t * 0.5) - 0.5);
  return h * rough + rings(p, I);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
  float I = u_intensity;
  vec3 eye = vec3(0.0, 1.0, 0.0);                   // a metre above the water
  vec3 ray = normalize(vec3(uv.x, uv.y + 0.06, 1.5));
  vec3 col;
  if (ray.y >= 0.0) {
    col = sky(ray, I);
  } else {
    // Where the ray meets the lake, and how the waves tilt the surface there.
    float dist = -eye.y / ray.y;
    vec2 at = (eye + ray * dist).xz;
    float e = 0.01 + 0.003 * dist;
    float dx = water(at + vec2(e, 0.0), I) - water(at - vec2(e, 0.0), I);
    float dz = water(at + vec2(0.0, e), I) - water(at - vec2(0.0, e), I);
    vec3 normal = normalize(vec3(-dx / (2.0 * e), 1.0, -dz / (2.0 * e)));
    normal = normalize(mix(normal, vec3(0.0, 1.0, 0.0), smoothstep(10.0, 60.0, dist) * 0.6)); // far away: finer than a pixel
    vec3 bounced = reflect(ray, normal);
    bounced.y = abs(bounced.y);
    // Water reflects little looking down, almost everything at a grazing angle.
    float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(-ray, normal), 0.0), 5.0);
    vec3 deep = vec3(0.004, 0.008, 0.016) + hue(u_accent, 3.0) * 0.015;
    col = mix(deep, sky(bounced, I), fresnel);
    // Splashes where the drops hit.
    vec2 sp = at * 2.5;
    vec2 cell = floor(sp);
    float flick = exp(-fract(u_time * (0.7 + 2.5 * I) + hash(cell)) * 14.0);
    float splash = step(1.0 - mix(0.03, 0.45, I), hash(cell + 3.0)) * flick
                 * smoothstep(0.12, 0.0, length(fract(sp) - 0.5)) * smoothstep(25.0, 5.0, dist);
    col += mix(u_accent, vec3(1.0), 0.5) * splash * 0.6;
  }
  // The rain in front, three depths; it falls faster and slants with the intensity.
  float density = mix(0.06, 0.55, I), slant = mix(0.02, 0.45, I);
  float rain = streaks(uv, density, 6.0, slant, 90.0, 1.0) * 0.35
             + streaks(uv, density, 8.0, slant, 55.0, 2.0) * 0.5
             + streaks(uv, density * 0.8, 10.0, slant, 30.0, 3.0) * 0.7;
  col += mix(vec3(0.6, 0.7, 0.8), u_accent, 0.35) * rain * (0.2 + 0.45 * I);
  col = 1.0 - exp(-col * 1.6);                                  // a bright moon without clipping
  col *= 1.0 - 0.4 * pow(length(uv * vec2(0.7, 1.0)), 2.0);
  gl_FragColor = vec4(col, 1.0);
}`;

const NAMES = ["u_res", "u_time", "u_phase", "u_intensity", "u_bass", "u_kick", "u_flash", "u_accent"];

export function stormLake(): Renderer {
  let program: ShaderProgram | null = null;
  let canvasDrawn: HTMLCanvasElement | null = null;
  const feel = new MusicFeel();
  let time = 0; // seconds of music (splashes, waves)
  let phase = 0; // the rain's and clouds' own clock: faster when intense
  let flash = 0;

  return (frame: Frame) => {
    const { canvas, width, height, color, playing } = frame;
    if (canvas !== canvasDrawn) {
      canvasDrawn = canvas;
      program = shaderProgram(canvas, FRAGMENT, NAMES, "Storm");
    }
    if (!program) return;
    const dt = Math.min(0.1, frame.elapsed / 1000);
    feel.update(frame, dt);
    if (playing) {
      time += dt;
      phase += dt * (0.6 + 1.6 * feel.intensity);
      // Lightning: now and then on the strongest kicks of a storm.
      if (feel.intensity > 0.8 && feel.kick > 0.7 && Math.random() < dt * 2.4) flash = 1;
    }
    flash *= Math.exp(-dt / 0.12);

    const { gl, uniforms } = program;
    gl.viewport(0, 0, width, height);
    gl.uniform2f(uniforms.u_res ?? null, width, height);
    gl.uniform1f(uniforms.u_time ?? null, time);
    gl.uniform1f(uniforms.u_phase ?? null, phase);
    gl.uniform1f(uniforms.u_intensity ?? null, feel.intensity);
    gl.uniform1f(uniforms.u_bass ?? null, playing ? feel.bass : 0);
    gl.uniform1f(uniforms.u_kick ?? null, playing ? feel.kick : 0);
    gl.uniform1f(uniforms.u_flash ?? null, flash);
    gl.uniform3fv(uniforms.u_accent ?? null, rgb(color));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}
