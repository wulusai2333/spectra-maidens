/**
 * GLSL ES 3.00 Procedural Shaders for the 9-Layer Astral Danmaku & Prism/Arc WebGL2 Pipeline.
 * Zero external image textures: every bullet, starfighter, magic circle, prism laser,
 * diamond flare, fractal lightning strand, and starfield nebula is mathematically crisp at any DPI!
 */

export const BG_VERT = `#version 300 es
precision highp float;
const vec2 POS[4] = vec2[4](vec2(-1.0, -1.0), vec2(1.0, -1.0), vec2(-1.0, 1.0), vec2(1.0, 1.0));
out vec2 vUv;
void main() {
  vec2 p = POS[gl_VertexID];
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

export const BG_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform float uTime;
uniform float uHue;
uniform float uBoss;
uniform vec2 uResolution;
uniform vec4 uArenaRect; // x, y, w, h in normalized [0..1] screen UV (y=0 bottom, y=1 top)
uniform vec3 uEdgeFlashColor;
uniform float uEdgeFlashAlpha;

vec3 hsv2rgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0/3.0, 1.0/3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec2 uv = vUv;
  vec2 p = (uv - 0.5) * vec2(uResolution.x / uResolution.y, 1.0);

  // Deep astral night sky base with subtle nebula tint
  vec3 tintA = hsv2rgb(vec3(uHue, 0.65, 0.14));
  vec3 tintB = hsv2rgb(vec3(fract(uHue + 0.18), 0.72, 0.11));
  if (uBoss > 0.5) {
    tintA = mix(tintA, vec3(0.22, 0.03, 0.08), 0.65);
    tintB = mix(tintB, vec3(0.14, 0.02, 0.18), 0.55);
  }
  float neb = 0.5 + 0.5 * sin(p.x * 2.6 + uTime * 0.16) * cos(p.y * 2.2 - uTime * 0.22);
  vec3 col = mix(vec3(0.015, 0.018, 0.045), mix(tintA, tintB, neb), 0.65);

  // Subtle vertical scrolling perspective grid inside core arena
  vec2 inArena = (uv - uArenaRect.xy) / max(vec2(0.001), uArenaRect.zw);
  bool inside = inArena.x >= 0.0 && inArena.x <= 1.0 && inArena.y >= 0.0 && inArena.y <= 1.0;
  if (inside) {
    vec2 g = vec2(inArena.x * 12.0, inArena.y * 18.0 + uTime * 0.95);
    vec2 gf = abs(fract(g - 0.5) - 0.5) / max(vec2(0.001), fwidth(g));
    float line = 1.0 - min(min(gf.x, gf.y), 1.0);
    col += mix(vec3(0.10, 0.28, 0.48), vec3(0.42, 0.12, 0.28), uBoss) * line * 0.16;
  } else {
    col *= 0.68;
  }

  // Two parallax star layers
  for (int layer = 0; layer < 2; layer++) {
    float scale = layer == 0 ? 28.0 : 52.0;
    float speed = layer == 0 ? 0.45 : 0.95;
    vec2 st = p * scale + vec2(0.0, uTime * speed);
    vec2 id = floor(st);
    vec2 f = fract(st) - 0.5;
    float r = hash21(id + float(layer) * 31.7);
    if (r > 0.88) {
      vec2 jitter = (vec2(hash21(id * 2.3), hash21(id * 5.1)) - 0.5) * 0.65;
      float d = length(f - jitter);
      float twinkle = 0.65 + 0.35 * sin(uTime * (2.5 + r * 4.0) + r * 20.0);
      float star = (1.0 - smoothstep(0.0, 0.12, d)) * twinkle * (layer == 0 ? 0.65 : 0.42);
      col += mix(vec3(0.7, 0.88, 1.0), vec3(1.0, 0.82, 0.95), fract(r * 13.0)) * star;
    }
  }

  // Crisp luminous barrier edges flanking the vertical core arena
  float edgeDistL = abs(uv.x - uArenaRect.x) * uResolution.x;
  float edgeDistR = abs(uv.x - (uArenaRect.x + uArenaRect.z)) * uResolution.x;
  float borderGlow = exp(-min(edgeDistL, edgeDistR) * 0.35);
  col += mix(vec3(0.22, 0.72, 0.98), vec3(1.0, 0.32, 0.55), uBoss) * borderGlow * 0.42;

  // Strictly edge-only vignette flash (NEVER blinds center screen!)
  if (uEdgeFlashAlpha > 0.001) {
    float edge = smoothstep(0.32, 0.78, length(uv - 0.5));
    col += uEdgeFlashColor * edge * uEdgeFlashAlpha;
  }

  outColor = vec4(col, 1.0);
}
`;

// ---- Instanced SDF Sprite Shader (15 Procedural Shapes + Starfighter + Astral Sigils + High-Contrast Enemy Bullets) ----

export const SDF_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aQuad;
layout(location = 1) in vec4 aPosSize;   // x, y, halfW, halfH
layout(location = 2) in vec4 aRotShape;  // angle, shapeCode, coreColorU32, rimColorU32
layout(location = 3) in vec4 aStyle;     // alpha, glow, animPhase, extraParam

uniform vec2 uResolution;
uniform vec2 uArenaOffset;
uniform float uScale;
uniform vec2 uShake;
uniform float uAlphaScale;

out vec2 vLocal;
out float vShape;
out vec3 vCoreCol;
out vec3 vRimCol;
out float vAlpha;
out float vGlow;
out float vPhase;
out float vExtra;

vec3 unpackRgb(float packed) {
  float c = clamp(floor(packed), 0.0, 16777215.0);
  float r = floor(c / 65536.0);
  float rem = c - r * 65536.0;
  float g = floor(rem / 256.0);
  float b = rem - g * 256.0;
  return vec3(r, g, b) / 255.0;
}

void main() {
  float pad = 1.48;
  vec2 local = aQuad * pad;
  vLocal = local;
  vShape = aRotShape.y;
  vCoreCol = unpackRgb(aRotShape.z);
  vRimCol = unpackRgb(aRotShape.w);
  vAlpha = aStyle.x * uAlphaScale;
  vGlow = aStyle.y;
  vPhase = aStyle.z;
  vExtra = aStyle.w;

  float c = cos(aRotShape.x);
  float s = sin(aRotShape.x);
  vec2 scaled = local * aPosSize.zw;
  vec2 rotated = vec2(scaled.x * c - scaled.y * s, scaled.x * s + scaled.y * c);
  vec2 world = aPosSize.xy + rotated;

  vec2 px = uArenaOffset + world * uScale + uShake;
  vec2 ndc = (px / uResolution) * 2.0 - 1.0;
  ndc.y = -ndc.y;
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`;

export const SDF_FRAG = `#version 300 es
precision highp float;

in vec2 vLocal;
in float vShape;
in vec3 vCoreCol;
in vec3 vRimCol;
in float vAlpha;
in float vGlow;
in float vPhase;
in float vExtra;

uniform float uPremultiply;
uniform float uBloomBoost;
uniform float uCoreMix;

out vec4 outColor;

float sdStar5(vec2 p, float r, float rf) {
  const vec2 k1 = vec2(0.809016994375, -0.587785252292);
  const vec2 k2 = vec2(-k1.x, k1.y);
  p.x = abs(p.x);
  p -= 2.0 * max(dot(k1, p), 0.0) * k1;
  p -= 2.0 * max(dot(k2, p), 0.0) * k2;
  p.x = abs(p.x);
  p.y -= r;
  vec2 ba = rf * vec2(-k1.y, k1.x) - vec2(0.0, 1.0);
  float h = clamp(dot(p, ba) / dot(ba, ba), 0.0, r);
  return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
}

float sdPolygon(vec2 p, float r, float n) {
  float a = atan(p.y, p.x);
  float seg = 6.2831853 / n;
  float d = cos(floor(0.5 + a / seg) * seg - a) * length(p);
  return d - r;
}

float sdPolyRot(vec2 s, float n, float rot) {
  float a = atan(s.y, s.x) - rot;
  float r = length(s);
  float seg = 6.28318530718 / n;
  a = mod(a + seg * 0.5, seg) - seg * 0.5;
  return r * cos(a) - cos(seg * 0.5);
}

/** Perfectly bilaterally symmetric Touhou Kunai / Arrowhead SDF pointing strictly along +X. */
float sdKunai(vec2 p) {
  vec2 q = vec2(p.x, abs(p.y));
  float dFront = dot(q - vec2(0.94, 0.0), vec2(0.3823, 0.9240));
  float dRear = dot(q - vec2(-0.78, 0.0), vec2(-0.6508, 0.7593));
  return max(dFront, dRear);
}

/** Perfectly 4-fold symmetric gleaming 4-point star-petal (astroid jewel) SDF. */
float sdRosette(vec2 p) {
  vec2 q = abs(p);
  return (pow(q.x + 1e-4, 0.68) + pow(q.y + 1e-4, 0.68) - 0.84) * 0.72;
}

float sdBox(vec2 p, vec2 b) {
  vec2 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
}

float sdTriangleIsosceles(vec2 p, vec2 q) {
  p.x = abs(p.x);
  vec2 a = p - q * clamp(dot(p, q) / dot(q, q), 0.0, 1.0);
  vec2 b = p - q * vec2(clamp(p.x / q.x, 0.0, 1.0), 1.0);
  float s = -sign(q.y);
  vec2 d = min(vec2(dot(a, a), s * (p.x * q.y - p.y * q.x)),
               vec2(dot(b, b), s * (p.y - q.y)));
  return -sqrt(d.x) * sign(d.y);
}

/**
 * Multi-faceted swept-wing geometric starfighter SDF, nose pointing strictly along +X!
 * Symmetric across X: needle fuselage, swept main delta wings, rear stabilizer fins, rear notch.
 */
float sdStarfighter(vec2 p) {
  vec2 s = vec2(p.x, abs(p.y));
  // 1. Central sharp needle fuselage (tip at x=+0.98, rear base at x=-0.57)
  float nose = sdTriangleIsosceles(vec2(s.y, 0.98 - s.x), vec2(0.28, 1.55));
  // 2. Swept main delta wings (leading edge from (+0.42,0) to (-0.35,0.94))
  float wLead = dot(s - vec2(0.42, 0.0), normalize(vec2(0.94, 0.77)));
  float wTrail = dot(s - vec2(-0.35, 0.0), normalize(vec2(-0.94, -0.22)));
  float wTip = s.y - 0.94;
  float mainWing = max(max(wLead, wTrail), wTip);
  // 3. Swept rear stabilizer fins
  float fLead = dot(s - vec2(-0.22, 0.08), normalize(vec2(0.46, 0.44)));
  float fTrail = dot(s - vec2(-0.62, 0.08), normalize(vec2(-0.46, -0.24)));
  float fTip = s.y - 0.56;
  float tailFin = max(max(fLead, fTrail), fTip);
  // 4. Crisp rear V-notch between twin thrusters
  float rearNotch = 0.16 - length(vec2((s.x + 0.78) * 1.4, s.y * 1.15));
  return max(min(nose, min(mainWing, tailFin)), rearNotch);
}

float sdHeart(vec2 p) {
  p.x = abs(p.x);
  if (p.y + p.x > 1.0) {
    return sqrt(dot(p - vec2(0.25, 0.75), p - vec2(0.25, 0.75))) - 0.35355339;
  }
  float d1 = dot(p - vec2(0.0, 1.0), p - vec2(0.0, 1.0));
  vec2 q = p - 0.5 * max(p.x + p.y, 0.0);
  float d2 = dot(q, q);
  return sqrt(min(d1, d2)) * sign(p.x - p.y);
}

void main() {
  vec2 p = vLocal;
  int sh = int(vShape + 0.5);

  // Dedicated Arcade Reward / Pickup Tokens (vExtra >= 9.5) — unmistakable loot styling vs enemy bullets!
  if (vExtra >= 9.5) {
    int pk = int(vExtra + 0.5);
    // Flip Y so u.y > 0 points UP in screen space (arena +Y is downward)
    vec2 u = vec2(p.x, -p.y);
    float r = length(u);
    float pulse = 0.92 + 0.08 * sin(vPhase * 2.2);

    if (pk == 10 || pk == 11) {
      // Classic Touhou Power Badge: Rounded ruby-red square token + bright white/gold frame + crisp "P"
      float dBox = sdBox(u, vec2(0.70)) - 0.14;
      float body = 1.0 - smoothstep(-0.04, 0.04, dBox);
      float frame = (1.0 - smoothstep(0.02, 0.065, abs(dBox + 0.095))) * body;
      float outerGlow = exp(-max(dBox, 0.0) * (pk == 11 ? 5.2 : 7.5)) * (pk == 11 ? 0.65 : 0.38);

      // Upright letter "P" SDF
      float pStem = sdBox(u - vec2(-0.18, 0.0), vec2(0.085, 0.36));
      float pLoop = abs(length(vec2(max(u.x - 0.02, 0.0), u.y - 0.14)) - 0.18) - 0.072;
      pLoop = max(pLoop, -0.22 - u.x);
      float dP = min(pStem, pLoop);
      float glyph = (1.0 - smoothstep(-0.03, 0.03, dP)) * body;

      vec3 fillCol = mix(vec3(0.58, 0.06, 0.14), vec3(0.96, 0.20, 0.28), clamp(u.y * 0.6 + 0.55, 0.0, 1.0));
      vec3 frameCol = pk == 11 ? vec3(1.0, 0.93, 0.55) : vec3(1.0, 0.95, 0.95);
      vec3 col = fillCol;
      col = mix(col, frameCol, frame * 0.92);
      col = mix(col, vec3(1.0, 1.0, 1.0), glyph);
      vec3 glowCol = pk == 11 ? vec3(1.0, 0.78, 0.28) : vec3(1.0, 0.32, 0.38);
      float alpha = clamp(max(body, outerGlow) * vAlpha, 0.0, 1.0);
      if (alpha < 0.01) discard;
      vec3 finalCol = mix(glowCol * pulse, col, body);
      outColor = vec4(finalCol, alpha);
      return;
    }

    if (pk == 12) {
      // Classic Touhou Point Badge: Deep sapphire square token + bright cyan-white frame + 4-point star emblem
      float dBox = sdBox(u, vec2(0.70)) - 0.14;
      float body = 1.0 - smoothstep(-0.04, 0.04, dBox);
      float frame = (1.0 - smoothstep(0.02, 0.065, abs(dBox + 0.095))) * body;
      float outerGlow = exp(-max(dBox, 0.0) * 7.2) * 0.42;

      float starD = pow(abs(u.x) + 1e-4, 0.65) + pow(abs(u.y) + 1e-4, 0.65) - 0.52;
      float emblem = (1.0 - smoothstep(-0.05, 0.05, starD)) * body;

      vec3 fillCol = mix(vec3(0.07, 0.16, 0.52), vec3(0.14, 0.46, 0.96), clamp(u.y * 0.6 + 0.55, 0.0, 1.0));
      vec3 col = mix(fillCol, vec3(0.78, 0.96, 1.0), frame * 0.92);
      col = mix(col, vec3(1.0, 1.0, 1.0), emblem * 0.95);
      float alpha = clamp(max(body, outerGlow) * vAlpha, 0.0, 1.0);
      if (alpha < 0.01) discard;
      outColor = vec4(mix(vec3(0.22, 0.74, 1.0) * pulse, col, body), alpha);
      return;
    }

    if (pk == 13) {
      // Life Piece (1UP Fragment): Glowing Sakura-Pink Heart + Rotating Golden-Pink Halo Ring!
      vec2 hp = vec2(u.x * 1.15, (u.y + 0.52) * 1.15);
      float dH = sdHeart(hp);
      float heart = 1.0 - smoothstep(-0.04, 0.04, dH);
      float rim = (1.0 - smoothstep(0.02, 0.07, abs(dH + 0.05))) * heart;
      float spec = exp(-dot(u - vec2(-0.22, 0.18), u - vec2(-0.22, 0.18)) * 18.0) * heart;
      float ang = atan(u.y, u.x) - vPhase * 1.2;
      float halo = exp(-abs(r - 1.04) * 20.0) * (0.55 + 0.45 * sin(ang * 4.0)) * 0.85;
      float softGlow = exp(-max(dH, 0.0) * 4.5) * 0.55;

      vec3 fillCol = mix(vec3(0.88, 0.14, 0.48), vec3(1.0, 0.52, 0.78), clamp(u.y * 0.7 + 0.55, 0.0, 1.0));
      vec3 col = mix(fillCol, vec3(1.0, 0.94, 0.97), rim * 0.85 + spec * 0.85);
      float alpha = clamp(max(heart, max(halo, softGlow)) * vAlpha, 0.0, 1.0);
      if (alpha < 0.01) discard;
      vec3 glowCol = mix(vec3(1.0, 0.45, 0.74), vec3(1.0, 0.92, 0.62), clamp(halo, 0.0, 1.0));
      outColor = vec4(mix(glowCol * pulse, col, heart), alpha);
      return;
    }

    if (pk == 14) {
      // Bomb Piece: Emerald-Gold Octagon Badge + Crisp Letter "B" + Rotating Mint Halo!
      float dOct = sdPolygon(u, 0.74, 8.0);
      float body = 1.0 - smoothstep(-0.04, 0.04, dOct);
      float frame = (1.0 - smoothstep(0.02, 0.065, abs(dOct + 0.09))) * body;
      float ang = atan(u.y, u.x) + vPhase * 1.2;
      float halo = exp(-abs(r - 1.04) * 20.0) * (0.55 + 0.45 * sin(ang * 6.0)) * 0.8;
      float outerGlow = exp(-max(dOct, 0.0) * 5.0) * 0.5;

      // Upright letter "B" SDF
      float bStem = sdBox(u - vec2(-0.18, 0.0), vec2(0.08, 0.36));
      float bTop = abs(length(vec2(max(u.x - 0.01, 0.0), u.y - 0.16)) - 0.155) - 0.065;
      float bBot = abs(length(vec2(max(u.x - 0.03, 0.0), u.y + 0.16)) - 0.175) - 0.065;
      float dB = min(bStem, max(min(bTop, bBot), -0.22 - u.x));
      float glyph = (1.0 - smoothstep(-0.03, 0.03, dB)) * body;

      vec3 fillCol = mix(vec3(0.02, 0.38, 0.28), vec3(0.08, 0.78, 0.52), clamp(u.y * 0.6 + 0.55, 0.0, 1.0));
      vec3 col = mix(fillCol, vec3(0.95, 1.0, 0.76), frame * 0.9);
      col = mix(col, vec3(1.0, 1.0, 1.0), glyph);
      float alpha = clamp(max(body, max(halo, outerGlow)) * vAlpha, 0.0, 1.0);
      if (alpha < 0.01) discard;
      outColor = vec4(mix(vec3(0.20, 0.92, 0.64) * pulse, col, body), alpha);
      return;
    }

    if (pk == 15) {
      // Incremental GP Gold Coin: Metallic embossed gold coin + inner diamond emblem + sweeping glint!
      float dCoin = r - 0.78;
      float body = 1.0 - smoothstep(-0.04, 0.04, dCoin);
      float coinRim = (1.0 - smoothstep(0.02, 0.085, abs(r - 0.66))) * body;
      float dGem = (abs(u.x) + abs(u.y)) - 0.34;
      float gem = (1.0 - smoothstep(-0.04, 0.04, dGem)) * body;
      float glint = smoothstep(0.75, 0.98, sin(vPhase * 2.4 + (u.x + u.y) * 2.8)) * body;
      float outerGlow = exp(-max(dCoin, 0.0) * 7.0) * 0.36;

      vec3 faceCol = mix(vec3(0.62, 0.34, 0.03), vec3(0.94, 0.68, 0.08), clamp(u.y * 0.6 + 0.5, 0.0, 1.0));
      vec3 col = mix(faceCol, vec3(1.0, 0.93, 0.52), coinRim * 0.95);
      col = mix(col, vec3(1.0, 0.97, 0.72), gem * 0.85);
      col += vec3(0.32, 0.28, 0.12) * glint;
      float alpha = clamp(max(body, outerGlow) * vAlpha, 0.0, 1.0);
      if (alpha < 0.01) discard;
      outColor = vec4(mix(vec3(0.98, 0.76, 0.15) * pulse, col, body), alpha);
      return;
    }

    // pk == 16: Purify / Full-Magnet Prism Crystal (Radiant 4-point cyan sparkle + dual rotating halo!)
    float ang = atan(u.y, u.x) - vPhase * 1.4;
    float starD = pow(abs(u.x) + 1e-4, 0.62) + pow(abs(u.y) + 1e-4, 0.62) - 0.82;
    float star = 1.0 - smoothstep(-0.06, 0.06, starD);
    float ring1 = exp(-abs(r - 0.96) * 22.0) * (0.6 + 0.4 * cos(ang * 4.0)) * 0.9;
    float glow = exp(-max(starD, 0.0) * 4.2) * 0.6;
    float alpha = clamp(max(star, max(ring1, glow)) * vAlpha, 0.0, 1.0);
    if (alpha < 0.01) discard;
    vec3 col = mix(vec3(0.14, 0.86, 0.96), vec3(1.0, 1.0, 1.0), star * 0.9);
    outColor = vec4(col * pulse, alpha);
    return;
  }

  // Special Shape 11: Luxurious Multi-Layer Counter-Rotating 和风绮丽 Arcane Magic Circle (Sigil)!
  if (sh == 11) {
    float r = length(p);
    if (r > 1.38) discard;
    float ang = atan(p.y, p.x);
    float cRot = vPhase * 0.95; // Counter-rotation phase independent of outer ring

    // 1. Outer luminous double rune band & delicate concentric rings
    float outerRing = exp(-abs(r - 0.96) * 42.0) * 1.15
                    + exp(-abs(r - 0.93) * 52.0) * 0.42
                    + exp(-abs(r - 0.84) * 38.0) * 0.85;
    float midRing   = exp(-abs(r - 0.70) * 36.0) * 0.58;
    float innerRing = exp(-abs(r - 0.54) * 34.0) * 0.52;

    // 2. Engraved celestial rune band between r=0.84 and r=0.96 (24 ticks + alternating mini diamonds)
    float inBand = exp(-abs(r - 0.90) * 24.0);
    float majorSpokes = smoothstep(0.94, 0.995, cos(ang * 8.0)) * inBand * 0.85;
    float runeStrokes = smoothstep(0.72, 0.92, cos(ang * 24.0 + 0.4)) * exp(-abs(r - 0.90) * 36.0) * 0.48;

    // 3. 8 Cardinal 4-Pointed Sparkling Star Flares on the outer rim (r = 0.97)
    float seg8 = 0.78539816; // pi / 4
    float localA8 = mod(ang + seg8 * 0.5, seg8) - seg8 * 0.5;
    vec2 starP = vec2(r - 0.97, localA8 * 0.97);
    // Crisp 4-point astral diamond flare: |x|^0.65 + |y|^0.65
    float starD = pow(abs(starP.x) + 1e-4, 0.68) + pow(abs(starP.y) + 1e-4, 0.68);
    float starNodes = exp(-starD * 14.5) * 1.35;

    // 4. Counter-rotating 和风 12-Petal Lotus Ring (r=0.70 .. r=0.84)
    float angPet = ang - cRot;
    float petalWave = abs(sin(angPet * 6.0));
    float petalEdgeR = mix(0.70, 0.835, pow(petalWave, 0.75));
    float petalOutline = exp(-abs(r - petalEdgeR) * 44.0) * step(0.68, r) * step(r, 0.85) * 0.78;
    float petalFill = smoothstep(0.69, 0.71, r) * (1.0 - smoothstep(petalEdgeR - 0.012, petalEdgeR + 0.012, r)) * 0.14;
    float petalVein = smoothstep(0.96, 0.998, cos(angPet * 12.0)) * smoothstep(0.70, 0.72, r) * (1.0 - smoothstep(0.81, 0.835, r)) * 0.45;

    // 5. Sacred Geometry: Interlocking Octagram (8-point star) + Counter-Rotating Inner Polygon (Hexagram/Pentagram)
    float sides = max(3.0, vExtra > 0.5 ? vExtra : 6.0);
    float c45 = 0.70710678;
    vec2 p45 = vec2(p.x * c45 - p.y * c45, p.x * c45 + p.y * c45);
    float octagram = (exp(-abs(sdPolygon(p, 0.78, 4.0)) * 34.0) + exp(-abs(sdPolygon(p45, 0.78, 4.0)) * 34.0)) * 0.62;

    float cc = cos(-cRot * 1.15);
    float ss = sin(-cRot * 1.15);
    vec2 pCnt = vec2(p.x * cc - p.y * ss, p.x * ss + p.y * cc);
    float poly1 = exp(-abs(sdPolygon(pCnt, 0.68, sides)) * 32.0) * 0.72;
    float halfStep = 3.14159265 / sides;
    float ch = cos(halfStep);
    float sh2 = sin(halfStep);
    vec2 pCnt2 = vec2(pCnt.x * ch - pCnt.y * sh2, pCnt.x * sh2 + pCnt.y * ch);
    float poly2 = exp(-abs(sdPolygon(pCnt2, 0.68, sides)) * 32.0) * 0.58;

    // 6. Inner Counter-Rotating 36-Bead Filigree Pearl Orbit (r = 0.54)
    float angPearl = ang - cRot * 1.8;
    float pearls = smoothstep(0.82, 0.97, cos(angPearl * 36.0)) * exp(-abs(r - 0.54) * 38.0) * 0.72;

    // Soft atmospheric radial aura & outer ring bloom
    float radialSoft = exp(-r * r * 1.65) * 0.18 + exp(-abs(r - 0.94) * 7.5) * (0.22 + 0.14 * uBloomBoost);
    float lines = outerRing + midRing + innerRing + majorSpokes + runeStrokes + petalOutline + petalVein + octagram + poly1 + poly2 + pearls;
    float pattern = clamp(lines + starNodes + petalFill, 0.0, 1.85);

    vec3 col = mix(vRimCol, vCoreCol, clamp(lines * 0.42 + starNodes * 0.85, 0.0, 1.0));
    float a = clamp((pattern * 0.92 + radialSoft) * vAlpha, 0.0, 1.0);
    if (a < 0.01) discard;
    vec3 rgb = col * (0.86 + vGlow * 0.34 + starNodes * 0.25);
    outColor = vec4(uPremultiply > 0.5 ? rgb * a : rgb, a);
    return;
  }

  // Special Shape 12: Crisp Expanding Shockwave / Halo Ring
  if (sh == 12) {
    float r = length(p);
    float ring = exp(-abs(r - 0.90) * 24.0) + exp(-abs(r - 0.74) * 36.0) * 0.45;
    vec3 col = mix(vRimCol, vCoreCol, clamp(ring * 0.65, 0.0, 1.0));
    float a = clamp(ring * vAlpha, 0.0, 1.0);
    if (a < 0.01) discard;
    vec3 rgb = col * (0.85 + vGlow * 0.25);
    outColor = vec4(uPremultiply > 0.5 ? rgb * a : rgb, a);
    return;
  }

  // Special Shape 14: Multi-faceted Geometric Starfighter Hull (strictly nose -> +X!)
  if (sh == 14) {
    float d = sdStarfighter(p);
    float fill = 1.0 - smoothstep(-0.03, 0.03, d);
    float outerEdge = 1.0 - smoothstep(-0.015, 0.065, abs(d));
    // Inner glowing geometric armor spine & swept wing energy ribs
    float spine = (1.0 - smoothstep(0.015, 0.065, abs(p.y))) * smoothstep(-0.48, 0.78, p.x) * fill;
    float wingRib = (1.0 - smoothstep(0.015, 0.055, abs(abs(p.y) - (0.36 - p.x * 0.55)))) * smoothstep(-0.42, 0.28, p.x) * fill;
    float glow = exp(-max(0.0, d) * 4.8) * 0.58 * vGlow;
    vec3 bodyCol = mix(vCoreCol, vRimCol, clamp(outerEdge * 1.15 + spine * 0.55 + wingRib * 0.7, 0.0, 1.0));
    float noseShine = smoothstep(0.30, 0.95, p.x) * outerEdge * 0.65;
    bodyCol += vec3(0.88, 0.98, 1.0) * noseShine;
    float alpha = clamp(max(fill, glow), 0.0, 1.0) * vAlpha;
    if (alpha < 0.01) discard;
    outColor = vec4(bodyCol + vRimCol * glow * 0.55, alpha);
    return;
  }

  // Special Shape 15: Ported danmaku-dod Symmetrical Homing Seeker Dart (nose strictly -> +X!)
  // Crisp equilateral triangle + forward gleaming elliptical core + crisp rim + centered rear wake,
  // with restrained tight glow (zero over-bloom!).
  if (sh == 15 && vExtra < 0.5) {
    vec2 s = p / 0.72;
    float d = sdPolyRot(s, 3.0, 3.14159265359);
    float aa = max(fwidth(d), 0.022);
    float fill = 1.0 - smoothstep(-aa, aa, d);
    float rim = 1.0 - smoothstep(0.068 - aa, 0.068 + aa, abs(d));
    vec2 c = s - vec2(0.15, 0.0);
    float dc = length(c * vec2(1.0, 1.25)) - 0.28;
    float core = 1.0 - smoothstep(-aa, aa, dc);
    float glow = exp(-max(d, 0.0) * 5.8) * 0.24 * vGlow * (0.7 + 0.3 * uBloomBoost);
    float tailT = clamp((-s.x - 0.30) / 1.15, 0.0, 1.0);
    float tailW = mix(0.26, 0.03, tailT);
    float tailBand = 1.0 - smoothstep(tailW - 0.06, tailW + 0.06, abs(s.y));
    float tail = tailBand * (1.0 - smoothstep(0.76, 1.0, tailT)) * (1.0 - smoothstep(-0.56, -0.34, s.x));

    vec3 bodyCol = mix(vRimCol, vCoreCol, mix(0.24, 0.44, uCoreMix));
    vec3 rimCol = mix(vRimCol, vCoreCol, mix(0.55, 0.90, uCoreMix));
    vec3 coreCol = mix(vRimCol, vCoreCol, mix(0.72, 0.98, uCoreMix));
    vec3 tailCol = mix(vRimCol, vCoreCol, 0.46);

    vec3 col = vRimCol;
    float a = 0.0;
    // Layer glow -> centered wake -> saturated dart body -> crisp rim -> gleaming forward core
    col = mix(vRimCol, tailCol, clamp(tail / max(tail + glow, 1e-4), 0.0, 1.0));
    a = clamp(glow + tail * 0.40, 0.0, 0.72);
    col = mix(col, bodyCol, fill);
    a = max(a, fill * 0.94);
    col = mix(col, rimCol, rim * 0.88);
    a = max(a, rim * 0.96);
    col = mix(col, coreCol, core * 0.96);
    a = clamp(a * vAlpha, 0.0, 1.0);
    if (a < 0.01) discard;
    outColor = vec4(uPremultiply > 0.5 ? col * a : col, a);
    return;
  }

  // Standard & Ornate Symmetrical SDF shapes
  float d = 1.0;
  float innerAccent = 0.0;
  if (sh == 0) {
    // Symmetrical Pearl / Jewel Orb
    float r = length(p);
    d = r - 0.68;
    innerAccent = exp(-abs(r - 0.50) * 26.0) * 0.35;
  } else if (sh == 1) {
    // Symmetrical Touhou Almond / Rice-Leaf (exact vesica piscis: symmetric in both X and Y!)
    vec2 q = abs(p);
    d = length(vec2(q.x, q.y + 0.78)) - 1.24;
    innerAccent = exp(-q.y * 14.0) * (1.0 - smoothstep(0.45, 0.85, q.x)) * 0.42;
  } else if (sh == 2) {
    // Symmetrical Ornate Shrine Talisman (Ofuda card with crisp inner frame & centered seal motif)
    d = sdBox(p, vec2(0.58, 0.38)) - 0.09;
    float innerFrame = 1.0 - smoothstep(0.018, 0.052, abs(sdBox(p, vec2(0.43, 0.24))));
    float sealAxis = (1.0 - smoothstep(0.02, 0.055, abs(p.y))) * (1.0 - smoothstep(0.28, 0.34, abs(p.x)));
    float sealCross = (1.0 - smoothstep(0.02, 0.055, abs(abs(p.x) - 0.14))) * (1.0 - smoothstep(0.11, 0.15, abs(p.y)));
    innerAccent = clamp(innerFrame * 0.55 + max(sealAxis, sealCross) * 0.65, 0.0, 0.9);
  } else if (sh == 3) {
    // 5-Fold Symmetrical Faceted Star
    d = sdStar5(p, 0.84, 0.44);
    float innerStar = 1.0 - smoothstep(-0.04, 0.05, sdStar5(p, 0.42, 0.44));
    innerAccent = innerStar * 0.55;
  } else if (sh == 4) {
    // 100% Bilaterally Symmetrical Graceful Sakura / Lotus Blossom Petal (pointing +X)
    vec2 q = vec2(p.x, abs(p.y));
    vec2 tq = vec2(q.x - 0.12, q.y * (1.26 - 0.34 * clamp(q.x, -0.8, 0.7)));
    float base = length(tq) - 0.64;
    float cleft = length(vec2((q.x - 0.80) * 1.15, q.y * 1.75)) - 0.22;
    d = max(base, -cleft);
    float vein = exp(-q.y * 16.0) * smoothstep(-0.48, -0.10, q.x) * (1.0 - smoothstep(0.32, 0.62, q.x));
    innerAccent = vein * 0.55;
  } else if (sh == 5) {
    // 100% Bilaterally Symmetrical Crescent Moon / Forward-Arching Sonic Blade (convex leading edge -> +X!)
    float outer = length(p) - 0.80;
    float cut = length(p - vec2(-0.30, 0.0)) - 0.66;
    d = max(outer, -cut);
    float spine = exp(-abs(length(p) - 0.68) * 18.0) * smoothstep(-0.15, 0.35, p.x);
    innerAccent = spine * 0.52;
  } else if (sh == 6) {
    // 4-Way Symmetrical Beveled Crystal Diamond / Spear
    d = (abs(p.x) * 0.86 + abs(p.y) * 1.14) - 0.78;
    float facet = 1.0 - smoothstep(-0.04, 0.04, (abs(p.x) * 0.86 + abs(p.y) * 1.14) - 0.38);
    float axial = exp(-abs(p.y) * 14.0) * (1.0 - smoothstep(0.42, 0.82, abs(p.x)));
    innerAccent = clamp(facet * 0.45 + axial * 0.45, 0.0, 0.85);
  } else if (sh == 7) {
    // Triangle: sharp tip pointing strictly along +X!
    d = sdPolygon(vec2(-p.x, p.y), 0.65, 3.0);
  } else if (sh == 8) {
    d = sdPolygon(p, 0.72, 5.0);
  } else if (sh == 9) {
    d = sdPolygon(p, 0.74, 6.0);
  } else if (sh == 10) {
    d = sdPolygon(p, 0.78, 8.0);
  } else if (sh == 15) {
    d = sdPolyRot(p / 0.72, 3.0, 3.14159265359) * 0.72;
  } else if (sh == 16) {
    // Bilaterally Symmetrical Touhou Kunai / Arrowhead Bullet (pointing +X)
    d = sdKunai(p);
    float spine = exp(-abs(p.y) * 16.0) * smoothstep(-0.55, 0.10, p.x) * (1.0 - smoothstep(0.55, 0.88, p.x));
    innerAccent = spine * 0.58;
  } else if (sh == 17) {
    // 4-Fold Symmetrical Astroid Star-Petal Jewel (Rosette)
    d = sdRosette(p);
    float crossCore = 1.0 - smoothstep(-0.04, 0.05, sdRosette(p * 1.75));
    innerAccent = crossCore * 0.62;
  } else {
    // Shape 13: 4-Way Symmetrical Chamfered Crystal Square / Star-Tile
    d = sdBox(p, vec2(0.56, 0.56)) - 0.08;
    float innerGem = 1.0 - smoothstep(-0.04, 0.04, (abs(p.x) + abs(p.y)) - 0.42);
    innerAccent = innerGem * 0.48;
  }

  // Hostile / Boss Danmaku Mode (vExtra == 1.0):
  // High-Craft Symmetrical Touhou Jewel Bullets — Crisp dark readability contour + vivid colored glass shell
  // + delicate specular rim + gleaming bright jewel heart! Works on ALL bullet shapes (0..6, 13, 15..17).
  if (vExtra > 0.5 && vExtra < 1.5 && (sh <= 6 || sh == 13 || sh >= 15)) {
    float aa = max(fwidth(d), 0.018);
    float fill = 1.0 - smoothstep(-aa, aa, d);
    float darkOutline = (1.0 - smoothstep(0.01, 0.25, d)) * (1.0 - fill);
    float edgeSheen = (1.0 - smoothstep(0.015, 0.075, abs(d + 0.04))) * fill;
    float hotCore = (1.0 - smoothstep(-0.34, -0.09, d)) * fill;
    float deepRim = smoothstep(-0.32, -0.02, d) * fill;

    // Rich saturated glass shell transitioning cleanly into luminous jewel heart
    vec3 shellCol = mix(vRimCol * 0.92, vRimCol * 1.12, deepRim * 0.45);
    vec3 col = mix(shellCol, vCoreCol, clamp(hotCore * 0.92 + innerAccent * 0.48, 0.0, 1.0));
    col = mix(col, mix(vRimCol, vec3(1.0), 0.55), edgeSheen * 0.36);

    vec3 finalRgb = mix(vec3(0.03, 0.01, 0.05), col, fill);
    float alpha = max(fill, darkOutline * 0.94) * vAlpha;
    if (alpha < 0.01) discard;
    outColor = vec4(finalRgb, alpha);
    return;
  }

  // Enemy chassis mode (sh 7..10): crisp neon body + subtle dark contrast outline (stays clear over neon FX!) + elite/boss outer halo
  if (sh >= 7 && sh <= 10) {
    float fill = 1.0 - smoothstep(-0.05, 0.05, d);
    float edge = 1.0 - smoothstep(-0.02, 0.09, abs(d));
    float darkRim = (1.0 - smoothstep(0.02, 0.16, d)) * (1.0 - fill);
    float glow = exp(-max(0.0, d) * 4.8) * 0.48 * vGlow;
    vec3 col = mix(vCoreCol, vRimCol, clamp(edge * 1.18, 0.0, 1.0));
    if (vExtra >= 1.0) {
      float halo = exp(-abs(length(p) - 1.08) * 20.0);
      col += mix(vec3(1.0, 0.85, 0.25), vec3(1.0, 0.2, 0.45), step(1.5, vExtra)) * halo;
    }
    vec3 finalCol = mix(vec3(0.02, 0.03, 0.08), col + vRimCol * glow * 0.45, fill);
    float alpha = clamp(max(max(fill, darkRim * 0.85), glow * 0.8), 0.0, 1.0) * vAlpha;
    if (alpha < 0.01) discard;
    outColor = vec4(finalCol, alpha);
    return;
  }

  // Refined Player Astral Danmaku & VFX:
  // Crisp symmetrical jewel geometry with tightly restrained glow/bloom (never washes out into blinding fog!).
  float aa = max(fwidth(d), 0.020);
  float body = 1.0 - smoothstep(-aa, aa, d);
  float rimStroke = (1.0 - smoothstep(0.018, 0.072, abs(d + 0.03))) * body;
  float core = (1.0 - smoothstep(-0.34, -0.07, d)) * body;
  // Tight, clean halo hugging the contour rather than a wide foggy bloom cloud
  float halo = exp(-max(0.0, d) * 7.8) * mix(0.16, 0.24, uCoreMix) * min(vGlow, 1.15);
  float bloom = uBloomBoost > 0.01
    ? exp(-max(0.0, d) * 4.2) * mix(0.05, 0.09, uCoreMix) * min(vGlow, 1.15) * uBloomBoost
    : 0.0;

  vec3 coreTint = mix(vRimCol, vCoreCol, uPremultiply > 0.5 ? mix(0.35, 0.94, uCoreMix) : 1.0);
  vec3 rimHighlight = mix(vRimCol, vCoreCol, mix(0.42, 0.78, uCoreMix));
  vec3 bodyCol = mix(vRimCol, coreTint, clamp(core * 0.88 + innerAccent * 0.52, 0.0, 1.0));
  bodyCol = mix(bodyCol, rimHighlight, rimStroke * 0.48);

  float outerAlpha = halo + bloom;
  float a = clamp(max(body * 0.92, outerAlpha) * vAlpha, 0.0, 1.0);
  if (a < 0.01) discard;
  vec3 rgb = mix(vRimCol, bodyCol, body) * (0.94 + core * mix(0.06, 0.16, uCoreMix));
  rgb = min(rgb, vec3(1.12));
  outColor = vec4(uPremultiply > 0.5 ? rgb * a : rgb, a);
}
`;

// ---- Dedicated Procedural Prism Beam & Fractal Lightning Ribbon Shader ----

export const BEAM_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec3 aCoreCol;
layout(location = 3) in vec3 aRimCol;
layout(location = 4) in vec2 aAlphaMode;

uniform vec2 uResolution;
uniform vec2 uArenaOffset;
uniform float uScale;
uniform vec2 uShake;

out vec2 vUv;
out vec3 vCoreCol;
out vec3 vRimCol;
out float vAlpha;
out float vMode;

void main() {
  vUv = aUv;
  vCoreCol = aCoreCol;
  vRimCol = aRimCol;
  vAlpha = aAlphaMode.x;
  vMode = aAlphaMode.y;
  vec2 px = uArenaOffset + aPos * uScale + uShake;
  vec2 ndc = (px / uResolution) * 2.0 - 1.0;
  ndc.y = -ndc.y;
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`;

export const BEAM_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
in vec3 vCoreCol;
in vec3 vRimCol;
in float vAlpha;
in float vMode;

uniform float uBloomBoost;

out vec4 outColor;

void main() {
  float d = abs(vUv.y);
  if (d >= 1.0) discard;

  float endCap = smoothstep(0.0, 0.03, vUv.x) * (1.0 - smoothstep(0.97, 1.0, vUv.x));

  if (vMode < 0.5) {
    // CASCADING PRISM BEAM (Luminous Amber-Gold / Crimson / Amethyst Optical Laser — Screen Blend!)
    float hotCore = exp(-d * d * 42.0);
    float innerLaser = 1.0 - smoothstep(0.08, 0.38, d);
    float outerSheath = exp(-d * 2.9) * (0.82 + 0.24 * uBloomBoost);
    vec3 col = vRimCol * (outerSheath * 1.05 + innerLaser * 0.48) + vCoreCol * (innerLaser * 0.42 + hotCore * 0.92);
    float a = clamp((outerSheath * 0.78 + hotCore * 0.94) * vAlpha * (0.45 + 0.55 * endCap), 0.0, 1.0);
    outColor = vec4(col * a, a);
  } else if (vMode < 1.5) {
    // HIGH-VOLTAGE FRACTAL LIGHTNING (Electric Cobalt-Blue / Cyan Arc — Screen Blend!)
    float core = exp(-d * d * 36.0);
    float corona = exp(-d * 2.5) * (0.86 + 0.24 * uBloomBoost);
    vec3 col = vRimCol * (corona * 1.12) + vCoreCol * (core * 0.92);
    float a = clamp((corona * 0.78 + core * 0.94) * vAlpha, 0.0, 1.0);
    outColor = vec4(col * a, a);
  } else if (vMode < 2.5) {
    // ORBITAL DAWN PRISM / RAINBOW STAR COLUMN
    float core = exp(-d * d * 16.0);
    float rail = exp(-abs(d - 0.55) * 18.0) * 0.62;
    float sheath = exp(-d * 2.3) * (0.78 + 0.26 * uBloomBoost);
    vec3 col = vRimCol * (sheath + rail) + vCoreCol * core * 0.92;
    float a = clamp((sheath * 0.80 + core * 0.92 + rail * 0.68) * vAlpha, 0.0, 1.0);
    outColor = vec4(col * a, a);
  } else {
    // SILKY TAPERED LUMINOUS RIBBON TRAIL (vUv.x: 0 = bullet head, 1 = wispy tail! Restrained bloom!)
    float taper = 1.0 - vUv.x;
    float halfW = max(0.06, taper);
    if (d > halfW) discard;
    float nd = d / halfW;
    float ribbonCore = exp(-nd * nd * 11.0);
    float ribbonBody = 1.0 - smoothstep(0.28, 0.92, nd);
    float ribbonGlow = exp(-nd * 3.6) * (0.34 + 0.12 * uBloomBoost);
    vec3 col = mix(vRimCol, vCoreCol, ribbonCore * 0.72);
    float a = clamp((ribbonBody * 0.46 + ribbonCore * 0.52 + ribbonGlow * 0.24) * taper * taper * vAlpha, 0.0, 0.72);
    outColor = vec4(col * a, a);
  }
}
`;

// ---- Dedicated Transparent Neon Line-Art Sprite Shader (Route A Textured Channel) ----

export const SPRITE_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aQuad; // -1..1

uniform vec2 uResolution;
uniform vec2 uArenaOffset;
uniform float uScale;
uniform vec2 uShake;
uniform vec4 uRect;   // pivotWorldX, pivotWorldY, partWidth, partHeight (in arena space)
uniform vec2 uPivot;  // [px, py] in [0..1] (0.5, 0.5 for centered fallback)
uniform vec4 uUvRect; // [u0, v0, uW, vH] in [0..1] (0, 0, 1, 1 for single-image fallback)
uniform float uRotation;

out vec2 vUv;

void main() {
  // Arena +Y points downward (aQuad.y = -1 is top of character -> unit.y = 0 top of PNG, UNPACK_FLIP_Y_WEBGL = 0)
  vec2 unit = aQuad * 0.5 + 0.5;
  vUv = uUvRect.xy + unit * uUvRect.zw;
  vec2 local = (unit - uPivot) * uRect.zw;
  float c = cos(uRotation);
  float s = sin(uRotation);
  vec2 rotated = vec2(local.x * c - local.y * s, local.x * s + local.y * c);
  vec2 world = uRect.xy + rotated;
  vec2 px = uArenaOffset + world * uScale + uShake;
  vec2 ndc = (px / uResolution) * 2.0 - 1.0;
  ndc.y = -ndc.y;
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`;

export const SPRITE_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;

uniform sampler2D uTex;
uniform float uAlpha;
uniform float uBackdropScale; // 0.0 = pure hollow transparent line-art; 1.0 = full authored color/pixel sprite
uniform float uHitFlash;      // 0..1 bright white-gold impact flash
uniform float uShock;         // 0..1 electric blue shock tint
uniform float uBloomBoost;    // 0..1 selective glow boost on luminous linework
uniform float uTime;
uniform vec4 uTint;           // rgb = solid theme tint color, a = blend factor (0 = normal sprite, 1 = silhouette afterimage)

out vec4 outColor;

void main() {
  vec4 tex = texture(uTex, vUv);
  if (tex.a < 0.01) discard;

  // Solid theme-tinted translucent silhouette mode for crisp Touhou pixel afterimage trails
  if (uTint.a > 0.01) {
    vec3 tinted = mix(tex.rgb, uTint.rgb, uTint.a);
    outColor = vec4(tinted, clamp(tex.a * uAlpha, 0.0, 1.0));
    return;
  }

  // Separate luminous highlights from dark ink strokes so bloom/pulse enhances glow without washing out dark outlines
  float lum = max(tex.r, max(tex.g, tex.b));
  float lineMask = smoothstep(0.14, 0.34, lum);
  float glowMask = smoothstep(0.55, 0.92, lum);

  // When uBackdropScale == 1.0, preserve exact authored pixel art alpha & crisp dark outlines
  float effectiveAlpha = tex.a * mix(uBackdropScale, 1.0, lineMask) * uAlpha;
  if (effectiveAlpha < 0.01) discard;

  // Subtle astral shimmer strictly on bright edges/highlights (never distorts pixel palette!)
  float pulse = 1.0 + (0.025 + 0.025 * uBloomBoost) * sin(uTime * 4.5 + vUv.y * 5.0) * glowMask;
  vec3 rgb = tex.rgb * pulse;

  // Selective soft bloom lift on brightest glowing marks/rims only
  rgb += tex.rgb * glowMask * 0.08 * uBloomBoost;

  // Subtle shock tint & gentle hit shimmer — preserves rich character colors while keeping impact readable!
  if (uShock > 0.01) {
    rgb = mix(rgb, vec3(0.42, 0.82, 1.0), uShock * (0.08 + 0.14 * lineMask));
  }
  if (uHitFlash > 0.01) {
    rgb = mix(rgb, vec3(1.0, 0.98, 0.92), uHitFlash * (0.06 + 0.13 * lineMask));
    rgb += vec3(0.04, 0.038, 0.03) * uHitFlash * glowMask;
  }

  outColor = vec4(rgb, clamp(effectiveAlpha, 0.0, 1.0));
}
`;
