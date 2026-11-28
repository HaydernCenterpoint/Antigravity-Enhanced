/* Antigravity Atelier - WebGL2 Real-Time Wallpaper Scene & Audio-Reactive Renderer (Zero Deps, Safe DOM API) */
(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : window);
  if (!G || !G.document) return;

  const MAX_CANVAS_W = 1920;
  const MAX_CANVAS_H = 1080;
  const ECO_MAX_CANVAS_W = 1920;
  const ECO_MAX_CANVAS_H = 1080;
  const MAX_PARTICLES_PER_SYS = 420;
  const PREWARM_SECONDS = 4.0;
  const PREWARM_DT = 0.1;
  const AUDIO_BAND_COUNT = 64;
  const AUDIO_STALE_MS = 1800;

  const FULLSCREEN_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUv;
out vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

  const LAYER_COMPOSITE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aLocal;
layout(location = 1) in vec2 aUv;
uniform vec2 uOrtho;
uniform vec2 uOrigin;
uniform vec2 uSize;
uniform vec2 uScale;
uniform float uRotation;
uniform vec2 uCamOffset;
uniform float uCamZoom;
uniform vec4 uUvRect;
out vec2 vUv;
void main() {
  vec2 p = aLocal * uSize * uScale;
  float c = cos(uRotation);
  float s = sin(uRotation);
  vec2 rot = vec2(p.x * c - p.y * s, p.x * s + p.y * c);
  vec2 world = uOrigin + rot;
  vec2 center = uOrtho * 0.5;
  vec2 camPos = (world - center) * uCamZoom + center + uCamOffset;
  vec2 ndc = vec2((camPos.x / uOrtho.x) * 2.0 - 1.0, 1.0 - (camPos.y / uOrtho.y) * 2.0);
  vUv = uUvRect.xy + aUv * uUvRect.zw;
  gl_Position = vec4(ndc, 0.0, 1.0);
}`;

  const LAYER_COMPOSITE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec3 uColor;
uniform float uAlpha;
uniform int uBlendMode;
uniform float uAudioGlow;
out vec4 fragColor;
void main() {
  vec4 tex = texture(uTex, vUv);
  vec3 rgb = tex.rgb * uColor;
  if (uAudioGlow > 0.001) {
    rgb += rgb * (uAudioGlow * 0.55);
  }
  float a = clamp(tex.a * uAlpha, 0.0, 1.0);
  if (uBlendMode == 2) {
    // Screen blending uses premultiplied RGB with blendFunc(ONE, ONE_MINUS_SRC_COLOR)
    fragColor = vec4(rgb * a, a);
  } else if (uBlendMode == 3) {
    // Multiply blending uses blendFunc(DST_COLOR, ZERO)
    fragColor = vec4(mix(vec3(1.0), rgb, a), 1.0);
  } else {
    fragColor = vec4(rgb, a);
  }
}`;

  const PARTICLE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aWorldPos;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec4 aColor;
uniform vec2 uOrtho;
uniform vec2 uCamOffset;
uniform float uCamZoom;
out vec2 vUv;
out vec4 vColor;
void main() {
  vec2 center = uOrtho * 0.5;
  vec2 camPos = (aWorldPos - center) * uCamZoom + center + uCamOffset;
  vec2 ndc = vec2((camPos.x / uOrtho.x) * 2.0 - 1.0, 1.0 - (camPos.y / uOrtho.y) * 2.0);
  vUv = aUv;
  vColor = aColor;
  gl_Position = vec4(ndc, 0.0, 1.0);
}`;

  const PARTICLE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
in vec4 vColor;
uniform sampler2D uTex;
out vec4 fragColor;
void main() {
  vec4 tex = texture(uTex, vUv);
  float a = tex.a * vColor.a;
  if (a <= 0.002) discard;
  fragColor = vec4(tex.rgb * vColor.rgb, a);
}`;

  const EFFECT_HEADER = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform sampler2D uMask;
uniform sampler2D uFlow;
uniform float uHasMask;
uniform float uHasFlow;
uniform float uTime;
uniform float uSpeed;
uniform float uStrength;
uniform float uScale;
uniform float uDirection;
uniform vec2 uResolution;
uniform vec2 uMouse;
uniform vec4 uUvRect;
uniform vec4 uMaskRect;
uniform vec4 uParams;
uniform float uAudioBass;
uniform float uAudioMid;
uniform float uAudioTreble;
uniform float uAudioBeat;
uniform float uAudioRms;
uniform float uAudioWeight;
out vec4 fragColor;
vec4 sampleSrc(vec2 uv) {
  vec2 c = clamp(uv, vec2(0.001), vec2(0.999));
  return texture(uTex, uUvRect.xy + c * uUvRect.zw);
}
vec4 sampleSrcWrap(vec2 uv) {
  vec2 w = fract(uv);
  return texture(uTex, uUvRect.xy + w * uUvRect.zw);
}
vec2 toMaskUv(vec2 uv) {
  vec2 sz = max(uMaskRect.zw, vec2(0.0001));
  return (uv - uMaskRect.xy) / sz;
}
float sampleMask(vec2 uv) {
  vec2 muv = toMaskUv(uv);
  if (muv.x < 0.0 || muv.x > 1.0 || muv.y < 0.0 || muv.y > 1.0) {
    return 0.0;
  }
  float m = uHasMask > 0.5 ? texture(uMask, muv).r : 1.0;
  if (uMaskRect.z < 0.999 || uMaskRect.w < 0.999) {
    float edge = smoothstep(0.0, 0.025, muv.x) * smoothstep(0.0, 0.025, 1.0 - muv.x)
               * smoothstep(0.0, 0.025, muv.y) * smoothstep(0.0, 0.025, 1.0 - muv.y);
    return m * edge;
  }
  return m;
}
vec2 sampleFlow(vec2 uv) {
  if (uHasFlow <= 0.5) {
    return vec2(cos(uDirection), sin(uDirection)) * 0.65;
  }
  vec2 muv = clamp(toMaskUv(uv), vec2(0.0), vec2(1.0));
  return (texture(uFlow, muv).rg - vec2(0.5)) * 2.0;
}
`;

  const EFFECT_BODIES = {
    waterripple: `void main() {
  float mask = sampleMask(vUv);
  if (mask <= 0.002) {
    fragColor = sampleSrc(vUv);
    return;
  }
  float audioBoost = 1.0 + (uAudioBass * 0.65 + uAudioBeat * 0.55) * uAudioWeight;
  float t = uTime * clamp(uSpeed, 0.05, 8.0);
  float sc = clamp(uScale, 0.15, 16.0);
  float amp = clamp(uStrength, 0.0, 2.0) * 0.0068 * mask * audioBoost;
  vec2 aspect = vec2(uResolution.x / max(1.0, uResolution.y), 1.0);
  vec2 p = vUv * aspect * (10.0 * sc);
  float w1 = sin(p.x * 1.15 + p.y * 0.65 + t * 2.1) + cos(p.y * 1.6 - p.x * 0.55 - t * 1.7);
  float w2 = sin((p.x * -0.75 + p.y * 1.35) * 1.65 + t * 2.8);
  float rDist = length((vUv - vec2(0.5, 0.35)) * aspect) * (14.0 * sc);
  float ring = sin(rDist - t * 2.6) * exp(-rDist * 0.045);
  vec2 mVec = (vUv - uMouse) * aspect;
  float mDist = length(mVec);
  float mRipple = sin(mDist * 46.0 - t * 5.2) * exp(-mDist * 7.5) * 0.65;
  vec2 disp = vec2(w1 * 0.45 + w2 * 0.35 + ring * 0.35, w2 * 0.50 - w1 * 0.30 + ring * 0.45) * amp;
  disp += (mVec / max(0.001, mDist)) * (mRipple * amp);
  vec4 col = sampleSrc(vUv + disp);
  float crest = smoothstep(0.55, 1.55, (w1 + w2 + ring) * 0.5) * (0.045 + uAudioTreble * 0.04 * uAudioWeight) * mask * clamp(uStrength, 0.0, 1.5);
  col.rgb += vec3(crest);
  fragColor = col;
}`,

    waterwaves: `void main() {
  float mask = sampleMask(vUv);
  if (mask <= 0.002) {
    fragColor = sampleSrc(vUv);
    return;
  }
  float audioBoost = 1.0 + (uAudioBass * 0.50 + uAudioMid * 0.35 + uAudioBeat * 0.35) * uAudioWeight;
  float t = uTime * clamp(uSpeed, 0.05, 8.0);
  float sc = clamp(uScale, 0.15, 16.0);
  float amp = clamp(uStrength, 0.0, 2.0) * 0.0075 * mask * audioBoost;
  vec2 dir = vec2(cos(uDirection), sin(uDirection));
  vec2 perp = vec2(-dir.y, dir.x);
  vec2 aspect = vec2(uResolution.x / max(1.0, uResolution.y), 1.0);
  vec2 p = vUv * aspect * (8.0 * sc);
  float along = dot(p, dir);
  float across = dot(p, perp);
  float waveA = sin(along * 1.4 - t * 2.2 + sin(across * 0.8 + t * 0.9) * 0.8);
  float waveB = cos(along * 2.3 + across * 1.1 - t * 3.1) * 0.5;
  vec2 disp = (dir * (waveA + waveB) + perp * (waveB * 0.55)) * amp;
  fragColor = sampleSrc(vUv + disp);
}`,

    waterflow: `void main() {
  float mask = sampleMask(vUv);
  if (mask <= 0.002) {
    fragColor = sampleSrc(vUv);
    return;
  }
  float audioBoost = 1.0 + (uAudioBass * 0.45 + uAudioRms * 0.25) * uAudioWeight;
  float t = uTime * clamp(uSpeed, 0.05, 6.0) * 0.45;
  float amp = clamp(uStrength, 0.0, 2.0) * 0.032 * mask * audioBoost;
  vec2 flow = sampleFlow(vUv);
  flow.y = -flow.y;
  float p0 = fract(t);
  float p1 = fract(t + 0.5);
  float blend = abs(2.0 * p0 - 1.0);
  vec4 c0 = sampleSrc(vUv - flow * (p0 * amp));
  vec4 c1 = sampleSrc(vUv - flow * (p1 * amp));
  fragColor = mix(c0, c1, blend);
}`,

    shake: `void main() {
  float mask = sampleMask(vUv);
  if (mask <= 0.002) {
    fragColor = sampleSrc(vUv);
    return;
  }
  float audioBoost = 1.0 + (uAudioBass * 0.55 + uAudioBeat * 0.65) * uAudioWeight;
  float t = uTime * clamp(uSpeed, 0.05, 8.0);
  float sc = clamp(uScale, 0.2, 12.0);
  float amp = clamp(uStrength, 0.0, 2.0) * 0.0085 * mask * audioBoost;
  vec2 dir = uHasFlow > 0.5 ? sampleFlow(vUv) : vec2(cos(uDirection), sin(uDirection));
  if (length(dir) < 0.01) dir = vec2(1.0, 0.35);
  dir.y = -dir.y;
  float phase = (vUv.x * 3.1 + vUv.y * 4.3) * sc;
  float sway = sin(t * 1.9 + phase) * 0.65 + sin(t * 3.3 - phase * 0.7) * 0.35;
  vec2 perp = vec2(-dir.y, dir.x);
  float sway2 = cos(t * 1.45 + phase * 1.15) * 0.35;
  vec2 disp = (dir * sway + perp * sway2) * amp;
  fragColor = sampleSrc(vUv + disp);
}`,

    foliagesway: `void main() {
  float mask = sampleMask(vUv);
  if (mask <= 0.002) {
    fragColor = sampleSrc(vUv);
    return;
  }
  float audioBoost = 1.0 + (uAudioMid * 0.35 + uAudioBass * 0.25) * uAudioWeight;
  float t = uTime * clamp(uSpeed, 0.05, 8.0);
  float sc = clamp(uScale, 0.2, 12.0);
  float amp = clamp(uStrength, 0.0, 2.0) * 0.010 * mask * audioBoost;
  float gust = 0.65 + 0.35 * sin(t * 0.55 + vUv.x * 2.2);
  float w1 = sin(t * 2.0 + vUv.x * 5.0 * sc + vUv.y * 3.0 * sc);
  float w2 = cos(t * 3.1 - vUv.x * 3.5 * sc + vUv.y * 6.0 * sc) * 0.4;
  vec2 disp = vec2((w1 + w2) * gust, (w2 * 0.55) * gust) * amp;
  fragColor = sampleSrc(vUv + disp);
}`,

    scroll: `void main() {
  float mask = sampleMask(vUv);
  if (mask <= 0.002) {
    fragColor = sampleSrc(vUv);
    return;
  }
  float t = uTime * clamp(uSpeed, 0.01, 10.0);
  vec2 vel = vec2(cos(uDirection), sin(uDirection)) * (0.055 * clamp(uStrength, 0.05, 4.0));
  vec4 baseCol = sampleSrc(vUv);
  vec4 scrollCol = sampleSrcWrap(vUv + vel * t);
  fragColor = mix(baseCol, scrollCol, mask);
}`,

    pulse: `void main() {
  float mask = sampleMask(vUv);
  vec4 col = sampleSrc(vUv);
  if (mask <= 0.002) {
    fragColor = col;
    return;
  }
  float t = uTime * clamp(uSpeed, 0.05, 10.0);
  float wave = 0.5 + 0.5 * sin(t * 2.4 + vUv.x * 0.5);
  float audioPulse = (uAudioBass * 0.60 + uAudioBeat * 0.80 + uAudioRms * 0.25) * uAudioWeight;
  float amt = clamp(uStrength, 0.0, 2.0) * 0.38 * mask;
  float drive = clamp(wave + audioPulse, 0.0, 1.85);
  col.rgb *= (1.0 - amt * 0.28) + amt * 1.05 * drive;
  col.rgb += col.rgb * (amt * 0.28 * drive + audioPulse * 0.22 * mask);
  fragColor = vec4(min(col.rgb, vec3(1.0)), col.a);
}`,

    godrays: `void main() {
  float mask = sampleMask(vUv);
  vec4 col = sampleSrc(vUv);
  if (mask <= 0.002) {
    fragColor = col;
    return;
  }
  float audioBoost = 1.0 + (uAudioTreble * 0.55 + uAudioBeat * 0.65 + uAudioRms * 0.25) * uAudioWeight;
  float t = uTime * clamp(uSpeed, 0.05, 6.0);
  float sc = clamp(uScale, 0.25, 8.0);
  vec2 dir = vec2(cos(uDirection - 0.785), sin(uDirection - 0.785));
  vec2 perp = vec2(-dir.y, dir.x);
  float coord = dot(vUv - vec2(0.5), perp) * (7.0 * sc);
  float along = clamp(dot(vUv, dir) * 0.8 + 0.2, 0.0, 1.0);
  float beam1 = pow(max(0.0001, 0.5 + 0.5 * sin(coord + t * 0.55)), 3.0);
  float beam2 = pow(max(0.0001, 0.5 + 0.5 * sin(coord * 1.73 - t * 0.38 + 1.4)), 4.0);
  float falloff = smoothstep(0.0, 0.85, vUv.y) * (0.45 + 0.55 * along);
  float rays = (beam1 * 0.65 + beam2 * 0.55) * falloff * mask * clamp(uStrength, 0.0, 2.0) * 0.22 * audioBoost;
  vec3 rayTint = mix(vec3(1.0, 0.96, 0.86), col.rgb + vec3(0.35), 0.35);
  col.rgb += rayTint * rays;
  fragColor = vec4(min(col.rgb, vec3(1.0)), col.a);
}`,

    spin: `void main() {
  float mask = sampleMask(vUv);
  if (mask <= 0.002) {
    fragColor = sampleSrc(vUv);
    return;
  }
  float angle = uTime * clamp(uSpeed, -10.0, 10.0) * clamp(uStrength, 0.05, 4.0) * 0.65 * mask;
  vec2 aspect = vec2(uResolution.x / max(1.0, uResolution.y), 1.0);
  vec2 center = uMaskRect.xy + uMaskRect.zw * 0.5;
  vec2 p = (vUv - center) * aspect;
  float c = cos(angle);
  float s = sin(angle);
  vec2 rot = vec2(p.x * c - p.y * s, p.x * s + p.y * c) / aspect + center;
  vec4 baseCol = sampleSrc(vUv);
  vec4 spinCol = sampleSrc(rot);
  fragColor = mix(baseCol, spinCol, mask);
}`,

    depthparallax: `void main() {
  float depth = uHasMask > 0.5 ? sampleMask(vUv) : (0.5 + 0.5 * (1.0 - vUv.y));
  float t = uTime * clamp(uSpeed, 0.05, 4.0);
  vec2 breath = vec2(sin(t * 0.45) * 0.16, cos(t * 0.35) * 0.12);
  vec2 mOff = (uMouse - vec2(0.5)) * 0.75 + breath;
  float audioAmp = 1.0 + uAudioBass * 0.35 * uAudioWeight;
  float amp = clamp(uStrength, 0.0, 2.0) * 0.018 * audioAmp;
  vec2 disp = mOff * ((depth - 0.5) * amp);
  fragColor = sampleSrc(vUv + disp);
}`,

    filmgrain: `void main() {
  float mask = sampleMask(vUv);
  vec4 col = sampleSrc(vUv);
  float frame = floor(uTime * 24.0 * clamp(uSpeed, 0.2, 4.0));
  vec2 p = floor(vUv * uResolution * 0.5) + vec2(frame * 13.37, frame * 7.13);
  float h = fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
  float grain = (h - 0.5) * 0.075 * clamp(uStrength, 0.0, 2.0) * mask;
  col.rgb = clamp(col.rgb + vec3(grain), 0.0, 1.0);
  fragColor = col;
}`,

    blur: `void main() {
  float mask = sampleMask(vUv);
  vec4 col = sampleSrc(vUv);
  if (mask <= 0.002) {
    fragColor = col;
    return;
  }
  float rad = clamp(uStrength, 0.0, 2.0) * (1.5 + uAudioBeat * 1.4 * uAudioWeight) * mask;
  vec2 px = vec2(rad) / max(uResolution, vec2(1.0));
  vec4 acc = col * 0.28;
  acc += sampleSrc(vUv + vec2(px.x, 0.0)) * 0.12;
  acc += sampleSrc(vUv - vec2(px.x, 0.0)) * 0.12;
  acc += sampleSrc(vUv + vec2(0.0, px.y)) * 0.12;
  acc += sampleSrc(vUv - vec2(0.0, px.y)) * 0.12;
  acc += sampleSrc(vUv + px * 0.7) * 0.06;
  acc += sampleSrc(vUv - px * 0.7) * 0.06;
  acc += sampleSrc(vUv + vec2(px.x, -px.y) * 0.7) * 0.06;
  acc += sampleSrc(vUv + vec2(-px.x, px.y) * 0.7) * 0.06;
  fragColor = mix(col, acc, mask);
}`,

    tint: `void main() {
  float mask = sampleMask(vUv);
  vec4 col = sampleSrc(vUv);
  if (mask <= 0.002) {
    fragColor = col;
    return;
  }
  float t = uTime * clamp(uSpeed, 0.05, 6.0);
  float luma = dot(col.rgb, vec3(0.299, 0.587, 0.114));
  float wave = 0.5 + 0.5 * sin(t * 1.6);
  float audioBoost = (uAudioBass * 0.45 + uAudioBeat * 0.55) * uAudioWeight;
  vec3 tintCol = length(uParams.rgb) > 0.05 ? uParams.rgb : mix(col.rgb, vec3(1.0, 0.94, 0.88), 0.35);
  float mixAmt = clamp(uStrength, 0.0, 1.5) * 0.22 * mask * (0.55 + 0.45 * wave + audioBoost);
  col.rgb = mix(col.rgb, col.rgb * 0.75 + tintCol * (0.45 + luma * 0.55), clamp(mixAmt, 0.0, 0.65));
  fragColor = vec4(min(col.rgb, vec3(1.0)), col.a);
}`,

    blend: `void main() {
  float mask = sampleMask(vUv);
  vec4 col = sampleSrc(vUv);
  if (mask <= 0.002) {
    fragColor = col;
    return;
  }
  float t = uTime * clamp(uSpeed, 0.05, 6.0);
  float shimmer = 0.5 + 0.5 * sin(t * 2.0 + vUv.x * 3.0 + vUv.y * 2.0);
  float audioBoost = (uAudioMid * 0.45 + uAudioBeat * 0.60) * uAudioWeight;
  float glow = clamp(uStrength, 0.0, 2.0) * 0.18 * mask * (shimmer * 0.7 + audioBoost);
  col.rgb += col.rgb * glow;
  fragColor = vec4(min(col.rgb, vec3(1.0)), col.a);
}`,

    perspective: `void main() {
  float t = uTime * clamp(uSpeed, 0.05, 4.0);
  vec2 shift = (uMouse - vec2(0.5)) * 0.75 + vec2(sin(t * 0.4) * 0.15, cos(t * 0.32) * 0.10);
  float amp = clamp(uStrength, 0.0, 1.5) * 0.022;
  vec2 centered = vUv - vec2(0.5);
  float tilt = 1.0 + dot(centered, shift) * amp * 2.2;
  vec2 warped = centered / max(0.85, tilt) + vec2(0.5);
  fragColor = sampleSrc(warped);
}`,

    audioglow: `void main() {
  float mask = sampleMask(vUv);
  vec4 col = sampleSrc(vUv);
  float energy = (uAudioBass * 0.55 + uAudioBeat * 0.75 + uAudioRms * 0.30) * uAudioWeight;
  if (mask <= 0.002 || energy <= 0.002) {
    fragColor = col;
    return;
  }
  float luma = dot(col.rgb, vec3(0.299, 0.587, 0.114));
  float brightMask = smoothstep(0.28, 0.92, luma) * mask;
  col.rgb += col.rgb * (brightMask * energy * clamp(uStrength, 0.1, 2.0) * 0.55);
  fragColor = vec4(min(col.rgb, vec3(1.0)), col.a);
}`,
  };

  // Alias common WE effect names onto our shader bodies cleanly
  const EFFECT_TYPE_ALIASES = {
    water: 'waterwaves',
    ripple: 'waterripple',
    flow: 'waterflow',
    foliage: 'foliagesway',
    sway: 'foliagesway',
    rays: 'godrays',
    lightshafts: 'godrays',
    grain: 'filmgrain',
    parallax: 'depthparallax',
    audiopulse: 'audioglow',
    bloom: 'pulse',
    glow: 'pulse',
  };

  // Dedicated high-aesthetic WebGL2 Audio Visualizer Shader (Bars / Ring / Ambient Glow)
  const AUDIO_VIZ_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uAudioTex;
uniform vec2 uResolution;
uniform float uTime;
uniform int uVizMode;
uniform int uVizPos;
uniform float uBarCount;
uniform float uOpacity;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uAudioBass;
uniform float uAudioMid;
uniform float uAudioTreble;
uniform float uAudioBeat;
uniform float uAudioRms;
uniform vec2 uMouse;
out vec4 fragColor;

float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + vec2(r);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

vec2 sampleBand(float normIdx) {
  float u = clamp(normIdx, 0.008, 0.992);
  vec4 s = texture(uAudioTex, vec2(u, 0.5));
  return s.rg; // r = smoothed magnitude, g = floating peak
}

void main() {
  if (uOpacity <= 0.002 || uVizMode <= 0) {
    discard;
  }
  vec2 aspect = vec2(uResolution.x / max(1.0, uResolution.y), 1.0);
  vec3 outCol = vec3(0.0);
  float outAlpha = 0.0;

  if (uVizMode == 1) {
    // Sleek translucent rounded spectrum bars
    float count = clamp(uBarCount, 16.0, 64.0);
    float marginX = uVizPos == 2 ? 0.03 : 0.09;
    float spanX = 1.0 - marginX * 2.0;
    float xRel = (vUv.x - marginX) / max(0.001, spanX);

    // Subtle ambient floor glow along baseline
    float baseLineY = uVizPos == 1 ? 0.50 : 0.048;
    float distBase = abs(vUv.y - baseLineY);
    float floorFade = smoothstep(0.0, 0.14, xRel) * smoothstep(1.0, 0.86, xRel);
    float floorGlow = exp(-distBase * 24.0) * floorFade * (0.12 + uAudioBass * 0.24 + uAudioBeat * 0.16);
    vec3 floorCol = mix(uColorA, uColorB, clamp(xRel, 0.0, 1.0));
    outCol += floorCol * floorGlow;
    outAlpha = max(outAlpha, floorGlow * 0.65);

    if (xRel >= 0.0 && xRel <= 1.0) {
      float fIdx = xRel * count;
      float slot = floor(fIdx);
      float localX = fract(fIdx) - 0.5;
      float normSlot = (slot + 0.5) / count;

      // Slight perceptual taper on extreme ends for balanced silhouette
      float edgeTaper = 0.78 + 0.22 * sin(normSlot * 3.14159265);
      // For centered mirror mode, map low frequencies toward center & treble outward symmetrically
      float freqCoord = uVizPos == 1
        ? abs(normSlot * 2.0 - 1.0) * 0.88 + 0.02
        : normSlot * 0.90 + 0.02;
      vec2 sp = sampleBand(freqCoord);
      float mag = clamp(sp.x * edgeTaper, 0.0, 1.0);
      float peak = clamp(sp.y * edgeTaper, 0.0, 1.0);

      float maxBarH = uVizPos == 1 ? 0.155 : 0.215;
      float minBarH = 0.0055;
      float barH = minBarH + pow(max(mag, 0.0001), 0.92) * maxBarH;
      float peakH = minBarH + pow(max(peak, 0.0001), 0.92) * maxBarH;

      float cellW = (spanX / count) * aspect.x;
      float barHalfW = cellW * 0.31;
      float pxX = localX * cellW;
      float radius = min(barHalfW * 0.92, 0.006);

      if (uVizPos == 1) {
        // Center mirrored pill bars
        float dy = vUv.y - baseLineY;
        float dBar = sdRoundBox(vec2(pxX, dy), vec2(barHalfW, barH), radius);
        float aa = max(1.4 / max(1.0, uResolution.y), 0.0012);
        float fill = 1.0 - smoothstep(-aa, aa, dBar);
        float halo = exp(-max(0.0, dBar) * 75.0) * (0.24 + mag * 0.30);

        float gradT = clamp(abs(dy) / max(0.01, barH), 0.0, 1.0);
        vec3 col = mix(uColorA, uColorB, clamp(normSlot * 0.45 + gradT * 0.55, 0.0, 1.0));
        col += vec3(0.22) * (gradT * (0.35 + uAudioBeat * 0.45));

        float aBar = fill * (0.58 + mag * 0.24) + halo * 0.42;
        outCol += col * aBar;
        outAlpha = max(outAlpha, clamp(aBar, 0.0, 0.88));
      } else {
        // Bottom anchored bars + peak cap + soft glass reflection
        float dy = vUv.y - baseLineY;
        float aa = max(1.4 / max(1.0, uResolution.y), 0.0012);

        if (dy >= -0.045) {
          // Main bar body centered at y = barH * 0.5
          float dBar = sdRoundBox(vec2(pxX, dy - barH * 0.5), vec2(barHalfW, barH * 0.5), radius);
          float fill = 1.0 - smoothstep(-aa, aa, dBar);
          float halo = exp(-max(0.0, dBar) * 68.0) * (0.18 + mag * 0.28);

          // Floating rounded peak cap
          float dPeak = sdRoundBox(vec2(pxX, dy - (peakH + 0.008)), vec2(barHalfW * 0.92, 0.0024), 0.002);
          float peakFill = (1.0 - smoothstep(-aa, aa, dPeak)) * smoothstep(0.04, 0.14, peak);

          float gradT = clamp(dy / max(0.01, barH), 0.0, 1.0);
          vec3 col = mix(uColorA, uColorB, clamp(normSlot * 0.38 + gradT * 0.62, 0.0, 1.0));
          vec3 tipCol = mix(col, vec3(1.0), 0.32 + uAudioBeat * 0.22);

          float aMain = fill * (0.64 + mag * 0.24) + halo * 0.38;
          outCol += col * aMain + tipCol * peakFill * 0.78;
          outAlpha = max(outAlpha, clamp(aMain + peakFill * 0.72, 0.0, 0.90));

          // Soft mirror reflection below baseline
          if (dy < 0.0 && dy > -0.042) {
            float refH = barH * 0.26;
            float dRef = sdRoundBox(vec2(pxX, -dy - refH * 0.5), vec2(barHalfW, refH * 0.5), radius);
            float refFill = 1.0 - smoothstep(-aa, aa * 2.0, dRef);
            float refFade = (1.0 - clamp(-dy / 0.042, 0.0, 1.0));
            float aRef = refFill * refFade * refFade * 0.26;
            outCol += uColorA * aRef;
            outAlpha = max(outAlpha, aRef);
          }
        }
      }
    }
  } else if (uVizMode == 2) {
    // Subtle ethereal radial halo ring
    vec2 center = vec2(0.5, 0.5) + (uMouse - vec2(0.5)) * 0.014;
    vec2 p = (vUv - center) * aspect;
    float r = length(p);
    float ang = atan(p.y, abs(p.x) + abs(p.y) < 0.00001 ? 0.00001 : p.x); // -PI..PI
    float normAng = abs(ang) / 3.14159265; // symmetric 0..1 with zero seam!
    float spokes = clamp(uBarCount, 32.0, 64.0);
    float spokeIdx = floor(normAng * spokes);
    float spokeCenter = (spokeIdx + 0.5) / spokes;
    float spokeFrac = abs(fract(normAng * spokes) - 0.5);

    vec2 sp = sampleBand(spokeCenter * 0.88 + 0.02);
    float mag = sp.x;
    float baseR = 0.225 + uAudioBass * 0.016 + uAudioBeat * 0.010;
    float spokeLen = 0.008 + pow(max(mag, 0.0001), 0.92) * 0.135;

    // Crisp luminous inner circle
    float ringDist = abs(r - baseR);
    float ringCore = exp(-ringDist * 260.0) * (0.45 + uAudioRms * 0.35 + uAudioBeat * 0.25);
    float ringGlow = exp(-ringDist * 34.0) * (0.14 + uAudioBass * 0.22);

    // Radiating rounded spectrum spokes
    float angWidth = 0.28;
    float angMask = 1.0 - smoothstep(angWidth * 0.65, angWidth, spokeFrac);
    float rIn = smoothstep(baseR - 0.003, baseR + 0.004, r);
    float rOut = 1.0 - smoothstep(baseR + spokeLen - 0.006, baseR + spokeLen + 0.003, r);
    float spokeFill = angMask * rIn * rOut * (0.48 + mag * 0.42);
    float spokeGlow = exp(-max(0.0, abs(r - (baseR + spokeLen * 0.5)) - spokeLen * 0.5) * 45.0) * angMask * mag * 0.22;

    // Beat shockwave ring
    float waveR = baseR + 0.03 + fract(uTime * 0.45) * 0.16;
    float waveRing = exp(-abs(r - waveR) * 85.0) * (1.0 - fract(uTime * 0.45)) * uAudioBeat * 0.24;

    float gradT = clamp((r - baseR) / max(0.02, spokeLen), 0.0, 1.0);
    vec3 col = mix(uColorA, uColorB, clamp(normAng * 0.45 + gradT * 0.55, 0.0, 1.0));
    vec3 ringCol = mix(uColorA, uColorB, 0.5 + 0.5 * sin(ang * 2.0 + uTime * 0.8));

    float totalA = clamp(ringCore * 0.65 + ringGlow * 0.45 + spokeFill * 0.72 + spokeGlow + waveRing, 0.0, 0.88);
    outCol = ringCol * (ringCore + ringGlow + waveRing) + mix(col, vec3(1.0), gradT * 0.25) * (spokeFill + spokeGlow);
    outAlpha = totalA;
  } else if (uVizMode == 3) {
    // Atmospheric beat-synced ambient rim & harmonic bloom
    vec2 edge = min(vUv, vec2(1.0) - vUv);
    float edgeMin = min(edge.x * aspect.x, edge.y);
    float rim = exp(-edgeMin * 8.5);
    float softRim = exp(-edgeMin * 3.4);

    float sweep = 0.5 + 0.5 * sin(vUv.x * 3.14159 + uTime * 0.65);
    float cornerWave = 0.5 + 0.5 * cos((vUv.x - vUv.y) * 2.8 - uTime * 0.45);
    vec3 rimCol = mix(uColorA, uColorB, clamp(sweep * 0.65 + cornerWave * 0.35, 0.0, 1.0));

    float energy = uAudioBass * 0.55 + uAudioRms * 0.35 + uAudioBeat * 0.60;
    float shimmer = uAudioTreble * 0.30 * (0.5 + 0.5 * sin(vUv.x * 10.0 + uTime * 2.2));
    float aRim = rim * (0.14 + energy * 0.36) + softRim * (0.04 + uAudioBass * 0.14 + shimmer * 0.10);

    // Subtle bottom breathing aura
    float botAura = exp(-vUv.y * 5.2) * (0.06 + uAudioBass * 0.22 + uAudioBeat * 0.14) * (1.0 - abs(vUv.x - 0.5) * 1.15);
    botAura = max(0.0, botAura);

    outCol = rimCol * (aRim + botAura * 0.9);
    outAlpha = clamp(aRim * 0.78 + botAura * 0.62, 0.0, 0.68);
  }

  float finalAlpha = clamp(outAlpha * uOpacity, 0.0, 0.92);
  if (finalAlpha <= 0.002) discard;
  fragColor = vec4(min(outCol, vec3(1.2)) * uOpacity, finalAlpha);
}`;

  const SILENT_AUDIO = Object.freeze({
    active: false,
    presence: 0,
    rms: 0,
    bass: 0,
    mid: 0,
    treble: 0,
    beat: 0,
  });

  function num(val, fallback) {
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  }

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  function randRange(minVal, maxVal) {
    const a = num(minVal, 0);
    const b = num(maxVal, a);
    return a + Math.random() * (b - a);
  }

  function vec2From(arr, fx, fy) {
    if (Array.isArray(arr) && arr.length >= 2) {
      return [num(arr[0], fx), num(arr[1], fy)];
    }
    return [fx, fy];
  }

  function vec3From(arr, fr, fg, fb) {
    if (Array.isArray(arr) && arr.length >= 3) {
      return [num(arr[0], fr), num(arr[1], fg), num(arr[2], fb)];
    }
    return [fr, fg, fb];
  }

  function parseColorToRgb01(input) {
    if (!input) return null;
    if (Array.isArray(input) && input.length >= 3) {
      let r = num(input[0], NaN);
      let g = num(input[1], NaN);
      let b = num(input[2], NaN);
      if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
      if (r > 1 || g > 1 || b > 1) {
        r /= 255;
        g /= 255;
        b /= 255;
      }
      return [clamp(r, 0, 1), clamp(g, 0, 1), clamp(b, 0, 1)];
    }
    if (typeof input !== 'string') return null;
    const s = input.trim();
    if (!s) return null;
    const hex3 = /^#([0-9a-f]{3})$/i.exec(s);
    if (hex3) {
      const h = hex3[1];
      return [
        parseInt(h[0] + h[0], 16) / 255,
        parseInt(h[1] + h[1], 16) / 255,
        parseInt(h[2] + h[2], 16) / 255,
      ];
    }
    const hex6 = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(s);
    if (hex6) {
      const h = hex6[1];
      return [
        parseInt(h.slice(0, 2), 16) / 255,
        parseInt(h.slice(2, 4), 16) / 255,
        parseInt(h.slice(4, 6), 16) / 255,
      ];
    }
    const rgbFn = /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)/i.exec(s);
    if (rgbFn) {
      return [
        clamp(Number(rgbFn[1]) / 255, 0, 1),
        clamp(Number(rgbFn[2]) / 255, 0, 1),
        clamp(Number(rgbFn[3]) / 255, 0, 1),
      ];
    }
    const parts = s.split(/[\s,]+/).map(Number);
    if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) {
      const scale = parts[0] > 1 || parts[1] > 1 || parts[2] > 1 ? 255 : 1;
      return [
        clamp(parts[0] / scale, 0, 1),
        clamp(parts[1] / scale, 0, 1),
        clamp(parts[2] / scale, 0, 1),
      ];
    }
    return null;
  }

  function deriveSecondaryColor(rgb) {
    const r = rgb[0];
    const g = rgb[1];
    const b = rgb[2];
    return [
      clamp(r * 0.72 + b * 0.28 + 0.16, 0, 1),
      clamp(g * 0.78 + r * 0.22 + 0.14, 0, 1),
      clamp(b * 0.76 + g * 0.24 + 0.18, 0, 1),
    ];
  }

  function isDirectUrl(str) {
    return /^(?:https?:|blob:|data:|\/)/i.test(String(str || ''));
  }

  function encodeRelPath(rel) {
    return String(rel || '')
      .replace(/^\/+/, '')
      .split('/')
      .filter(Boolean)
      .map((seg) => encodeURIComponent(seg))
      .join('/');
  }

  function appendVersionQuery(url, versionTag) {
    if (!url || !versionTag || /^(?:blob:|data:)/i.test(url)) return url;
    if (url.includes('?')) return url;
    return `${url}?v=${encodeURIComponent(versionTag)}`;
  }

  function normalizeEffectType(rawType) {
    const key = String(rawType || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!key) return '';
    if (EFFECT_BODIES[key]) return key;
    if (EFFECT_TYPE_ALIASES[key]) return EFFECT_TYPE_ALIASES[key];
    return '';
  }

  function defaultAudioWeightForEffect(type) {
    if (type === 'pulse' || type === 'audioglow') return 1.15;
    if (type === 'godrays') return 0.9;
    if (type === 'shake' || type === 'waterripple') return 0.75;
    if (type === 'waterwaves' || type === 'waterflow' || type === 'blend' || type === 'tint') return 0.65;
    if (type === 'foliagesway' || type === 'depthparallax' || type === 'blur') return 0.45;
    return 0.25;
  }

  function normalizeBlendMode(val) {
    const s = String(val || 'normal').trim().toLowerCase();
    if (s === 'additive' || s === 'add' || s === 'lighter') return 'additive';
    if (s === 'screen') return 'screen';
    if (s === 'multiply' || s === 'mul') return 'multiply';
    return 'normal';
  }

  function compileShader(gl, type, source) {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, source);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function linkProgram(gl, vsSrc, fsSrc) {
    const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return null;
    }
    const prog = gl.createProgram();
    if (!prog) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return null;
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return null;
    }
    return prog;
  }

  function createSolidTexture(gl, r, g, b, a) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([r, g, b, a]));
    return tex;
  }

  function createAudioDataTexture(gl) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const init = new Uint8Array(AUDIO_BAND_COUNT * 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, AUDIO_BAND_COUNT, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, init);
    return tex;
  }

  function uploadTextureSource(gl, source, wrapRepeat) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const wrap = wrapRepeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    return tex;
  }

  function createFbo(gl, width, height) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, tex, width, height };
  }

  function resizeFbo(gl, target, width, height) {
    if (!target || (target.width === width && target.height === height)) return;
    gl.bindTexture(gl.TEXTURE_2D, target.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    target.width = width;
    target.height = height;
  }

  function makeProceduralSpriteCanvas(kind) {
    const c = G.document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d');
    if (!ctx) return c;

    ctx.clearRect(0, 0, 64, 64);

    if (kind === 'petal') {
      ctx.save();
      ctx.translate(32, 32);
      ctx.rotate(-0.35);
      const grad = ctx.createRadialGradient(-3, -4, 2, 0, 0, 26);
      grad.addColorStop(0, 'rgba(255,255,255,0.98)');
      grad.addColorStop(0.55, 'rgba(255,245,248,0.85)');
      grad.addColorStop(1, 'rgba(255,230,240,0.0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, -24);
      ctx.bezierCurveTo(18, -16, 18, 12, 0, 24);
      ctx.bezierCurveTo(-18, 12, -18, -16, 0, -24);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      return c;
    }

    if (kind === 'spark') {
      const glow = ctx.createRadialGradient(32, 32, 0, 32, 32, 26);
      glow.addColorStop(0, 'rgba(255,255,255,1)');
      glow.addColorStop(0.28, 'rgba(255,255,255,0.75)');
      glow.addColorStop(0.65, 'rgba(255,255,255,0.16)');
      glow.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, 64, 64);

      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.beginPath();
      ctx.moveTo(32, 4);
      ctx.quadraticCurveTo(34, 30, 60, 32);
      ctx.quadraticCurveTo(34, 34, 32, 60);
      ctx.quadraticCurveTo(30, 34, 4, 32);
      ctx.quadraticCurveTo(30, 30, 32, 4);
      ctx.closePath();
      ctx.fill();
      return c;
    }

    if (kind === 'smoke') {
      const puffs = [
        [32, 32, 26, 0.36],
        [24, 28, 18, 0.24],
        [40, 30, 17, 0.22],
        [31, 38, 19, 0.22],
      ];
      for (const [x, y, r, alpha] of puffs) {
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, `rgba(255,255,255,${alpha})`);
        g.addColorStop(0.55, `rgba(255,255,255,${alpha * 0.45})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      return c;
    }

    if (kind === 'snow') {
      const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 24);
      g.addColorStop(0, 'rgba(255,255,255,0.98)');
      g.addColorStop(0.45, 'rgba(240,248,255,0.75)');
      g.addColorStop(0.8, 'rgba(220,238,255,0.18)');
      g.addColorStop(1, 'rgba(220,238,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(32, 32, 24, 0, Math.PI * 2);
      ctx.fill();
      return c;
    }

    if (kind === 'rain') {
      const g = ctx.createLinearGradient(32, 4, 32, 60);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.3, 'rgba(235,245,255,0.55)');
      g.addColorStop(0.85, 'rgba(255,255,255,0.95)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(29, 4, 6, 56);
      return c;
    }

    // Default: soft luminous 'glow' orb
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 30);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.22, 'rgba(255,255,255,0.88)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.28)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    return c;
  }

  function loadImageDecoded(url) {
    return new Promise((resolve) => {
      if (!url) {
        resolve(null);
        return;
      }
      const img = new G.Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        resolve(ok ? img : null);
      };
      img.addEventListener('load', () => {
        if (typeof img.decode === 'function') {
          img.decode().catch(() => {}).then(() => finish(true));
        } else {
          finish(true);
        }
      });
      img.addEventListener('error', () => finish(false));
      img.src = url;
    });
  }

  function computeSpritesheetUvRect(ss, frameIdx) {
    if (!ss || !Array.isArray(ss.frames) || ss.frames.length === 0) {
      return [0, 0, 1, 1];
    }
    const idx = ((frameIdx % ss.frames.length) + ss.frames.length) % ss.frames.length;
    const f = ss.frames[idx];
    const aw = Math.max(1, num(ss.atlasWidth, f?.width || 1));
    const ah = Math.max(1, num(ss.atlasHeight, f?.height || 1));
    const u0 = clamp(num(f?.x, 0) / aw, 0, 1);
    const uw = clamp(num(f?.width, aw) / aw, 0.0001, 1);
    const vTop = clamp(1 - num(f?.y, 0) / ah, 0, 1);
    const vh = clamp(num(f?.height, ah) / ah, 0.0001, 1);
    const v0 = clamp(vTop - vh, 0, 1);
    return [u0, v0, uw, vh];
  }

  function computeMaskUvRect(fx, layer, orthoW, orthoH) {
    if (Array.isArray(fx?.uvBounds) && fx.uvBounds.length >= 4) {
      return [
        clamp(num(fx.uvBounds[0], 0), 0, 1),
        clamp(num(fx.uvBounds[1], 0), 0, 1),
        clamp(num(fx.uvBounds[2], 1), 0.001, 1),
        clamp(num(fx.uvBounds[3], 1), 0.001, 1),
      ];
    }
    if (layer && layer.role !== 'base' && Array.isArray(layer.origin) && Array.isArray(layer.size)) {
      const sc = vec2From(layer.scale, 1, 1);
      const w = Math.abs(num(layer.size[0], orthoW) * sc[0]);
      const h = Math.abs(num(layer.size[1], orthoH) * sc[1]);
      if (w < orthoW * 0.96 || h < orthoH * 0.96) {
        const x0 = (num(layer.origin[0], orthoW * 0.5) - w * 0.5) / orthoW;
        const y0Down = (num(layer.origin[1], orthoH * 0.5) - h * 0.5) / orthoH;
        const uw = clamp(w / orthoW, 0.01, 1);
        const vh = clamp(h / orthoH, 0.01, 1);
        const vTop = 1 - y0Down;
        return [clamp(x0, 0, 1), clamp(vTop - vh, 0, 1), uw, vh];
      }
    }
    return [0, 0, 1, 1];
  }

  function parseParallaxDepth(val, fallback, maxVal) {
    if (Array.isArray(val) && val.length >= 2) {
      return [
        clamp(num(val[0], fallback), 0, maxVal),
        clamp(num(val[1], fallback), 0, maxVal),
      ];
    }
    const scalar = clamp(num(val, fallback), 0, maxVal);
    return [scalar, scalar];
  }

  function createParticleSystemRuntime(def, orthoW, orthoH) {
    const origin = vec2From(def.origin, orthoW * 0.5, orthoH * 0.5);
    const scale = vec2From(def.scale, 1, 1);
    const parallaxDepth = parseParallaxDepth(def.parallaxDepth, 1.15, 3.0);
    const maxCount = clamp(Math.round(num(def.maxCount, 40)), 1, MAX_PARTICLES_PER_SYS);
    const rate = clamp(num(def.rate, 6), 0, 200);
    const instantaneous = clamp(Math.round(num(def.instantaneous, 0)), 0, maxCount);

    const em = def.emitter && typeof def.emitter === 'object' ? def.emitter : {};
    const emitterType = em.type === 'sphererandom' ? 'sphererandom' : 'boxrandom';
    const emOrigin = vec2From(em.origin, 0, 0);
    const boxMin = vec2From(em.min, -orthoW * 0.5, -orthoH * 0.5);
    const boxMax = vec2From(em.max, orthoW * 0.5, orthoH * 0.5);
    const radiusMin = Math.max(0, num(em.radiusMin, 0));
    const radiusMax = Math.max(radiusMin, num(em.radiusMax, 320));
    const speedMin = num(em.speedMin, 0);
    const speedMax = num(em.speedMax, 0);
    const directions = vec2From(em.directions, 1, 1);

    const lifeRange = vec2From(def.lifetime, 3.0, 6.0);
    const sizeRange = vec2From(def.size, 12, 26);
    const sizeExponent = clamp(num(def.sizeExponent, 1.0), 0.15, 8.0);
    const alphaRange = vec2From(def.alpha, 0.35, 0.85);
    const colorMin = vec3From(def.colorMin, 1, 1, 1);
    const colorMax = vec3From(def.colorMax, colorMin[0], colorMin[1], colorMin[2]);
    const velMin = vec2From(def.velocityMin, -15, -15);
    const velMax = vec2From(def.velocityMax, 15, 15);
    const turbVel = def.turbulentVel && typeof def.turbulentVel === 'object' ? def.turbulentVel : null;
    const gravity = vec2From(def.gravity, 0, 0);
    const drag = Math.max(0, num(def.drag, 0.1));

    const rotZRange = vec2From(def.rotation, 0, Math.PI * 2);
    const rotMin = vec3From(def.rotationMin, 0, 0, rotZRange[0]);
    const rotMax = vec3From(def.rotationMax, 0, 0, rotZRange[1]);
    const angZRange = vec2From(def.angularVelocity, -0.4, 0.4);
    const angMin = vec3From(def.angularVelocityMin, 0, 0, angZRange[0]);
    const angMax = vec3From(def.angularVelocityMax, 0, 0, angZRange[1]);

    const animationMode = String(def.animationMode || 'sequence').toLowerCase();
    const sequenceMultiplier = clamp(num(def.sequenceMultiplier, 1.0), 0.1, 16.0);
    const startTime = clamp(num(def.startTime, 0), 0, 15.0);

    const turb = def.turbulence && typeof def.turbulence === 'object' ? def.turbulence : null;
    const oscA = def.oscillateAlpha && typeof def.oscillateAlpha === 'object' ? def.oscillateAlpha : null;
    const oscP = def.oscillatePos && typeof def.oscillatePos === 'object' ? def.oscillatePos : null;
    const fade = def.alphaFade && typeof def.alphaFade === 'object' ? def.alphaFade : { fadeIn: 0.15, fadeOut: 0.82 };
    const szChg = def.sizeChange && typeof def.sizeChange === 'object' ? def.sizeChange : null;

    const audioCfg = def.audio && typeof def.audio === 'object' ? def.audio : null;
    const audioWeight = audioCfg
      ? (audioCfg.reactive === false ? 0 : clamp(num(audioCfg.weight, 0.75), 0, 2.0))
      : 0.65;

    const rawSs =
      def.spritesheet && Array.isArray(def.spritesheet.frames) && def.spritesheet.frames.length > 0
        ? def.spritesheet
        : null;
    const ss = rawSs
      ? (() => {
          const aw = Math.max(1, num(rawSs.atlasWidth, 1));
          const ah = Math.max(1, num(rawSs.atlasHeight, 1));
          const cleanFrames = rawSs.frames.filter(
            (f) => f && f.width >= 4 && f.height >= 4 && f.x < aw && f.y < ah
          );
          return cleanFrames.length > 0 ? { ...rawSs, frames: cleanFrames } : rawSs;
        })()
      : null;

    // Object scale stretches emitter volume & local velocity; never magnify sprite size > 1x (only shrink small-scale emitters < 1x)
    const geomScale = Math.sqrt(Math.abs(scale[0] * scale[1]));
    const sizeScale = clamp(Number.isFinite(geomScale) && geomScale > 0 ? geomScale : 1.0, 0.25, 1.0);
    const velScaleX = scale[0] === 0 ? 1 : clamp(scale[0], -5.0, 5.0);
    const velScaleY = scale[1] === 0 ? 1 : clamp(scale[1], -5.0, 5.0);
    const gravX = gravity[0] * velScaleX;
    const gravY = gravity[1] * velScaleY;
    const prewarmDuration = clamp(Math.max(PREWARM_SECONDS, startTime, lifeRange[1] * 0.72), PREWARM_SECONDS, 14.0);

    const particles = [];
    let emitAcc = 0;

    function spawnOne() {
      if (particles.length >= maxCount) return;
      let lx = 0;
      let ly = 0;
      let rvx = 0;
      let rvy = 0;
      if (emitterType === 'sphererandom') {
        const ang = Math.random() * Math.PI * 2;
        const rad = radiusMin + Math.sqrt(Math.random()) * (radiusMax - radiusMin);
        const cx = Math.cos(ang) * directions[0];
        const cy = Math.sin(ang) * directions[1];
        lx = (emOrigin[0] + cx * rad) * scale[0];
        ly = (emOrigin[1] + cy * rad) * scale[1];
        const spd = randRange(speedMin, speedMax);
        rvx = cx * spd;
        rvy = cy * spd;
      } else {
        lx = randRange(boxMin[0], boxMax[0]) * scale[0];
        ly = randRange(boxMin[1], boxMax[1]) * scale[1];
      }

      let tvx = 0;
      let tvy = 0;
      if (turbVel) {
        const tAng = Math.random() * Math.PI * 2;
        const tSpd = randRange(turbVel.speedMin, turbVel.speedMax);
        tvx = Math.cos(tAng) * tSpd;
        tvy = Math.sin(tAng) * tSpd;
      }

      const life = Math.max(0.25, randRange(lifeRange[0], lifeRange[1]));
      const cMix = Math.random();
      const sizeU = sizeExponent === 1.0 ? Math.random() : Math.pow(Math.random(), sizeExponent);
      const baseSz = clamp((sizeRange[0] + (sizeRange[1] - sizeRange[0]) * sizeU) * sizeScale, 2, 480);

      particles.push({
        x: origin[0] + lx,
        y: origin[1] + ly,
        vx: (randRange(velMin[0], velMax[0]) + rvx + tvx) * velScaleX,
        vy: (randRange(velMin[1], velMax[1]) + rvy + tvy) * velScaleY,
        age: 0,
        life,
        size: baseSz,
        alpha: clamp(randRange(alphaRange[0], alphaRange[1]), 0.02, 1.0),
        r: colorMin[0] + (colorMax[0] - colorMin[0]) * cMix,
        g: colorMin[1] + (colorMax[1] - colorMin[1]) * cMix,
        b: colorMin[2] + (colorMax[2] - colorMin[2]) * cMix,
        rotX: randRange(rotMin[0], rotMax[0]),
        rotY: randRange(rotMin[1], rotMax[1]),
        rotZ: randRange(rotMin[2], rotMax[2]),
        angVelX: randRange(angMin[0], angMax[0]),
        angVelY: randRange(angMin[1], angMax[1]),
        angVelZ: randRange(angMin[2], angMax[2]),
        frameIdx: ss ? Math.floor(Math.random() * ss.frames.length) : 0,
        seed: Math.random() * 1000,
      });
    }

    for (let i = 0; i < instantaneous; i++) spawnOne();

    function step(dt, elapsed, audio = SILENT_AUDIO) {
      const aBass = audio && audio.presence > 0.002 ? audio.bass * audioWeight : 0;
      const aBeat = audio && audio.presence > 0.002 ? audio.beat * audioWeight : 0;
      const emitMult = 1.0 + aBass * 0.55 + aBeat * 0.85;
      const speedMult = 1.0 + aBass * 0.45 + aBeat * 0.25;

      if (rate > 0) {
        emitAcc += rate * emitMult * dt;
        const toSpawn = Math.min(maxCount - particles.length, Math.floor(emitAcc));
        if (toSpawn > 0) {
          emitAcc -= toSpawn;
          for (let i = 0; i < toSpawn; i++) spawnOne();
        } else if (particles.length >= maxCount) {
          emitAcc = Math.min(emitAcc, 1);
        }
      } else if (instantaneous > 0 && particles.length < instantaneous) {
        spawnOne();
      }

      const damp = drag > 0 ? Math.exp(-drag * dt) : 1;
      const turbSpeed = turb ? num(turb.speed, 1.0) : 0;
      const turbStrength = turb ? clamp(num(turb.strength, 30), 0, 260) * speedMult : 0;
      const turbScale = turb ? clamp(num(turb.scale, 0.008), 0.0005, 0.1) : 0;

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.age += dt;
        if (p.age >= p.life) {
          particles[i] = particles[particles.length - 1];
          particles.pop();
          continue;
        }
        p.vx += gravX * dt;
        p.vy += gravY * dt;
        if (turbStrength > 0) {
          const tn = elapsed * turbSpeed + p.seed * 0.13;
          const nx = p.x * turbScale;
          const ny = p.y * turbScale;
          const fx = Math.sin(ny * 2.1 + tn * 1.3) + Math.cos((nx + ny) * 1.4 - tn * 0.9);
          const fy = Math.cos(nx * 2.1 - tn * 1.1) + Math.sin((nx - ny) * 1.4 + tn * 1.2);
          p.vx += fx * 0.5 * turbStrength * dt;
          p.vy += fy * 0.5 * turbStrength * dt;
        }
        p.vx *= damp;
        p.vy *= damp;
        p.x += p.vx * speedMult * dt;
        p.y += p.vy * speedMult * dt;
        p.rotX += p.angVelX * dt;
        p.rotY += p.angVelY * dt;
        p.rotZ += p.angVelZ * dt;
      }
    }

    function fillVertices(buf, audio = SILENT_AUDIO) {
      const fadeIn = clamp(num(fade?.fadeIn, 0.15), 0, 0.95);
      const fadeOut = clamp(num(fade?.fadeOut, 0.85), fadeIn + 0.01, 1.0);
      const szStart = szChg ? clamp(num(szChg.start, 1.0), 0.05, 4.0) : 1.0;
      const szEnd = szChg ? clamp(num(szChg.end, 1.0), 0.05, 4.0) : 1.0;
      const oscAFreq = oscA ? num(oscA.freq, 1.5) : 0;
      const oscAMin = oscA ? clamp(num(oscA.scaleMin, 0.25), 0, 1) : 1;
      const oscAMax = oscA ? clamp(num(oscA.scaleMax, 1.0), oscAMin, 1.5) : 1;
      const oscPFreq = oscP ? num(oscP.freq, 1.0) : 0;
      const oscPScale = oscP ? clamp(num(oscP.scale, 10), 0, 120) : 0;

      const aActive = audio && audio.presence > 0.002;
      const sizeAudioMult = aActive ? 1.0 + (audio.bass * 0.22 + audio.beat * 0.28) * audioWeight : 1.0;
      const alphaAudioMult = aActive ? 1.0 + audio.beat * 0.25 * audioWeight : 1.0;

      let outIdx = 0;
      let count = 0;

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const t = clamp(p.age / p.life, 0, 1);

        let aMult = 1.0;
        if (fadeIn > 0 && t < fadeIn) aMult *= t / fadeIn;
        if (fadeOut < 1 && t > fadeOut) aMult *= Math.max(0, (1 - t) / (1 - fadeOut));
        if (oscAFreq > 0) {
          const w = 0.5 + 0.5 * Math.sin(p.age * oscAFreq * Math.PI * 2 + p.seed);
          aMult *= oscAMin + (oscAMax - oscAMin) * w;
        }
        const alpha = clamp(p.alpha * aMult * alphaAudioMult, 0, 1);
        if (alpha <= 0.003) continue;

        let u0 = 0;
        let v0 = 0;
        let u1 = 1;
        let v1 = 1;
        let texRatio = 1.0;
        if (ss) {
          let fIdx = p.frameIdx;
          if (animationMode !== 'randomframe') {
            const seqPos = t * ss.frames.length * sequenceMultiplier;
            fIdx =
              animationMode === 'once'
                ? Math.min(ss.frames.length - 1, Math.floor(seqPos))
                : Math.floor(seqPos + (animationMode === 'randomsequence' ? p.frameIdx : 0)) % ss.frames.length;
          }
          const frame = ss.frames[fIdx] || ss.frames[0];
          if (frame && frame.width > 0 && frame.height > 0) {
            texRatio = clamp(frame.height / frame.width, 0.25, 4.0);
          }
          const rect = computeSpritesheetUvRect(ss, fIdx);
          u0 = rect[0];
          v0 = rect[1];
          u1 = u0 + rect[2];
          v1 = v0 + rect[3];
        }

        const halfW = 0.5 * p.size * (szStart + (szEnd - szStart) * t) * sizeAudioMult;
        const halfH = halfW * texRatio;
        let px = p.x;
        let py = p.y;
        if (oscPScale > 0 && oscPFreq > 0) {
          px += Math.sin(p.age * oscPFreq * Math.PI * 2 + p.seed) * oscPScale;
          py += Math.cos(p.age * oscPFreq * Math.PI * 1.7 + p.seed * 1.3) * oscPScale;
        }

        // Exact 3D Euler tangent projection (matching Wallpaper Engine common_particles.h: Rz * Rx * Ry -> Y-DOWN)
        const cx = Math.cos(p.rotX);
        const sx = Math.sin(p.rotX);
        const cy = Math.cos(p.rotY);
        const sy = Math.sin(p.rotY);
        const cz = Math.cos(p.rotZ);
        const sz = Math.sin(p.rotZ);

        const rx = (cz * cy - sz * sx * sy) * halfW;
        const ry = -(sz * cy + cz * sx * sy) * halfW;
        const ux = -sz * cx * halfH;
        const uy = -cz * cx * halfH;

        // Quad corners in Y-DOWN ortho space: TL(-r+u), TR(+r+u), BL(-r-u), BR(+r-u)
        const tlx = px - rx + ux;
        const tly = py - ry + uy;
        const trx = px + rx + ux;
        const tryy = py + ry + uy;
        const blx = px - rx - ux;
        const bly = py - ry - uy;
        const brx = px + rx - ux;
        const bry = py + ry - uy;

        const r = p.r;
        const g = p.g;
        const b = p.b;

        // Triangle 1: TL, BL, TR
        buf[outIdx++] = tlx; buf[outIdx++] = tly; buf[outIdx++] = u0; buf[outIdx++] = v1; buf[outIdx++] = r; buf[outIdx++] = g; buf[outIdx++] = b; buf[outIdx++] = alpha;
        buf[outIdx++] = blx; buf[outIdx++] = bly; buf[outIdx++] = u0; buf[outIdx++] = v0; buf[outIdx++] = r; buf[outIdx++] = g; buf[outIdx++] = b; buf[outIdx++] = alpha;
        buf[outIdx++] = trx; buf[outIdx++] = tryy; buf[outIdx++] = u1; buf[outIdx++] = v1; buf[outIdx++] = r; buf[outIdx++] = g; buf[outIdx++] = b; buf[outIdx++] = alpha;

        // Triangle 2: TR, BL, BR
        buf[outIdx++] = trx; buf[outIdx++] = tryy; buf[outIdx++] = u1; buf[outIdx++] = v1; buf[outIdx++] = r; buf[outIdx++] = g; buf[outIdx++] = b; buf[outIdx++] = alpha;
        buf[outIdx++] = blx; buf[outIdx++] = bly; buf[outIdx++] = u0; buf[outIdx++] = v0; buf[outIdx++] = r; buf[outIdx++] = g; buf[outIdx++] = b; buf[outIdx++] = alpha;
        buf[outIdx++] = brx; buf[outIdx++] = bry; buf[outIdx++] = u1; buf[outIdx++] = v0; buf[outIdx++] = r; buf[outIdx++] = g; buf[outIdx++] = b; buf[outIdx++] = alpha;

        count++;
      }

      return count;
    }

    return {
      def,
      blending: normalizeBlendMode(def.blending || def.blend || 'additive'),
      parallaxDepth,
      maxCount,
      prewarmDuration,
      texture: null,
      particles,
      step,
      fillVertices,
    };
  }

  function createCoreRenderer(canvas, containerEl, ownsCanvas, bundle, assetBaseUrl, options = {}) {
    if (!canvas || !bundle || typeof bundle !== 'object') {
      if (options.onError) options.onError(new Error('Invalid canvas or scene bundle'));
      return null;
    }

    const orthoW = Math.max(1, num(bundle.ortho?.width, num(bundle.width, 1920)));
    const orthoH = Math.max(1, num(bundle.ortho?.height, num(bundle.height, 1080)));
    const compositeMode =
      bundle.compositeMode === 'full-layers'
        ? 'full-layers'
        : bundle.compositeMode === 'base-plus-fx' || bundle.baseImage
          ? 'base-plus-fx'
          : 'full-layers';

    // Live mutable runtime options (updatable via setOptions)
    let optSceneMotion = options.sceneMotion !== false;
    let optParallax = options.parallax !== false;
    let optEcoMode = Boolean(options.ecoMode);
    let optTargetFps = num(options.targetFps, 0);
    let optAudioSync = options.audioSync !== false;
    let optAudioSensitivity = clamp(num(options.audioSensitivity, 1.2), 0.2, 3.0);
    let optAudioVisualizer = String(options.audioVisualizer || 'auto').toLowerCase();
    let optAudioMeta = options.audioMeta && typeof options.audioMeta === 'object' ? options.audioMeta : null;
    let optAccentColor = typeof options.accentColor === 'string' ? options.accentColor : '';
    let explicitPaused = Boolean(options.startPaused);

    const optMaxW = Math.max(64, num(options.maxWidth, MAX_CANVAS_W));
    const optMaxH = Math.max(64, num(options.maxHeight, MAX_CANVAS_H));

    function computeTargetDims() {
      const maxW = optEcoMode ? Math.min(optMaxW, ECO_MAX_CANVAS_W) : optMaxW;
      const maxH = optEcoMode ? Math.min(optMaxH, ECO_MAX_CANVAS_H) : optMaxH;
      let scale = Math.min(1, maxW / orthoW, maxH / orthoH);
      const host = containerEl || canvas.parentElement || canvas;
      const hostW = Number(host?.clientWidth) || 0;
      const hostH = Number(host?.clientHeight) || 0;
      if (hostW >= 64 && hostH >= 64) {
        const dprCap = optEcoMode ? 1.0 : Math.min(num(G.devicePixelRatio, 1), 1.5);
        const coverScale = Math.max((hostW * dprCap) / orthoW, (hostH * dprCap) / orthoH);
        scale = Math.min(scale, Math.max(0.35, coverScale));
      }
      return {
        w: Math.max(64, Math.round(orthoW * scale)),
        h: Math.max(64, Math.round(orthoH * scale)),
      };
    }

    const initDims = computeTargetDims();
    let cw = initDims.w;
    let ch = initDims.h;
    canvas.width = cw;
    canvas.height = ch;

    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: optEcoMode ? 'low-power' : 'high-performance',
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
    });
    if (!gl) {
      if (ownsCanvas && canvas.parentNode) canvas.remove();
      const err = new Error('WebGL2 unavailable');
      if (options.onError) options.onError(err);
      return null;
    }

    const compositeProg = linkProgram(gl, LAYER_COMPOSITE_VS, LAYER_COMPOSITE_FS);
    const particleProg = linkProgram(gl, PARTICLE_VS, PARTICLE_FS);
    const audioVizProg = linkProgram(gl, FULLSCREEN_VS, AUDIO_VIZ_FS);
    if (!compositeProg || !particleProg) {
      if (compositeProg) gl.deleteProgram(compositeProg);
      if (particleProg) gl.deleteProgram(particleProg);
      if (audioVizProg) gl.deleteProgram(audioVizProg);
      if (ownsCanvas && canvas.parentNode) canvas.remove();
      const err = new Error('Failed to compile core WebGL2 shaders');
      if (options.onError) options.onError(err);
      return null;
    }

    const effectPrograms = new Map();
    function getEffectProgram(rawType) {
      const type = normalizeEffectType(rawType);
      if (!type) return null;
      if (effectPrograms.has(type)) return effectPrograms.get(type);
      const body = EFFECT_BODIES[type];
      if (!body) return null;
      const prog = linkProgram(gl, FULLSCREEN_VS, EFFECT_HEADER + body);
      if (!prog) return null;
      const entry = {
        prog,
        uTex: gl.getUniformLocation(prog, 'uTex'),
        uMask: gl.getUniformLocation(prog, 'uMask'),
        uFlow: gl.getUniformLocation(prog, 'uFlow'),
        uHasMask: gl.getUniformLocation(prog, 'uHasMask'),
        uHasFlow: gl.getUniformLocation(prog, 'uHasFlow'),
        uTime: gl.getUniformLocation(prog, 'uTime'),
        uSpeed: gl.getUniformLocation(prog, 'uSpeed'),
        uStrength: gl.getUniformLocation(prog, 'uStrength'),
        uScale: gl.getUniformLocation(prog, 'uScale'),
        uDirection: gl.getUniformLocation(prog, 'uDirection'),
        uResolution: gl.getUniformLocation(prog, 'uResolution'),
        uMouse: gl.getUniformLocation(prog, 'uMouse'),
        uUvRect: gl.getUniformLocation(prog, 'uUvRect'),
        uMaskRect: gl.getUniformLocation(prog, 'uMaskRect'),
        uParams: gl.getUniformLocation(prog, 'uParams'),
        uAudioBass: gl.getUniformLocation(prog, 'uAudioBass'),
        uAudioMid: gl.getUniformLocation(prog, 'uAudioMid'),
        uAudioTreble: gl.getUniformLocation(prog, 'uAudioTreble'),
        uAudioBeat: gl.getUniformLocation(prog, 'uAudioBeat'),
        uAudioRms: gl.getUniformLocation(prog, 'uAudioRms'),
        uAudioWeight: gl.getUniformLocation(prog, 'uAudioWeight'),
      };
      effectPrograms.set(type, entry);
      return entry;
    }

    const compLoc = {
      uOrtho: gl.getUniformLocation(compositeProg, 'uOrtho'),
      uOrigin: gl.getUniformLocation(compositeProg, 'uOrigin'),
      uSize: gl.getUniformLocation(compositeProg, 'uSize'),
      uScale: gl.getUniformLocation(compositeProg, 'uScale'),
      uRotation: gl.getUniformLocation(compositeProg, 'uRotation'),
      uCamOffset: gl.getUniformLocation(compositeProg, 'uCamOffset'),
      uCamZoom: gl.getUniformLocation(compositeProg, 'uCamZoom'),
      uUvRect: gl.getUniformLocation(compositeProg, 'uUvRect'),
      uTex: gl.getUniformLocation(compositeProg, 'uTex'),
      uColor: gl.getUniformLocation(compositeProg, 'uColor'),
      uAlpha: gl.getUniformLocation(compositeProg, 'uAlpha'),
      uBlendMode: gl.getUniformLocation(compositeProg, 'uBlendMode'),
      uAudioGlow: gl.getUniformLocation(compositeProg, 'uAudioGlow'),
    };

    const partLoc = {
      uOrtho: gl.getUniformLocation(particleProg, 'uOrtho'),
      uCamOffset: gl.getUniformLocation(particleProg, 'uCamOffset'),
      uCamZoom: gl.getUniformLocation(particleProg, 'uCamZoom'),
      uTex: gl.getUniformLocation(particleProg, 'uTex'),
    };

    const vizLoc = audioVizProg
      ? {
          uAudioTex: gl.getUniformLocation(audioVizProg, 'uAudioTex'),
          uResolution: gl.getUniformLocation(audioVizProg, 'uResolution'),
          uTime: gl.getUniformLocation(audioVizProg, 'uTime'),
          uVizMode: gl.getUniformLocation(audioVizProg, 'uVizMode'),
          uVizPos: gl.getUniformLocation(audioVizProg, 'uVizPos'),
          uBarCount: gl.getUniformLocation(audioVizProg, 'uBarCount'),
          uOpacity: gl.getUniformLocation(audioVizProg, 'uOpacity'),
          uColorA: gl.getUniformLocation(audioVizProg, 'uColorA'),
          uColorB: gl.getUniformLocation(audioVizProg, 'uColorB'),
          uAudioBass: gl.getUniformLocation(audioVizProg, 'uAudioBass'),
          uAudioMid: gl.getUniformLocation(audioVizProg, 'uAudioMid'),
          uAudioTreble: gl.getUniformLocation(audioVizProg, 'uAudioTreble'),
          uAudioBeat: gl.getUniformLocation(audioVizProg, 'uAudioBeat'),
          uAudioRms: gl.getUniformLocation(audioVizProg, 'uAudioRms'),
          uMouse: gl.getUniformLocation(audioVizProg, 'uMouse'),
        }
      : null;

    // Fullscreen quad VAO (for effect FBO passes & audio visualizer): x, y, u, v
    const fsVao = gl.createVertexArray();
    const fsVbo = gl.createBuffer();
    gl.bindVertexArray(fsVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, fsVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([
        -1, -1, 0, 0,
         1, -1, 1, 0,
        -1,  1, 0, 1,
        -1,  1, 0, 1,
         1, -1, 1, 0,
         1,  1, 1, 1,
      ]),
      gl.STATIC_DRAW
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);

    // Layer quad VAO (local Y-DOWN unit quad -0.5..+0.5 mapped to OpenGL UV v=1 at top)
    const layerVao = gl.createVertexArray();
    const layerVbo = gl.createBuffer();
    gl.bindVertexArray(layerVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, layerVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([
        -0.5, -0.5, 0, 1,
        -0.5,  0.5, 0, 0,
         0.5, -0.5, 1, 1,
         0.5, -0.5, 1, 1,
        -0.5,  0.5, 0, 0,
         0.5,  0.5, 1, 0,
      ]),
      gl.STATIC_DRAW
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);

    // Dynamic particle batch VAO: x, y, u, v, r, g, b, a (8 floats = 32 bytes/vert)
    const particleVao = gl.createVertexArray();
    const particleVbo = gl.createBuffer();
    const particleScratch = new Float32Array(MAX_PARTICLES_PER_SYS * 6 * 8);
    gl.bindVertexArray(particleVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, particleVbo);
    gl.bufferData(gl.ARRAY_BUFFER, particleScratch.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 32, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16);
    gl.bindVertexArray(null);

    const whiteTex = createSolidTexture(gl, 255, 255, 255, 255);
    const neutralFlowTex = createSolidTexture(gl, 128, 128, 0, 255);
    const audioTex = createAudioDataTexture(gl);
    const pingFbo = createFbo(gl, cw, ch);
    const pongFbo = createFbo(gl, cw, ch);

    const ownedTextures = [whiteTex, neutralFlowTex, audioTex, pingFbo.tex, pongFbo.tex];
    const assetTextureCache = new Map();
    const proceduralTextures = new Map();

    function getProceduralTexture(kind) {
      const k =
        kind === 'petal' || kind === 'spark' || kind === 'smoke' || kind === 'snow' || kind === 'rain'
          ? kind
          : 'glow';
      if (proceduralTextures.has(k)) return proceduralTextures.get(k);
      const tex = uploadTextureSource(gl, makeProceduralSpriteCanvas(k), false);
      ownedTextures.push(tex);
      proceduralTextures.set(k, tex);
      return tex;
    }

    const versionTag = options.versionTag || '';
    const clearCol =
      Array.isArray(bundle.clearColor) && bundle.clearColor.length >= 4
        ? [num(bundle.clearColor[0], 0), num(bundle.clearColor[1], 0), num(bundle.clearColor[2], 0), num(bundle.clearColor[3], 1)]
        : [0, 0, 0, 1];
    const camCfg = bundle.camera && typeof bundle.camera === 'object' ? bundle.camera : {};
    const manifestAudio =
      bundle.audioReactive && typeof bundle.audioReactive === 'object'
        ? bundle.audioReactive
        : bundle.audioMeta && typeof bundle.audioMeta === 'object'
          ? bundle.audioMeta
          : {};

    // Resolve item root URL and asset directory URL cleanly for all server routing patterns
    const rawAssetBase = String(assetBaseUrl || '').replace(/\/+$/, '');
    const rawItemBase = String(options.itemBaseUrl || '').replace(/\/+$/, '');
    const derivedItemBase = rawItemBase || rawAssetBase.replace(/\/assets?$/i, '');
    const derivedAssetBase =
      rawAssetBase || (derivedItemBase ? `${derivedItemBase}/${String(bundle.assetBase || 'assets').replace(/^\/+|\/+$/g, '')}` : '');

    function resolveCandidateUrls(refSrc, refBare, isBaseRoot) {
      if (isBaseRoot && options.baseImageUrl) {
        const urls = [String(options.baseImageUrl)];
        const fallbackRef = String(refSrc || refBare || '').trim();
        if (fallbackRef && derivedItemBase && !isDirectUrl(fallbackRef)) {
          const fb = appendVersionQuery(`${derivedItemBase}/${encodeRelPath(fallbackRef)}`, versionTag);
          if (!urls.includes(fb)) urls.push(fb);
        }
        return urls;
      }
      const primaryRef = String(refSrc || refBare || '').trim();
      if (!primaryRef) return [];
      if (isDirectUrl(primaryRef)) {
        return [appendVersionQuery(primaryRef, versionTag)];
      }

      const urls = [];
      const addUnique = (u) => {
        if (u && !urls.includes(u)) urls.push(u);
      };

      const bare = String(refBare || primaryRef.replace(/^assets\//i, '')).replace(/^\/+/, '');
      const relWithDir = primaryRef.replace(/^\/+/, '');

      if (isBaseRoot) {
        if (/^assets\//i.test(relWithDir)) {
          if (/\/asset$/i.test(derivedAssetBase)) {
            addUnique(appendVersionQuery(`${derivedAssetBase}/${encodeRelPath(bare)}`, versionTag));
          }
          if (derivedItemBase) {
            addUnique(appendVersionQuery(`${derivedItemBase}/${encodeRelPath(relWithDir)}`, versionTag));
          }
        } else {
          if (derivedItemBase) {
            addUnique(appendVersionQuery(`${derivedItemBase}/${encodeRelPath(relWithDir)}`, versionTag));
          }
          if (derivedAssetBase && derivedAssetBase !== derivedItemBase) {
            addUnique(appendVersionQuery(`${derivedAssetBase}/${encodeRelPath(bare)}`, versionTag));
          }
        }
        return urls;
      }

      // Layer / mask / flow / particle asset under assets/
      if (/\/asset$/i.test(derivedAssetBase)) {
        addUnique(appendVersionQuery(`${derivedAssetBase}/${encodeRelPath(bare)}`, versionTag));
        if (derivedItemBase) {
          addUnique(appendVersionQuery(`${derivedItemBase}/assets/${encodeRelPath(bare)}`, versionTag));
        }
      } else if (/\/assets$/i.test(derivedAssetBase)) {
        addUnique(appendVersionQuery(`${derivedAssetBase}/${encodeRelPath(bare)}`, versionTag));
        if (derivedItemBase) {
          addUnique(appendVersionQuery(`${derivedItemBase}/asset/${encodeRelPath(bare)}`, versionTag));
        }
      } else if (derivedAssetBase) {
        if (/^assets\//i.test(relWithDir)) {
          addUnique(appendVersionQuery(`${derivedAssetBase}/${encodeRelPath(relWithDir)}`, versionTag));
        } else {
          addUnique(appendVersionQuery(`${derivedAssetBase}/assets/${encodeRelPath(bare)}`, versionTag));
          addUnique(appendVersionQuery(`${derivedAssetBase}/asset/${encodeRelPath(bare)}`, versionTag));
          addUnique(appendVersionQuery(`${derivedAssetBase}/${encodeRelPath(bare)}`, versionTag));
        }
      }
      return urls;
    }

    // Audio smoothing & interpolation state (smooths 30Hz WASAPI packets to 60fps)
    const targetBands = new Float32Array(AUDIO_BAND_COUNT);
    const smoothBands = new Float32Array(AUDIO_BAND_COUNT);
    const peakBands = new Float32Array(AUDIO_BAND_COUNT);
    const audioTexBuf = new Uint8Array(AUDIO_BAND_COUNT * 4);

    let lastAudioPacketAt = 0;
    let targetAudioActive = false;
    let targetRms = 0;
    let targetBass = 0;
    let targetMid = 0;
    let targetTreble = 0;
    let targetBeat = 0;

    const audioState = {
      active: false,
      presence: 0,
      rms: 0,
      bass: 0,
      mid: 0,
      treble: 0,
      beat: 0,
    };

    function resolveVisualizerConfig() {
      const modeOpt = optAudioVisualizer || 'auto';
      const meta = optAudioMeta || {};
      const mType = String(manifestAudio.visualizerType || meta.visualizerType || '').toLowerCase();
      const supported = Boolean(manifestAudio.supported || meta.supported);

      let modeName = 'off';
      if (!optAudioSync) {
        modeName = 'off';
      } else if (modeOpt === 'off' || modeOpt === 'none') {
        modeName = 'off';
      } else if (modeOpt === 'bars' || modeOpt === 'ring' || modeOpt === 'glow') {
        modeName = modeOpt;
      } else if (modeOpt === 'pulse') {
        modeName = 'glow';
      } else {
        // 'auto'
        if (mType === 'bars') modeName = 'bars';
        else if (mType === 'ring') modeName = 'ring';
        else if (mType === 'glow' || mType === 'pulse') modeName = 'glow';
        else if (supported) modeName = 'glow';
        else modeName = 'off';
      }

      const modeCode = modeName === 'bars' ? 1 : modeName === 'ring' ? 2 : modeName === 'glow' ? 3 : 0;

      const posRaw = String(manifestAudio.position || meta.position || 'bottom').toLowerCase();
      const posCode = posRaw === 'center' ? 1 : posRaw === 'edges' ? 2 : 0;
      const barCount = clamp(Math.round(num(manifestAudio.barCount, num(meta.barCount, 48))), 16, 64);
      const rawIntensity = num(manifestAudio.intensity, 1.0);
      const intensity = clamp(rawIntensity > 0 ? rawIntensity : 1.0, 0.25, 1.8);

      const rawColors = [];
      const pushColors = (arr) => {
        if (!Array.isArray(arr)) return;
        for (const item of arr) {
          const parsed = parseColorToRgb01(item);
          if (parsed) rawColors.push(parsed);
        }
      };
      pushColors(manifestAudio.barColors);
      pushColors(manifestAudio.colors);
      pushColors(meta.colors);
      const schemeParsed = parseColorToRgb01(bundle.schemecolor);
      if (schemeParsed) rawColors.push(schemeParsed);
      const accentParsed = parseColorToRgb01(optAccentColor);
      if (accentParsed) rawColors.push(accentParsed);

      const colorA = rawColors[0] || [0.22, 0.74, 0.97];
      const colorB = rawColors[1] || deriveSecondaryColor(colorA);

      return { modeName, modeCode, posCode, barCount, intensity, colorA, colorB };
    }

    let vizCfg = resolveVisualizerConfig();

    let disposed = false;
    let running = false;
    let readyFlag = false;
    let rafId = 0;
    let lastTs = 0;
    let lastRenderTs = 0;
    let elapsed = 0;
    let framesRendered = 0;
    let lastFrameMs = 0;
    let glErrors = 0;
    let mouseTargetX = 0.5;
    let mouseTargetY = 0.5;
    let mouseSmoothX = 0.5;
    let mouseSmoothY = 0.5;

    let baseTexture = null;
    const layers = [];
    const particleSystems = [];

    const raf =
      typeof G.requestAnimationFrame === 'function'
        ? G.requestAnimationFrame.bind(G)
        : (fn) => setTimeout(() => fn(Date.now()), 16);
    const caf =
      typeof G.cancelAnimationFrame === 'function'
        ? G.cancelAnimationFrame.bind(G)
        : (id) => clearTimeout(id);

    function nowMs() {
      return typeof G.performance?.now === 'function' ? G.performance.now() : Date.now();
    }

    function effectiveTargetFps() {
      if (optTargetFps > 0) return clamp(optTargetFps, 10, 120);
      return optEcoMode ? 30 : 60;
    }

    function shouldAnimateNow() {
      if (disposed || !readyFlag || explicitPaused) return false;
      if (G.document && G.document.hidden === true) return false;
      if (!optSceneMotion) return false;
      return true;
    }

    function startLoop() {
      if (!shouldAnimateNow() || running) return;
      running = true;
      lastTs = 0;
      lastRenderTs = 0;
      if (!rafId) rafId = raf(tick);
    }

    function stopLoop() {
      running = false;
      lastTs = 0;
      lastRenderTs = 0;
      if (rafId) {
        caf(rafId);
        rafId = 0;
      }
    }

    function syncRunState() {
      if (shouldAnimateNow()) {
        startLoop();
      } else {
        stopLoop();
      }
    }

    const onContextLost = (ev) => {
      ev.preventDefault();
      stopLoop();
    };
    const onVisibilityChange = () => {
      syncRunState();
    };
    canvas.addEventListener('webglcontextlost', onContextLost, false);
    if (G.document && typeof G.document.addEventListener === 'function') {
      G.document.addEventListener('visibilitychange', onVisibilityChange, false);
    }

    function setBlendMode(mode) {
      gl.enable(gl.BLEND);
      if (mode === 'additive') {
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ZERO, gl.ONE);
        return 1;
      }
      if (mode === 'screen') {
        gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ZERO, gl.ONE);
        return 2;
      }
      if (mode === 'multiply') {
        gl.blendFuncSeparate(gl.DST_COLOR, gl.ZERO, gl.ZERO, gl.ONE);
        return 3;
      }
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      return 0;
    }

    function scaleAudioEnergy(rawVal) {
      const scaled = Math.max(0, num(rawVal, 0)) * optAudioSensitivity;
      if (scaled <= 0.0001) return 0;
      // Soft-knee curve keeps low levels crisp without hard flat-top clipping at high sensitivity
      return clamp(1 - Math.exp(-scaled * 1.35), 0, 1);
    }

    function setAudioFrame(frame) {
      if (disposed) return;
      if (!frame || typeof frame !== 'object' || !optAudioSync) {
        targetAudioActive = false;
        targetRms = 0;
        targetBass = 0;
        targetMid = 0;
        targetTreble = 0;
        targetBeat = 0;
        targetBands.fill(0);
        return;
      }
      lastAudioPacketAt = nowMs();
      const active = Boolean(frame.active);
      targetAudioActive = active;
      if (!active) {
        targetRms = 0;
        targetBass = 0;
        targetMid = 0;
        targetTreble = 0;
        targetBeat = 0;
        targetBands.fill(0);
        return;
      }

      targetRms = scaleAudioEnergy(frame.rms);
      targetBass = scaleAudioEnergy(frame.bass);
      targetMid = scaleAudioEnergy(frame.mid);
      targetTreble = scaleAudioEnergy(frame.treble);
      targetBeat = clamp(Math.max(targetBeat * 0.65, scaleAudioEnergy(frame.beat)), 0, 1);

      const bands = Array.isArray(frame.bands) ? frame.bands : null;
      const bands128 = Array.isArray(frame.bands128) ? frame.bands128 : null;
      if (bands && bands.length > 0) {
        const len = bands.length;
        for (let i = 0; i < AUDIO_BAND_COUNT; i++) {
          const idx = Math.min(len - 1, Math.floor((i * len) / AUDIO_BAND_COUNT));
          targetBands[i] = scaleAudioEnergy(bands[idx]);
        }
      } else if (bands128 && bands128.length >= 128) {
        for (let i = 0; i < AUDIO_BAND_COUNT; i++) {
          targetBands[i] = scaleAudioEnergy((num(bands128[i], 0) + num(bands128[i + 64], 0)) * 0.5);
        }
      } else {
        // Synthesize smooth musical curve from bass/mid/treble if only scalar energies were supplied
        for (let i = 0; i < AUDIO_BAND_COUNT; i++) {
          const u = i / (AUDIO_BAND_COUNT - 1);
          const v = u < 0.35 ? targetBass : u < 0.72 ? targetMid : targetTreble;
          targetBands[i] = v;
        }
      }
    }

    function stepAudio(dt) {
      const now = nowMs();
      const stale = !optAudioSync || !lastAudioPacketAt || now - lastAudioPacketAt > AUDIO_STALE_MS;
      const wantActive = !stale && targetAudioActive;

      const presK = wantActive ? 1 - Math.exp(-dt * 9.0) : 1 - Math.exp(-dt * 2.8);
      audioState.presence += ((wantActive ? 1 : 0) - audioState.presence) * presK;
      if (!wantActive && audioState.presence < 0.002) {
        audioState.presence = 0;
      }
      audioState.active = audioState.presence > 0.002;

      const attK = 1 - Math.exp(-dt * 26.0);
      const relK = 1 - Math.exp(-dt * 9.5);
      const beatRelK = 1 - Math.exp(-dt * 12.0);

      const gRms = wantActive ? targetRms : 0;
      const gBass = wantActive ? targetBass : 0;
      const gMid = wantActive ? targetMid : 0;
      const gTreble = wantActive ? targetTreble : 0;
      const gBeat = wantActive ? targetBeat : 0;

      audioState.rms += (gRms - audioState.rms) * (gRms > audioState.rms ? attK : relK);
      audioState.bass += (gBass - audioState.bass) * (gBass > audioState.bass ? attK : relK);
      audioState.mid += (gMid - audioState.mid) * (gMid > audioState.mid ? attK : relK);
      audioState.treble += (gTreble - audioState.treble) * (gTreble > audioState.treble ? attK : relK);
      audioState.beat += (gBeat - audioState.beat) * (gBeat > audioState.beat ? attK : beatRelK);
      targetBeat = Math.max(0, targetBeat - dt * 2.8);

      const bandAtt = 1 - Math.exp(-dt * 28.0);
      const bandRel = 1 - Math.exp(-dt * 10.5);
      const peakDrop = dt * 0.42;

      for (let i = 0; i < AUDIO_BAND_COUNT; i++) {
        const goal = wantActive ? targetBands[i] : 0;
        const cur = smoothBands[i];
        const next = cur + (goal - cur) * (goal > cur ? bandAtt : bandRel);
        smoothBands[i] = next < 0.001 ? 0 : next;
        peakBands[i] = Math.max(smoothBands[i], Math.max(0, peakBands[i] - peakDrop));
      }
    }

    function uploadAudioTexture() {
      for (let i = 0; i < AUDIO_BAND_COUNT; i++) {
        const o = i * 4;
        audioTexBuf[o] = Math.round(clamp(smoothBands[i], 0, 1) * 255);
        audioTexBuf[o + 1] = Math.round(clamp(peakBands[i], 0, 1) * 255);
        audioTexBuf[o + 2] = Math.round(clamp(targetBands[i], 0, 1) * 255);
        audioTexBuf[o + 3] = 255;
      }
      gl.bindTexture(gl.TEXTURE_2D, audioTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, AUDIO_BAND_COUNT, 1, gl.RGBA, gl.UNSIGNED_BYTE, audioTexBuf);
    }

    function computeCameraTransform(timeSec) {
      let parallaxDx = 0;
      let parallaxDy = 0;
      let shakeDx = 0;
      let shakeDy = 0;
      let zoom = 1.0;

      const enableParallax = optParallax && (camCfg.parallax !== false);
      if (enableParallax) {
        const pAmt = clamp(num(camCfg.parallaxAmount, compositeMode === 'base-plus-fx' ? 0.32 : 0.5), 0, 2.0);
        const maxShiftX = orthoW * 0.014 * pAmt;
        const maxShiftY = orthoH * 0.014 * pAmt;
        parallaxDx += (0.5 - mouseSmoothX) * 2.0 * maxShiftX + Math.sin(timeSec * 0.38) * maxShiftX * 0.24;
        parallaxDy += (mouseSmoothY - 0.5) * 2.0 * maxShiftY + Math.cos(timeSec * 0.31) * maxShiftY * 0.20;
        zoom = Math.max(zoom, 1.0 + 0.032 * pAmt);
      } else if (camCfg.breathing !== false) {
        // Gentle subtle cinematic breathing when parallax is off
        const bAmt = clamp(num(camCfg.breathingAmount, 0.16), 0, 1.0);
        shakeDx += Math.sin(timeSec * 0.35) * orthoW * 0.0028 * bAmt;
        shakeDy += Math.cos(timeSec * 0.28) * orthoH * 0.0024 * bAmt;
        zoom = Math.max(zoom, 1.0 + 0.008 * bAmt);
      }

      if (camCfg.shake) {
        const sAmp = clamp(num(camCfg.shakeAmplitude, 0.45), 0, 2.0);
        const sSpd = clamp(num(camCfg.shakeSpeed, 1.0), 0.1, 6.0);
        const ax = orthoW * 0.0048 * sAmp;
        const ay = orthoH * 0.0048 * sAmp;
        shakeDx += (Math.sin(timeSec * 1.15 * sSpd) * 0.65 + Math.cos(timeSec * 2.3 * sSpd) * 0.35) * ax;
        shakeDy += (Math.cos(timeSec * 0.95 * sSpd) * 0.65 + Math.sin(timeSec * 1.9 * sSpd) * 0.35) * ay;
        zoom = Math.max(zoom, 1.0 + 0.016 * sAmp);
      }

      // Subtle music bass-thump zoom breathing when audio is active
      if (optAudioSync && audioState.presence > 0.002) {
        const thump = (audioState.bass * 0.008 + audioState.beat * 0.009) * audioState.presence;
        zoom += thump;
      }

      return { parallaxDx, parallaxDy, shakeDx, shakeDy, zoom };
    }

    function renderStaticBaseFrame() {
      if (disposed || gl.isContextLost()) return;
      const tex = baseTexture || layers[0]?.texture;
      if (!tex) return;

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, cw, ch);
      gl.disable(gl.BLEND);
      gl.clearColor(clearCol[0], clearCol[1], clearCol[2], clearCol[3]);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.useProgram(compositeProg);
      gl.bindVertexArray(layerVao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      if (compLoc.uTex) gl.uniform1i(compLoc.uTex, 0);
      if (compLoc.uOrtho) gl.uniform2f(compLoc.uOrtho, orthoW, orthoH);
      if (compLoc.uOrigin) gl.uniform2f(compLoc.uOrigin, orthoW * 0.5, orthoH * 0.5);
      if (compLoc.uSize) gl.uniform2f(compLoc.uSize, orthoW, orthoH);
      if (compLoc.uScale) gl.uniform2f(compLoc.uScale, 1, 1);
      if (compLoc.uRotation) gl.uniform1f(compLoc.uRotation, 0);
      if (compLoc.uCamOffset) gl.uniform2f(compLoc.uCamOffset, 0, 0);
      if (compLoc.uCamZoom) gl.uniform1f(compLoc.uCamZoom, 1.0);
      if (compLoc.uUvRect) gl.uniform4f(compLoc.uUvRect, 0, 0, 1, 1);
      if (compLoc.uColor) gl.uniform3f(compLoc.uColor, 1, 1, 1);
      if (compLoc.uAlpha) gl.uniform1f(compLoc.uAlpha, 1.0);
      if (compLoc.uBlendMode) gl.uniform1i(compLoc.uBlendMode, 0);
      if (compLoc.uAudioGlow) gl.uniform1f(compLoc.uAudioGlow, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.bindVertexArray(null);
      framesRendered++;
    }

    function resolveLayerAudioEnergy(audioCfg) {
      if (!optAudioSync || audioState.presence <= 0.002 || !audioCfg || audioCfg.reactive === false) {
        return 0;
      }
      const band = String(audioCfg.band || 'bass').toLowerCase();
      const raw =
        band === 'mid'
          ? audioState.mid
          : band === 'treble'
            ? audioState.treble
            : band === 'beat'
              ? audioState.beat
              : band === 'rms'
                ? audioState.rms
                : audioState.bass * 0.65 + audioState.beat * 0.35;
      const weight = clamp(num(audioCfg.weight, 0.7), 0, 2.0);
      return clamp(raw * weight * audioState.presence, 0, 1.5);
    }

    function renderFrame(dt) {
      if (disposed || gl.isContextLost()) return;
      if (!optSceneMotion) {
        renderStaticBaseFrame();
        return;
      }
      const t0 = nowMs();

      elapsed += dt;
      const smoothK = 1 - Math.exp(-Math.min(1, dt * 6));
      mouseSmoothX += (mouseTargetX - mouseSmoothX) * smoothK;
      mouseSmoothY += (mouseTargetY - mouseSmoothY) * smoothK;

      stepAudio(dt);

      for (const layer of layers) {
        if (layer.spritesheet && layer.spritesheet.frames.length > 1) {
          layer.ssAcc += dt;
          let guard = 0;
          while (guard < layer.spritesheet.frames.length) {
            const fDur = num(layer.spritesheet.frames[layer.ssFrame]?.duration, 0.1);
            const stepDur = fDur > 0 ? fDur : 0.1;
            if (layer.ssAcc < stepDur) break;
            layer.ssAcc -= stepDur;
            layer.ssFrame = (layer.ssFrame + 1) % layer.spritesheet.frames.length;
            guard++;
          }
        }
      }

      for (const ps of particleSystems) {
        ps.step(dt, elapsed, audioState);
      }

      const cam = computeCameraTransform(elapsed);
      const aBass = optAudioSync ? audioState.bass * audioState.presence : 0;
      const aMid = optAudioSync ? audioState.mid * audioState.presence : 0;
      const aTreble = optAudioSync ? audioState.treble * audioState.presence : 0;
      const aBeat = optAudioSync ? audioState.beat * audioState.presence : 0;
      const aRms = optAudioSync ? audioState.rms * audioState.presence : 0;

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, cw, ch);
      gl.disable(gl.BLEND);
      gl.clearColor(clearCol[0], clearCol[1], clearCol[2], clearCol[3]);
      gl.clear(gl.COLOR_BUFFER_BIT);

      for (let li = 0; li < layers.length; li++) {
        const layer = layers[li];
        if (!layer.texture || layer.alpha <= 0.001) continue;

        const ssRect = layer.spritesheet ? computeSpritesheetUvRect(layer.spritesheet, layer.ssFrame) : [0, 0, 1, 1];
        let drawTex = layer.texture;
        let compositeUvRect = ssRect;

        if (layer.effects.length > 0) {
          gl.disable(gl.BLEND);
          gl.bindVertexArray(fsVao);
          gl.viewport(0, 0, cw, ch);

          let srcTex = layer.texture;
          let usePong = false;

          for (let ei = 0; ei < layer.effects.length; ei++) {
            const fx = layer.effects[ei];
            const fxProg = fx.program;
            if (!fxProg) continue;

            const dst = usePong ? pongFbo : pingFbo;
            gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
            gl.useProgram(fxProg.prog);

            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, srcTex);
            if (fxProg.uTex) gl.uniform1i(fxProg.uTex, 0);

            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, fx.maskTex || whiteTex);
            if (fxProg.uMask) gl.uniform1i(fxProg.uMask, 1);

            gl.activeTexture(gl.TEXTURE2);
            gl.bindTexture(gl.TEXTURE_2D, fx.flowTex || neutralFlowTex);
            if (fxProg.uFlow) gl.uniform1i(fxProg.uFlow, 2);

            if (fxProg.uHasMask) gl.uniform1f(fxProg.uHasMask, fx.maskTex ? 1.0 : 0.0);
            if (fxProg.uHasFlow) gl.uniform1f(fxProg.uHasFlow, fx.flowTex ? 1.0 : 0.0);
            if (fxProg.uTime) gl.uniform1f(fxProg.uTime, elapsed);
            if (fxProg.uSpeed) gl.uniform1f(fxProg.uSpeed, fx.speed);
            if (fxProg.uStrength) gl.uniform1f(fxProg.uStrength, fx.strength);
            if (fxProg.uScale) gl.uniform1f(fxProg.uScale, fx.scale);
            if (fxProg.uDirection) gl.uniform1f(fxProg.uDirection, fx.direction);
            if (fxProg.uResolution) gl.uniform2f(fxProg.uResolution, cw, ch);
            if (fxProg.uMouse) gl.uniform2f(fxProg.uMouse, mouseSmoothX, mouseSmoothY);
            if (fxProg.uUvRect) {
              const r = ei === 0 ? ssRect : [0, 0, 1, 1];
              gl.uniform4f(fxProg.uUvRect, r[0], r[1], r[2], r[3]);
            }
            if (fxProg.uMaskRect) {
              gl.uniform4f(fxProg.uMaskRect, fx.maskRect[0], fx.maskRect[1], fx.maskRect[2], fx.maskRect[3]);
            }
            if (fxProg.uParams) {
              gl.uniform4f(fxProg.uParams, fx.p0, fx.p1, fx.p2, fx.p3);
            }
            if (fxProg.uAudioBass) gl.uniform1f(fxProg.uAudioBass, aBass);
            if (fxProg.uAudioMid) gl.uniform1f(fxProg.uAudioMid, aMid);
            if (fxProg.uAudioTreble) gl.uniform1f(fxProg.uAudioTreble, aTreble);
            if (fxProg.uAudioBeat) gl.uniform1f(fxProg.uAudioBeat, aBeat);
            if (fxProg.uAudioRms) gl.uniform1f(fxProg.uAudioRms, aRms);
            if (fxProg.uAudioWeight) gl.uniform1f(fxProg.uAudioWeight, fx.audioWeight);

            gl.drawArrays(gl.TRIANGLES, 0, 6);
            srcTex = dst.tex;
            usePong = !usePong;
          }

          drawTex = srcTex;
          compositeUvRect = [0, 0, 1, 1];
        }

        // Composite layer onto main framebuffer
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, cw, ch);
        const blendCode = setBlendMode(layer.blending);

        const lAudio = resolveLayerAudioEnergy(layer.audio);
        const lScaleBoost = layer.audio?.scaleWeight ? 1.0 + lAudio * num(layer.audio.scaleWeight, 0.08) : 1.0;
        const lAlphaBoost = layer.audio?.alphaWeight ? lAudio * num(layer.audio.alphaWeight, 0.3) : 0;
        const lGlow = layer.audio?.glowWeight ? lAudio * num(layer.audio.glowWeight, 0.45) : lAudio * 0.25;
        const camDx = cam.parallaxDx * layer.parallaxDepth[0] + cam.shakeDx;
        const camDy = cam.parallaxDy * layer.parallaxDepth[1] + cam.shakeDy;

        gl.useProgram(compositeProg);
        gl.bindVertexArray(layerVao);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, drawTex);
        if (compLoc.uTex) gl.uniform1i(compLoc.uTex, 0);
        if (compLoc.uOrtho) gl.uniform2f(compLoc.uOrtho, orthoW, orthoH);
        if (compLoc.uOrigin) gl.uniform2f(compLoc.uOrigin, layer.origin[0], layer.origin[1]);
        if (compLoc.uSize) gl.uniform2f(compLoc.uSize, layer.size[0], layer.size[1]);
        if (compLoc.uScale) gl.uniform2f(compLoc.uScale, layer.scale[0] * lScaleBoost, layer.scale[1] * lScaleBoost);
        if (compLoc.uRotation) gl.uniform1f(compLoc.uRotation, layer.rotation);
        if (compLoc.uCamOffset) gl.uniform2f(compLoc.uCamOffset, camDx, camDy);
        if (compLoc.uCamZoom) gl.uniform1f(compLoc.uCamZoom, cam.zoom);
        if (compLoc.uUvRect) {
          gl.uniform4f(compLoc.uUvRect, compositeUvRect[0], compositeUvRect[1], compositeUvRect[2], compositeUvRect[3]);
        }
        if (compLoc.uColor) gl.uniform3f(compLoc.uColor, layer.color[0], layer.color[1], layer.color[2]);
        if (compLoc.uAlpha) gl.uniform1f(compLoc.uAlpha, clamp(layer.alpha + lAlphaBoost, 0, 1));
        if (compLoc.uBlendMode) gl.uniform1i(compLoc.uBlendMode, blendCode);
        if (compLoc.uAudioGlow) gl.uniform1f(compLoc.uAudioGlow, lGlow);

        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }

      // Render 2D sprite particle systems
      if (particleSystems.length > 0) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, cw, ch);
        gl.useProgram(particleProg);
        gl.bindVertexArray(particleVao);
        if (partLoc.uOrtho) gl.uniform2f(partLoc.uOrtho, orthoW, orthoH);
        if (partLoc.uCamZoom) gl.uniform1f(partLoc.uCamZoom, cam.zoom);
        if (partLoc.uTex) gl.uniform1i(partLoc.uTex, 0);

        for (let pi = 0; pi < particleSystems.length; pi++) {
          const ps = particleSystems[pi];
          if (!ps.texture) continue;
          const quadCount = ps.fillVertices(particleScratch, audioState);
          if (quadCount <= 0) continue;

          if (partLoc.uCamOffset) {
            gl.uniform2f(
              partLoc.uCamOffset,
              cam.parallaxDx * ps.parallaxDepth[0] + cam.shakeDx,
              cam.parallaxDy * ps.parallaxDepth[1] + cam.shakeDy
            );
          }

          setBlendMode(ps.blending);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, ps.texture);
          gl.bindBuffer(gl.ARRAY_BUFFER, particleVbo);
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, particleScratch.subarray(0, quadCount * 6 * 8));
          gl.drawArrays(gl.TRIANGLES, 0, quadCount * 6);
        }
      }

      // Render translucent WebGL2 Audio Visualizer overlay when audio is active
      if (audioVizProg && vizLoc && vizCfg.modeCode > 0 && audioState.presence > 0.002) {
        uploadAudioTexture();
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, cw, ch);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(audioVizProg);
        gl.bindVertexArray(fsVao);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, audioTex);
        if (vizLoc.uAudioTex) gl.uniform1i(vizLoc.uAudioTex, 0);
        if (vizLoc.uResolution) gl.uniform2f(vizLoc.uResolution, cw, ch);
        if (vizLoc.uTime) gl.uniform1f(vizLoc.uTime, elapsed);
        if (vizLoc.uVizMode) gl.uniform1i(vizLoc.uVizMode, vizCfg.modeCode);
        if (vizLoc.uVizPos) gl.uniform1i(vizLoc.uVizPos, vizCfg.posCode);
        if (vizLoc.uBarCount) gl.uniform1f(vizLoc.uBarCount, vizCfg.barCount);
        if (vizLoc.uOpacity) gl.uniform1f(vizLoc.uOpacity, clamp(audioState.presence * vizCfg.intensity, 0, 1));
        if (vizLoc.uColorA) gl.uniform3f(vizLoc.uColorA, vizCfg.colorA[0], vizCfg.colorA[1], vizCfg.colorA[2]);
        if (vizLoc.uColorB) gl.uniform3f(vizLoc.uColorB, vizCfg.colorB[0], vizCfg.colorB[1], vizCfg.colorB[2]);
        if (vizLoc.uAudioBass) gl.uniform1f(vizLoc.uAudioBass, aBass);
        if (vizLoc.uAudioMid) gl.uniform1f(vizLoc.uAudioMid, aMid);
        if (vizLoc.uAudioTreble) gl.uniform1f(vizLoc.uAudioTreble, aTreble);
        if (vizLoc.uAudioBeat) gl.uniform1f(vizLoc.uAudioBeat, aBeat);
        if (vizLoc.uAudioRms) gl.uniform1f(vizLoc.uAudioRms, aRms);
        if (vizLoc.uMouse) gl.uniform2f(vizLoc.uMouse, mouseSmoothX, mouseSmoothY);

        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }

      gl.bindVertexArray(null);
      if (framesRendered === 0) {
        const err = gl.getError();
        if (err !== gl.NO_ERROR) glErrors++;
      }
      framesRendered++;
      lastFrameMs = nowMs() - t0;
    }

    function tick(ts) {
      rafId = 0;
      if (disposed || !running) return;
      if (!shouldAnimateNow()) {
        stopLoop();
        return;
      }

      const fps = effectiveTargetFps();
      const minIntervalMs = fps < 58 ? 1000 / fps - 1.5 : 0;
      if (minIntervalMs > 0 && lastRenderTs > 0 && ts - lastRenderTs < minIntervalMs) {
        rafId = raf(tick);
        return;
      }

      if (!lastTs) {
        lastTs = ts;
        lastRenderTs = ts;
        renderFrame(0.016);
      } else {
        const dt = clamp((ts - lastTs) / 1000, 0.001, 0.06);
        lastTs = ts;
        lastRenderTs = ts;
        renderFrame(dt);
      }
      if (running && !disposed) {
        rafId = raf(tick);
      }
    }

    function start() {
      explicitPaused = false;
      syncRunState();
    }

    function pause() {
      explicitPaused = true;
      stopLoop();
    }

    function resume() {
      explicitPaused = false;
      syncRunState();
    }

    function setPaused(paused) {
      if (paused) pause();
      else resume();
    }

    function setMouse(nx, ny) {
      if (Number.isFinite(nx)) mouseTargetX = clamp(nx, 0, 1);
      if (Number.isFinite(ny)) mouseTargetY = clamp(1 - ny, 0, 1);
    }

    function resize() {
      if (disposed || gl.isContextLost()) return;
      const next = computeTargetDims();
      if (next.w !== cw || next.h !== ch) {
        cw = next.w;
        ch = next.h;
        canvas.width = cw;
        canvas.height = ch;
        resizeFbo(gl, pingFbo, cw, ch);
        resizeFbo(gl, pongFbo, cw, ch);
      }
      if (readyFlag && !running) {
        if (!optSceneMotion) renderStaticBaseFrame();
        else renderFrame(0.001);
      }
    }

    function setOptions(next = {}) {
      if (disposed || !next || typeof next !== 'object') return;
      const prevMotion = optSceneMotion;
      const prevEco = optEcoMode;

      if (typeof next.sceneMotion === 'boolean') optSceneMotion = next.sceneMotion;
      if (typeof next.parallax === 'boolean') optParallax = next.parallax;
      if (typeof next.ecoMode === 'boolean') optEcoMode = next.ecoMode;
      if (next.targetFps !== undefined) optTargetFps = num(next.targetFps, 0);
      if (typeof next.audioSync === 'boolean') {
        optAudioSync = next.audioSync;
        if (!optAudioSync) {
          targetAudioActive = false;
          targetBands.fill(0);
        }
      }
      if (next.audioSensitivity !== undefined) {
        optAudioSensitivity = clamp(num(next.audioSensitivity, optAudioSensitivity), 0.2, 3.0);
      }
      if (typeof next.audioVisualizer === 'string') {
        optAudioVisualizer = next.audioVisualizer.toLowerCase();
      }
      if (next.audioMeta && typeof next.audioMeta === 'object') {
        optAudioMeta = next.audioMeta;
      }
      if (typeof next.accentColor === 'string') {
        optAccentColor = next.accentColor;
      }
      if (typeof next.paused === 'boolean') {
        explicitPaused = next.paused;
      }

      vizCfg = resolveVisualizerConfig();

      if (prevEco !== optEcoMode) {
        resize();
      }

      if (readyFlag && prevMotion && !optSceneMotion) {
        stopLoop();
        renderStaticBaseFrame();
        return;
      }

      syncRunState();
    }

    function getStats() {
      let activeParticles = 0;
      for (const ps of particleSystems) activeParticles += ps.particles.length;
      let effectCount = 0;
      for (const l of layers) effectCount += l.effects.length;
      return {
        width: cw,
        height: ch,
        orthoWidth: orthoW,
        orthoHeight: orthoH,
        compositeMode,
        layerCount: layers.length,
        effectCount,
        particleSystemCount: particleSystems.length,
        activeParticles,
        framesRendered,
        running,
        paused: explicitPaused,
        sceneMotion: optSceneMotion,
        ecoMode: optEcoMode,
        targetFps: effectiveTargetFps(),
        audioActive: audioState.active,
        visualizerMode: vizCfg.modeName,
        ready: readyFlag,
        lastFrameMs: Math.round(lastFrameMs * 100) / 100,
        glErrors,
      };
    }

    function destroy() {
      if (disposed) return;
      disposed = true;
      stopLoop();
      canvas.removeEventListener('webglcontextlost', onContextLost, false);
      if (G.document && typeof G.document.removeEventListener === 'function') {
        G.document.removeEventListener('visibilitychange', onVisibilityChange, false);
      }
      try {
        for (const tex of ownedTextures) gl.deleteTexture(tex);
        ownedTextures.length = 0;
        assetTextureCache.clear();
        proceduralTextures.clear();
        gl.deleteFramebuffer(pingFbo.fbo);
        gl.deleteFramebuffer(pongFbo.fbo);
        gl.deleteBuffer(fsVbo);
        gl.deleteVertexArray(fsVao);
        gl.deleteBuffer(layerVbo);
        gl.deleteVertexArray(layerVao);
        gl.deleteBuffer(particleVbo);
        gl.deleteVertexArray(particleVao);
        gl.deleteProgram(compositeProg);
        gl.deleteProgram(particleProg);
        if (audioVizProg) gl.deleteProgram(audioVizProg);
        for (const entry of effectPrograms.values()) gl.deleteProgram(entry.prog);
        effectPrograms.clear();
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        // Ignore cleanup errors on lost context
      }
      if (ownsCanvas && canvas.parentNode) {
        try {
          canvas.remove();
        } catch {
          // Ignore DOM removal failure
        }
      }
    }

    async function loadTextureByRefs(refSrc, refBare, wrapRepeat, isBaseRoot) {
      const candidates = resolveCandidateUrls(refSrc, refBare, isBaseRoot);
      if (candidates.length === 0) return null;
      const cacheKey = `${candidates[0]}|${wrapRepeat ? 1 : 0}`;
      if (assetTextureCache.has(cacheKey)) return assetTextureCache.get(cacheKey);

      for (const url of candidates) {
        const img = await loadImageDecoded(url);
        if (disposed || gl.isContextLost()) return null;
        if (img) {
          const tex = uploadTextureSource(gl, img, wrapRepeat);
          ownedTextures.push(tex);
          assetTextureCache.set(cacheKey, tex);
          return tex;
        }
      }
      return null;
    }

    function buildNormalizedFxList(rawEffects, layerForMask) {
      const fxList = [];
      if (!Array.isArray(rawEffects)) return fxList;
      for (const fx of rawEffects) {
        if (!fx || typeof fx.type !== 'string') continue;
        const normType = normalizeEffectType(fx.type);
        const program = getEffectProgram(normType);
        if (!program) continue;
        const pObj = fx.params && typeof fx.params === 'object' ? fx.params : {};
        const maskKey = fx.maskSrc || fx.mask || '';
        const flowKey = fx.flowSrc || fx.flowMask || '';
        const maskUrls = maskKey ? resolveCandidateUrls(fx.maskSrc, fx.mask, false) : [];
        const flowUrls = flowKey ? resolveCandidateUrls(fx.flowSrc, fx.flowMask, false) : [];
        const maskTex = maskUrls[0] ? assetTextureCache.get(`${maskUrls[0]}|0`) || null : null;
        const flowTex = flowUrls[0] ? assetTextureCache.get(`${flowUrls[0]}|0`) || null : null;
        const audioCfg = fx.audio && typeof fx.audio === 'object' ? fx.audio : null;
        const audioWeight = audioCfg
          ? (audioCfg.reactive === false ? 0 : clamp(num(audioCfg.weight, defaultAudioWeightForEffect(normType)), 0, 2.0))
          : defaultAudioWeightForEffect(normType);

        fxList.push({
          type: normType,
          program,
          speed: num(fx.speed, 1.0),
          strength: num(fx.strength, 0.5),
          scale: num(fx.scale, 1.0),
          direction: num(fx.direction, 0.0),
          maskTex,
          flowTex,
          maskRect: computeMaskUvRect(fx, layerForMask, orthoW, orthoH),
          audioWeight,
          p0: num(pObj.p0, 0),
          p1: num(pObj.p1, 0),
          p2: num(pObj.p2, 0),
          p3: num(pObj.p3, 0),
        });
      }
      return fxList;
    }

    const ready = (async () => {
      try {
        const rawLayers = Array.isArray(bundle.layers) ? bundle.layers : [];
        const rawBaseEffects = Array.isArray(bundle.baseEffects) ? bundle.baseEffects : [];
        const rawParticles = Array.isArray(bundle.particles) ? bundle.particles : [];

        // Gather all unique texture loads in parallel
        const loadJobs = new Map();
        const queueLoad = (refSrc, refBare, wrapRepeat, isBaseRoot) => {
          const candidates = resolveCandidateUrls(refSrc, refBare, isBaseRoot);
          if (candidates.length === 0) return;
          const k = `${candidates[0]}|${wrapRepeat ? 1 : 0}`;
          if (!loadJobs.has(k)) {
            loadJobs.set(k, { refSrc, refBare, wrapRepeat, isBaseRoot });
          }
        };

        if (bundle.baseImage || options.baseImageUrl) {
          queueLoad(bundle.baseImage || '', '', false, true);
        }

        const queueEffects = (efList) => {
          if (!Array.isArray(efList)) return;
          for (const fx of efList) {
            if (!fx || typeof fx !== 'object') continue;
            if (fx.maskSrc || fx.mask) queueLoad(fx.maskSrc, fx.mask, false, false);
            if (fx.flowSrc || fx.flowMask) queueLoad(fx.flowSrc, fx.flowMask, false, false);
          }
        };
        queueEffects(rawBaseEffects);

        for (const l of rawLayers) {
          if (!l || typeof l !== 'object') continue;
          const isBaseRole = l.role === 'base' || l.isBase === true;
          const hasScroll = Array.isArray(l.effects) && l.effects.some((e) => e && normalizeEffectType(e.type) === 'scroll');
          if (l.src || l.asset || (isBaseRole && (bundle.baseImage || options.baseImageUrl))) {
            queueLoad(l.src || (isBaseRole ? bundle.baseImage : ''), l.asset, hasScroll, isBaseRole);
          }
          queueEffects(l.effects);
        }

        for (const p of rawParticles) {
          if (p && (p.src || p.asset)) {
            queueLoad(p.src, p.asset, false, false);
          }
        }

        await Promise.all(
          Array.from(loadJobs.values()).map((job) =>
            loadTextureByRefs(job.refSrc, job.refBare, job.wrapRepeat, job.isBaseRoot)
          )
        );
        if (disposed) return controller;

        // Resolve cached baseImage texture if available
        if (bundle.baseImage || options.baseImageUrl) {
          const baseUrls = resolveCandidateUrls(bundle.baseImage || '', '', true);
          if (baseUrls[0]) {
            baseTexture = assetTextureCache.get(`${baseUrls[0]}|0`) || null;
          }
        }

        if (compositeMode === 'base-plus-fx') {
          const explicitBaseLayer = rawLayers.find((l) => l && (l.role === 'base' || l.isBase === true));
          const baseHasScroll =
            (Array.isArray(explicitBaseLayer?.effects) &&
              explicitBaseLayer.effects.some((e) => e && normalizeEffectType(e.type) === 'scroll')) ||
            rawBaseEffects.some((e) => e && normalizeEffectType(e.type) === 'scroll');

          let resolvedBaseTex = baseTexture;
          if (!resolvedBaseTex && explicitBaseLayer) {
            const urls = resolveCandidateUrls(explicitBaseLayer.src || bundle.baseImage, explicitBaseLayer.asset, true);
            if (urls[0]) {
              resolvedBaseTex = assetTextureCache.get(`${urls[0]}|${baseHasScroll ? 1 : 0}`) || assetTextureCache.get(`${urls[0]}|0`) || null;
            }
          }
          if (!resolvedBaseTex && rawLayers[0]) {
            const l0 = rawLayers[0];
            const urls = resolveCandidateUrls(l0.src, l0.asset, false);
            if (urls[0]) resolvedBaseTex = assetTextureCache.get(`${urls[0]}|0`) || null;
          }
          if (resolvedBaseTex) {
            baseTexture = resolvedBaseTex;
            const combinedBaseEffects =
              explicitBaseLayer && Array.isArray(explicitBaseLayer.effects) && explicitBaseLayer.effects.length > 0
                ? explicitBaseLayer.effects
                : rawBaseEffects;
            const baseFxList = buildNormalizedFxList(combinedBaseEffects, explicitBaseLayer || { role: 'base' });
            layers.push({
              id: explicitBaseLayer?.id || 'base',
              role: 'base',
              texture: resolvedBaseTex,
              origin: [orthoW * 0.5, orthoH * 0.5],
              size: [orthoW, orthoH],
              scale: [1, 1],
              rotation: 0,
              alpha: 1.0,
              color: [1, 1, 1],
              blending: 'normal',
              parallaxDepth: parseParallaxDepth(explicitBaseLayer?.parallaxDepth, 1.0, 2.5),
              spritesheet: null,
              ssFrame: 0,
              ssAcc: 0,
              audio: explicitBaseLayer?.audio || null,
              effects: baseFxList,
            });
          }

          // Layer animated spritesheets, FX overlays, and additive/screen glow layers cleanly over baseImage
          for (const l of rawLayers) {
            if (!l || l === explicitBaseLayer || l.role === 'base' || l.isBase === true) continue;
            const blend = normalizeBlendMode(l.blending || l.blend || 'normal');
            const ss =
              l.spritesheet && Array.isArray(l.spritesheet.frames) && l.spritesheet.frames.length > 0
                ? l.spritesheet
                : null;
            const isOverlay =
              Boolean(ss) ||
              l.overlay === true ||
              l.role === 'spritesheet-overlay' ||
              l.role === 'fx-overlay' ||
              l.role === 'overlay' ||
              l.role === 'glow' ||
              l.role === 'audio' ||
              blend === 'additive' ||
              blend === 'screen';
            if (!isOverlay) continue;

            const hasScroll = Array.isArray(l.effects) && l.effects.some((e) => e && normalizeEffectType(e.type) === 'scroll');
            const urls = resolveCandidateUrls(l.src, l.asset, false);
            const tex = urls[0] ? assetTextureCache.get(`${urls[0]}|${hasScroll ? 1 : 0}`) || null : null;
            if (!tex) continue;

            layers.push({
              id: l.id || `overlay-${layers.length}`,
              role: l.role || 'overlay',
              texture: tex,
              origin: vec2From(l.origin, orthoW * 0.5, orthoH * 0.5),
              size: vec2From(l.size, num(l.width, orthoW), num(l.height, orthoH)),
              scale: vec2From(l.scale, 1, 1),
              rotation: num(l.rotation, 0),
              alpha: clamp(num(l.alpha, 1.0), 0, 1),
              color: vec3From(l.color, 1, 1, 1),
              blending: blend,
              parallaxDepth: parseParallaxDepth(l.parallaxDepth, 1.08, 3.0),
              spritesheet: ss,
              ssFrame: 0,
              ssAcc: 0,
              audio: l.audio && typeof l.audio === 'object' ? l.audio : null,
              effects: buildNormalizedFxList(l.effects, l),
            });
          }
        } else {
          // 'full-layers' multi-layer compositor
          for (const l of rawLayers) {
            if (!l || (!l.src && !l.asset)) continue;
            const isBaseRole = l.role === 'base' || l.isBase === true;
            const hasScroll = Array.isArray(l.effects) && l.effects.some((e) => e && normalizeEffectType(e.type) === 'scroll');
            const urls = resolveCandidateUrls(l.src, l.asset, isBaseRole);
            const tex = urls[0] ? assetTextureCache.get(`${urls[0]}|${hasScroll ? 1 : 0}`) || null : null;
            if (!tex) continue;

            const ss =
              l.spritesheet && Array.isArray(l.spritesheet.frames) && l.spritesheet.frames.length > 0
                ? l.spritesheet
                : null;

            layers.push({
              id: l.id || `layer-${layers.length}`,
              role: l.role || 'layer',
              texture: tex,
              origin: vec2From(l.origin, orthoW * 0.5, orthoH * 0.5),
              size: vec2From(l.size, num(l.width, orthoW), num(l.height, orthoH)),
              scale: vec2From(l.scale, 1, 1),
              rotation: num(l.rotation, 0),
              alpha: clamp(num(l.alpha, 1.0), 0, 1),
              color: vec3From(l.color, 1, 1, 1),
              blending: normalizeBlendMode(l.blending || l.blend || 'normal'),
              parallaxDepth: parseParallaxDepth(l.parallaxDepth, 1.0, 3.0),
              spritesheet: ss,
              ssFrame: 0,
              ssAcc: 0,
              audio: l.audio && typeof l.audio === 'object' ? l.audio : null,
              effects: buildNormalizedFxList(l.effects, l),
            });
          }

          // Fallback to baseImage if full-layers failed to resolve any textures
          if (layers.length === 0 && baseTexture) {
            layers.push({
              id: 'base-fallback',
              role: 'base',
              texture: baseTexture,
              origin: [orthoW * 0.5, orthoH * 0.5],
              size: [orthoW, orthoH],
              scale: [1, 1],
              rotation: 0,
              alpha: 1.0,
              color: [1, 1, 1],
              blending: 'normal',
              parallaxDepth: [1.0, 1.0],
              spritesheet: null,
              ssFrame: 0,
              ssAcc: 0,
              audio: null,
              effects: buildNormalizedFxList(rawBaseEffects, { role: 'base' }),
            });
          }
        }

        if (layers.length === 0) {
          throw new Error('Scene bundle loaded zero renderable layers');
        }
        if (!baseTexture) {
          baseTexture = layers[0].texture;
        }

        for (const pDef of rawParticles) {
          if (!pDef || typeof pDef !== 'object') continue;
          const ps = createParticleSystemRuntime(pDef, orthoW, orthoH);
          const pUrls = pDef.src || pDef.asset ? resolveCandidateUrls(pDef.src, pDef.asset, false) : [];
          const loadedTex = pUrls[0] ? assetTextureCache.get(`${pUrls[0]}|0`) || null : null;
          ps.texture = loadedTex || getProceduralTexture(pDef.procedural || 'glow');
          particleSystems.push(ps);
        }

        // Pre-warm each particle system to steady-state (matching starttime & lifetime) so frame 0 is already alive
        if (particleSystems.length > 0) {
          let maxWarm = PREWARM_SECONDS;
          for (const ps of particleSystems) {
            const dur = num(ps.prewarmDuration, PREWARM_SECONDS);
            if (dur > maxWarm) maxWarm = dur;
            const steps = Math.max(1, Math.round(dur / PREWARM_DT));
            let warmT = 0;
            for (let s = 0; s < steps; s++) {
              warmT += PREWARM_DT;
              ps.step(PREWARM_DT, warmT, SILENT_AUDIO);
            }
          }
          elapsed = maxWarm;
        }

        if (disposed) return controller;
        readyFlag = true;

        // Paint Frame 0 immediately so canvas is crisp even when paused or sceneMotion === false
        if (!optSceneMotion) {
          renderStaticBaseFrame();
        } else {
          renderFrame(0.016);
        }

        if (ownsCanvas) {
          canvas.style.opacity = '1';
        }

        syncRunState();
        if (options.onReady) options.onReady(controller);
        return controller;
      } catch (err) {
        if (ownsCanvas && canvas.parentNode) {
          try {
            canvas.remove();
          } catch {
            // Ignore DOM removal failure
          }
        }
        if (!disposed && options.onError) options.onError(err);
        throw err;
      }
    })();

    const controller = {
      canvas,
      setAudioFrame,
      setOptions,
      setPaused,
      setMouse,
      resize,
      start,
      pause,
      resume,
      destroy,
      getStats,
      ready,
    };

    return controller;
  }

  function isWebGL2Supported() {
    try {
      const c = G.document.createElement('canvas');
      const gl = c.getContext('webgl2');
      if (!gl) return false;
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Primary v6 public entry point: mounts a real-time WebGL2 scene + audio-reactive renderer
   * into either a container element (creating a managed full-bleed <canvas>) or directly onto a <canvas>.
   */
  function mount(containerEl, options = {}) {
    if (!containerEl) {
      if (options.onError) options.onError(new Error('Invalid mount container'));
      return null;
    }
    const manifest = options.manifest || options.bundle;
    if (!manifest || typeof manifest !== 'object') {
      if (options.onError) options.onError(new Error('Missing scene manifest/bundle'));
      return null;
    }

    const isCanvas = String(containerEl.tagName || '').toUpperCase() === 'CANVAS';
    let canvas = containerEl;
    let ownsCanvas = false;

    if (!isCanvas) {
      canvas = G.document.createElement('canvas');
      ownsCanvas = true;
      if (options.canvasClassName) {
        canvas.className = String(options.canvasClassName);
      }
      canvas.setAttribute('data-scene-live', '1');
      canvas.setAttribute('aria-hidden', 'true');
      canvas.style.position = 'absolute';
      canvas.style.inset = '0';
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.display = 'block';
      canvas.style.objectFit = 'cover';
      canvas.style.pointerEvents = 'none';
      canvas.style.opacity = '0';
      canvas.style.transition = 'opacity 180ms ease';
      const scrim =
        typeof containerEl.querySelector === 'function'
          ? containerEl.querySelector(':scope > .ag-atelier-wp-scrim')
          : null;
      if (scrim && scrim.parentNode === containerEl) {
        containerEl.insertBefore(canvas, scrim);
      } else {
        containerEl.appendChild(canvas);
      }
    }

    const assetBase = options.assetBaseUrl || options.itemBaseUrl || '';
    return createCoreRenderer(canvas, isCanvas ? containerEl.parentElement : containerEl, ownsCanvas, manifest, assetBase, options);
  }

  /**
   * Backward-compatible entry point for legacy callers passing (canvas, bundle, assetBaseUrl, options).
   */
  function mountSceneBundle(canvas, bundle, assetBaseUrl, options = {}) {
    return createCoreRenderer(canvas, canvas?.parentElement || null, false, bundle, assetBaseUrl, options);
  }

  const publicApi = {
    version: '2.0.0',
    isSupported: isWebGL2Supported,
    mount,
    mountSceneBundle,
  };

  G.__AG_ATELIER_SCENE_RENDERER__ = publicApi;
  G.__AG_ATELIER_SCENE_ENGINE__ = publicApi;
})(typeof window !== 'undefined' ? window : globalThis);
