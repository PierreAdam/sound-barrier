// The lava lamp: wax blobs drawn by a WebGL shader, the whole lamp following how intense
// the music is (intensity.ts). Calm: a few big blobs rising slowly, swelling with the bass;
// frantic: many small ones, fast and nervous. Blobs fade in and out, the speed is
// accumulated: a change of intensity never jumps.

import { MusicFeel } from "./musicFeel";
import type { Frame, Renderer } from "./visualizerFrame";
import { rgb, shaderProgram, type ShaderProgram } from "./webgl";

const MAX_BLOBS = 22;

const FRAGMENT = `
precision highp float;
uniform vec2 u_res;
uniform float u_phase, u_jitter, u_intensity, u_bass, u_kick;
uniform vec3 u_accent;
float hash(float n) { return fract(sin(n) * 43758.5453); }
float noise1(float x) { float i = floor(x), f = fract(x); float u = f * f * (3.0 - 2.0 * f); return mix(hash(i), hash(i + 1.0), u); }
// A colour turned around the grey axis (its neighbour hues).
vec3 hue(vec3 c, float s) { const vec3 k = vec3(0.57735); float co = cos(s); return c * co + cross(k, c) * sin(s) + k * dot(k, c) * (1.0 - co); }
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
  float I = u_intensity;
  float count = mix(5.0, ${MAX_BLOBS}.0, I);   // blobs in the lamp
  float size = mix(1.35, 0.42, I);             // calm: big; frantic: small
  float f = 0.0;
  for (int i = 0; i < ${MAX_BLOBS}; i++) {
    float fi = float(i);
    float present = smoothstep(fi - 0.5, fi + 0.5, count); // fading in and out, never popping
    if (present <= 0.0) continue;
    float cycle = u_phase * (0.35 + 0.3 * hash(fi * 1.3)) + fi * 1.9;
    float y = sin(cycle) * 0.42;
    float x = sin(u_phase * 0.45 + fi * 2.3) * 0.33 * (0.4 + 0.6 * hash(fi * 2.7));
    // Nervous: a fast wobble, the stronger the more intense.
    vec2 shake = (vec2(noise1(u_jitter + fi * 7.1), noise1(u_jitter * 1.3 + fi * 3.7)) - 0.5) * 0.14 * I * I;
    // The bass swells calm blobs more than frantic ones.
    float r = ((0.035 + 0.035 * hash(fi * 4.1)) * size + u_bass * 0.018 * (1.0 - 0.75 * I)) * present;
    vec2 d = uv - vec2(x, y) - shake;
    f += r * r / dot(d, d);
  }
  f += (0.003 + 0.004 * u_bass * (1.0 - 0.6 * I)) / (pow(uv.y + 0.5, 2.0) + 0.002); // the hot pool
  f += 0.0015 / (pow(0.5 - uv.y, 2.0) + 0.002);                                     // the cool top
  float wax = smoothstep(0.9, 1.1, f);
  float glow = smoothstep(0.25, 1.0, f);
  vec3 colour = mix(u_accent, hue(u_accent, 0.9 + 0.6 * I), clamp(0.5 - uv.y * 0.9, 0.0, 1.0));
  // Transparent around the wax (premultiplied): the page shows through, any theme. The
  // glow adds light; the wax covers.
  vec3 col = mix(glow * colour * 0.22, colour * (0.75 + 0.5 * u_kick), wax);
  col += wax * smoothstep(2.2, 1.1, f) * 0.35 * colour;
  float alpha = mix(glow * 0.22, 1.0, wax);
  float fade = clamp(1.0 - 0.55 * pow(length(uv * vec2(0.9, 1.0)), 2.0), 0.0, 1.0);
  gl_FragColor = vec4(col * fade, alpha * fade);
}`;

const UNIFORMS = ["u_res", "u_phase", "u_jitter", "u_intensity", "u_bass", "u_kick", "u_accent"];

export function lavaLamp(): Renderer {
  let lamp: ShaderProgram | null = null;
  let canvasDrawn: HTMLCanvasElement | null = null;
  const feel = new MusicFeel();
  let phase = 0;
  let jitter = 0;

  return (frame: Frame) => {
    const { canvas, width, height, color, playing } = frame;
    if (canvas !== canvasDrawn) {
      canvasDrawn = canvas;
      lamp = shaderProgram(canvas, FRAGMENT, UNIFORMS, "Lava lamp");
    }
    if (!lamp) return;
    const dt = Math.min(0.1, frame.elapsed / 1000);
    feel.update(frame, dt);
    if (playing) {
      const intensity = feel.intensity;
      // Faster when intense (accumulated: no jump when the intensity changes).
      phase += dt * (0.12 + 1.1 * intensity * intensity + 0.25 * intensity);
      jitter += dt * (1.5 + 9 * intensity);
    }

    const { gl, uniforms } = lamp;
    gl.viewport(0, 0, width, height);
    gl.uniform2f(uniforms.u_res ?? null, width, height);
    gl.uniform1f(uniforms.u_phase ?? null, phase);
    gl.uniform1f(uniforms.u_jitter ?? null, jitter);
    gl.uniform1f(uniforms.u_intensity ?? null, feel.intensity);
    gl.uniform1f(uniforms.u_bass ?? null, playing ? feel.bass : 0);
    gl.uniform1f(uniforms.u_kick ?? null, playing ? feel.kick : 0);
    gl.uniform3fv(uniforms.u_accent ?? null, rgb(color));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}
