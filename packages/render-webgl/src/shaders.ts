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

void main() {
  vec2 p = vLocal;
  int sh = int(vShape + 0.5);

  // Special Shape 11: Procedural Polar Magic Circle (Sigil)!
  if (sh == 11) {
    float r = length(p);
    if (r > 1.35) discard;
    float ang = atan(p.y, p.x);
    float outerRing = exp(-abs(r - 0.95) * 32.0) + exp(-abs(r - 0.82) * 38.0) * 0.7;
    float innerRing = exp(-abs(r - 0.45) * 28.0) * 0.65;
    float sides = max(3.0, vExtra > 0.5 ? vExtra : 5.0);
    float poly1 = exp(-abs(sdPolygon(p, 0.80, sides)) * 28.0);
    vec2 pRot = vec2(p.x * cos(3.14159 / sides) - p.y * sin(3.14159 / sides),
                     p.x * sin(3.14159 / sides) + p.y * cos(3.14159 / sides));
    float poly2 = exp(-abs(sdPolygon(pRot, 0.80, sides)) * 28.0) * 0.8;
    float ticks = smoothstep(0.78, 0.95, cos(ang * 24.0)) * exp(-abs(r - 0.885) * 26.0) * 0.75;
    float pattern = clamp(outerRing + innerRing + poly1 + poly2 + ticks, 0.0, 1.6);
    float radialSoft = exp(-r * r * 1.4) * 0.16;
    vec3 col = mix(vRimCol, vCoreCol, clamp(pattern * 0.65, 0.0, 1.0));
    float a = clamp((pattern + radialSoft) * vAlpha, 0.0, 1.0);
    if (a < 0.01) discard;
    vec3 rgb = col * (0.82 + vGlow * 0.35);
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

  // Standard SDF shapes
  float d = 1.0;
  if (sh == 0) {
    d = length(p) - 0.68;
  } else if (sh == 1) {
    d = length(vec2(p.x * 0.92, p.y * 1.55)) - 0.62;
  } else if (sh == 2) {
    d = sdBox(p, vec2(0.56, 0.42)) - 0.14;
  } else if (sh == 3) {
    d = sdStar5(p, 0.82, 0.46);
  } else if (sh == 4) {
    vec2 q = p;
    q.x += 0.10;
    float base = length(vec2(q.x * 0.95, q.y * (1.28 - 0.35 * q.x))) - 0.62;
    float notch = length(vec2(q.x - 0.62, q.y * 1.4)) - 0.24;
    d = max(base, -notch);
  } else if (sh == 5) {
    float outer = length(p) - 0.78;
    float cut = length(p - vec2(0.28, 0.0)) - 0.64;
    d = max(outer, -cut);
  } else if (sh == 6) {
    d = (abs(p.x) * 0.9 + abs(p.y) * 1.1) - 0.72;
  } else if (sh == 7) {
    // Triangle: sharp tip pointing strictly along +X!
    d = sdPolygon(vec2(-p.x, p.y), 0.65, 3.0);
  } else if (sh == 8) {
    d = sdPolygon(p, 0.72, 5.0);
  } else if (sh == 9) {
    d = sdPolygon(p, 0.74, 6.0);
  } else if (sh == 10) {
    d = sdPolygon(p, 0.78, 8.0);
  } else {
    d = sdBox(p, vec2(0.54, 0.54)) - 0.08;
  }

  // Hostile bullet mode (vExtra == 1.0): Thick pitch-black contrast halo + blazing Red/Orange rim + gleaming white jewel core!
  if (vExtra > 0.5 && vExtra < 1.5 && (sh == 0 || sh == 13 || sh == 6)) {
    float fill = 1.0 - smoothstep(-0.04, 0.06, d);
    float darkOutline = (1.0 - smoothstep(0.02, 0.34, d)) * (1.0 - fill);
    float hotCore = 1.0 - smoothstep(-0.46, -0.18, d);
    vec3 col = mix(vRimCol, vCoreCol, hotCore);
    vec3 finalRgb = mix(vec3(0.02, 0.0, 0.02), col, fill);
    float alpha = max(fill, darkOutline * 0.98) * vAlpha;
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

  // Luminous Player Astral Danmaku & VFX:
  // At 100% (uCoreMix = 1.0): full original dazzling brightness & hot jewel core.
  // When dragged down (uCoreMix -> 0.25): softer saturated core & reduced presence.
  float body = 1.0 - smoothstep(-0.06, 0.08, d);
  float core = 1.0 - smoothstep(-0.36, -0.06, d);
  float halo = exp(-max(0.0, d) * (4.6 - min(1.4, vGlow * 0.45))) * mix(0.38, 0.52, uCoreMix) * vGlow;
  float bloom = uBloomBoost > 0.01 ? exp(-max(0.0, d) * 2.15) * mix(0.14, 0.24, uCoreMix) * vGlow * uBloomBoost : 0.0;
  vec3 coreTint = mix(vRimCol, vCoreCol, uPremultiply > 0.5 ? mix(0.28, 1.0, uCoreMix) : 1.0);
  vec3 col = mix(vRimCol, coreTint, core);
  float a = clamp(max(body, halo + bloom) * vAlpha, 0.0, 1.0);
  if (a < 0.01) discard;
  float hotCore = mix(0.18, 0.55, uCoreMix);
  vec3 rgb = col * (0.85 + body * 0.22 + core * hotCore) + vRimCol * bloom * 0.72;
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
    // SILKY TAPERED LUMINOUS RIBBON TRAIL (vUv.x: 0 = bullet head, 1 = wispy tail!)
    float taper = 1.0 - vUv.x;
    float halfW = max(0.06, taper);
    if (d > halfW) discard;
    float nd = d / halfW;
    float ribbonCore = exp(-nd * nd * 9.0);
    float ribbonGlow = exp(-nd * 2.3) * (0.72 + 0.28 * uBloomBoost);
    vec3 col = mix(vRimCol, vCoreCol, ribbonCore * 0.58);
    float a = clamp((ribbonGlow * 0.70 + ribbonCore * 0.55) * taper * taper * vAlpha, 0.0, 0.88);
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
uniform float uBackdropScale; // 0.0 = pure hollow transparent line-art; 1.0 = readable dark glass backing
uniform float uHitFlash;      // 0..1 bright white-gold impact flash
uniform float uShock;         // 0..1 electric blue shock tint
uniform float uBloomBoost;    // 0..1 selective glow boost on luminous linework
uniform float uTime;

out vec4 outColor;

void main() {
  vec4 tex = texture(uTex, vUv);
  if (tex.a < 0.01) discard;

  // Separate luminous highlights from dark ink strokes so bloom/pulse enhances glow without washing out dark eyelashes
  float lum = max(tex.r, max(tex.g, tex.b));
  float lineMask = smoothstep(0.14, 0.34, lum);
  float glowMask = smoothstep(0.55, 0.92, lum);

  // When uBackdropScale == 1.0 (default frosted/translucent mode), preserve exact authored alpha & crisp dark eyelashes
  float effectiveAlpha = tex.a * mix(uBackdropScale, 1.0, lineMask) * uAlpha;
  if (effectiveAlpha < 0.01) discard;

  // Subtle astral shimmer strictly on bright edges/highlights (never washes out dark comic eyelashes!)
  float pulse = 1.0 + (0.04 + 0.04 * uBloomBoost) * sin(uTime * 4.5 + vUv.y * 5.0) * glowMask;
  vec3 rgb = tex.rgb * pulse;

  // Selective soft bloom lift on brightest glowing marks/rims only
  rgb += tex.rgb * glowMask * 0.10 * uBloomBoost;

  // Shock electric tint & hit impact flash (preserves silhouette readability)
  if (uShock > 0.01) {
    rgb = mix(rgb, vec3(0.35, 0.78, 1.0), uShock * (0.35 + 0.45 * lineMask));
  }
  if (uHitFlash > 0.01) {
    rgb = mix(rgb, vec3(1.0, 0.96, 0.82), uHitFlash * (0.28 + 0.65 * lineMask));
  }

  outColor = vec4(rgb, clamp(effectiveAlpha, 0.0, 1.0));
}
`;
