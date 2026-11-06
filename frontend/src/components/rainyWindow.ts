// Rainy window: the lake at night through a wet window. The drops are simulated
// (rainOnGlass.ts: how many land follows the music's intensity), drawn each frame as small
// lenses into a "water map" (normal, thickness, coverage), which the shader reads: behind
// the glass the far shore is a blur of lights (the accent and its neighbours, pulsing with
// the bass); each drop shows them upside down and sharper, with darker edges and a
// highlight. Overlapping drops merge into one shape. All stands still while paused.

import { MusicFeel } from "./musicFeel";
import { RainOnGlass } from "./rainOnGlass";
import type { Frame, Renderer } from "./visualizerFrame";
import { GLSL_HELPERS, rgb, shaderProgram, type ShaderProgram } from "./webgl";

const FRAGMENT = `${GLSL_HELPERS}
uniform vec2 u_res;
uniform float u_time, u_phase, u_intensity, u_bass, u_kick, u_flash;
uniform vec3 u_accent;
uniform sampler2D u_water; // the drops: normal (r, g), thickness (b), coverage (a)

// The lights of the far shore and their reflection on the lake; blur: how out of focus.
vec3 scene(vec2 uv, float blur) {
  vec3 c = mix(vec3(0.015, 0.02, 0.035), vec3(0.03, 0.035, 0.06), smoothstep(-0.5, 0.4, uv.y));
  c += hue(u_accent, 2.5) * 0.04 * exp(-abs(uv.y + 0.02) * 8.0);
  for (int i = 0; i < 24; i++) {
    float fi = float(i);
    vec2 at = vec2((hash(vec2(fi, 1.0)) - 0.5) * 2.0, -0.03 + 0.14 * pow(hash(vec2(fi, 2.0)), 2.0));
    float size = (0.035 + 0.08 * hash(vec2(fi, 3.0))) * blur;
    vec3 tint = hue(u_accent, (hash(vec2(fi, 4.0)) - 0.5) * 2.4) * (0.5 + 0.7 * hash(vec2(fi, 5.0)));
    float pulse = 0.75 + 0.5 * u_bass * hash(vec2(fi, 6.0));
    float glow = 0.45 / (blur * blur + 0.15) * 0.42;
    c += tint * smoothstep(size, size * mix(0.2, 0.55, blur), length(uv - at)) * glow * pulse;
    vec2 mirror = vec2(at.x, -0.1 - (at.y + 0.03) * 1.2);
    c += tint * smoothstep(size * 1.4, 0.0, length((uv - mirror) * vec2(1.5, 0.3))) * 0.16 * pulse;
  }
  return c;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
  vec4 water = texture2D(u_water, gl_FragCoord.xy / u_res);
  float drop = smoothstep(0.3, 0.5, water.a);               // overlapping drops merge
  vec2 normal = (water.rg - 0.5) * 2.0;
  normal.y = -normal.y;                                     // the map is drawn top down
  float thick = water.b;
  vec3 behind = scene(uv, 1.0) * 0.92;                      // through the glass: blurred
  // A drop is a lens: the scene upside down, smaller and sharper.
  vec3 through = scene(uv - normal * (0.05 + 0.12 * thick), 0.4);
  vec3 col = mix(behind, through, drop);
  col *= 1.0 - 0.4 * drop * smoothstep(0.35, 1.0, length(normal));          // darker edges
  vec3 n = normalize(vec3(normal * 1.4, 0.6));
  float shine = pow(max(dot(n, normalize(vec3(-0.45, 0.55, 0.7))), 0.0), 30.0);
  col += vec3(0.85, 0.92, 1.0) * shine * drop * 0.7;                        // the highlight
  col *= 1.0 - 0.4 * pow(length(uv * vec2(0.8, 1.0)), 2.0);
  gl_FragColor = vec4(col, 1.0);
}`;

const NAMES = ["u_res", "u_time", "u_phase", "u_intensity", "u_bass", "u_kick", "u_flash", "u_accent", "u_water"];

/** One drop as a lens: its slope (r, g), thickness (b), coverage (a, soft: drops merge). */
export function lens(size: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return canvas;
  const image = context.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      const ny = ((y + 0.5) / size) * 2 - 1;
      const d = Math.hypot(nx, ny);
      const i = (y * size + x) * 4;
      if (d >= 1) continue;
      image.data[i] = 128 + nx * 127;
      image.data[i + 1] = 128 + ny * 127;
      image.data[i + 2] = (1 - d * d) * 255;
      image.data[i + 3] = Math.min(1, (1 - d) * 2.2) * 255;
    }
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

export function rainyWindow(): Renderer {
  let program: ShaderProgram | null = null;
  let canvasDrawn: HTMLCanvasElement | null = null;
  let texture: WebGLTexture | null = null;
  const feel = new MusicFeel();
  const glass = new RainOnGlass();
  // The water map: half the canvas' resolution (drops are soft, the lens is smooth).
  const map = document.createElement("canvas");
  const mapContext = map.getContext("2d");
  const drop = lens(64);
  let time = 0;

  return (frame: Frame) => {
    const { canvas, width, height, color, playing } = frame;
    if (canvas !== canvasDrawn) {
      canvasDrawn = canvas;
      program = shaderProgram(canvas, FRAGMENT, NAMES, "Rainy window");
      if (program) {
        const { gl } = program;
        texture = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      }
    }
    if (!program || !texture || !mapContext) return;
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
    }

    // The water map: each drop a lens; running drops stretch a little.
    mapContext.clearRect(0, 0, mapWidth, mapHeight);
    const unit = mapHeight / 540;
    for (const d of glass.drops) {
      const stretch = 1 + Math.min(0.5, d.vy / (500 * unit));
      const w = (d.r * 2) / Math.sqrt(stretch);
      const h = d.r * 2 * stretch;
      mapContext.drawImage(drop, d.x - w / 2, d.y - h * 0.6, w, h);
    }

    const { gl, uniforms } = program;
    gl.viewport(0, 0, width, height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, map);
    gl.uniform1i(uniforms.u_water ?? null, 0);
    gl.uniform2f(uniforms.u_res ?? null, width, height);
    gl.uniform1f(uniforms.u_time ?? null, time);
    gl.uniform1f(uniforms.u_intensity ?? null, feel.intensity);
    gl.uniform1f(uniforms.u_bass ?? null, playing ? feel.bass : 0);
    gl.uniform3fv(uniforms.u_accent ?? null, rgb(color));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}
