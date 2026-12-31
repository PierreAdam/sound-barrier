// What the WebGL visualizer styles share: a fragment shader drawn over the whole canvas,
// and the GLSL helpers their shaders start with.

export interface ShaderProgram {
  gl: WebGLRenderingContext;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

/** Noise, hashes and hue rotation (prepended to the styles' shaders). */
export const GLSL_HELPERS = `
precision highp float;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec2 hash2(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; } return v; }
// A colour turned around the grey axis (its neighbour hues).
vec3 hue(vec3 c, float s) { const vec3 k = vec3(0.57735); float co = cos(s); return c * co + cross(k, c) * sin(s) + k * dot(k, c) * (1.0 - co); }
`;

const VERTEX = "attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }";

/** The fragment shader compiled and linked with the vertex shader, by default the full-canvas one (null: it failed, logged). */
export function linkProgram(gl: WebGLRenderingContext, fragment: string, label: string, vertex = VERTEX): WebGLProgram | null {
  const shader = (type: number, source: string) => {
    const created = gl.createShader(type);
    if (!created) return null;
    gl.shaderSource(created, source);
    gl.compileShader(created);
    if (!gl.getShaderParameter(created, gl.COMPILE_STATUS)) {
      console.error(`${label} shader:`, gl.getShaderInfoLog(created));
      return null;
    }
    return created;
  };
  const vertexShader = shader(gl.VERTEX_SHADER, vertex);
  const fragmentShader = shader(gl.FRAGMENT_SHADER, fragment);
  const program = gl.createProgram();
  if (!vertexShader || !fragmentShader || !program) return null;
  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);
  gl.deleteShader(vertexShader); // freed with the program
  gl.deleteShader(fragmentShader);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error(`${label} program:`, gl.getProgramInfoLog(program));
    return null;
  }
  return program;
}

/** The shader set up on this canvas, drawing over all of it (null: no WebGL, nothing is drawn). */
export function shaderProgram(canvas: HTMLCanvasElement, fragment: string, uniforms: string[], label: string): ShaderProgram | null {
  const gl = canvas.getContext("webgl", { antialias: false });
  if (!gl) return null;
  const program = linkProgram(gl, fragment, label);
  if (!program) return null;
  gl.useProgram(program);
  // One triangle covering the whole canvas.
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, "p");
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  return { gl, uniforms: Object.fromEntries(uniforms.map((name) => [name, gl.getUniformLocation(program, name)])) };
}

/** "rgb(82, 199, 104)" → [0.32, 0.78, 0.41]. */
export function rgb(color: string): [number, number, number] {
  const [r = 0, g = 0, b = 0] = (color.match(/[\d.]+/g) ?? []).map(Number);
  return [r / 255, g / 255, b / 255];
}
