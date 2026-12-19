import { useEffect, useRef } from 'react'
import { usePlayer } from '../store/player'
import { useSettings } from '../store/settings'
import { accentFrom } from '../lib/palette'

const VERT = 'attribute vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); }'

// Жидкое стекло: два независимых поля шума (домен-варпинг) задают органические формы;
// граница каждой формы освещается как глянцевая поверхность (блики, френель, толщина).
const FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 uRes; uniform float uT; uniform vec3 uTint1; uniform vec3 uTint2; uniform float uMix; uniform float uLive;
const vec3 SAGE = vec3(0.56, 0.68, 0.60);

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
vec2 rot(vec2 p){ return vec2(1.6 * p.x + 1.2 * p.y, -1.2 * p.x + 1.6 * p.y); }
float fbm2(vec2 p){ float v = 0.5 * noise(p); p = rot(p); return v + 0.25 * noise(p); }
float fbm4(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++){ v += a * noise(p); p = rot(p); a *= 0.5; } return v; }

float field(vec2 p, float t, float s, float sc){
  vec2 q = p * sc + vec2(0.35 * sin(t * 0.09 + s), 0.25 * cos(t * 0.07 + s * 1.7));
  float wx = fbm2(vec2(q.x + s, q.y + t * 0.05 + s));
  float wy = fbm2(vec2(q.x + 5.2 - t * 0.04 + s, q.y + 1.3 + s));
  return fbm4(vec2(q.x + 1.6 * (wx - 0.35) + t * 0.02 + s * 3.1, q.y + 1.6 * (wy - 0.35) - t * 0.015 + s * 3.1));
}

float sparkle(vec2 p, float t, float scale){
  vec2 g = p * scale, id = floor(g), f = fract(g) - 0.5;
  float h = hash(id);
  vec2 o = (vec2(hash(id + 1.3), hash(id + 2.7)) - 0.5) * 0.6;
  return step(0.972, h) * smoothstep(0.07, 0.0, length(f - o)) * (0.5 + 0.5 * sin(t * (0.5 + h) + h * 40.0));
}

vec3 layer(vec2 p, float t, float s, float sc, float L, vec3 tint, out vec2 nxy, out float g){
  float e = 0.012;
  g = field(p, t, s, sc);
  float gx = field(p + vec2(e, 0.0), t, s, sc), gy = field(p + vec2(0.0, e), t, s, sc);
  float h = smoothstep(L, L + 0.22, g), hx = smoothstep(L, L + 0.22, gx), hy = smoothstep(L, L + 0.22, gy);
  vec3 n = normalize(vec3(-(hx - h) / e * 0.35, -(hy - h) / e * 0.35, 1.0));
  nxy = n.xy;
  float body = smoothstep(L - 0.015, L + 0.02, g);
  float depth = body * (0.25 + 0.75 * h);
  float spec = pow(max(dot(n, normalize(vec3(-0.45, 0.55, 0.7))), 0.0), 18.0);
  float spec2 = pow(max(dot(n, normalize(vec3(0.5, -0.4, 0.75))), 0.0), 40.0);
  float fres = pow(1.0 - n.z, 2.0);
  vec3 rim = mix(SAGE, tint, uMix);
  vec3 fill = mix(SAGE * 0.5, tint * 0.7, uMix);
  vec3 c = fill * (depth * 0.10 + 0.06 * h * body) + rim * (fres * 0.62 * body) + vec3(spec * 0.36 * body) + rim * (spec2 * 0.35 * body);
  c += rim * (exp(-pow(max(L - g, 0.0) / 0.05, 2.0)) * smoothstep(L - 0.12, L, g) * 0.05);
  return c;
}

void main(){
  vec2 px = gl_FragCoord.xy;
  vec2 p = (px - 0.5 * uRes) / min(uRes.x, uRes.y);
  vec2 uv = px / uRes;
  vec2 n1, n2; float g1, g2;
  vec3 light = layer(p, uT, 1.3, 0.9, 0.56, uTint1, n1, g1) + 0.8 * layer(p, uT, 7.1, 1.35, 0.60, uTint2, n2, g2);
  float r = length(vec2(uv.x - 0.5, (uv.y - 0.5) * 1.15));
  float keep = 0.2 + 0.8 * smoothstep(0.12, 0.58, r); // тёмный центр под текст и обложку
  light *= keep;
  vec3 rim = mix(SAGE, uTint1, uMix);
  light += rim * 0.035 * smoothstep(0.35, 0.8, 0.5 * (g1 + g2)) * keep; // атмосферная дымка
  vec2 pr = p + (n1 + n2) * 0.03; // частицы «видны» сквозь стекло с преломлением
  light += rim * 0.7 * (sparkle(pr + vec2(uT * 0.004, -uT * 0.006), uT, 11.0) + 0.6 * sparkle(pr * 1.7 - vec2(uT * 0.003, uT * 0.005), uT, 17.0));
  light *= 0.88 + 0.22 * uLive;
  light = 1.0 - exp(-light * 1.4);
  vec3 base = vec3(5.0, 7.0, 6.0) / 255.0;
  vec3 col = base + light * (1.0 - base) + (hash(px + uT) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}`

// 'hsl(8 100% 60%)' -> приглушённый RGB (0..1): цвет обложки без «кислоты»
function soft(hsl: string, shift = 0): [number, number, number] {
  const [h0, s0] = hsl.match(/[\d.]+/g)!.map(Number)
  const h = ((h0 + shift) % 360) / 360, s = Math.min(s0 / 100, 0.72), l = 0.58
  const q = l + s * Math.min(l, 1 - l), pp = 2 * l - q
  const ch = (t: number) => { t = (t + 1) % 1; return t < 1 / 6 ? pp + (q - pp) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? pp + (q - pp) * (2 / 3 - t) * 6 : pp }
  return [ch(h + 1 / 3), ch(h), ch(h - 1 / 3)]
}

const SAGE: [number, number, number] = [0.56, 0.68, 0.6]

// Независимый слой под интерфейсом. Рисуется на видеокарте в малом разрешении, максимум 30 кадров в секунду.
export default function Backdrop() {
  const ref = useRef<HTMLCanvasElement>(null)
  const cover = usePlayer((s) => s.queue[s.index]?.album_cover_url)
  const playing = usePlayer((s) => s.playing)
  const { motion, dynamic, accent } = useSettings()
  const reduced = useRef(matchMedia('(prefers-reduced-motion: reduce)').matches)
  const still = reduced.current || !motion
  const target = useRef({ t1: SAGE, t2: SAGE, mix: 0 })
  const live = useRef(0)
  const kick = useRef<() => void>(() => undefined)
  live.current = playing ? 1 : 0

  useEffect(() => {
    let alive = true
    const set = (hsl: string | null) => {
      target.current = hsl ? { t1: soft(hsl), t2: soft(hsl, 32), mix: 0.85 } : { t1: SAGE, t2: SAGE, mix: 0 }
      kick.current()
    }
    if (!dynamic) set(accent)
    else if (!cover) set(null)
    else void accentFrom(cover).then((c) => { if (alive) set(c) })
    return () => { alive = false }
  }, [cover, dynamic, accent])

  useEffect(() => {
    const cv = ref.current!
    const gl = cv.getContext('webgl', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'low-power' })
    const sh = (type: number, src: string) => { const s = gl!.createShader(type)!; gl!.shaderSource(s, src); gl!.compileShader(s); return s }
    const prog = gl?.createProgram()
    if (!gl || !prog) { cv.dataset.fallback = '1'; return }
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT))
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG))
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { cv.dataset.fallback = '1'; return }
    gl.useProgram(prog)
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    const loc = gl.getAttribLocation(prog, 'a')
    gl.enableVertexAttribArray(loc)
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
    const U = (n: string) => gl.getUniformLocation(prog, n)
    const uRes = U('uRes'), uT = U('uT'), uT1 = U('uTint1'), uT2 = U('uTint2'), uMix = U('uMix'), uLive = U('uLive')

    const cur = { t1: [...target.current.t1], t2: [...target.current.t2], mix: target.current.mix, live: 0 }
    let T = 20, last = 0, raf = 0
    const resize = () => {
      const k = Math.min(1, 800 / Math.max(innerWidth, innerHeight)) // малое разрешение: формы мягкие, нагрузка небольшая
      cv.width = Math.max(2, Math.round(innerWidth * k))
      cv.height = Math.max(2, Math.round(innerHeight * k))
      gl.viewport(0, 0, cv.width, cv.height)
    }
    const draw = () => {
      gl.uniform2f(uRes, cv.width, cv.height)
      gl.uniform1f(uT, T)
      gl.uniform3fv(uT1, cur.t1); gl.uniform3fv(uT2, cur.t2)
      gl.uniform1f(uMix, cur.mix); gl.uniform1f(uLive, cur.live)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    const snap = () => { cur.t1 = [...target.current.t1]; cur.t2 = [...target.current.t2]; cur.mix = target.current.mix; cur.live = live.current }
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      if (now - last < 33) return // не чаще ~30 кадров в секунду
      const dt = Math.min(0.1, (now - last) / 1000); last = now
      const k = 1 - Math.exp(-dt * 1.6) // плавная смена цвета при переходе на другой трек
      const tg = target.current
      cur.t1 = cur.t1.map((v, i) => v + (tg.t1[i] - v) * k)
      cur.t2 = cur.t2.map((v, i) => v + (tg.t2[i] - v) * k)
      cur.mix += (tg.mix - cur.mix) * k
      cur.live += (live.current - cur.live) * k
      T += dt * (0.75 + 0.35 * cur.live) // медленнее без музыки, чуть живее с ней
      draw()
    }
    resize()
    if (still) { snap(); draw(); kick.current = () => { snap(); draw() } }
    else raf = requestAnimationFrame(frame)
    const onResize = () => { resize(); draw() }
    addEventListener('resize', onResize)
    return () => { cancelAnimationFrame(raf); removeEventListener('resize', onResize); kick.current = () => undefined }
  }, [still])

  return <canvas ref={ref} className="backdrop" aria-hidden />
}
