(window.CORES = window.CORES || []).push({
  id: "rings",
  name: "עטרה",
  make(canvas) {
    "use strict";

    const gl = canvas.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false
    });

    if (!gl) throw new Error("עטרה requires WebGL 2.");

    const PI = Math.PI;
    const TAU = 2 * PI;
    const sin = Math.sin;
    const cos = Math.cos;
    const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
    const mix = (a, b, t) => a + (b - a) * t;

    function compile(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);

      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw new Error(
          "עטרה " +
          (type === gl.VERTEX_SHADER ? "vertex" : "fragment") +
          " shader compilation failed\n" + log
        );
      }

      return shader;
    }

    function program(vertex, fragment) {
      const vs = compile(gl.VERTEX_SHADER, vertex);
      const fs = compile(gl.FRAGMENT_SHADER, fragment);
      const p = gl.createProgram();

      gl.attachShader(p, vs);
      gl.attachShader(p, fs);
      gl.linkProgram(p);
      gl.deleteShader(vs);
      gl.deleteShader(fs);

      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        const log = gl.getProgramInfoLog(p);
        gl.deleteProgram(p);
        throw new Error("עטרה program link failed\n" + log);
      }

      const u = Object.create(null);
      const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);

      for (let i = 0; i < n; ++i) {
        const info = gl.getActiveUniform(p, i);
        const key = info.name.replace(/\[0\]$/, "");
        u[key] = gl.getUniformLocation(p, info.name);
      }

      return { p, u };
    }

    const screenVS = `#version 300 es
    precision highp float;
    precision highp int;

    out vec2 vUV;

    void main() {
      vec2 p = vec2(
        float((gl_VertexID << 1) & 2),
        float(gl_VertexID & 2)
      );

      vUV = p;
      gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
    }`;

    const colourGLSL = `
    uniform vec3 uPalette[6];

    vec3 enamel(float t) {
      float x = clamp(t, 0.0, 0.99998) * 5.0;
      int i = int(x);
      float f = fract(x);
      f = f * f * (3.0 - 2.0 * f);
      return mix(uPalette[i], uPalette[i + 1], f);
    }
    `;

    const bandCount = 7;
    const divisions = 160;

    const bandVS = `#version 300 es
    precision highp float;
    precision highp int;

    ${colourGLSL}

    uniform vec4 uGeometry[7];
    uniform vec4 uMechanism[7];
    uniform vec4 uWork[7];

    uniform vec2 uClip;
    uniform float uRadius;
    uniform int uBack;
    uniform vec4 uState;
    uniform vec4 uTime;

    out vec4 vSection;
    out vec4 vMeasure;
    out vec4 vLight;
    out vec4 vAlloy;
    out vec3 vHue;
    out vec3 vEdge;
    out vec4 vMusic;
    flat out vec4 vDesign;

    const float PI = 3.141592653589793;
    const float TAU = 6.283185307179586;
    const float CAMERA = 5.65;

    float sq(float x) {
      return x * x;
    }

    float eighth(float x) {
      x *= x;
      x *= x;
      return x * x;
    }

    float sixteenth(float x) {
      x = eighth(x);
      return x * x;
    }

    void main() {
      int j = uBack == 1 ? gl_InstanceID : 6 - gl_InstanceID;

      vec4 geometry = uGeometry[j];
      vec4 mechanism = uMechanism[j];
      vec4 work = uWork[j];

      float index = float(j);
      float f = float(gl_VertexID >> 1) / ${divisions}.0;
      float side = float(gl_VertexID & 1) * 2.0 - 1.0;
      float a = PI * (f + float(uBack));

      float radius = geometry.x;
      float ct = geometry.y;
      float st = sqrt(max(0.0, 1.0 - ct * ct));
      float axis = geometry.z;
      float radialWidth = geometry.w;

      float axialWidth = mechanism.x;
      float spin = mechanism.y;
      float teeth = mechanism.z;
      float seed = mechanism.w;

      float sa = sin(a);
      float ca = cos(a);
      float ax = cos(axis);
      float ay = sin(axis);

      mat2 turn = mat2(ax, ay, -ay, ax);

      // Perspective projection of a circular annulus and its axial wall.
      float z = radius * st * sa;
      float k = radius * st / CAMERA;
      float den = 1.0 - z / CAMERA;
      float projection = sqrt(1.0 - sq(radius / CAMERA)) / den;
      float tangentLength = length(vec2(sa - k, ct * ca));
      tangentLength = max(0.08, tangentLength);

      vec2 normal = vec2(ct * ca, sa - k) / tangentLength;
      vec2 centre = radius * projection * vec2(ca, ct * sa);

      float face = radialWidth * projection * ct / tangentLength;
      float wall = axialWidth * projection
                 * (st * sa - radius / CAMERA) / tangentLength;

      float facePx = face * uRadius;
      float wallPx = wall * uRadius;
      float halfPx = facePx + abs(wallPx);

      float pitch = TAU * uRadius * radius * projection
                  * tangentLength / (den * teeth);

      float material = a + spin;
      float world = a + axis;
      float phase = seed + uTime.x * 0.21;

      float listen = uState.x;
      float think = uState.y;
      float speech = uState.z;
      float hearing = uState.w;

      // The engraved comb moves independently of the rigid metal.
      float standing =
          0.48 * sin(material * work.x + uTime.z + seed)
        + 0.30 * sin(material * (work.x + 3.0) - uTime.z * 1.31)
        + 0.15 * sin(material * (work.x + 7.0) + uTime.z * 0.73)
        + 0.07 * sin(material * (work.x + 11.0) - uTime.z * 1.77);

      float resonance =
          0.53 + 0.29 * sin(3.0 * a + uTime.z * 0.41 + seed)
        + 0.18 * sin(5.0 * a - uTime.z * 0.27 - seed);

      float comb = speech * work.y * uRadius
                 * (0.16 + 0.84 * abs(standing))
                 * (0.62 + 0.55 * resonance);

      comb += hearing * 0.019 * uRadius
            * (0.5 + 0.5 * sin(12.0 * world + uTime.z * 0.57));

      float gap = max(1.45, uRadius * (0.010 + 0.003 * work.z));
      float extension = max(4.0, uRadius * 0.035);
      float extent = halfPx + extension + gap + comb;

      // Limit the inset to the medial axis of the projected ellipse.
      float medial = radius * projection * ct * tangentLength
                   * uRadius / max(0.80, 1.0 - k * k);

      float across = side > 0.0
        ? extent
        : -min(extent, max(halfPx + 0.8, medial * 0.94));

      vec2 position = turn * (centre + normal * across / uRadius);

      vec3 radial = vec3(turn * vec2(ca, ct * sa), st * sa);
      vec3 plane = vec3(turn * vec2(0.0, -st), ct);
      vec3 eye = normalize(vec3(-radial.xy * radius, CAMERA - z));

      vec3 key = normalize(vec3(-0.62, 0.73, 0.62));
      vec3 fill = normalize(vec3(0.77, -0.43, 0.48));

      vec3 halfKey = normalize(key + eye);
      vec3 halfFill = normalize(fill + eye);

      vec3 rimNormal = normalize(
        radial * (st * sa > radius / CAMERA ? 1.0 : -1.0)
        + plane * 0.47
      );

      float brushed = dot(rimNormal, halfKey);
      float reflected = dot(rimNormal, halfFill);

      float softbox =
          eighth(max(0.0, cos(world - 2.26 + 0.44 * st)))
        + 0.64 * eighth(max(0.0, cos(world + 0.54 - 0.27 * st)));

      float mirror =
          sixteenth(max(0.0, brushed))
        + 0.68 * sixteenth(max(0.0, reflected));

      float sweepA = 0.5 + 0.5 * cos(
        3.0 * material + uTime.x * 0.49 + seed
      );

      float sweepB = 0.5 + 0.5 * cos(
        2.0 * material - uTime.x * 0.33 + seed * 1.43
      );

      float moving = sixteenth(sweepA);
      float cutting = sixteenth(sweepB);

      float sharpA = moving * moving;
      float sharpB = cutting * cutting;

      float cloud =
          0.50
        + 0.30 * sin(2.0 * material + phase)
        + 0.20 * sin(5.0 * material - uTime.x * 0.28 + seed);

      float depth = smoothstep(-0.83, 0.70, z);
      float visibility = 0.19 + 0.81 * depth;
      visibility *= 0.91 + 0.09 * cos(world - 2.2);

      float illumination =
          0.090
        + 0.24 * cloud
        + 0.56 * softbox
        + 0.35 * moving
        + 0.22 * cutting
        + 0.52 * mirror;

      float glint =
          0.75 * sharpA
        + 0.48 * sharpB
        + 0.73 * mirror
        + 0.32 * softbox * softbox;

      float iris = 0.5 + 0.5 * cos(
        12.0 * world - 0.78 * index + 0.42 * uTime.y
      );

      illumination += listen * (0.15 + 0.38 * iris * iris);
      glint += listen * 0.57 * eighth(iris);

      float positionColour =
          0.48
        + 0.305 * sin(world + 0.55 + uTime.y * 0.17)
        + 0.135 * sin(2.0 * material + seed + uTime.y * 0.31)
        + 0.080 * sin(3.0 * world - 0.4 * seed)
        + 0.085 * sin(seed + uTime.y * 0.48);

      float neighbour =
          0.12 * sin(material * 2.0 + seed)
        + 0.095 * cos(world - uTime.y * 0.34);

      vHue = enamel(positionColour);
      vEdge = enamel(positionColour + neighbour + 0.065);

      float facetLight = 0.5 + 0.5 * sin(
        7.0 * material + seed + uTime.x * 0.47
      );

      float heartLight =
        (0.37 + 0.63 * depth)
        * (0.58 + 0.42 * sin(2.0 * world - uTime.y + seed))
        * (0.73 + 0.27 * cos(material * 3.0));

      vSection = vec4(across, facePx, wallPx, gap);

      vMeasure = vec4(
        material * teeth / TAU,
        pitch,
        halfPx,
        tangentLength
      );

      vLight = vec4(visibility, illumination, glint, depth);

      vAlloy = vec4(
        facetLight,
        heartLight,
        cloud,
        0.5 + 0.5 * cos(4.0 * material + seed - uTime.x * 0.39)
      );

      vMusic = vec4(comb, standing, resonance, iris);
      vDesign = vec4(teeth, work.z, work.w, seed);

      gl_Position = vec4(position * uClip, 0.0, 1.0);
    }`;

    const bandFS = `#version 300 es
    precision highp float;
    precision highp int;

    in vec4 vSection;
    in vec4 vMeasure;
    in vec4 vLight;
    in vec4 vAlloy;
    in vec3 vHue;
    in vec3 vEdge;
    in vec4 vMusic;
    flat in vec4 vDesign;

    uniform vec3 uGold;
    uniform vec3 uHot;
    uniform vec3 uHeartLight;
    uniform vec4 uState;
    uniform vec4 uTime;
    uniform float uRadius;
    uniform float uDay;

    out vec4 frag;

    float sq(float x) {
      return x * x;
    }

    float aaLine(float x, float h) {
      float a = abs(x);
      float l = max(0.0, h - 0.57);
      return min(1.0, 1.82 * h)
           * (1.0 - smoothstep(l, h + 0.57, a));
    }

    float interval(float x, float lo, float hi) {
      return smoothstep(lo - 0.55, lo + 0.55, x)
           * (1.0 - smoothstep(hi - 0.55, hi + 0.55, x));
    }

    float hash1(float x) {
      x = fract(x * 0.1031);
      x *= x + 33.33;
      x *= x + x;
      return fract(x);
    }

    void main() {
      float y = vSection.x;
      float face = vSection.y;
      float wall = vSection.z;
      float gap = vSection.w;

      float tooth = vMeasure.x;
      float pitch = max(0.25, vMeasure.y);
      float h = vMeasure.z;
      float distanceToEdge = abs(y) - h;

      float visibility = vLight.x;
      float illumination = vLight.y;
      float glint = vLight.z;
      float depth = vLight.w;

      float teeth = vDesign.x;
      float important = vDesign.y;
      float handedness = vDesign.z;
      float seed = vDesign.w;

      float speaking = uState.z;
      float listening = uState.x;
      float hearing = uState.w;

      float id = floor(tooth + 0.5);
      float wrapped = mod(id + teeth * 4.0, teeth);

      float xi = (fract(tooth + 0.5) - 0.5) * pitch;
      float ax = abs(xi);

      float r0 = hash1(wrapped + seed * 17.0);
      float r1 = hash1(wrapped * 7.0 + seed * 29.0 + 3.7);
      float r2 = hash1(wrapped * 13.0 + seed * 11.0 + 8.3);

      float major = 1.0 - step(0.5, mod(wrapped, 8.0));
      float medium = 1.0 - step(0.5, mod(wrapped, 4.0));
      float even = 1.0 - step(0.5, mod(wrapped, 2.0));
      float station = 1.0 - step(0.5, mod(wrapped, 24.0));

      float resolved = smoothstep(1.15, 3.25, pitch);
      float detailed = smoothstep(1.1, 3.2, h);
      float quality = resolved * detailed;

      float hotPhase = 0.5 + 0.5 * sin(
        uTime.x * (1.35 + 1.7 * r1)
        + r2 * 43.0 + seed
      );

      float sparkle = hotPhase * hotPhase;
      sparkle *= sparkle;
      sparkle *= sparkle;

      float precious = smoothstep(0.71, 0.995, r0);
      float scintillation = precious
        * (0.22 + 0.78 * sparkle)
        * (0.26 + 0.74 * glint + 0.52 * illumination);

      float light = visibility * illumination;
      float spec = glint * (0.27 + 0.73 * visibility);

      vec3 hue = vHue;
      vec3 edge = vEdge;
      vec3 hot = mix(edge, uHot, 0.35 + 0.15 * vAlloy.x);

      vec3 preciousHue = mix(
        hot, uGold,
        0.18 + 0.57 * smoothstep(0.75, 0.97, r1)
      );

      float outside = max(0.0, distanceToEdge);

      // Narrow contact shadows separate overlapping pieces of metal.
      float shadowWidth = max(1.15, 0.0145 * uRadius);
      float shadow = exp2(-1.62 * outside / shadowWidth)
                   * (0.17 + 0.47 * depth);

      float outerSide = y * handedness;
      float companion = outerSide - h - gap;

      float wireGate =
          0.11
        + 0.29 * even
        + 0.60 * smoothstep(0.20, 0.84, r2);

      float wire = aaLine(companion, 0.33 + 0.13 * important)
                 * wireGate
                 * (0.25 + 0.75 * resolved);

      float granuleSize = 0.43 + 0.46 * major
                        + 0.23 * important;

      float granuleD = length(vec2(xi, companion));
      float granule = (1.0 - smoothstep(
        max(0.0, granuleSize - 0.52),
        granuleSize + 0.52,
        granuleD
      )) * resolved * (0.21 + 0.79 * even);

      float dustD = length(vec2(
        xi + (r2 - 0.5) * pitch * 0.53,
        companion - (1.2 + 2.1 * r1)
      ));

      float dust = (1.0 - smoothstep(0.03, 1.04, dustD))
                 * precious * quality;

      float flash = scintillation * (0.31 + 0.69 * visibility);

      vec3 outsideColour =
          edge * wire * (0.040 + 0.25 * light + 0.26 * spec)
        + preciousHue * granule
          * (0.045 + 0.18 * light + 0.68 * flash + 0.15 * major * spec)
        + hot * dust * (0.11 * light + 0.73 * flash);

      float outsideAlpha = max(
        shadow,
        max(0.51 * wire, max(0.82 * granule, 0.45 * dust))
      );

      // Each tooth is a separate tine in the sounding register.
      float musicLength = vMusic.x;
      float modulation =
          0.70 + 0.14 * even + 0.16 * major
        + 0.10 * (r1 - 0.5);

      float tineLength = musicLength * modulation;
      float tineY = -handedness * y - h + 0.15;

      float tineWidth = 0.31 + 0.10 * medium + 0.09 * major;
      float tineX = aaLine(xi, tineWidth);
      float tine = tineX
                 * interval(tineY, -0.5, tineLength)
                 * smoothstep(0.15, 1.85, tineLength)
                 * resolved;

      float tineTip = (1.0 - smoothstep(
        0.14, 1.12,
        length(vec2(xi, tineY - tineLength))
      )) * smoothstep(0.55, 2.2, tineLength) * resolved;

      vec3 tineColour = mix(
        hue, edge, 0.53 + 0.44 * vMusic.y
      );

      outsideColour += tineColour * tine
                     * (0.12 + 0.32 * visibility + 0.20 * light)
                     * (0.57 + 0.43 * vMusic.z);

      outsideColour += hot * tineTip
                     * (0.17 + 0.41 * visibility + 0.24 * flash);

      outsideAlpha = max(outsideAlpha, max(0.78 * tine, tineTip));

      if (distanceToEdge > 0.67) {
        frag = vec4(outsideColour, outsideAlpha);
        return;
      }

      float body = 1.0 - smoothstep(-0.59, 0.59, distanceToEdge);

      float faceY = y + wall;
      float normalFace = faceY / max(0.65, face);
      float absFace = abs(normalFace);

      float faceMask = 1.0 - smoothstep(
        face - 0.56, face + 0.56, abs(faceY)
      );

      float wallSign = wall < 0.0 ? -1.0 : 1.0;
      float wallY = y - wallSign * face;
      float wallN = wallY / max(0.65, abs(wall));

      float shoulder = exp2(-18.0 * sq(absFace - 0.81));
      float groove = exp2(-12.0 * sq(normalFace + 0.06));

      float brushed =
          0.82
        + 0.13 * vAlloy.w
        + 0.05 * r2 * resolved;

      float metalLight = visibility
        * (0.028 + 0.15 * illumination + 0.12 * spec);

      vec3 metal =
          vec3(0.004, 0.006, 0.012)
        + hue * metalLight * brushed
          * (0.43 + 0.57 * shoulder)
        + edge * (0.012 + 0.042 * light) * vAlloy.x;

      metal *= 1.0 - 0.71 * groove * detailed;

      float innerLip = aaLine(
        y + h - 0.34,
        0.35 + 0.11 * important
      );

      float outerLip = aaLine(
        y - h + 0.34,
        0.31 + 0.09 * important
      );

      float engravedLip = aaLine(
        faceY + 0.68 * face,
        0.32 + 0.12 * important
      );

      float insetEdge = aaLine(
        faceY - 0.66 * face,
        0.29 + 0.075 * important
      );

      float seam = aaLine(
        y - wallSign * (face - abs(wall)),
        0.29 + 0.07 * important
      );

      float brightSection =
          0.48 + 0.26 * vAlloy.z
        + 0.26 * vAlloy.w;

      float railIntensity = visibility
        * (0.058 + 0.34 * illumination + 0.47 * glint);

      float interruption =
        1.0 - 0.45 * major * aaLine(xi, 0.84) * quality;

      vec3 faceColour = metal;

      faceColour += edge * engravedLip * railIntensity
                  * (0.73 + 0.41 * important) * interruption;

      faceColour += hue * insetEdge
                  * (0.033 + 0.22 * light + 0.23 * spec)
                  * brightSection;

      float transverse = 0.5 + 0.5 * cos(
        6.2831853 * (tooth + 0.22 * normalFace)
      );

      transverse *= transverse;
      transverse *= transverse;

      faceColour += edge * transverse * quality * shoulder
                  * (0.018 + 0.068 * light);

      // Recessed minute scale with a polished leading edge.
      float tickHeight =
          0.25 + 0.12 * even + 0.16 * medium + 0.31 * major
        + 0.075 * r0;

      tickHeight += speaking * (
        0.12 + 0.26 * abs(vMusic.y)
      );

      tickHeight += listening * 0.12 * vMusic.w;

      float tickBase = 0.57 * face;
      float tickEnd = tickBase - tickHeight * 1.43 * face;

      float tickMask = interval(faceY, tickEnd, tickBase);
      float lineWidth = 0.285 + 0.08 * medium + 0.11 * major;

      float cut = aaLine(xi - 0.50, lineWidth + 0.32)
                * tickMask * quality;

      float tick = aaLine(xi + 0.15, lineWidth)
                 * tickMask * resolved
                 * (0.39 + 0.61 * detailed);

      faceColour *= 1.0 - 0.83 * cut;

      float tickPower =
          0.055 + 0.17 * light + 0.23 * spec
        + 0.40 * flash + 0.15 * major * visibility;

      vec3 tickColour = mix(
        edge, preciousHue, 0.20 + 0.43 * major + 0.13 * medium
      );

      faceColour += tickColour * tick * tickPower;

      float pinY = faceY - tickEnd;
      float pin = 1.0 - smoothstep(
        0.05, 0.84 + 0.29 * major,
        length(vec2(xi, pinY))
      );

      faceColour += hot * pin * quality
                  * (0.075 * medium * light + 0.53 * flash);

      float inset = aaLine(faceY + 0.17 * face, 0.30)
                  * smoothstep(0.18, 0.33, abs(fract(tooth / 8.0) - 0.5))
                  * detailed;

      faceColour += edge * inset * (0.018 + 0.087 * light);

      // The vertical return is darker than the polished annular face.
      float wallBevel = exp2(-8.0 * sq(wallN - 0.38));
      float innerReturn = 1.0 - step(0.0, wall);

      vec3 wallColour =
          vec3(0.003, 0.005, 0.010)
        + hue * (0.012 + 0.061 * light)
        + edge * wallBevel * (0.025 + 0.105 * light + 0.18 * spec);

      wallColour += uHeartLight
                  * (0.018 + 0.085 * vAlloy.y)
                  * (0.29 + 0.71 * innerReturn)
                  * (0.42 + 0.58 * wallBevel);

      float wallScale = aaLine(xi, 0.32 + 0.12 * major)
                      * resolved * interval(wallN, -0.67, 0.62);

      wallColour += mix(hue, preciousHue, 0.27)
                  * wallScale
                  * (0.035 + 0.10 * light + 0.31 * flash);

      vec3 col = mix(wallColour, faceColour, faceMask);

      col += edge * seam * (0.033 + 0.14 * light + 0.17 * spec);
      col += hue * outerLip * (
        0.035 + 0.22 * light + 0.26 * spec
      ) * brightSection;

      col += hot * innerLip * (
        0.035 + 0.22 * light + 0.31 * spec
      );

      float heartRim = innerLip * vAlloy.y;
      col += uHeartLight * heartRim
           * (0.041 + 0.048 * speaking + 0.032 * hearing);

      // Tiny nested lozenges mark the principal divisions.
      float jewelX = abs(
        fract(tooth / 24.0 + 0.5) - 0.5
      ) * 24.0 * pitch;

      float jewelW = max(1.05, h * (0.81 + 0.33 * important));
      float jewelH = max(0.81, h * 0.65);
      float jewelY = y / jewelH;

      float diamond = jewelX / jewelW + abs(jewelY);
      float aa = 0.60 / jewelH;

      float mount = (1.0 - smoothstep(
        1.03 - aa, 1.03 + aa, diamond
      )) * detailed;

      float bezel = smoothstep(0.52 - aa, 0.52 + aa, diamond)
                  * (1.0 - smoothstep(0.94 - aa, 0.94 + aa, diamond));

      float centreStone = 1.0 - smoothstep(
        0.51 - aa, 0.51 + aa, diamond
      );

      float cutLight = clamp(
        0.65 - 0.63 * jewelY - 0.32 * jewelX / jewelW,
        0.0, 1.0
      );

      vec3 jewel = hue * 0.022;

      jewel += uGold * bezel * (
        0.11 + 0.27 * light + 0.28 * spec
      );

      jewel += mix(edge, hot, cutLight * 0.58)
             * centreStone
             * (0.11 + 0.28 * light + 0.33 * cutLight * visibility
               + 0.36 * flash);

      col = mix(col, jewel, mount * (0.54 + 0.46 * important));

      float gleamDistance = length(vec2(
        xi, y - (0.28 - 0.56 * r1) * h
      ));

      float gleam = exp2(-2.35 * gleamDistance * gleamDistance)
                  * scintillation * quality;

      col += hot * gleam * (0.29 + 0.63 * visibility);

      float yn = y / max(0.6, h);
      float roundness = 0.30 + 0.70 * exp2(-7.0 * sq(yn - 0.38)) + 0.25 * exp2(-16.0 * sq(yn + 0.62));
      vec3 sunlit = mix(hue, uGold, 0.22 + 0.20 * vAlloy.x) * roundness
                  * (0.055 + 0.12 * visibility + 0.30 * light + 0.20 * spec);
      col += uDay * sunlit * (1.0 - 0.85 * cut) * (1.0 - 0.5 * groove * detailed);
      col += uDay * uHot * (0.30 * tick * (0.35 + 0.65 * visibility) + 0.16 * innerLip * visibility);
      outsideAlpha *= 1.0 - 0.55 * uDay;
      vec3 result = mix(outsideColour, col, body);
      float alpha = mix(outsideAlpha, 1.0, body);

      frag = vec4(result, alpha);
    }`;

    const heartBedVS = `#version 300 es
    precision highp float;
    precision highp int;

    uniform vec2 uClip;
    uniform float uHeart;

    out vec2 vPoint;

    void main() {
      vec2 p = vec2(
        float((gl_VertexID << 1) & 2),
        float(gl_VertexID & 2)
      );

      vPoint = (p * 2.0 - 1.0) * 1.55;
      gl_Position = vec4(vPoint * uClip * uHeart, 0.0, 1.0);
    }`;

    const heartBedFS = `#version 300 es
    precision highp float;

    ${colourGLSL}

    uniform vec4 uLife;
    uniform vec3 uHot;
    uniform float uPixel;

    in vec2 vPoint;
    out vec4 frag;

    void main() {
      float rr = dot(vPoint, vPoint);
      float r = sqrt(rr);

      if (r >= 1.53) discard;

      float z = sqrt(max(0.0, 1.0 - rr));
      float limb = exp2(-133.0 * (r - 0.895) * (r - 0.895));
      float inner = exp2(-3.8 * rr);
      float outer = exp2(-17.0 * max(0.0, r - 0.89));

      float alpha = 1.0 - smoothstep(
        0.92 - uPixel, 1.025 + uPixel, r
      );

      float x = vPoint.x;
      float y = vPoint.y;

      float embers =
          0.50
        + 0.22 * sin(7.2 * x + 3.7 * y + 3.2 * z + uLife.x)
        + 0.17 * sin(9.3 * y - 5.6 * z - 0.57 * uLife.x)
        + 0.11 * sin(13.2 * x - 9.0 * y + 0.39 * uLife.x);

      vec3 deep = enamel(
        0.23 + 0.18 * y + 0.12 * embers
      );

      vec3 fire = enamel(
        0.62 + 0.22 * embers - 0.10 * x
      );

      vec3 c = deep * (
        0.017 + 0.036 * z + 0.043 * embers
      );

      c += fire * (
        0.025 * limb
        + 0.046 * inner * (0.6 + 0.4 * embers)
      ) * (0.73 + 0.32 * uLife.y);

      c += uLife.w * (deep * (0.16 + 0.30 * z) + fire * (0.10 + 0.34 * inner + 0.16 * embers) + uHot * (0.42 * inner * embers + 0.10 * limb));
      c *= alpha;

      c += fire * outer * (1.0 - alpha)
         * (0.011 + 0.007 * uLife.y);

      c += uHot * limb * alpha * 0.013;

      frag = vec4(c, alpha * 0.97);
    }`;

    const starVS = `#version 300 es
    precision highp float;
    precision highp int;

    ${colourGLSL}

    layout(location = 0) in vec4 aPoint;
    layout(location = 1) in vec4 aFire;

    uniform vec2 uClip;
    uniform float uRadius;
    uniform float uHeart;
    uniform mat3 uRotation;
    uniform vec4 uLife;
    uniform vec3 uHot;

    out vec3 vColour;
    out float vSharpness;

    void main() {
      float phase = uLife.x;
      float pulse = uLife.y;
      float voice = uLife.z;
      float focus = uLife.w;

      vec3 p = aPoint.xyz;
      float family = aPoint.w;

      float ember = aFire.x;
      float flux = aFire.y;
      float size = aFire.z;
      float filament = aFire.w;

      float w = 0.030 * sin(
        phase * 1.13 + p.y * 6.8 + p.z * 3.7 + family * 4.2
      );

      float w2 = 0.024 * sin(
        phase * 0.77 - p.x * 8.4 + p.z * 4.2
      );

      p += vec3(
        p.y * w - p.z * w2,
        p.z * w - p.x * w,
        p.x * w2 - p.y * w
      );

      float differential = phase * 0.13 * (0.24 + 0.76 * p.y * p.y);
      differential = 0.31 * sin(differential + p.y * 1.3);

      float sd = sin(differential);
      float cd = cos(differential);
      p.xz = mat2(cd, sd, -sd, cd) * p.xz;

      p *= 1.0 + (0.008 + 0.018 * voice)
         * sin(phase * 1.9 + 5.0 * p.x - 3.4 * p.y);

      p = uRotation * p;

      float distance2 = dot(p.xy, p.xy);

      float nearSide = smoothstep(-0.16, 0.36, p.z);
      float outside = smoothstep(0.84, 1.12, distance2);

      float visibility = mix(
        0.025 + 0.63 * outside, 1.0, nearSide
      );

      float limb = exp2(-3.35 * p.z * p.z);

      float current =
          0.52
        + 0.25 * sin(6.2 * p.x + 4.8 * p.z + phase * 0.63)
        + 0.16 * sin(7.8 * p.y - 5.7 * p.z - phase * 0.91)
        + 0.07 * sin(13.9 * p.x + 8.2 * p.y + phase * 0.37);

      float activity = 0.5 + 0.5 * sin(
        phase * (0.91 + 0.32 * family)
        + filament * 11.4 + 0.95 * p.y
      );

      float flicker = 0.5 + 0.5 * sin(
        phase * (2.4 + 1.7 * ember)
        + ember * 132.0 + family * 17.0
      );

      float sparkle = flicker * flicker;
      sparkle *= sparkle;
      sparkle *= sparkle;

      float temp =
          0.48 + 0.18 * p.y - 0.14 * p.x
        + 0.22 * (family - 0.5)
        + 0.18 * (current - 0.5)
        + 0.09 * sin(phase * 0.46 + filament * 5.0);

      vec3 hue = enamel(temp);
      vec3 fire = enamel(temp + 0.17 + 0.09 * activity);
      vec3 colour = mix(hue, fire, 0.24 + 0.59 * current);

      colour = mix(
        colour, uHot,
        0.07 + 0.23 * sparkle * smoothstep(0.67, 1.0, ember)
      );

      float amount =
          flux * visibility
        * (0.39 + 0.61 * activity)
        * (0.42 + 0.80 * current * current)
        * (0.72 + 0.56 * limb)
        * (0.81 + 0.37 * pulse + 0.27 * voice + 0.10 * focus)
        * (0.85 + 0.25 * flicker + 0.68 * sparkle * ember);

      float nominal = uHeart * uRadius * size;
      float diameter = max(2.0, nominal);

      amount *= min(1.0, nominal * nominal / (diameter * diameter));

      vColour = colour * amount;
      vSharpness = 6.2 + 3.0 * ember;

      float persp = 1.0 / (1.0 - 0.035 * p.z);
      vec2 xy = p.xy * uHeart * persp;

      gl_Position = vec4(xy * uClip, 0.0, 1.0);
      gl_PointSize = diameter;
    }`;

    const starFS = `#version 300 es
    precision highp float;

    in vec3 vColour;
    in float vSharpness;
    out vec4 frag;

    void main() {
      vec2 q = gl_PointCoord * 2.0 - 1.0;
      float d = dot(q, q);

      float core = max(0.0, exp2(-vSharpness * d) - 0.0035);
      float skirt = max(0.0, 1.0 - d);

      float light = core + 0.075 * skirt * skirt;

      frag = vec4(vColour * light, 0.0);
    }`;

    const downFS = `#version 300 es
    precision highp float;

    uniform sampler2D uImage;
    uniform vec2 uStep;
    uniform float uExtract;

    in vec2 vUV;
    out vec4 frag;

    vec3 emission(vec3 c) {
      float p = max(c.r, max(c.g, c.b));
      float bright = smoothstep(0.056, 0.31, p);
      return c * (0.034 + 1.52 * bright);
    }

    void main() {
      vec2 d = uStep;

      vec3 a = texture(uImage, vUV + vec2(-d.x, -d.y)).rgb;
      vec3 b = texture(uImage, vUV + vec2( d.x, -d.y)).rgb;
      vec3 c = texture(uImage, vUV + vec2(-d.x,  d.y)).rgb;
      vec3 e = texture(uImage, vUV + vec2( d.x,  d.y)).rgb;

      if (uExtract > 0.5) {
        a = emission(a);
        b = emission(b);
        c = emission(c);
        e = emission(e);
      }

      frag = vec4((a + b + c + e) * 0.25, 1.0);
    }`;

    const upFS = `#version 300 es
    precision highp float;

    uniform sampler2D uSmall;
    uniform sampler2D uLarge;
    uniform vec2 uStep;
    uniform float uWeight;

    in vec2 vUV;
    out vec4 frag;

    void main() {
      vec2 d = uStep;

      vec3 c = texture(uSmall, vUV + vec2(-d.x, -d.y)).rgb;
      c += texture(uSmall, vUV + vec2( d.x, -d.y)).rgb;
      c += texture(uSmall, vUV + vec2(-d.x,  d.y)).rgb;
      c += texture(uSmall, vUV + vec2( d.x,  d.y)).rgb;

      vec3 original = texture(uLarge, vUV).rgb;

      frag = vec4(mix(original, c * 0.25, uWeight), 1.0);
    }`;

    const finishFS = `#version 300 es
    precision highp float;

    uniform sampler2D uScene;
    uniform sampler2D uBloom;

    uniform vec2 uAspect;
    uniform vec4 uBody;
    uniform vec4 uLife;
    uniform vec3 uInk;
    uniform vec3 uAura;

    in vec2 vUV;
    out vec4 frag;

    float peak(vec3 c) {
      return max(c.r, max(c.g, c.b));
    }

    float grain(vec2 p) {
      return fract(
        52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))
      ) - 0.5;
    }

    void main() {
      vec2 p = (vUV - 0.5) * uAspect;
      float d = length(p);

      float fade = 1.0 - smoothstep(0.387, 0.472, d);

      if (fade <= 0.0) {
        frag = vec4(0.0);
        return;
      }

      float r = d / uBody.x;
      float day = uBody.y;
      float energy = uBody.z;
      float heart = uBody.w;

      vec4 scene = texture(uScene, vUV);
      vec3 bloom = texture(uBloom, vUV).rgb;

      float depth = sqrt(max(0.0, 1.0 - r * r));

      float cover = 1.0 - smoothstep(0.917, 1.014, r);
      float backing = cover * mix(
        0.26 + 0.21 * depth,
        0.50 + 0.20 * (1.0 - depth),
        day
      );

      float warm = smoothstep(0.1, 0.7, uAura.r - uAura.b);
      backing = mix(backing, cover * 0.93, day * warm);

      float coreDistance = d / max(0.0001, heart);
      float corona = exp2(-1.36 * coreDistance * coreDistance);
      float aureole = exp2(-0.49 * coreDistance * coreDistance);

      vec3 ink =
          vec3(0.0025, 0.0040, 0.0120)
        + uInk * (0.008 + 0.020 * depth)
        + uAura * (0.005 + 0.010 * corona);

      float up = clamp(0.5 + 0.5 * p.y / uBody.x, 0.0, 1.0);
      vec3 glass = mix(uAura * 0.74, uInk * 0.50, smoothstep(0.05, 0.95, up));
      glass += uAura * (0.34 * corona + 0.22 * smoothstep(0.70, 1.0, r));
      ink = mix(ink, glass, day);

      float exposure = 1.78 + 0.105 * energy + 0.75 * day;

      vec3 c = scene.rgb * exposure;

      c += ink * backing * (1.0 - scene.a);

      float originalPeak = peak(c);
      float glowStrength = (2.07 + 0.27 * energy)
                         * (1.0 - 0.23 * day);

      c += bloom * glowStrength
         * (1.0 - 0.55 * min(1.0, originalPeak));

      c += uAura * (
        (0.019 + 0.009 * uLife.y) * aureole
        + (0.025 + 0.012 * energy) * corona
      ) * (1.0 - scene.a) * (1.0 - 0.28 * day);

      // A shared luminance shoulder retains the hue of bright metal.
      float m = peak(c);
      float excess = max(0.0, m - 0.68);
      float mapped = 0.68 + 0.315 * excess / (0.315 + excess);

      c *= min(1.0, mapped / max(0.0001, m));

      float maximum = peak(c);
      float minimum = min(c.r, min(c.g, c.b));

      float highlight = smoothstep(0.49, 0.97, maximum);
      vec3 chroma = c / max(0.0001, maximum);

      c *= 0.93 + 0.07 * chroma;

      c -= vec3(minimum * 0.13 * highlight);
      c = max(c, vec3(0.0));

      float alpha = scene.a + backing * (1.0 - scene.a);

      float glowAlpha = clamp(
        peak(bloom) * (0.59 + 1.54 * day)
        + 0.035 * aureole,
        0.0, 0.78
      );

      alpha += (1.0 - alpha) * glowAlpha;
      alpha = max(alpha, peak(c) * mix(0.64, 0.98, day));

      float noise = grain(gl_FragCoord.xy) / 255.0;
      float visible = smoothstep(0.001, 0.025, alpha + peak(c));

      c = max(vec3(0.0), c + noise * visible);
      alpha = clamp(alpha + 0.48 * noise * visible, 0.0, 1.0);

      frag = vec4(c, alpha) * fade;
    }`;

    const bands = program(bandVS, bandFS);
    const bed = program(heartBedVS, heartBedFS);
    const star = program(starVS, starFS);
    const down = program(screenVS, downFS);
    const up = program(screenVS, upFS);
    const finish = program(screenVS, finishFS);

    const emptyVAO = gl.createVertexArray();
    const starVAO = gl.createVertexArray();

    gl.bindVertexArray(emptyVAO);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.DITHER);
    gl.clearColor(0, 0, 0, 0);

    // Seeded magnetic loops woven over the stellar photosphere.
    let randomState = 0x6d93a857;

    function random() {
      randomState ^= randomState << 13;
      randomState ^= randomState >>> 17;
      randomState ^= randomState << 5;
      return (randomState >>> 0) / 4294967296;
    }

    function unit(x, y, z) {
      const k = 1 / Math.max(1e-10, Math.hypot(x, y, z));
      return [x * k, y * k, z * k];
    }

    function cross(a, b) {
      return [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0]
      ];
    }

    function spherePoint() {
      const y = 2 * random() - 1;
      const angle = TAU * random();
      const r = Math.sqrt(1 - y * y);
      return [r * cos(angle), y, r * sin(angle)];
    }

    function warpedPoint(x, y, z) {
      const a = 0.103 * sin(4.2 * y + 2.7 * z);
      const b = 0.076 * sin(5.1 * z - 3.8 * x);
      const c = 0.089 * sin(3.6 * x + 4.8 * y);

      return unit(
        x + a * y - b * z,
        y + b * z - c * x,
        z + c * x - a * y
      );
    }

    const plasma = [];

    function particle(p, family, ember, flux, size, filament) {
      plasma.push(
        p[0], p[1], p[2], family,
        ember, flux, size, filament
      );
    }

    const activeRegions = [];

    for (let i = 0; i < 31; ++i) {
      activeRegions.push(spherePoint());
    }

    for (let i = 0; i < 203; ++i) {
      const region = activeRegions[
        Math.floor(random() * activeRegions.length)
      ];

      const spread = i < 121 ? 0.40 : 0.98;

      const centre = unit(
        region[0] + spread * (random() - 0.5),
        region[1] + spread * (random() - 0.5),
        region[2] + spread * (random() - 0.5)
      );

      const initial = cross(centre, spherePoint());
      const along = unit(initial[0], initial[1], initial[2]);
      const across = cross(centre, along);

      const prominence = i % 8 === 0;
      const filament = random();
      const family = random();

      const length = prominence
        ? 0.32 + 0.51 * random()
        : 0.115 + 0.50 * random();

      const lift = prominence
        ? 0.105 + 0.235 * random()
        : 0.014 + 0.068 * random();

      const curl = 0.018 + 0.105 * random();
      const bend = 0.066 * (2 * random() - 1);
      const frequency = 1.0 + 2.2 * random();
      const offset = random() * TAU;
      const foundation = 0.837 + 0.115 * random();

      const count = Math.floor(
        29 + length * 74 + (prominence ? 12 : 0)
      );

      const brightness =
        (0.095 + 0.245 * Math.pow(random(), 1.65))
        * (prominence ? 1.19 : 1.0);

      const strands = i % 5 === 0 ? 2 : 1;

      for (let strand = 0; strand < strands; ++strand) {
        const displacement = strand * (0.013 + random() * 0.025);

        for (let j = 0; j < count; ++j) {
          const t = (j + 0.24 * random()) / count;
          const arc = sin(PI * t);
          const a = (t - 0.5) * length;

          const wiggle = arc * (
            curl * sin(TAU * frequency * t + offset)
            + bend * sin(PI * t)
            + displacement
          );

          const jitter = 0.0075 * (random() - 0.5);
          const offsetAcross = wiggle + jitter;
          const ca = cos(a);
          const sa = sin(a);

          const p = warpedPoint(
            centre[0] * ca + along[0] * sa + across[0] * offsetAcross,
            centre[1] * ca + along[1] * sa + across[1] * offsetAcross,
            centre[2] * ca + along[2] * sa + across[2] * offsetAcross
          );

          const radius = foundation
            + lift * arc
            + 0.016 * sin(13.0 * t + offset) * arc
            + 0.012 * (random() - 0.5);

          const ember = random();

          const flux = brightness
            * (0.48 + 0.52 * arc)
            * (0.67 + 0.63 * random())
            * (strand === 0 ? 1 : 0.59);

          particle(
            [p[0] * radius, p[1] * radius, p[2] * radius],
            family,
            ember,
            flux,
            0.045 + 0.023 * random(),
            filament
          );
        }
      }
    }

    for (let i = 0; i < 2750; ++i) {
      const p = spherePoint();
      const rare = random();
      const radius = rare > 0.91
        ? 1.0 + 0.34 * Math.pow(random(), 2.0)
        : 0.77 + 0.205 * random();

      particle(
        [p[0] * radius, p[1] * radius, p[2] * radius],
        random(),
        random(),
        (0.057 + 0.216 * Math.pow(random(), 2.0))
          * (rare > 0.91 ? 0.77 : 1),
        0.034 + 0.030 * random(),
        random()
      );
    }

    const particleCount = plasma.length / 8;
    const starBuffer = gl.createBuffer();

    gl.bindVertexArray(starVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, starBuffer);

    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array(plasma),
      gl.STATIC_DRAW
    );

    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);

    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);

    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindVertexArray(emptyVAO);

    plasma.length = 0;

    let width = 0;
    let height = 0;
    let scene = null;

    const levels = [];
    const reconstruction = [];

    function target(w, h) {
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);

      gl.texParameteri(
        gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR
      );
      gl.texParameteri(
        gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR
      );
      gl.texParameteri(
        gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE
      );
      gl.texParameteri(
        gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE
      );

      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);

      const framebuffer = gl.createFramebuffer();

      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);

      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        texture,
        0
      );

      if (
        gl.checkFramebufferStatus(gl.FRAMEBUFFER) !==
        gl.FRAMEBUFFER_COMPLETE
      ) {
        gl.deleteTexture(texture);
        gl.deleteFramebuffer(framebuffer);
        throw new Error("עטרה could not allocate its rendering targets.");
      }

      return { texture, framebuffer, w, h };
    }

    function dispose(t) {
      if (!t) return;
      gl.deleteTexture(t.texture);
      gl.deleteFramebuffer(t.framebuffer);
    }

    function resize(w, h) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE0);

      dispose(scene);

      for (const t of levels) dispose(t);
      for (const t of reconstruction) dispose(t);

      levels.length = 0;
      reconstruction.length = 0;

      width = w;
      height = h;

      scene = target(w, h);

      const divisor = w < 290 ? 2 : w < 480 ? 3 : 4;
      let sw = Math.ceil(w / divisor);
      let sh = Math.ceil(h / divisor);

      for (let i = 0; i < 4; ++i) {
        levels.push(target(sw, sh));

        if (i < 3) {
          reconstruction.push(target(sw, sh));
        }

        sw = Math.max(6, Math.ceil(sw * 0.5));
        sh = Math.max(6, Math.ceil(sh * 0.5));
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }

    function destination(t) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.framebuffer : null);
      gl.viewport(0, 0, t ? t.w : width, t ? t.h : height);
    }

    function source(unit, t) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t.texture);
    }

    function triangle() {
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    function bloom() {
      gl.disable(gl.BLEND);
      gl.useProgram(down.p);
      gl.uniform1i(down.u.uImage, 0);

      let previous = scene;

      for (let i = 0; i < levels.length; ++i) {
        const next = levels[i];

        destination(next);
        source(0, previous);

        const dx = i === 0
          ? 0.25 / next.w
          : 0.73 / previous.w;

        const dy = i === 0
          ? 0.25 / next.h
          : 0.73 / previous.h;

        gl.uniform2f(down.u.uStep, dx, dy);
        gl.uniform1f(down.u.uExtract, i === 0 ? 1 : 0);

        triangle();
        previous = next;
      }

      gl.useProgram(up.p);
      gl.uniform1i(up.u.uSmall, 0);
      gl.uniform1i(up.u.uLarge, 1);

      for (let i = reconstruction.length - 1; i >= 0; --i) {
        const current = reconstruction[i];

        destination(current);
        source(0, previous);
        source(1, levels[i]);

        gl.uniform2f(
          up.u.uStep,
          0.68 / previous.w,
          0.68 / previous.h
        );

        gl.uniform1f(
          up.u.uWeight,
          i === 0 ? 0.49 : i === 1 ? 0.56 : 0.53
        );

        triangle();
        previous = current;
      }

      return previous;
    }

    // The six enamel stops are mixed before rendering.
    const palettes = [
      [
        0.59, 0.125, 1.000,
        0.30, 0.215, 1.000,
        0.075, 0.405, 1.000,
        0.047, 0.665, 1.000,
        0.075, 0.925, 1.000,
        0.095, 1.000, 0.735
      ],
      [
        1.000, 0.115, 0.036,
        1.000, 0.235, 0.028,
        1.000, 0.410, 0.036,
        1.000, 0.590, 0.065,
        1.000, 0.765, 0.155,
        1.000, 0.905, 0.340
      ],
      [
        0.185, 0.100, 1.000,
        0.370, 0.095, 1.000,
        0.580, 0.105, 1.000,
        0.790, 0.100, 1.000,
        1.000, 0.105, 0.765,
        1.000, 0.175, 0.480
      ],
      [
        0.025, 0.950, 0.835,
        0.035, 0.610, 1.000,
        0.295, 0.160, 1.000,
        0.845, 0.085, 1.000,
        1.000, 0.095, 0.340,
        1.000, 0.665, 0.060
      ]
    ];

    const golds = [
      [1.000, 0.650, 0.245],
      [1.000, 0.825, 0.310],
      [1.000, 0.410, 0.710],
      [1.000, 0.715, 0.175]
    ];

    const highlights = [
      [0.370, 0.885, 1.000],
      [1.000, 0.875, 0.405],
      [0.825, 0.375, 1.000],
      [0.250, 0.885, 1.000]
    ];

    const palette = new Float32Array(18);
    const gold = new Float32Array(3);
    const hot = new Float32Array(3);
    const ink = new Float32Array(3);
    const aura = new Float32Array(3);
    const heartLight = new Float32Array(3);
    const rotation = new Float32Array(9);

    // Radius, inclination, longitude, radial and axial half-width,
    // tooth count, winding direction, prominence, sounding excursion.
    const wheels = [
      [0.982, 0.163,  0.155, 0.0160, 0.0105, 336,  1, 0.73, 0.017],
      [0.936, 0.605,  0.975, 0.0235, 0.0155, 288, -1, 1.00, 0.061],
      [0.887, 0.929, -0.375, 0.0170, 0.0135, 264,  1, 0.52, 0.045],
      [0.838, 1.064, -2.025, 0.0220, 0.0160, 264, -1, 0.94, 0.078],
      [0.788, 0.820,  2.480, 0.0150, 0.0115, 240,  1, 0.38, 0.044],
      [0.739, 1.185,  1.355, 0.0205, 0.0140, 216, -1, 0.87, 0.086],
      [0.690, 1.304, -0.510, 0.0170, 0.0130, 192,  1, 0.63, 0.063]
    ];

    const geometry = new Float32Array(4 * bandCount);
    const mechanism = new Float32Array(4 * bandCount);
    const workmanship = new Float32Array(4 * bandCount);

    const turns = new Float64Array(bandCount);
    const precession = new Float64Array(bandCount);
    const nutation = new Float64Array(bandCount);

    for (let j = 0; j < bandCount; ++j) {
      const w = wheels[j];
      const q = j * 4;

      turns[j] = TAU * ((0.38196601125 * j + 0.087) % 1);
      precession[j] = 0;
      nutation[j] = 0.73 + j * 1.785398163;

      workmanship[q] = 5 + (j % 4);
      workmanship[q + 1] = w[8];
      workmanship[q + 2] = w[7];
      workmanship[q + 3] = j % 2 === 0 ? 1 : -1;
    }

    let clock = 0;
    let breathPhase = 0.37;
    let drift = 0.81;
    let stringPhase = 0.49;
    let heartPhase = 0.21;
    let stellarTurn = 0.45;
    let stellarTilt = 0.94;
    let voiceTail = 0;
    let micTail = 0;

    function setRotation(x, y, z) {
      const cx = cos(x), sx = sin(x);
      const cy = cos(y), sy = sin(y);
      const cz = cos(z), sz = sin(z);

      rotation[0] = cz * cy;
      rotation[1] = sz * cy;
      rotation[2] = -sy;

      rotation[3] = cz * sy * sx - sz * cx;
      rotation[4] = sz * sy * sx + cz * cx;
      rotation[5] = cy * sx;

      rotation[6] = cz * sy * cx + sz * sx;
      rotation[7] = sz * sy * cx - cz * sx;
      rotation[8] = cy * cx;
    }

    function drawBands(back) {
      gl.uniform1i(bands.u.uBack, back);

      gl.drawArraysInstanced(
        gl.TRIANGLE_STRIP,
        0,
        (divisions + 1) * 2,
        bandCount
      );
    }

    return {
      draw(s) {
        const W = canvas.width;
        const H = canvas.height;

        if (!W || !H || gl.isContextLost()) return;

        gl.bindVertexArray(emptyVAO);

        if (width !== W || height !== H) {
          resize(W, H);
        }

        const dt = clamp(
          Number.isFinite(s.dt) ? s.dt : 0,
          0, 0.05
        );

        let idle = clamp(s.idle || 0, 0, 1);
        let listen = clamp(s.listen || 0, 0, 1);
        let think = clamp(s.think || 0, 0, 1);
        let speak = clamp(s.speak || 0, 0, 1);

        const sum = idle + listen + think + speak;

        if (sum > 0.00001) {
          idle /= sum;
          listen /= sum;
          think /= sum;
          speak /= sum;
        } else {
          idle = 1;
        }

        const day = clamp(s.day || 0, 0, 1);
        const voice = clamp(s.voice || 0, 0, 1);
        const mic = clamp(s.mic || 0, 0, 1);

        voiceTail = Math.max(
          voice,
          voiceTail * Math.exp(-dt * 9.8)
        );

        micTail += (mic - micTail) * (1 - Math.exp(-dt * 15.0));

        const speech = speak * (
          0.78 * voice + 0.22 * voiceTail
        );

        const hearing = listen * (
          0.47 * mic + 0.53 * micTail
        );

        const energy =
          0.43 * think + 0.54 * hearing + 0.98 * speech;

        clock += dt;

        breathPhase += dt * (
          0.708 + 0.19 * listen + 0.39 * think + 0.16 * speak
        );

        drift += dt * (
          0.089 + 0.041 * listen + 0.22 * think + 0.093 * speak
        );

        stringPhase += dt * (
          6.8 + 9.7 * speak + 8.2 * speech + 3.7 * hearing
        );

        heartPhase += dt * (
          0.61 + 0.29 * listen + 1.12 * think
          + 0.68 * speak + 1.13 * speech
        );

        stellarTurn += dt * (
          0.145 + 0.092 * listen + 0.73 * think
          + 0.21 * speak + 0.36 * speech
        );

        stellarTilt += dt * (
          0.083 + 0.22 * think + 0.071 * speak + 0.13 * hearing
        );

        const breath =
            0.71 * sin(breathPhase)
          + 0.20 * sin(0.617 * breathPhase + 1.12)
          + 0.09 * sin(1.732 * breathPhase - 0.51);

        const pulse = clamp(
          0.49 + 0.32 * breath + 0.38 * hearing + 0.55 * speech,
          0, 1.45
        );

        const bodyScale =
            1.0 + 0.012 * breath
          + 0.019 * listen + 0.037 * hearing
          - 0.027 * think
          + 0.012 * speak + 0.050 * speech;

        const heartSize =
            0.242 + 0.011 * breath
          + 0.032 * listen + 0.050 * hearing
          - 0.027 * think
          + 0.011 * speak + 0.082 * speech;

        const radius = W * 0.29;
        const clipX = 2 * radius / W;
        const clipY = 2 * radius / H;

        for (let k = 0; k < 18; k += 3) {
          let maximum = 0;

          for (let c = 0; c < 3; ++c) {
            const i = k + c;

            const value =
                palettes[0][i] * idle
              + palettes[1][i] * listen
              + palettes[2][i] * think
              + palettes[3][i] * speak;

            palette[i] = value;
            maximum = Math.max(maximum, value);
          }

          const compensation = 1 / Math.max(0.68, maximum);

          palette[k] *= compensation;
          palette[k + 1] *= compensation;
          palette[k + 2] *= compensation;
        }

        for (let k = 0; k < 3; ++k) {
          gold[k] =
              golds[0][k] * idle
            + golds[1][k] * listen
            + golds[2][k] * think
            + golds[3][k] * speak;

          hot[k] =
              highlights[0][k] * idle
            + highlights[1][k] * listen
            + highlights[2][k] * think
            + highlights[3][k] * speak;

          ink[k] = palette[3 + k] * 0.69
                 + palette[6 + k] * 0.31;

          aura[k] = palette[9 + k] * 0.62
                  + palette[12 + k] * 0.38;

          heartLight[k] = palette[12 + k] * 0.72
                        + hot[k] * 0.28;
        }

        const commonTurn =
            0.145 * sin(drift * 0.83)
          + 0.061 * sin(drift * 0.37 + 1.72);

        for (let j = 0; j < bandCount; ++j) {
          const w = wheels[j];
          const q = 4 * j;
          const direction = w[6];
          const inner = j / (bandCount - 1);
          const phase = 0.57 + 2.3999632297 * j;

          const spinSpeed =
              0.034 + 0.014 * j
            + listen * (0.036 + 0.007 * j)
            + think * (0.23 + 0.162 * j)
            + speak * (0.062 + 0.023 * j)
            + 0.18 * speech + 0.09 * hearing;

          turns[j] += dt * direction * spinSpeed;

          if (turns[j] > TAU) turns[j] -= TAU;
          if (turns[j] < 0) turns[j] += TAU;

          const gyroSpeed =
            0.078 + 0.075 * j + 0.022 * j * j;

          precession[j] += dt * direction * (
              think * gyroSpeed
            + speak * (0.012 + 0.008 * j)
            + speech * (0.022 + 0.013 * j)
          );

          if (Math.abs(precession[j]) > TAU) {
            precession[j] %= TAU;
          }

          nutation[j] += dt * (
            0.091 + 0.0107 * j + 0.21 * think
            + 0.047 * speak + 0.058 * hearing
          );

          const sway =
              0.086 * sin(nutation[j] + phase)
            + 0.038 * sin(drift * (0.76 + 0.093 * j) + phase)
            + 0.022 * direction * breath;

          let axis = w[2] + precession[j] + commonTurn + sway;

          if (j === 0) {
            axis = w[2] + precession[j]
                 + 0.14 * sin(drift * 0.83);
          }

          const amplitude = j === 0 ? 0.019 : 0.050;

          let inclination = w[1]
            + amplitude * sin(nutation[j] * 1.14 + phase)
            + amplitude * 0.46 * sin(drift * 1.37 + phase * 1.5)
            + 0.012 * breath * direction;

          inclination += think * (
              (j === 0 ? 0.018 : 0.058)
            + 0.046 * inner * sin(nutation[j] * 2.17)
          );

          inclination -= speech * (
            0.022 + 0.050 * inner
          );

          const alignedTilt =
              0.055 + 0.012 * j
            + 0.013 * sin(drift + phase)
            - 0.021 * hearing;

          inclination = mix(inclination, alignedTilt, listen);
          inclination = clamp(inclination, 0.025, 1.346);

          let wheelRadius = w[0] * bodyScale;

          const irisRadius =
              0.982 - 0.065 * j
            + inner * (0.054 * hearing + 0.010 * breath);

          wheelRadius = mix(
            wheelRadius,
            irisRadius * bodyScale,
            listen
          );

          wheelRadius *= 1 - think * 0.043 * inner;

          const widthScale =
              1.0 + 0.035 * breath
            + 0.054 * listen + 0.051 * hearing
            + 0.050 * speech;

          geometry[q] = wheelRadius;
          geometry[q + 1] = cos(inclination);
          geometry[q + 2] = axis;
          geometry[q + 3] = w[3] * widthScale;

          mechanism[q] = w[4] * widthScale;
          mechanism[q + 1] = turns[j];
          mechanism[q + 2] = w[5];
          mechanism[q + 3] = phase;
        }

        setRotation(
          0.46 + 0.39 * sin(stellarTilt) + 0.16 * hearing,
          stellarTurn,
          0.32 * sin(stellarTilt * 0.73)
            - 0.41 * stellarTurn
        );

        destination(scene);

        gl.clear(gl.COLOR_BUFFER_BIT);

        gl.enable(gl.BLEND);
        gl.blendEquation(gl.FUNC_ADD);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

        gl.useProgram(bands.p);

        const bu = bands.u;

        gl.uniform4fv(bu.uGeometry, geometry);
        gl.uniform4fv(bu.uMechanism, mechanism);
        gl.uniform4fv(bu.uWork, workmanship);

        gl.uniform2f(bu.uClip, clipX, clipY);
        gl.uniform1f(bu.uRadius, radius);
        gl.uniform1f(bu.uDay, day);

        gl.uniform4f(
          bu.uState,
          listen, think, speech, hearing
        );

        gl.uniform4f(
          bu.uTime,
          clock, drift, stringPhase, breath
        );

        gl.uniform3fv(bu.uPalette, palette);
        gl.uniform3fv(bu.uGold, gold);
        gl.uniform3fv(bu.uHot, hot);
        gl.uniform3fv(bu.uHeartLight, heartLight);

        // Concentric enclosing spheres establish the painter's order.
        drawBands(1);

        gl.useProgram(bed.p);

        const hu = bed.u;

        gl.uniform2f(hu.uClip, clipX, clipY);
        gl.uniform1f(hu.uHeart, heartSize);
        gl.uniform1f(hu.uPixel, 1 / Math.max(1, heartSize * radius));

        gl.uniform4f(
          hu.uLife,
          heartPhase, pulse, speech, day
        );

        gl.uniform3fv(hu.uPalette, palette);
        gl.uniform3fv(hu.uHot, hot);

        triangle();

        gl.useProgram(star.p);

        const su = star.u;

        gl.uniform2f(su.uClip, clipX, clipY);
        gl.uniform1f(su.uRadius, radius);
        gl.uniform1f(su.uHeart, heartSize);

        gl.uniformMatrix3fv(su.uRotation, false, rotation);

        gl.uniform4f(
          su.uLife,
          heartPhase, pulse, speech, think
        );

        gl.uniform3fv(su.uPalette, palette);
        gl.uniform3fv(su.uHot, hot);

        gl.bindVertexArray(starVAO);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.drawArrays(gl.POINTS, 0, particleCount);

        gl.bindVertexArray(emptyVAO);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

        gl.useProgram(bands.p);
        drawBands(0);

        const light = bloom();

        destination(null);
        gl.useProgram(finish.p);

        source(0, scene);
        source(1, light);

        const fu = finish.u;

        gl.uniform1i(fu.uScene, 0);
        gl.uniform1i(fu.uBloom, 1);

        gl.uniform2f(fu.uAspect, 1, H / W);

        gl.uniform4f(
          fu.uBody,
          0.29 * bodyScale,
          day,
          energy,
          0.29 * heartSize
        );

        gl.uniform4f(
          fu.uLife,
          heartPhase, pulse, speech, think
        );

        gl.uniform3fv(fu.uInk, ink);
        gl.uniform3fv(fu.uAura, aura);

        triangle();

        gl.activeTexture(gl.TEXTURE0);
      }
    };
  }
});
