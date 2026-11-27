/* Antigravity Atelier - WebGL2 Real-Time Wallpaper Scene Renderer (Zero Deps, Safe DOM API) */
(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : window);
  if (!G || !G.document) return;

  const MAX_CANVAS_W = 1920;
  const MAX_CANVAS_H = 1080;
  const MAX_PARTICLES_PER_SYS = 420;
  const PREWARM_SECONDS = 4.0;
  const PREWARM_DT = 0.1;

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
out vec4 fragColor;
void main() {
  vec4 tex = texture(uTex, vUv);
  vec3 rgb = tex.rgb * uColor;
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
uniform vec4 uParams;
out vec4 fragColor;
vec4 sampleSrc(vec2 uv) {
  vec2 c = clamp(uv, vec2(0.001), vec2(0.999));
  return texture(uTex, uUvRect.xy + c * uUvRect.zw);
}
vec4 sampleSrcWrap(vec2 uv) {
  vec2 w = fract(uv);
  return texture(uTex, uUvRect.xy + w * uUvRect.zw);
}
`;

  const EFFECT_BODIES = {
    waterripple: `void main() {
  float mask = uHasMask > 0.5 ? texture(uMask, vUv).r : 1.0;
  if (mask <= 0.002) {
    fragColor = sampleSrc(vUv);
    return;
  }
  float t = uTime * clamp(uSpeed, 0.05, 8.0);
  float sc = clamp(uScale, 0.15, 16.0);
  float amp = clamp(uStrength, 0.0, 2.0) * 0.0068 * mask;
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
  float crest = smoothstep(0.55, 1.55, (w1 + w2 + ring) * 0.5) * 0.045 * mask * clamp(uStrength, 0.0, 1.5);
  col.rgb += vec3(crest);
  fragColor = col;
}`,

    waterwaves: `void main() {
  float mask = uHasMask > 0.5 ? texture(uMask, vUv).r : 1.0;
  if (mask <= 0.002) {
    fragColor = sampleSrc(vUv);
    return;
  }
  float t = uTime * clamp(uSpeed, 0.05, 8.0);
  float sc = clamp(uScale, 0.15, 16.0);
  float amp = clamp(uStrength, 0.0, 2.0) * 0.0075 * mask;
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
  float mask = uHasMask > 0.5 ? texture(uMask, vUv).r : 1.0;
  if (mask <= 0.002) {
    fragColor = sampleSrc(vUv);
    return;
  }
  float t = uTime * clamp(uSpeed, 0.05, 6.0) * 0.45;
  float amp = clamp(uStrength, 0.0, 2.0) * 0.032 * mask;
  vec2 flow = uHasFlow > 0.5
    ? (texture(uFlow, vUv).rg - vec2(0.5)) * 2.0
    : vec2(cos(uDirection), sin(uDirection)) * 0.65;
  flow.y = -flow.y;
  float p0 = fract(t);
  float p1 = fract(t + 0.5);
  float blend = abs(2.0 * p0 - 1.0);
  vec4 c0 = sampleSrc(vUv - flow * (p0 * amp));
  vec4 c1 = sampleSrc(vUv - flow * (p1 * amp));
  fragColor = mix(c0, c1, blend);
}`,

    shake: `void main() {
  float mask = uHasMask > 0.5 ? texture(uMask, vUv).r : 1.0;
  if (mask <= 0.002) {
    fragColor = sampleSrc(vUv);
    return;
  }
  float t = uTime * clamp(uSpeed, 0.05, 8.0);
  float sc = clamp(uScale, 0.2, 12.0);
  float amp = clamp(uStrength, 0.0, 2.0) * 0.0085 * mask;
  vec2 dir = uHasFlow > 0.5
    ? (texture(uFlow, vUv).rg - vec2(0.5)) * 2.0
    : vec2(cos(uDirection), sin(uDirection));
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
  float mask = uHasMask > 0.5 ? texture(uMask, vUv).r : 1.0;
  if (mask <= 0.002) {
    fragColor = sampleSrc(vUv);
    return;
  }
  float t = uTime * clamp(uSpeed, 0.05, 8.0);
  float sc = clamp(uScale, 0.2, 12.0);
  float amp = clamp(uStrength, 0.0, 2.0) * 0.010 * mask;
  float gust = 0.65 + 0.35 * sin(t * 0.55 + vUv.x * 2.2);
  float w1 = sin(t * 2.0 + vUv.x * 5.0 * sc + vUv.y * 3.0 * sc);
  float w2 = cos(t * 3.1 - vUv.x * 3.5 * sc + vUv.y * 6.0 * sc) * 0.4;
  vec2 disp = vec2((w1 + w2) * gust, (w2 * 0.55) * gust) * amp;
  fragColor = sampleSrc(vUv + disp);
}`,

    scroll: `void main() {
  float mask = uHasMask > 0.5 ? texture(uMask, vUv).r : 1.0;
  float t = uTime * clamp(uSpeed, 0.01, 10.0);
  vec2 vel = vec2(cos(uDirection), sin(uDirection)) * (0.055 * clamp(uStrength, 0.05, 4.0));
  vec4 baseCol = sampleSrc(vUv);
  vec4 scrollCol = sampleSrcWrap(vUv + vel * t);
  fragColor = mix(baseCol, scrollCol, mask);
}`,

    pulse: `void main() {
  float mask = uHasMask > 0.5 ? texture(uMask, vUv).r : 1.0;
  vec4 col = sampleSrc(vUv);
  if (mask <= 0.002) {
    fragColor = col;
    return;
  }
  float t = uTime * clamp(uSpeed, 0.05, 10.0);
  float wave = 0.5 + 0.5 * sin(t * 2.4 + vUv.x * 0.5);
  float amt = clamp(uStrength, 0.0, 2.0) * 0.40 * mask;
  col.rgb *= (1.0 - amt * 0.32) + amt * 1.12 * wave;
  col.rgb += col.rgb * (amt * 0.25 * wave);
  fragColor = col;
}`,

    godrays: `void main() {
  float mask = uHasMask > 0.5 ? texture(uMask, vUv).r : 1.0;
  vec4 col = sampleSrc(vUv);
  if (mask <= 0.002) {
    fragColor = col;
    return;
  }
  float t = uTime * clamp(uSpeed, 0.05, 6.0);
  float sc = clamp(uScale, 0.25, 8.0);
  vec2 dir = vec2(cos(uDirection - 0.785), sin(uDirection - 0.785));
  vec2 perp = vec2(-dir.y, dir.x);
  float coord = dot(vUv - vec2(0.5), perp) * (7.0 * sc);
  float along = clamp(dot(vUv, dir) * 0.8 + 0.2, 0.0, 1.0);
  float beam1 = pow(0.5 + 0.5 * sin(coord + t * 0.55), 3.0);
  float beam2 = pow(0.5 + 0.5 * sin(coord * 1.73 - t * 0.38 + 1.4), 4.0);
  float falloff = smoothstep(0.0, 0.85, vUv.y) * (0.45 + 0.55 * along);
  float rays = (beam1 * 0.65 + beam2 * 0.55) * falloff * mask * clamp(uStrength, 0.0, 2.0) * 0.22;
  vec3 rayTint = mix(vec3(1.0, 0.96, 0.86), col.rgb + vec3(0.35), 0.35);
  col.rgb += rayTint * rays;
  fragColor = col;
}`,

    spin: `void main() {
  float mask = uHasMask > 0.5 ? texture(uMask, vUv).r : 1.0;
  if (mask <= 0.002) {
    fragColor = sampleSrc(vUv);
    return;
  }
  float angle = uTime * clamp(uSpeed, -10.0, 10.0) * clamp(uStrength, 0.05, 4.0) * 0.65 * mask;
  vec2 aspect = vec2(uResolution.x / max(1.0, uResolution.y), 1.0);
  vec2 p = (vUv - vec2(0.5)) * aspect;
  float c = cos(angle);
  float s = sin(angle);
  vec2 rot = vec2(p.x * c - p.y * s, p.x * s + p.y * c) / aspect + vec2(0.5);
  vec4 baseCol = sampleSrc(vUv);
  vec4 spinCol = sampleSrc(rot);
  fragColor = mix(baseCol, spinCol, mask);
}`,

    depthparallax: `void main() {
  float depth = uHasMask > 0.5 ? texture(uMask, vUv).r : (0.5 + 0.5 * (1.0 - vUv.y));
  float t = uTime * clamp(uSpeed, 0.05, 4.0);
  vec2 breath = vec2(sin(t * 0.45) * 0.16, cos(t * 0.35) * 0.12);
  vec2 mOff = (uMouse - vec2(0.5)) * 0.75 + breath;
  float amp = clamp(uStrength, 0.0, 2.0) * 0.018;
  vec2 disp = mOff * ((depth - 0.5) * amp);
  fragColor = sampleSrc(vUv + disp);
}`,

    filmgrain: `void main() {
  float mask = uHasMask > 0.5 ? texture(uMask, vUv).r : 1.0;
  vec4 col = sampleSrc(vUv);
  float frame = floor(uTime * 24.0 * clamp(uSpeed, 0.2, 4.0));
  vec2 p = floor(vUv * uResolution * 0.5) + vec2(frame * 13.37, frame * 7.13);
  float h = fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
  float grain = (h - 0.5) * 0.075 * clamp(uStrength, 0.0, 2.0) * mask;
  col.rgb = clamp(col.rgb + vec3(grain), 0.0, 1.0);
  fragColor = col;
}`,
  };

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

  function encodeAssetUrl(base, filename, versionTag) {
    const cleanBase = String(base || '').replace(/\/+$/, '');
    const cleanName = String(filename || '')
      .replace(/^\/+/, '')
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    const q = versionTag ? `?v=${encodeURIComponent(versionTag)}` : '';
    return `${cleanBase}/${cleanName}${q}`;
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

  function createParticleSystemRuntime(def, orthoW, orthoH) {
    const origin = vec2From(def.origin, orthoW * 0.5, orthoH * 0.5);
    const scale = vec2From(def.scale, 1, 1);
    const maxCount = clamp(Math.round(num(def.maxCount, 40)), 1, MAX_PARTICLES_PER_SYS);
    const rate = clamp(num(def.rate, 6), 0, 200);
    const instantaneous = clamp(Math.round(num(def.instantaneous, 0)), 0, maxCount);

    const em = def.emitter && typeof def.emitter === 'object' ? def.emitter : {};
    const emitterType = em.type === 'sphererandom' ? 'sphererandom' : 'boxrandom';
    const boxMin = vec2From(em.min, -orthoW * 0.5, -orthoH * 0.5);
    const boxMax = vec2From(em.max, orthoW * 0.5, orthoH * 0.5);
    const radiusMin = Math.max(0, num(em.radiusMin, 0));
    const radiusMax = Math.max(radiusMin, num(em.radiusMax, 320));
    const speedMin = num(em.speedMin, 0);
    const speedMax = num(em.speedMax, 0);
    const directions = vec2From(em.directions, 1, 1);

    const lifeRange = vec2From(def.lifetime, 3.0, 6.0);
    const sizeRange = vec2From(def.size, 12, 26);
    const alphaRange = vec2From(def.alpha, 0.35, 0.85);
    const colorMin = vec3From(def.colorMin, 1, 1, 1);
    const colorMax = vec3From(def.colorMax, colorMin[0], colorMin[1], colorMin[2]);
    const velMin = vec2From(def.velocityMin, -15, -15);
    const velMax = vec2From(def.velocityMax, 15, 15);
    const gravity = vec2From(def.gravity, 0, 0);
    const drag = Math.max(0, num(def.drag, 0.1));
    const rotRange = vec2From(def.rotation, 0, Math.PI * 2);
    const angVelRange = vec2From(def.angularVelocity, -0.4, 0.4);

    const turb = def.turbulence && typeof def.turbulence === 'object' ? def.turbulence : null;
    const oscA = def.oscillateAlpha && typeof def.oscillateAlpha === 'object' ? def.oscillateAlpha : null;
    const oscP = def.oscillatePos && typeof def.oscillatePos === 'object' ? def.oscillatePos : null;
    const fade = def.alphaFade && typeof def.alphaFade === 'object' ? def.alphaFade : { fadeIn: 0.15, fadeOut: 0.82 };
    const szChg = def.sizeChange && typeof def.sizeChange === 'object' ? def.sizeChange : null;

    const ss =
      def.spritesheet && Array.isArray(def.spritesheet.frames) && def.spritesheet.frames.length > 0
        ? def.spritesheet
        : null;

    const scaleAvg = clamp(Math.max(Math.abs(scale[0]), Math.abs(scale[1])), 0.15, 4.0);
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
        lx = cx * rad * scale[0];
        ly = cy * rad * scale[1];
        const spd = randRange(speedMin, speedMax);
        rvx = cx * spd;
        rvy = cy * spd;
      } else {
        lx = randRange(boxMin[0], boxMax[0]) * scale[0];
        ly = randRange(boxMin[1], boxMax[1]) * scale[1];
      }

      const life = Math.max(0.25, randRange(lifeRange[0], lifeRange[1]));
      const cMix = Math.random();
      const baseSz = clamp(randRange(sizeRange[0], sizeRange[1]) * scaleAvg, 2, 340);

      particles.push({
        x: origin[0] + lx,
        y: origin[1] + ly,
        vx: randRange(velMin[0], velMax[0]) + rvx,
        vy: randRange(velMin[1], velMax[1]) + rvy,
        age: 0,
        life,
        size: baseSz,
        alpha: clamp(randRange(alphaRange[0], alphaRange[1]), 0.02, 1.0),
        r: colorMin[0] + (colorMax[0] - colorMin[0]) * cMix,
        g: colorMin[1] + (colorMax[1] - colorMin[1]) * cMix,
        b: colorMin[2] + (colorMax[2] - colorMin[2]) * cMix,
        rot: randRange(rotRange[0], rotRange[1]),
        angVel: randRange(angVelRange[0], angVelRange[1]),
        seed: Math.random() * 1000,
      });
    }

    for (let i = 0; i < instantaneous; i++) spawnOne();

    function step(dt, elapsed) {
      if (rate > 0) {
        emitAcc += rate * dt;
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
      const turbStrength = turb ? clamp(num(turb.strength, 30), 0, 260) : 0;
      const turbScale = turb ? clamp(num(turb.scale, 0.008), 0.0005, 0.1) : 0;

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.age += dt;
        if (p.age >= p.life) {
          particles[i] = particles[particles.length - 1];
          particles.pop();
          continue;
        }
        p.vx += gravity[0] * dt;
        p.vy += gravity[1] * dt;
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
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.angVel * dt;
      }
    }

    function fillVertices(buf) {
      const fadeIn = clamp(num(fade?.fadeIn, 0.15), 0, 0.95);
      const fadeOut = clamp(num(fade?.fadeOut, 0.85), fadeIn + 0.01, 1.0);
      const szStart = szChg ? clamp(num(szChg.start, 1.0), 0.05, 4.0) : 1.0;
      const szEnd = szChg ? clamp(num(szChg.end, 1.0), 0.05, 4.0) : 1.0;
      const oscAFreq = oscA ? num(oscA.freq, 1.5) : 0;
      const oscAMin = oscA ? clamp(num(oscA.scaleMin, 0.25), 0, 1) : 1;
      const oscAMax = oscA ? clamp(num(oscA.scaleMax, 1.0), oscAMin, 1.5) : 1;
      const oscPFreq = oscP ? num(oscP.freq, 1.0) : 0;
      const oscPScale = oscP ? clamp(num(oscP.scale, 10), 0, 120) : 0;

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
        const alpha = clamp(p.alpha * aMult, 0, 1);
        if (alpha <= 0.003) continue;

        const half = 0.5 * p.size * (szStart + (szEnd - szStart) * t);
        let px = p.x;
        let py = p.y;
        if (oscPScale > 0 && oscPFreq > 0) {
          px += Math.sin(p.age * oscPFreq * Math.PI * 2 + p.seed) * oscPScale;
          py += Math.cos(p.age * oscPFreq * Math.PI * 1.7 + p.seed * 1.3) * oscPScale;
        }

        const c = Math.cos(p.rot) * half;
        const s = Math.sin(p.rot) * half;

        // Quad corners in Y-DOWN ortho space: TL(-1,-1), TR(1,-1), BL(-1,1), BR(1,1)
        const tlx = px - c + s;
        const tly = py - s - c;
        const trx = px + c + s;
        const tryy = py + s - c;
        const blx = px - c - s;
        const bly = py - s + c;
        const brx = px + c - s;
        const bry = py + s + c;

        let u0 = 0;
        let v0 = 0;
        let u1 = 1;
        let v1 = 1;
        if (ss) {
          const fIdx = Math.floor(t * ss.frames.length) % ss.frames.length;
          const rect = computeSpritesheetUvRect(ss, fIdx);
          u0 = rect[0];
          v0 = rect[1];
          u1 = u0 + rect[2];
          v1 = v0 + rect[3];
        }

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
      blending: def.blending === 'normal' ? 'normal' : 'additive',
      maxCount,
      texture: null,
      particles,
      step,
      fillVertices,
    };
  }

  function mountSceneBundle(canvas, bundle, assetBaseUrl, options = {}) {
    if (!canvas || !bundle || typeof bundle !== 'object') {
      if (options.onError) options.onError(new Error('Invalid canvas or scene bundle'));
      return null;
    }

    const orthoW = Math.max(1, num(bundle.ortho?.width, 1920));
    const orthoH = Math.max(1, num(bundle.ortho?.height, 1080));
    const maxW = Math.max(64, num(options.maxWidth, MAX_CANVAS_W));
    const maxH = Math.max(64, num(options.maxHeight, MAX_CANVAS_H));
    const fitScale = Math.min(1, maxW / orthoW, maxH / orthoH);
    const cw = Math.max(1, Math.round(orthoW * fitScale));
    const ch = Math.max(1, Math.round(orthoH * fitScale));
    canvas.width = cw;
    canvas.height = ch;

    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
    });
    if (!gl) {
      const err = new Error('WebGL2 unavailable');
      if (options.onError) options.onError(err);
      return null;
    }

    const compositeProg = linkProgram(gl, LAYER_COMPOSITE_VS, LAYER_COMPOSITE_FS);
    const particleProg = linkProgram(gl, PARTICLE_VS, PARTICLE_FS);
    if (!compositeProg || !particleProg) {
      if (compositeProg) gl.deleteProgram(compositeProg);
      if (particleProg) gl.deleteProgram(particleProg);
      const err = new Error('Failed to compile core WebGL2 shaders');
      if (options.onError) options.onError(err);
      return null;
    }

    const effectPrograms = new Map();
    function getEffectProgram(type) {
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
        uParams: gl.getUniformLocation(prog, 'uParams'),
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
    };

    const partLoc = {
      uOrtho: gl.getUniformLocation(particleProg, 'uOrtho'),
      uCamOffset: gl.getUniformLocation(particleProg, 'uCamOffset'),
      uCamZoom: gl.getUniformLocation(particleProg, 'uCamZoom'),
      uTex: gl.getUniformLocation(particleProg, 'uTex'),
    };

    // Fullscreen quad VAO (for effect FBO passes): x, y, u, v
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
    const pingFbo = createFbo(gl, cw, ch);
    const pongFbo = createFbo(gl, cw, ch);

    const ownedTextures = [whiteTex, neutralFlowTex, pingFbo.tex, pongFbo.tex];
    const assetTextureCache = new Map();
    const proceduralTextures = new Map();

    function getProceduralTexture(kind) {
      const k = kind === 'petal' || kind === 'spark' || kind === 'smoke' ? kind : 'glow';
      if (proceduralTextures.has(k)) return proceduralTextures.get(k);
      const tex = uploadTextureSource(gl, makeProceduralSpriteCanvas(k), false);
      ownedTextures.push(tex);
      proceduralTextures.set(k, tex);
      return tex;
    }

    const versionTag = options.versionTag || '';
    const clearCol = Array.isArray(bundle.clearColor) && bundle.clearColor.length >= 4
      ? [num(bundle.clearColor[0], 0), num(bundle.clearColor[1], 0), num(bundle.clearColor[2], 0), num(bundle.clearColor[3], 1)]
      : [0, 0, 0, 1];
    const camCfg = bundle.camera && typeof bundle.camera === 'object' ? bundle.camera : {};

    let disposed = false;
    let running = false;
    let readyFlag = false;
    let rafId = 0;
    let lastTs = 0;
    let elapsed = 0;
    let framesRendered = 0;
    let lastFrameMs = 0;
    let glErrors = 0;
    let mouseTargetX = 0.5;
    let mouseTargetY = 0.5;
    let mouseSmoothX = 0.5;
    let mouseSmoothY = 0.5;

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

    const onContextLost = (ev) => {
      ev.preventDefault();
      pause();
    };
    canvas.addEventListener('webglcontextlost', onContextLost, false);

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

    function computeCameraTransform(timeSec) {
      let dx = 0;
      let dy = 0;
      let zoom = 1.0;
      if (camCfg.parallax) {
        const pAmt = clamp(num(camCfg.parallaxAmount, 0.5), 0, 2.0);
        const maxShiftX = orthoW * 0.016 * pAmt;
        const maxShiftY = orthoH * 0.016 * pAmt;
        dx += (0.5 - mouseSmoothX) * 2.0 * maxShiftX + Math.sin(timeSec * 0.42) * maxShiftX * 0.25;
        dy += (mouseSmoothY - 0.5) * 2.0 * maxShiftY + Math.cos(timeSec * 0.35) * maxShiftY * 0.22;
        zoom = Math.max(zoom, 1.0 + 0.036 * pAmt);
      }
      if (camCfg.shake) {
        const sAmp = clamp(num(camCfg.shakeAmplitude, 0.5), 0, 2.0);
        const sSpd = clamp(num(camCfg.shakeSpeed, 1.0), 0.1, 6.0);
        const ax = orthoW * 0.0055 * sAmp;
        const ay = orthoH * 0.0055 * sAmp;
        dx += (Math.sin(timeSec * 1.15 * sSpd) * 0.65 + Math.cos(timeSec * 2.3 * sSpd) * 0.35) * ax;
        dy += (Math.cos(timeSec * 0.95 * sSpd) * 0.65 + Math.sin(timeSec * 1.9 * sSpd) * 0.35) * ay;
        zoom = Math.max(zoom, 1.0 + 0.018 * sAmp);
      }
      return { dx, dy, zoom };
    }

    function renderFrame(dt) {
      if (disposed || gl.isContextLost()) return;
      const t0 = typeof G.performance?.now === 'function' ? G.performance.now() : Date.now();

      elapsed += dt;
      const smoothK = 1 - Math.exp(-Math.min(1, dt * 6));
      mouseSmoothX += (mouseTargetX - mouseSmoothX) * smoothK;
      mouseSmoothY += (mouseTargetY - mouseSmoothY) * smoothK;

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
        ps.step(dt, elapsed);
      }

      const cam = computeCameraTransform(elapsed);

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
            if (fxProg.uParams) {
              gl.uniform4f(fxProg.uParams, fx.p0, fx.p1, fx.p2, fx.p3);
            }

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

        gl.useProgram(compositeProg);
        gl.bindVertexArray(layerVao);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, drawTex);
        if (compLoc.uTex) gl.uniform1i(compLoc.uTex, 0);
        if (compLoc.uOrtho) gl.uniform2f(compLoc.uOrtho, orthoW, orthoH);
        if (compLoc.uOrigin) gl.uniform2f(compLoc.uOrigin, layer.origin[0], layer.origin[1]);
        if (compLoc.uSize) gl.uniform2f(compLoc.uSize, layer.size[0], layer.size[1]);
        if (compLoc.uScale) gl.uniform2f(compLoc.uScale, layer.scale[0], layer.scale[1]);
        if (compLoc.uRotation) gl.uniform1f(compLoc.uRotation, layer.rotation);
        if (compLoc.uCamOffset) gl.uniform2f(compLoc.uCamOffset, cam.dx, cam.dy);
        if (compLoc.uCamZoom) gl.uniform1f(compLoc.uCamZoom, cam.zoom);
        if (compLoc.uUvRect) {
          gl.uniform4f(compLoc.uUvRect, compositeUvRect[0], compositeUvRect[1], compositeUvRect[2], compositeUvRect[3]);
        }
        if (compLoc.uColor) gl.uniform3f(compLoc.uColor, layer.color[0], layer.color[1], layer.color[2]);
        if (compLoc.uAlpha) gl.uniform1f(compLoc.uAlpha, layer.alpha);
        if (compLoc.uBlendMode) gl.uniform1i(compLoc.uBlendMode, blendCode);

        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }

      // Render 2D sprite particle systems
      if (particleSystems.length > 0) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, cw, ch);
        gl.useProgram(particleProg);
        gl.bindVertexArray(particleVao);
        if (partLoc.uOrtho) gl.uniform2f(partLoc.uOrtho, orthoW, orthoH);
        if (partLoc.uCamOffset) gl.uniform2f(partLoc.uCamOffset, cam.dx, cam.dy);
        if (partLoc.uCamZoom) gl.uniform1f(partLoc.uCamZoom, cam.zoom);
        if (partLoc.uTex) gl.uniform1i(partLoc.uTex, 0);

        for (let pi = 0; pi < particleSystems.length; pi++) {
          const ps = particleSystems[pi];
          if (!ps.texture) continue;
          const quadCount = ps.fillVertices(particleScratch);
          if (quadCount <= 0) continue;

          setBlendMode(ps.blending);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, ps.texture);
          gl.bindBuffer(gl.ARRAY_BUFFER, particleVbo);
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, particleScratch.subarray(0, quadCount * 6 * 8));
          gl.drawArrays(gl.TRIANGLES, 0, quadCount * 6);
        }
      }

      gl.bindVertexArray(null);
      if (framesRendered === 0) {
        const err = gl.getError();
        if (err !== gl.NO_ERROR) glErrors++;
      }
      framesRendered++;
      const t1 = typeof G.performance?.now === 'function' ? G.performance.now() : Date.now();
      lastFrameMs = t1 - t0;
    }

    function tick(ts) {
      rafId = 0;
      if (disposed || !running) return;
      if (!lastTs) {
        lastTs = ts;
        renderFrame(0.016);
      } else {
        const dt = clamp((ts - lastTs) / 1000, 0.001, 0.05);
        lastTs = ts;
        renderFrame(dt);
      }
      if (running && !disposed) {
        rafId = raf(tick);
      }
    }

    function start() {
      if (disposed || !readyFlag) return;
      if (running) return;
      running = true;
      lastTs = 0;
      if (!rafId) rafId = raf(tick);
    }

    function pause() {
      running = false;
      lastTs = 0;
      if (rafId) {
        caf(rafId);
        rafId = 0;
      }
    }

    function resume() {
      start();
    }

    function setMouse(nx, ny) {
      if (Number.isFinite(nx)) mouseTargetX = clamp(nx, 0, 1);
      if (Number.isFinite(ny)) mouseTargetY = clamp(1 - ny, 0, 1);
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
        layerCount: layers.length,
        effectCount,
        particleSystemCount: particleSystems.length,
        activeParticles,
        framesRendered,
        running,
        ready: readyFlag,
        lastFrameMs: Math.round(lastFrameMs * 100) / 100,
        glErrors,
      };
    }

    function destroy() {
      if (disposed) return;
      disposed = true;
      pause();
      canvas.removeEventListener('webglcontextlost', onContextLost, false);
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
        for (const entry of effectPrograms.values()) gl.deleteProgram(entry.prog);
        effectPrograms.clear();
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        // Ignore cleanup errors on lost context
      }
    }

    async function loadAssetTexture(filename, wrapRepeat) {
      if (!filename) return null;
      const cacheKey = `${filename}|${wrapRepeat ? 1 : 0}`;
      if (assetTextureCache.has(cacheKey)) return assetTextureCache.get(cacheKey);
      const url = encodeAssetUrl(assetBaseUrl, filename, versionTag);
      const img = await loadImageDecoded(url);
      if (disposed || !img || gl.isContextLost()) return null;
      const tex = uploadTextureSource(gl, img, wrapRepeat);
      ownedTextures.push(tex);
      assetTextureCache.set(cacheKey, tex);
      return tex;
    }

    const ready = (async () => {
      try {
        const rawLayers = Array.isArray(bundle.layers) ? bundle.layers : [];
        const rawParticles = Array.isArray(bundle.particles) ? bundle.particles : [];

        // Gather all unique asset downloads in parallel
        const uniqueAssets = new Map();
        for (const l of rawLayers) {
          if (l && l.asset) {
            const hasScroll = Array.isArray(l.effects) && l.effects.some((e) => e && e.type === 'scroll');
            const k = `${l.asset}|${hasScroll ? 1 : 0}`;
            if (!uniqueAssets.has(k)) uniqueAssets.set(k, { name: l.asset, wrap: hasScroll });
          }
          if (Array.isArray(l?.effects)) {
            for (const fx of l.effects) {
              if (fx?.mask) uniqueAssets.set(`${fx.mask}|0`, { name: fx.mask, wrap: false });
              if (fx?.flowMask) uniqueAssets.set(`${fx.flowMask}|0`, { name: fx.flowMask, wrap: false });
            }
          }
        }
        for (const p of rawParticles) {
          if (p && p.asset) uniqueAssets.set(`${p.asset}|0`, { name: p.asset, wrap: false });
        }

        await Promise.all(
          Array.from(uniqueAssets.values()).map((item) => loadAssetTexture(item.name, item.wrap))
        );
        if (disposed) return controller;

        for (const l of rawLayers) {
          if (!l || !l.asset) continue;
          const hasScroll = Array.isArray(l.effects) && l.effects.some((e) => e && e.type === 'scroll');
          const tex = assetTextureCache.get(`${l.asset}|${hasScroll ? 1 : 0}`) || null;
          if (!tex) continue;

          const fxList = [];
          if (Array.isArray(l.effects)) {
            for (const fx of l.effects) {
              if (!fx || typeof fx.type !== 'string') continue;
              const program = getEffectProgram(fx.type);
              if (!program) continue;
              const pObj = fx.params && typeof fx.params === 'object' ? fx.params : {};
              fxList.push({
                type: fx.type,
                program,
                speed: num(fx.speed, 1.0),
                strength: num(fx.strength, 0.5),
                scale: num(fx.scale, 1.0),
                direction: num(fx.direction, 0.0),
                maskTex: fx.mask ? (assetTextureCache.get(`${fx.mask}|0`) || null) : null,
                flowTex: fx.flowMask ? (assetTextureCache.get(`${fx.flowMask}|0`) || null) : null,
                p0: num(pObj.p0, 0),
                p1: num(pObj.p1, 0),
                p2: num(pObj.p2, 0),
                p3: num(pObj.p3, 0),
              });
            }
          }

          const ss =
            l.spritesheet && Array.isArray(l.spritesheet.frames) && l.spritesheet.frames.length > 0
              ? l.spritesheet
              : null;

          layers.push({
            id: l.id || '',
            texture: tex,
            origin: vec2From(l.origin, orthoW * 0.5, orthoH * 0.5),
            size: vec2From(l.size, num(l.width, orthoW), num(l.height, orthoH)),
            scale: vec2From(l.scale, 1, 1),
            rotation: num(l.rotation, 0),
            alpha: clamp(num(l.alpha, 1.0), 0, 1),
            color: vec3From(l.color, 1, 1, 1),
            blending: l.blending || 'normal',
            spritesheet: ss,
            ssFrame: 0,
            ssAcc: 0,
            effects: fxList,
          });
        }

        if (layers.length === 0) {
          throw new Error('Scene bundle loaded zero renderable layers');
        }

        for (const pDef of rawParticles) {
          if (!pDef || typeof pDef !== 'object') continue;
          const ps = createParticleSystemRuntime(pDef, orthoW, orthoH);
          const loadedTex = pDef.asset ? (assetTextureCache.get(`${pDef.asset}|0`) || null) : null;
          ps.texture = loadedTex || getProceduralTexture(pDef.procedural || 'glow');
          particleSystems.push(ps);
        }

        // Pre-warm particle systems (~4 seconds) so frame 0 is already alive
        if (particleSystems.length > 0) {
          const steps = Math.round(PREWARM_SECONDS / PREWARM_DT);
          let warmT = 0;
          for (let s = 0; s < steps; s++) {
            warmT += PREWARM_DT;
            for (const ps of particleSystems) {
              ps.step(PREWARM_DT, warmT);
            }
          }
          elapsed = warmT;
        }

        if (disposed) return controller;
        readyFlag = true;
        // Always paint frame 0 immediately so canvas is crisp even when paused
        renderFrame(0.016);
        if (!options.startPaused) {
          start();
        }
        if (options.onReady) options.onReady(controller);
        return controller;
      } catch (err) {
        if (!disposed && options.onError) options.onError(err);
        throw err;
      }
    })();

    const controller = {
      start,
      pause,
      resume,
      setMouse,
      destroy,
      getStats,
      ready,
    };

    return controller;
  }

  G.__AG_ATELIER_SCENE_ENGINE__ = {
    version: '1.0.0',
    mountSceneBundle,
  };
})(typeof window !== 'undefined' ? window : globalThis);
