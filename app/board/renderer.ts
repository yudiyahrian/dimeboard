import { COVERED, FREE, SIZE } from "../../shared/board";
import { RGB } from "../../shared/palette";

/** What the shader has to know about a pixel besides its color. */
export const DRAFT = 1;
export const CLASH = 2;
export const MINE = 4;

export interface View {
  /** The place on the board that is in the middle, and where that middle is on the screen. */
  x: number;
  y: number;
  middle: { x: number; y: number };
  scale: number;
  width: number;
  height: number;
  /** Pixels of the screen for one pixel of the page. */
  ratio: number;
  /** From 0 to 1: how much everything steps back that cannot be painted on. */
  focus: number;
}

/** Draws the board. From far away it is a picture, and from close up it is cardboard with holes and coins. */
export interface Renderer {
  set(place: number, color: number, marks: number): void;
  draw(view: View): void;
  destroy(): void;
}

const COVER = [70, 99, 154];

function colorTo(target: Uint8Array | Uint8ClampedArray, place: number, color: number) {
  const i = place * 4;
  for (let c = 0; c < 3; c++) target[i + c] = color === FREE ? 0 : color === COVERED ? COVER[c] : RGB[color * 3 + c];
  target[i + 3] = color === FREE ? 0 : 255;
}

const VERTEX = `#version 300 es
void main() {
  gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2. - 1., 0., 1.);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp usampler2D;
uniform sampler2D colors;
uniform usampler2D marks;
uniform vec2 at, middle;
uniform float scale, ratio, tall, focus;
out vec4 result;

const int SIDE = ${SIZE};
const float SIZE = ${SIZE}.;
const vec3 CARD = vec3(39., 74., 134.) / 255.;
const vec3 HOLE = vec3(18., 38., 80.) / 255.;
const vec3 LIP = vec3(92., 128., 190.) / 255.;
const vec3 FIELD = mix(CARD, HOLE, .56);
const vec3 INK = vec3(20., 33., 61.) / 255.;
const vec3 WRONG = vec3(224., 38., 60.) / 255.;

uint markAt(ivec2 cell) {
  return any(lessThan(cell, ivec2(0))) || any(greaterThanEqual(cell, ivec2(SIDE))) ? 0u : texelFetch(marks, cell, 0).r;
}

bool isDraft(ivec2 cell) {
  return (markAt(cell) & ${DRAFT}u) != 0u;
}

void main() {
  vec2 p = at + (vec2(gl_FragCoord.x, tall - gl_FragCoord.y) - middle) / scale;
  float px = 1. / scale;
  float near = scale / ratio;
  vec2 beyond = max(-p, p - SIZE);
  float inside = clamp(.5 - max(beyond.x, beyond.y) * scale, 0., 1.);
  p = clamp(p, 0., SIZE - .001);
  ivec2 cell = ivec2(p);
  uint mark = markAt(cell);
  bool draft = (mark & ${DRAFT}u) != 0u;

  // From far away: a picture, with edges that are as sharp as the screen allows
  vec2 box = vec2(clamp(px, .0001, 1.));
  vec2 corner = p - .5 * box;
  vec2 uv = floor(corner) + .5 + clamp((fract(corner) - 1. + box) / box, 0., 1.);
  vec4 paint = textureLod(colors, uv / SIZE, max(0., log2(px) - .4));
  float back = focus * .62 * float((mark & ${DRAFT + MINE}u) == 0u);
  vec3 color = mix(paint.rgb, FIELD * paint.a, back) + FIELD * (1. - paint.a);

  // From close up: coins in holes
  float t = smoothstep(8., 20., near);
  if (t > 0.) {
    vec2 q = p - vec2(cell) - .5;
    float away = length(q);
    float soft = px * .7;
    float light = dot(q / max(away, .001), vec2(-.6, -.8));
    float hole = smoothstep(.42 + soft, .42 - soft, away);
    float shade = smoothstep(.1, -.05, .42 - length(q + vec2(.035, .05))) * hole;
    float lip = smoothstep(.03 + soft, 0., abs(away - .43)) * max(0., -light) * .55;
    vec3 empty = mix(CARD, mix(HOLE, HOLE * .62, shade), hole) + (LIP - CARD) * lip;
    vec3 ground = mix(FIELD, empty, t);

    vec4 own = texelFetch(colors, cell, 0);
    float round = mix(0., .465, t);
    float edge = length(max(abs(q) - (mix(.5, .465, t) - round), 0.)) - round;
    float coin = own.a * mix(1., smoothstep(soft, -soft, edge), min(1., t * 6.));
    float rim = smoothstep(.355 - soft, .355 + soft, away) * smoothstep(14., 30., near);
    float relief = light * rim * .13 + smoothstep(.02 + soft, 0., abs(away - .355)) * -light * .1 * smoothstep(20., 40., near);
    vec3 metal = clamp(own.rgb + relief, 0., 1.);
    color = mix(ground, mix(metal, FIELD, back), coin);
  }

  if ((mark & ${CLASH}u) != 0u && fract((gl_FragCoord.x + gl_FragCoord.y) / (8. * ratio)) < .5) color = WRONG;

  // A line around what is not bought yet, white on the inside and dark on the outside
  if (near > 2.5) {
    vec2 f = p - vec2(cell);
    float line = min(.45, 1.6 * ratio * px);
    vec2 side = step(.5, f) * 2. - 1.;
    vec2 rest = min(f, 1. - f);
    bvec2 close = lessThan(rest, vec2(line));
    bool crossing = (close.x && isDraft(cell + ivec2(side.x, 0)) != draft)
      || (close.y && isDraft(cell + ivec2(0, side.y)) != draft)
      || (!draft && close.x && close.y && isDraft(cell + ivec2(side)));
    if (crossing) color = draft ? vec3(1.) : INK;
  }
  result = vec4(mix(CARD, color, inside), 1.);
}`;

class GlRenderer implements Renderer {
  private readonly pixels = new Uint8Array(SIZE * SIZE * 4);
  private readonly marks = new Uint8Array(SIZE * SIZE);
  private changed = { left: 0, top: 0, right: SIZE, bottom: SIZE };
  private smallIsOld = true;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private textures: WebGLTexture[] = [];
  private lost = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly gl: WebGL2RenderingContext,
    private readonly redraw: () => void,
  ) {
    this.prepare();
    canvas.addEventListener("webglcontextlost", this.lose);
    canvas.addEventListener("webglcontextrestored", this.restore);
  }

  private readonly lose = (event: Event) => {
    event.preventDefault();
    this.lost = true;
  };

  private readonly restore = () => {
    this.lost = false;
    this.changed = { left: 0, top: 0, right: SIZE, bottom: SIZE };
    this.prepare();
    this.redraw();
  };

  private prepare() {
    const { gl } = this;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader) ?? "The shader does not compile.");
    }
    gl.linkProgram(program);
    gl.useProgram(program);
    for (const name of ["colors", "marks", "at", "middle", "scale", "ratio", "tall", "focus"]) this.uniforms[name] = gl.getUniformLocation(program, name);

    const levels = Math.floor(Math.log2(SIZE)) + 1;
    this.textures = [gl.createTexture(), gl.createTexture()];
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[0]);
    gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, SIZE, SIZE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[1]);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8UI, SIZE, SIZE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    for (const unit of [gl.TEXTURE0, gl.TEXTURE1]) {
      gl.activeTexture(unit);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    gl.uniform1i(this.uniforms.colors, 0);
    gl.uniform1i(this.uniforms.marks, 1);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, SIZE);
  }

  set(place: number, color: number, marks: number) {
    colorTo(this.pixels, place, color);
    this.marks[place] = marks;
    const { changed } = this;
    const x = place % SIZE;
    const y = (place / SIZE) | 0;
    if (x < changed.left) changed.left = x;
    if (x >= changed.right) changed.right = x + 1;
    if (y < changed.top) changed.top = y;
    if (y >= changed.bottom) changed.bottom = y + 1;
  }

  private upload(isSmall: boolean) {
    const { gl } = this;
    const { left, top, right, bottom } = this.changed;
    if (right > left) {
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, left);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, top);
      gl.activeTexture(gl.TEXTURE0);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, left, top, right - left, bottom - top, gl.RGBA, gl.UNSIGNED_BYTE, this.pixels);
      gl.activeTexture(gl.TEXTURE1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, left, top, right - left, bottom - top, gl.RED_INTEGER, gl.UNSIGNED_BYTE, this.marks);
      this.changed = { left: SIZE, top: SIZE, right: 0, bottom: 0 };
      this.smallIsOld = true;
    }
    // The smaller versions are only needed while the board is smaller than its pixels
    if (isSmall && this.smallIsOld) {
      gl.activeTexture(gl.TEXTURE0);
      gl.generateMipmap(gl.TEXTURE_2D);
      this.smallIsOld = false;
    }
  }

  draw({ x, y, middle, scale, width, height, ratio, focus }: View) {
    if (this.lost) return;
    const { gl, canvas, uniforms } = this;
    const wide = Math.round(width * ratio);
    const tall = Math.round(height * ratio);
    if (canvas.width !== wide || canvas.height !== tall) {
      canvas.width = wide;
      canvas.height = tall;
    }
    this.upload(scale * ratio < 1.6);
    gl.viewport(0, 0, wide, tall);
    gl.uniform2f(uniforms.at, x, y);
    gl.uniform2f(uniforms.middle, middle.x * ratio, middle.y * ratio);
    gl.uniform1f(uniforms.scale, scale * ratio);
    gl.uniform1f(uniforms.ratio, ratio);
    gl.uniform1f(uniforms.tall, tall);
    gl.uniform1f(uniforms.focus, focus);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  destroy() {
    this.canvas.removeEventListener("webglcontextlost", this.lose);
    this.canvas.removeEventListener("webglcontextrestored", this.restore);
    for (const texture of this.textures) this.gl.deleteTexture(texture);
  }
}

/** For browsers without WebGL 2: the same board without holes and coins. */
class FlatRenderer implements Renderer {
  private readonly picture = new ImageData(SIZE, SIZE);
  private readonly small = document.createElement("canvas");
  private readonly marks = new Uint8Array(SIZE * SIZE);
  private changed = true;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly context: CanvasRenderingContext2D,
  ) {
    this.small.width = SIZE;
    this.small.height = SIZE;
  }

  set(place: number, color: number, marks: number) {
    colorTo(this.picture.data, place, color);
    this.marks[place] = marks;
    this.changed = true;
  }

  draw({ x, y, middle, scale, width, height, ratio }: View) {
    const { canvas, context } = this;
    if (this.changed) {
      this.small.getContext("2d")!.putImageData(this.picture, 0, 0);
      this.changed = false;
    }
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.fillStyle = "#274a86";
    context.fillRect(0, 0, canvas.width, canvas.height);
    const size = scale * ratio;
    context.setTransform(size, 0, 0, size, middle.x * ratio - x * size, middle.y * ratio - y * size);
    context.fillStyle = "#1b3668";
    context.fillRect(0, 0, SIZE, SIZE);
    context.imageSmoothingEnabled = size < 1;
    context.drawImage(this.small, 0, 0);
    if (scale < 2.5) return;
    this.marks.forEach((mark, place) => {
      if (!(mark & DRAFT)) return;
      context.lineWidth = 2 / scale;
      context.strokeStyle = mark & CLASH ? "#e0263c" : "#ffffff";
      context.strokeRect((place % SIZE) + 1 / scale, Math.floor(place / SIZE) + 1 / scale, 1 - 2 / scale, 1 - 2 / scale);
    });
  }

  destroy() {}
}

export function createRenderer(canvas: HTMLCanvasElement, redraw: () => void): Renderer {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "low-power" });
  if (gl) {
    try {
      return new GlRenderer(canvas, gl, redraw);
    } catch (error) {
      console.error(error);
    }
    // A canvas keeps its first kind of context forever, so the other renderer needs a new one
    const other = canvas.cloneNode() as HTMLCanvasElement;
    canvas.replaceWith(other);
    canvas = other;
  }
  return new FlatRenderer(canvas, canvas.getContext("2d", { alpha: false })!);
}
