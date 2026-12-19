(window.CORES = window.CORES || []).push({
  id: "bloom",
  name: "מצולה",

  make(canvas) {
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false
    });

    if (!gl) throw new Error("Bloom requires WebGL 2.");

    const TAU = Math.PI * 2;
    const sin = Math.sin;
    const cos = Math.cos;
    const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

    let seed = 0x6db4a913;

    function random() {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) / 4294967296;
    }

    function compile(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);

      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw new Error(
          "Bloom " +
          (type === gl.VERTEX_SHADER ? "vertex" : "fragment") +
          " shader compilation failed\n" + log
        );
      }

      return shader;
    }

    function program(vs, fs) {
      const p = gl.createProgram();
      const v = compile(gl.VERTEX_SHADER, vs);
      const f = compile(gl.FRAGMENT_SHADER, fs);

      gl.attachShader(p, v);
      gl.attachShader(p, f);
      gl.linkProgram(p);
      gl.deleteShader(v);
      gl.deleteShader(f);

      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        const log = gl.getProgramInfoLog(p);
        gl.deleteProgram(p);
        throw new Error("Bloom shader link failed\n" + log);
      }

      const locations = Object.create(null);

      return {
        use() {
          gl.useProgram(p);
        },
        u(name) {
          if (!(name in locations)) {
            locations[name] = gl.getUniformLocation(p, name);
          }
          return locations[name];
        }
      };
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
      }
    `;

    // The interior absorbs the sky. Its small luminous nucleus is
    // behind the folded membranes and moves independently of the rim.
    const mantle = program(screenVS, `#version 300 es
      precision highp float;

      in vec2 vUV;

      uniform vec4 uBody;
      uniform vec4 uHeart;
      uniform vec3 uDeep;
      uniform vec3 uNacre;
      uniform vec3 uFire;

      out vec4 frag;

      void main() {
        vec2 p = (vUV - 0.5) / 0.29;
        vec2 q = p / uBody.x;
        float rr = dot(q, q);

        if (rr > 1.025) discard;

        float r = sqrt(rr);
        float coverage = 1.0 - smoothstep(
          0.985 - uBody.w, 0.998 + uBody.w, r
        );

        float day = uBody.y;
        float energy = uBody.z;

        vec2 z = (p - uHeart.xy) / uHeart.z;
        float phase = uHeart.w;

        float s = sin(phase);
        float c = cos(phase);

        vec2 h = mat2(c, s, -s, c) * z;
        h.y *= 1.23;
        h.x += 0.13 * sin(3.1 * h.y + phase * 0.73);

        float h2 = dot(h, h);

        float well = exp2(-1.85 * h2);
        float nucleus = exp2(-18.0 * h2);

        vec2 k = h + vec2(0.084, -0.063);
        float ember = exp2(-103.0 * dot(k, k));

        vec2 w = h - vec2(0.15, 0.055);
        w.y += 1.3 * w.x * w.x;
        float echo = exp2(-38.0 * dot(w, w));

        float volume = sqrt(max(0.0, 1.0 - rr));

        float side = clamp(
          0.48 + dot(q, vec2(-0.41, 0.37)), 0.0, 1.0
        );

        float limb = smoothstep(0.71, 0.99, r);

        vec3 col = uDeep * (
          0.005 + 0.006 * volume
          + 0.017 * side * limb
        );

        col += uNacre * (
          0.046 * well + 0.31 * nucleus + 0.14 * echo
        ) * (1.0 + 0.39 * energy);

        col += uFire * (
          0.73 * ember + 0.10 * nucleus
        ) * (0.89 + 0.38 * energy);

        vec3 water = mix(uNacre * 0.115, uDeep * 0.085, clamp(0.5 + 0.6 * q.y, 0.0, 1.0));
        water += uNacre * (0.07 * well + 0.06 * limb) + uFire * 0.10 * nucleus;
        col += day * water;

        float opacity = mix(
          0.59 + 0.13 * volume + 0.065 * limb,
          mix(0.66, 0.92, smoothstep(0.1, 0.7, uNacre.r - uNacre.b)),
          day
        );

        frag = vec4(col * coverage, opacity * coverage);
      }
    `);

    // Both surface vertices and light organs use the same parametric
    // coordinates. The organs remain attached during every deformation.
    const geometry = `
      const float TAU = 6.283185307179586;

      uniform vec4 uLayer;
      uniform vec4 uForm;
      uniform vec4 uClock;
      uniform vec4 uState;
      uniform vec4 uAudio;
      uniform vec4 uView;
      uniform vec4 uStyle;
      uniform vec3 uPalette[7];
      uniform float uHistory[24];

      float sq(float x) {
        return x * x;
      }

      float fourth(float x) {
        x *= x;
        return x * x;
      }

      float peak(vec3 x) {
        return max(x.r, max(x.g, x.b));
      }

      vec3 palette(float t) {
        float z = clamp(t, 0.0, 0.99998) * 6.0;
        int i = int(floor(z));
        vec3 a = uPalette[i];
        vec3 b = uPalette[i + 1];
        vec3 c = mix(a, b, fract(z));
        return c / max(0.70, peak(c));
      }

      float historyAt(float t) {
        float n = clamp(t, 0.0, 22.999);
        int i = int(floor(n));
        return mix(uHistory[i], uHistory[i + 1], fract(n));
      }

      struct Tissue {
        vec2 position;
        vec2 uv;
        vec3 pigment;
        vec3 light;
        vec4 illumination;
        vec4 shape;
      };

      Tissue evaluateTissue(float x, float v, float j) {
        Tissue o;

        float count = uLayer.x;
        float orientation = uLayer.y;
        float size = uLayer.z;
        float aperture = uLayer.w;

        float hand = uForm.x;
        float curl = uForm.y;
        float latitude = uForm.z;
        float depth = uForm.w;

        float slow = uClock.x;
        float breath = uClock.y;
        float flow = uClock.z;
        float tide = uClock.w;

        float listening = uState.x;
        float thinking = uState.y;
        float speaking = uState.z;
        float day = uState.w;

        float voice = uAudio.x;
        float mic = uAudio.y;
        float impulse = uAudio.z;
        float energy = uAudio.w;

        float rear = uStyle.x;
        float heart = uStyle.y;

        float pitch = TAU / count;
        float seed = j * 2.39996323 + latitude * 4.13;
        float base = orientation + j * pitch;

        float life = sin(seed * 1.71 + slow * 0.67);
        float alternate = cos(j * 3.14159265);

        float sway = sin(
          seed + slow * 0.51 + 0.47 * sin(breath + j)
        );

        float under = 1.0 - x * x;
        float span = max(0.0, under);
        float arch = span * sqrt(span);

        float gather =
          0.029 * sin(3.8 * x + seed + slow * 0.47)
          + 0.016 * sin(9.4 * x - slow * 0.72 + seed * 1.7)
          + 0.008 * sin(19.1 * x + seed - flow * 0.17);

        float root = aperture
          + (0.044 * alternate + 0.029 * life + gather)
            * (1.0 - 0.46 * heart)
          + (0.012 + 0.014 * listening)
            * sin(breath - 0.54 * j + seed)
          + 0.014 * sway;

        root = max(0.045, root);

        float r = 1.0 - (1.0 - root) * arch * (1.0 - v);

        float surge = historyAt(
          max(0.0, r * size * 19.2 - 0.8)
        );

        float relay = historyAt(
          max(0.0, r * size * 19.2 - 3.4)
        );

        float sound = speaking * surge;
        float front = speaking * max(0.0, surge - relay);

        float billow =
            0.019 * sin(5.4 * x + 4.1 * v + slow + seed)
          + 0.012 * sin(11.7 * x - 6.0 * v + seed * 1.2)
          + 0.006 * sin(24.0 * x + 7.0 * v - slow * 0.91);

        r += billow * arch * (1.0 - v) * (0.43 + 0.89 * v);

        r += (0.038 * sound + 0.021 * front)
             * arch * (1.0 - v) * (0.70 + 0.30 * life);

        float bend =
          curl * (r - 0.62)
          + (0.196 + 0.042 * sway + 0.018 * tide)
            * sin(6.82 * r - 3.46 + 0.21 * sway)
          + 0.043 * sin(11.8 * r + seed + 0.48 * slow)
          + 0.038 * sin(4.2 * x + seed * 0.7 + 0.36 * breath)
          + 0.021 * sin(8.7 * x - 3.4 * v + slow + seed);

        bend += 0.073 * sound * (1.0 - r);
        bend += 0.027 * thinking * sin(flow + 5.3 * r + seed);

        float theta = base + hand * (
          pitch * (0.813 + 0.025 * life) * x + bend
        );

        vec2 radial = vec2(cos(theta), sin(theta));
        vec2 tangent = vec2(-radial.y, radial.x);

        float surfaceR = size * r;

        float glass = sqrt(max(0.0, 1.0 - min(1.0, r * r)));

        float lift = (
          0.70 + 0.22 * cos(x * 3.4 + seed * 0.36)
          + 0.08 * sway
        ) * glass;

        vec2 pos = radial * surfaceR;

        pos += uView.xy * (
          depth * lift + heart * 0.18
        );

        pos += tangent * (
          0.013 * size * arch * (1.0 - v)
          * sin(seed + 5.7 * x + slow)
        );

        float a = x * 0.5 + 0.5;

        float pleat =
          sin(15.0 * x + 6.0 * v + seed + 0.32 * slow);

        float corrugation =
          sin(27.7 * x - 4.8 * v + 1.7 * seed - 0.54 * slow);

        float roll = exp2(-12.0 * max(0.0, v));

        vec3 normal = normalize(vec3(
          radial * (0.27 + 0.82 * r - 1.27 * roll)
          + tangent * hand * (
            0.39 * x + 0.33 * pleat
            + 0.13 * corrugation + 0.12 * sway
          ),
          0.23 + 0.81 * glass + 0.17 * roll
        ));

        vec3 keyDir = normalize(vec3(
          -0.64 + 0.11 * sin(slow * 0.29),
           0.74,
           0.52
        ));

        vec3 blueDir = normalize(vec3(0.74, -0.51, 0.32));

        float key = max(0.0, dot(normal, keyDir));
        float fill = max(0.0, dot(normal, blueDir));

        float grazing = 1.0 - max(0.0, normal.z);

        float lens = max(0.0, dot(
          normal,
          normalize(vec3(-0.39, 0.51, 0.78))
        ));

        float caustic = fourth(fourth(lens));

        float lighting =
            0.065
          + 0.77 * fourth(key)
          + 0.42 * fourth(fill)
          + 0.23 * grazing
          + 0.59 * caustic;

        float arc =
          0.5 + 0.5 * sin(
            5.7 * x + 1.7 * v + seed * 1.11
            + 0.67 * sin(3.1 * x + slow + seed)
            - slow * 0.71
          );

        float filament =
          0.5 + 0.5 * sin(
            13.7 * x + seed * 2.7
            + 1.8 * sin(6.2 * x + seed + v * 3.4)
            - flow * 0.67
          );

        float run =
          flow * (0.76 + 0.09 * life)
          - 8.9 * x
          + 2.8 * v
          + 1.21 * sin(3.7 * x + seed)
          + seed;

        float carrier = 0.5 + 0.5 * cos(run);

        float inward = 0.5 + 0.5 * cos(
          flow + 13.7 * r + 1.9 * x + seed * 0.38
        );

        float current =
            0.67 * fourth(carrier)
          + 0.26 * fourth(filament)
          + thinking * 0.98 * fourth(inward);

        float hue =
          0.47
          + 0.236 * sin(
            1.92 * theta + 2.3 * r
            + 0.48 * sin(slow * 0.43 + seed)
            + slow * 0.18
          )
          + 0.157 * sin(
            3.63 * theta - 3.1 * r
            + seed * 0.49 - slow * 0.26
          )
          + 0.104 * (arc - 0.5)
          + 0.068 * pleat
          - 0.125 * rear
          + 0.071 * listening
          + 0.064 * sound;

        hue += speaking * (
          0.104 * sin(4.5 * x + 5.1 * r + seed + flow * 0.27)
          + 0.084 * (filament - 0.5)
        );

        hue = mix(hue, 0.65 + 0.25 * sin(seed + slow), heart * 0.62);

        o.pigment = palette(hue - 0.105);
        o.light = palette(
          hue + 0.079 + 0.071 * filament + 0.041 * current
        );

        float transmission =
          (0.28 + 0.72 * arc)
          * (0.55 + 0.45 * filament);

        float activation =
            0.18
          + 0.91 * lighting
          + 0.57 * current
          + 0.24 * transmission
          + 0.23 * mic * listening
          + 0.54 * sound
          + 1.18 * front;

        activation *= 0.78 + 0.32 * arc + 0.18 * life;
        activation *= uStyle.z;
        activation *= 1.0 + 0.075 * day;

        float turbulence =
            0.015 * sin(13.0 * x + seed + 3.1 * v)
          + 0.008 * sin(27.0 * x - seed - slow * 0.42)
          + 0.005 * sin(47.0 * x + 5.1 * v + seed);

        o.uv = vec2(
          a * (0.97 + 0.11 * sin(seed))
          + 0.092 * v
          + 0.041 * v * v
          + turbulence
          + seed * 0.173,

          v + v * (1.0 - v) * (
            0.105 * sin(7.1 * x + seed + slow * 0.32)
            + 0.049 * sin(16.2 * x - 2.6 * v + seed)
            + 0.021 * corrugation
          )
        );

        o.position = pos;

        o.illumination = vec4(
          activation,
          lighting,
          current,
          transmission
        );

        o.shape = vec4(
          x, v, r,
          0.50 + 0.50 * sin(
            6.1 * x + 3.1 * v + seed + slow * 0.52
          )
        );

        return o;
      }
    `;

    const membrane = program(`#version 300 es
      precision highp float;
      precision highp int;

      uniform ivec2 uGrid;

      out vec2 vUV;
      out vec3 vPigment;
      out vec3 vLight;
      out vec4 vIllumination;
      out vec4 vShape;

      ${geometry}

      void main() {
        int count = int(uLayer.x + 0.5);
        int index = gl_InstanceID % count;

        float a = float(gl_VertexID % (uGrid.x + 1))
          / float(uGrid.x);

        float b = float(gl_VertexID / (uGrid.x + 1))
          / float(uGrid.y);

        float x = a + (gl_InstanceID < count ? -1.0 : 0.0);

        float v = b * 1.076 - 0.038;

        Tissue tissue = evaluateTissue(x, v, float(index));

        vUV = tissue.uv;
        vPigment = tissue.pigment;
        vLight = tissue.light;
        vIllumination = tissue.illumination;
        vShape = tissue.shape;

        gl_Position = vec4(tissue.position * 0.58, 0.0, 1.0);
      }
    `, `#version 300 es
      precision highp float;
      precision highp sampler2D;

      in vec2 vUV;
      in vec3 vPigment;
      in vec3 vLight;
      in vec4 vIllumination;
      in vec4 vShape;

      uniform sampler2D uTissue;
      uniform vec4 uStyle;
      uniform vec4 uAudio;
      uniform vec4 uState;
      uniform vec4 uView;

      out vec4 frag;

      float peak(vec3 x) {
        return max(x.r, max(x.g, x.b));
      }

      float sq(float x) {
        return x * x;
      }

      float gaussian(float x, float w) {
        return exp2(-1.4427 * sq(x / max(w, 0.00001)));
      }

      void main() {
        float x = vShape.x;
        float v = vShape.y;
        float r = vShape.z;
        float turn = vShape.w;

        float rear = uStyle.x;
        float heart = uStyle.y;
        float day = uState.w;

        float dv = max(
          0.0001,
          length(vec2(dFdx(v), dFdy(v)))
        );

        float dx = max(0.0001, fwidth(x));

        float cover = smoothstep(-0.60 * dv, 0.60 * dv, v)
          * (1.0 - smoothstep(1.0 - 0.64 * dv, 1.0 + 0.64 * dv, v));

        float endFade =
          1.0 - smoothstep(0.755, 0.988 + 0.35 * dx, abs(x));

        cover *= endFade;

        vec2 uv = vec2(vUV.x, clamp(vUV.y, 0.002, 0.998));
        vec4 tex = texture(uTissue, uv, -0.32);

        if (cover < 0.001) discard;

        float activation = vIllumination.x;
        float key = vIllumination.y;
        float current = vIllumination.z;
        float passing = vIllumination.w;

        float glaze = tex.r;
        float floss = tex.g;
        float vein = tex.b;
        float cells = tex.a;

        float d = max(0.0, v);
        float outerD = max(0.0, 1.0 - v);

        float roll = exp2(-24.0 * d);
        float edge = exp2(-17.0 * outerD);

        float scale = clamp(uView.z / 700.0, 0.52, 1.28);

        float lipPx = (0.59 + 0.19 * turn) * scale;
        float lip = gaussian(
          v / dv - 0.34,
          sqrt(lipPx * lipPx + 0.29)
        );

        float lip2 = gaussian(
          (v - 0.023 - 0.013 * turn - 0.004 * glaze) / dv,
          0.53 + 0.23 * scale
        );

        float rim = gaussian(
          (1.0 - v) / dv - 0.42,
          0.55 + 0.22 * scale
        );

        float rim2 = gaussian(
          (1.0 - v - 0.021 - 0.013 * turn) / dv,
          0.43 + 0.23 * scale
        );

        float ridge = gaussian(
          d - 0.068 - 0.032 * turn - 0.019 * glaze,
          0.025 + 0.012 * turn + 0.34 * dv
        );

        float shadow = gaussian(
          d - 0.135 - 0.045 * turn,
          0.060 + 0.26 * dv
        );

        float flank = smoothstep(0.56, 0.98, r);

        float visibility =
          0.49 + 0.51 * smoothstep(0.03, 0.46, 1.0 - abs(x));

        float wet = clamp(
          0.12 + 0.41 * glaze + 0.32 * key
          + 0.18 * passing + 0.11 * current,
          0.0, 1.0
        );

        vec3 pigment = vPigment;
        vec3 fire = vLight;

        vec3 shine = mix(pigment, fire, 0.72);

        float absorption = (
          0.0038
          + 0.009 * glaze
          + 0.015 * key * (0.34 + 0.66 * glaze)
          + 0.013 * flank * wet
        );

        vec3 c = pigment * absorption
          * (1.0 - 0.77 * shadow)
          * (1.0 - 0.34 * rear);

        c += pigment * (
          0.014 * roll + 0.012 * edge
          + 0.019 * ridge * wet
        ) * activation;

        float silk =
            0.043 * floss
          + 0.052 * floss * glaze
          + 0.067 * floss * current
          + 0.028 * glaze * glaze;

        float capillary =
          vein * (
            0.21 + 0.19 * wet
            + 0.15 * current + 0.13 * roll
          );

        float organs =
          cells * (
            0.31 + 0.41 * passing
            + 0.27 * current
            + 0.17 * edge
          );

        float hem =
          lip * (
            0.19 + 0.34 * wet + 0.23 * passing
            + 0.18 * current
          );

        hem += lip2 * (
          0.062 + 0.14 * glaze + 0.13 * passing
        );

        float contour =
          rim * (
            0.085 + 0.25 * wet
            + 0.17 * passing * passing
            + 0.14 * current
          );

        contour += rim2 * (
          0.035 + 0.084 * glaze + 0.080 * key
        );

        float reflection =
          ridge * (0.021 + 0.088 * wet * wet)
          * (0.32 + 0.68 * glaze);

        c += pigment * silk * activation * visibility;

        c += shine * (
          capillary + reflection
          + 0.028 * roll * glaze
          + 0.018 * edge * glaze
        ) * activation * visibility;

        c += fire * (
          hem + contour + organs
        ) * activation;

        c += mix(fire, vec3(0.70, 0.89, 1.0), 0.10)
          * (lip + 0.42 * rim)
          * sq(wet)
          * 0.085 * activation;

        c *= 1.0 + 0.13 * heart;

        float intensity = peak(c);
        c /= 1.0 + 0.49 * intensity;

        float opacity =
            0.075
          + 0.098 * glaze
          + 0.082 * flank
          + 0.29 * shadow
          + 0.16 * ridge
          + 0.31 * roll
          + 0.13 * edge;

        opacity += 0.13 * lip + 0.082 * rim + 0.055 * vein;

        opacity *= 1.0 - 0.38 * rear;
        opacity *= 1.0 - 0.14 * heart;

        opacity *= 1.0 - 0.50 * day;
        c += day * pigment * (0.004 + 0.024 * glaze + 0.022 * key) * (1.0 - 0.5 * shadow);
        opacity = clamp(opacity, 0.0, 0.91);

        frag = vec4(
          c * (0.72 * cover),
          opacity * cover
        );
      }
    `);

    const organs = program(`#version 300 es
      precision highp float;
      precision highp int;

      layout(location = 0) in vec4 aSite;
      layout(location = 1) in vec2 aLife;

      out vec3 vColor;
      out float vPower;

      ${geometry}

      void main() {
        float j = float(gl_InstanceID);
        float seed = aLife.x;
        float slow = uClock.x;
        float flow = uClock.z;

        float x = aSite.x;
        float v = aSite.y;
        float mass = aSite.z;
        float brightness = aSite.w;
        float kind = aLife.y;

        float local = seed * 6.2831853 + j * 2.39996;

        x += 0.009 * sin(local * 3.7 + j)
          + 0.004 * sin(local + slow * 0.83);

        if (kind > 1.5) {
          v += 0.024 * sin(
            local * 2.1 + slow * (0.61 + seed * 0.60)
          );
        }

        Tissue tissue = evaluateTissue(x, v, j);

        float pulse = 0.5 + 0.5 * sin(
          flow * (0.81 + seed * 0.33)
          + 12.8 * x + 3.3 * v + local
        );

        float blink = 0.5 + 0.5 * sin(
          local * 7.3 + slow * (1.9 + 2.2 * seed)
          + 0.73 * sin(flow * 0.47 + local)
        );

        float wake = fourth(pulse);
        float glint = fourth(fourth(blink));

        float alive =
            0.37
          + 0.57 * blink
          + 0.58 * wake
          + 0.91 * glint;

        float power = (
          0.18 + 0.75 * tissue.illumination.x
          + 0.25 * tissue.illumination.z
        ) * brightness * alive;

        float taper = 1.0 - smoothstep(0.69, 0.935, abs(x));

        power *= taper;
        power *= 1.0 - 0.27 * uStyle.x;

        vec2 pos = tissue.position;

        if (kind > 1.5) {
          vec2 drift = vec2(
            sin(local * 3.1 + slow * 0.83),
            cos(local * 4.3 + slow * 0.61)
          );

          pos += drift * 0.013 * uLayer.z
            * (0.35 + seed);

          power *= 0.68;
        }

        float pixelScale = uView.z / 700.0;
        float diameter =
          (1.29 + 2.78 * mass)
          * (1.0 + 0.21 * wake + 0.23 * glint);

        diameter *= 1.0 - 0.21 * uStyle.x;
        diameter *= 1.0 + 0.11 * uAudio.w;

        float wanted = diameter * pixelScale;
        float pointSize = clamp(wanted, 1.75, 8.0);

        power *= min(1.0, wanted / 1.60 + 0.15);

        vec3 color = mix(
          tissue.pigment,
          tissue.light,
          0.62 + 0.38 * blink
        );

        float jewel = 0.05 + 0.15 * glint;

        color = mix(color, sqrt(max(color, vec3(0.0))), jewel);

        vColor = color;
        vPower = min(3.4, power);

        gl_Position = vec4(pos * 0.58, 0.0, 1.0);
        gl_PointSize = pointSize;
      }
    `, `#version 300 es
      precision highp float;

      in vec3 vColor;
      in float vPower;

      out vec4 frag;

      void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(q, q);

        float core = exp2(-6.8 * r2);
        float halo = exp2(-3.4 * r2);

        float falloff = (0.83 * core + 0.17 * halo)
          * (1.0 - smoothstep(0.68, 1.0, r2));

        float light = vPower * falloff;

        float outputLight = light / (1.0 + 0.49 * light);

        vec3 color = vColor * (0.87 * outputLight);

        float alpha = min(0.88, 0.39 * light);

        frag = vec4(color, alpha);
      }
    `);

    const down = program(screenVS, `#version 300 es
      precision highp float;
      precision highp sampler2D;

      in vec2 vUV;

      uniform sampler2D uImage;
      uniform vec2 uStep;
      uniform float uFirst;

      out vec4 frag;

      vec3 extractLight(vec2 offset) {
        vec3 c = texture(uImage, vUV + offset * uStep).rgb;
        float m = max(c.r, max(c.g, c.b));

        float gate = smoothstep(0.042, 0.224, m);
        gate *= 0.38 + 0.62 * smoothstep(0.07, 0.36, m);

        return c * mix(1.0, gate, uFirst);
      }

      void main() {
        vec3 c =
            extractLight(vec2(-1.0, -1.0))
          + extractLight(vec2( 1.0, -1.0))
          + extractLight(vec2(-1.0,  1.0))
          + extractLight(vec2( 1.0,  1.0));

        frag = vec4(c * 0.25, 0.0);
      }
    `);

    const spread = program(screenVS, `#version 300 es
      precision highp float;
      precision highp sampler2D;

      in vec2 vUV;
      uniform sampler2D uNear;
      uniform sampler2D uMiddle;
      uniform sampler2D uFar;

      out vec4 frag;

      vec3 blur(sampler2D img, float radius) {
        vec2 d = radius / vec2(textureSize(img, 0));

        return 0.25 * (
            texture(img, vUV + vec2(0.89, 0.46) * d).rgb
          + texture(img, vUV - vec2(0.89, 0.46) * d).rgb
          + texture(img, vUV + vec2(-0.46, 0.89) * d).rgb
          + texture(img, vUV - vec2(-0.46, 0.89) * d).rgb
        );
      }

      void main() {
        vec3 a = blur(uNear, 0.83);
        vec3 b = blur(uMiddle, 0.94);
        vec3 c = blur(uFar, 1.03);

        frag = vec4(0.85 * a + 0.87 * b + 0.84 * c, 0.0);
      }
    `);

    const finish = program(screenVS, `#version 300 es
      precision highp float;
      precision highp sampler2D;

      in vec2 vUV;

      uniform sampler2D uScene;
      uniform sampler2D uGlow;
      uniform vec2 uAppearance;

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
        vec2 p = vUV - 0.5;
        float r2 = dot(p, p);

        if (r2 >= 0.228484) {
          frag = vec4(0.0);
          return;
        }

        vec4 scene = texture(uScene, vUV);
        vec3 glow = texture(uGlow, vUV).rgb;

        float day = uAppearance.x;
        float energy = uAppearance.y;

        float outside = 1.0 - scene.a;

        vec3 c = scene.rgb * (1.69 + 0.095 * day);

        c += glow * (
          0.91 + 0.14 * energy + 0.51 * outside
        ) * (1.0 - 0.39 * day);

        float strength = peak(c);

        float brightness =
          1.0 - exp2(-2.23 * strength);

        vec3 hue = c / max(strength, 0.00001);

        float dark = min(hue.r, min(hue.g, hue.b));
        float neutral = max(0.0, dark - 0.31);

        hue = max(vec3(0.0), hue - neutral * 0.80);
        hue /= max(0.001, peak(hue));

        hue *= 0.91 + 0.09 * hue;

        vec3 rgb = hue * brightness;

        float alpha = max(scene.a, peak(rgb));

        float fade = 1.0 - smoothstep(
          0.390, 0.478, sqrt(r2)
        );

        float noise = grain(gl_FragCoord.xy) / 255.0;
        float visible = smoothstep(0.0, 0.021, alpha);

        rgb = max(vec3(0.0), rgb + noise * visible);
        alpha = clamp(max(alpha, peak(rgb)), 0.0, 1.0);

        frag = vec4(rgb, alpha) * fade;
      }
    `);

    const screenVAO = gl.createVertexArray();
    gl.bindVertexArray(screenVAO);

    // A periodic microscopic tissue. The four channels store folded
    // film, fine fibrils, branching canals and attached light cells.
    function createTissue() {
      const width = 1024;
      const height = 512;

      const pixels = new Uint8Array(width * height * 4);

      function deposit(x, y, channel, value) {
        if (y < 0 || y >= height || value <= 0) return;

        const i = ((y * width + (x & 1023)) << 2) + channel;
        const old = pixels[i] / 255;

        pixels[i] = Math.min(
          255,
          Math.round(255 * (old + value * (1 - old)))
        );
      }

      function stroke(x, cy, radius, channel, value) {
        const lo = Math.max(0, Math.floor(cy - radius * 2.6));
        const hi = Math.min(height - 1, Math.ceil(cy + radius * 2.6));

        for (let y = lo; y <= hi; ++y) {
          const d = (y + 0.5 - cy) / radius;
          deposit(x, y, channel, value * Math.exp(-1.44 * d * d));
        }
      }

      function bead(cx, cy, rx, ry, strength) {
        const ex = Math.ceil(rx * 2.4);
        const ey = Math.ceil(ry * 2.4);

        for (let y = -ey; y <= ey; ++y) {
          for (let x = -ex; x <= ex; ++x) {
            const px = Math.floor(cx) + x;
            const py = Math.floor(cy) + y;

            const dx = (px + 0.5 - cx) / rx;
            const dy = (py + 0.5 - cy) / ry;

            deposit(
              px, py, 3,
              strength * Math.exp(-1.52 * (dx * dx + dy * dy))
            );
          }
        }
      }

      const bands = [
        [0.019, 0.008],
        [0.046, 0.018],
        [0.089, 0.030],
        [0.156, 0.049],
        [0.244, 0.070],
        [0.355, 0.084],
        [0.481, 0.101],
        [0.604, 0.091],
        [0.731, 0.078],
        [0.836, 0.052],
        [0.912, 0.033],
        [0.963, 0.014],
        [0.986, 0.006]
      ];

      const paths = [];

      for (let i = 0; i < bands.length; ++i) {
        const base = bands[i][0];
        const amp = bands[i][1];

        const path = new Float32Array(width);
        const phase = random() * TAU;
        const phase2 = random() * TAU;

        for (let x = 0; x < width; ++x) {
          const a = TAU * x / width;

          const w = a
            + 0.084 * sin(3 * a + 0.8)
            + 0.042 * sin(5 * a - 1.2);

          const curl =
              0.48 * sin(2 * w + phase)
            + 0.24 * sin(5 * w + phase2)
            + 0.14 * sin(9 * w + phase * 1.7)
            + 0.075 * sin(17 * w + phase2)
            + 0.036 * sin(31 * w + phase);

          path[x] = (base + amp * curl) * height;
        }

        paths.push(path);
      }

      for (let b = 0; b < paths.length; ++b) {
        const path = paths[b];

        const phase = random() * TAU;
        const phase2 = random() * TAU;
        const depth = 1 - Math.abs(b / (paths.length - 1) - 0.5) * 2;
        const spread = 3.0 + depth * 8.0;

        for (let x = 0; x < width; ++x) {
          const a = TAU * x / width;
          const y = path[x];

          const intensity =
            0.5 + 0.5 * sin(
              a * 3 + phase
              + 1.33 * sin(a * 5 + phase2)
              + 0.32 * sin(a * 13 + phase)
            );

          const crest =
            0.5 + 0.5 * cos(
              7 * a + phase2 + 0.71 * sin(4 * a + phase)
            );

          const strength = 0.10 + 0.81 * intensity * intensity;

          stroke(
            x, y + 1.4, spread * 1.74, 0,
            0.17 + 0.32 * intensity + 0.12 * crest
          );

          stroke(
            x, y, spread * 0.47, 0,
            0.13 + 0.36 * intensity
          );

          stroke(
            x, y, 1.14 + 0.85 * crest, 2,
            strength * (0.62 + 0.34 * crest)
          );

          stroke(
            x, y - 1.6 - 2.8 * crest, 0.87, 1,
            0.22 + 0.46 * intensity
          );
        }

        const strands = b === 0 || b === 12 ? 5 : 8;

        for (let k = 0; k < strands; ++k) {
          const phi = random() * TAU;
          const phi2 = random() * TAU;
          const offset = (random() * 2 - 1) * spread * 1.39;
          const widthPx = 0.55 + random() * 0.97;
          const brightness = 0.16 + random() * 0.47;
          const frequency = 5 + Math.floor(random() * 8);

          for (let x = 0; x < width; ++x) {
            const a = TAU * x / width;

            const variation =
              0.5 + 0.5 * cos(
                frequency * a + phi
                + 1.5 * sin(3 * a + phi2)
                + 0.69 * cos(9 * a + phi)
              );

            const y = path[x]
              + offset * (0.68 + 0.32 * sin(4 * a + phi))
              + 1.71 * sin(11 * a + phi2)
              + 0.81 * sin(27 * a + phi)
              + 0.43 * sin(43 * a + phi2);

            stroke(
              x, y, widthPx, 1,
              brightness * (0.18 + 0.82 * variation)
            );
          }
        }

        const cells = 23 + Math.floor(random() * 28);

        for (let k = 0; k < cells; ++k) {
          const x = random() * width;
          const y = path[Math.floor(x)] + (random() - 0.5) * 4.6;
          const radius = 0.65 + random() * 1.54;

          bead(
            x, y,
            radius * 0.85,
            radius * 1.12,
            0.35 + 0.65 * random()
          );
        }
      }

      // Anastomosing branches leave one canal and join another.
      for (let i = 0; i < 158; ++i) {
        const b = Math.floor(random() * (paths.length - 1));
        const source = paths[b];
        const destination = paths[b + 1];

        const x0 = Math.floor(random() * width);
        const length = 36 + Math.floor(random() * 176);
        const sign = random() < 0.5 ? -1 : 1;
        const phase = random() * TAU;
        const strength = 0.18 + random() * 0.65;
        const radius = 0.69 + random() * 0.83;
        const curvature = random() * 10 - 5;

        for (let k = 0; k <= length; ++k) {
          const x = (x0 + sign * k) & 1023;
          const t = k / length;
          const smooth = t * t * (3 - 2 * t);
          const envelope = sin(Math.PI * t);

          const y =
              source[x] * (1 - smooth)
            + destination[x] * smooth
            + envelope * (
              curvature * sin(t * Math.PI + phase)
              + 1.48 * sin(11 * t + phase)
              + 0.86 * sin(23 * t + phase)
            );

          const value = strength * envelope
            * (0.53 + 0.47 * sin(5.1 * t + phase) ** 2);

          stroke(x, y, radius, 2, value);
          stroke(x, y + 0.7, 3.4, 0, value * 0.24);

          if (random() < 0.018) {
            bead(x, y, 1.1, 1.4, 0.34 + random() * 0.57);
          }
        }
      }

      // Paired rows of tiny photophores on the rolled edges.
      for (let row = 0; row < 5; ++row) {
        const n = [153, 111, 79, 126, 87][row];

        for (let i = 0; i < n; ++i) {
          if (random() < 0.11 + 0.055 * row) continue;

          const x = (i + random() * 0.45) * width / n;
          const a = x / width * TAU;

          const y = row < 3
            ? 3.1 + 6.4 * row
              + (1.1 + 0.85 * row) * sin(7 * a + row)
              + 0.85 * sin(17 * a)
            : height - 3.2 - 6.8 * (row - 3)
              + 1.3 * sin(9 * a + row)
              + 0.82 * sin(15 * a);

          const radius = 0.72 + random() * 1.39;

          bead(
            x, y,
            radius * 0.87,
            radius * 1.35,
            (0.53 + random() * 0.47)
              * (row === 0 || row === 3 ? 1 : 0.73)
          );
        }
      }

      for (let i = 0; i < 1300; ++i) {
        const radius = 0.41 + random() * 1.25;
        bead(
          random() * width,
          random() * height,
          radius,
          radius * (0.73 + 0.66 * random()),
          0.09 + random() * 0.42
        );
      }

      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);

      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(
        gl.TEXTURE_2D,
        gl.TEXTURE_MIN_FILTER,
        gl.LINEAR_MIPMAP_LINEAR
      );
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      gl.texImage2D(
        gl.TEXTURE_2D, 0, gl.RGBA8,
        width, height, 0,
        gl.RGBA, gl.UNSIGNED_BYTE, pixels
      );

      gl.generateMipmap(gl.TEXTURE_2D);

      return texture;
    }

    const tissueTexture = createTissue();

    function createGrid(columns, rows) {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);

      const indices = new Uint16Array(columns * rows * 6);
      let cursor = 0;

      for (let y = 0; y < rows; ++y) {
        for (let x = 0; x < columns; ++x) {
          const a = y * (columns + 1) + x;
          const b = a + columns + 1;

          indices[cursor++] = a;
          indices[cursor++] = a + 1;
          indices[cursor++] = b;

          indices[cursor++] = b;
          indices[cursor++] = a + 1;
          indices[cursor++] = b + 1;
        }
      }

      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

      return { vao, columns, rows, count: indices.length };
    }

    function createOrgans(lipCount, rimCount, innerCount) {
      const data = [];

      function add(x, v, mass, strength, type) {
        data.push(x, v, mass, strength, random(), type);
      }

      for (let i = 0; i < lipCount; ++i) {
        const t = (i + 0.44 * random()) / lipCount;
        const x = t * 1.78 - 0.89;
        const y = 0.003 + 0.008 * random();

        const mass = 0.16 + 0.71 * random() ** 2;

        add(
          x, y, mass,
          0.42 + 0.89 * random(),
          0
        );

        if (random() < 0.43) {
          add(
            x + random() * 0.012,
            0.022 + random() * 0.027,
            0.10 + 0.48 * random(),
            0.31 + 0.58 * random(),
            0
          );
        }
      }

      for (let i = 0; i < rimCount; ++i) {
        const t = (i + 0.61 * random()) / rimCount;
        const x = t * 1.55 - 0.775;

        add(
          x,
          0.985 + 0.013 * random(),
          0.13 + 0.78 * random() ** 2,
          0.35 + 0.85 * random(),
          1
        );
      }

      for (let i = 0; i < innerCount; ++i) {
        const x = 1.67 * random() - 0.835;
        const v = 0.045 + 0.91 * random();

        add(
          x, v,
          0.08 + 0.73 * random() ** 3,
          0.23 + 0.82 * random() ** 2,
          2
        );
      }

      // Rare larger organs occur in short groups along a fold.
      const clusters = Math.max(3, Math.floor(lipCount / 18));

      for (let i = 0; i < clusters; ++i) {
        const cx = (random() - 0.5) * 1.40;
        const cv = random() < 0.55
          ? 0.018 + random() * 0.083
          : 0.86 + random() * 0.11;

        const n = 3 + Math.floor(random() * 6);

        for (let j = 0; j < n; ++j) {
          add(
            cx + (j - n * 0.5) * 0.0083,
            cv + sin(j * 0.86) * 0.007,
            0.29 + 0.68 * random(),
            0.51 + 0.83 * random(),
            1
          );
        }
      }

      const vao = gl.createVertexArray();
      const buffer = gl.createBuffer();

      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(
        gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW
      );

      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, 0);

      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 16);

      return { vao, count: data.length / 6 };
    }

    const layers = [
      {
        count: 5,
        hand: -1,
        angle: 0.76,
        depth: -0.69,
        latitude: 0.37,
        rear: 1,
        heart: 0,
        grid: createGrid(31, 15),
        smallGrid: createGrid(20, 11),
        sites: createOrgans(76, 59, 103)
      },
      {
        count: 3,
        hand: -1,
        angle: 1.41,
        depth: 0.72,
        latitude: 1.83,
        rear: 0,
        heart: 1,
        grid: createGrid(23, 13),
        smallGrid: createGrid(15, 9),
        sites: createOrgans(48, 37, 62)
      },
      {
        count: 6,
        hand: 1,
        angle: 0.21,
        depth: 1.0,
        latitude: 2.51,
        rear: 0,
        heart: 0,
        grid: createGrid(45, 21),
        smallGrid: createGrid(28, 14),
        sites: createOrgans(160, 117, 224)
      }
    ];

    gl.bindVertexArray(screenVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    const paletteHex = [
      [
        0x9b59ff, 0x694bff, 0x426cff, 0x219bff,
        0x20c9ff, 0x29ebed, 0x56ffd0
      ],
      [
        0xe84248, 0xfc5928, 0xff7925, 0xff9c30,
        0xffbe42, 0xffd75c, 0xffe884
      ],
      [
        0x503cec, 0x763bff, 0x9e43ff, 0xc342ff,
        0xe444f6, 0xfd43c2, 0xff5099
      ],
      [
        0x25f2d6, 0x22c5ff, 0x485fff, 0x9e46ff,
        0xf237a8, 0xff6643, 0xffc846
      ]
    ];

    const palettes = paletteHex.map(row =>
      row.map(hex => [
        ((hex >>> 16) & 255) / 255,
        ((hex >>> 8) & 255) / 255,
        (hex & 255) / 255
      ])
    );

    const paletteData = new Float32Array(21);
    const deepColor = new Float32Array(3);
    const heartColor = new Float32Array(3);
    const fireColor = new Float32Array(3);

    function blendPalette(idle, listen, think, speak) {
      for (let i = 0; i < 7; ++i) {
        const offset = i * 3;

        for (let k = 0; k < 3; ++k) {
          paletteData[offset + k] =
              palettes[0][i][k] * idle
            + palettes[1][i][k] * listen
            + palettes[2][i][k] * think
            + palettes[3][i][k] * speak;
        }

        const r = paletteData[offset];
        const g = paletteData[offset + 1];
        const b = paletteData[offset + 2];

        const floor = Math.min(r, g, b);
        const subtract = Math.max(0, floor - 0.23) * 0.73;
        const gain = 1 / Math.max(
          0.51, Math.max(r, g, b) - subtract
        );

        for (let k = 0; k < 3; ++k) {
          paletteData[offset + k] =
            (paletteData[offset + k] - subtract) * gain;
        }
      }

      for (let k = 0; k < 3; ++k) {
        deepColor[k] =
          paletteData[3 + k] * 0.68 + paletteData[6 + k] * 0.32;

        heartColor[k] =
          paletteData[9 + k] * 0.42 + paletteData[12 + k] * 0.58;

        fireColor[k] =
          paletteData[15 + k] * 0.34 + paletteData[18 + k] * 0.66;
      }
    }

    function createTarget(width, height) {
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);

      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      gl.texImage2D(
        gl.TEXTURE_2D, 0, gl.RGBA8,
        width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null
      );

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
        throw new Error("Bloom could not allocate its render target.");
      }

      return { width, height, texture, framebuffer };
    }

    function destroyTarget(target) {
      if (!target) return;

      gl.deleteTexture(target.texture);
      gl.deleteFramebuffer(target.framebuffer);
    }

    function bindTarget(target) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
      gl.viewport(0, 0, target.width, target.height);
    }

    function bindTexture(unit, texture) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
    }

    function fullscreen() {
      gl.bindVertexArray(screenVAO);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    let width = 0;
    let height = 0;
    let scene = null;
    let glow = [];

    function resize(w, h) {
      destroyTarget(scene);

      for (const target of glow) destroyTarget(target);

      width = w;
      height = h;

      gl.activeTexture(gl.TEXTURE0);

      scene = createTarget(w, h);

      const divisor = w < 360 ? 2 : 4;

      glow = [1, 2, 4, 8].map(scale =>
        createTarget(
          Math.max(4, Math.ceil(w / (divisor * scale))),
          Math.max(4, Math.ceil(h / (divisor * scale)))
        )
      );

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    membrane.use();
    gl.uniform1i(membrane.u("uTissue"), 0);

    down.use();
    gl.uniform1i(down.u("uImage"), 0);

    spread.use();
    gl.uniform1i(spread.u("uNear"), 0);
    gl.uniform1i(spread.u("uMiddle"), 1);
    gl.uniform1i(spread.u("uFar"), 2);

    finish.use();
    gl.uniform1i(finish.u("uScene"), 0);
    gl.uniform1i(finish.u("uGlow"), 1);

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.DITHER);

    let slow = 2.41;
    let breath = 0.38;
    let drift = 1.72;
    let flow = 0.67;
    let nucleusPhase = 1.13;

    let voiceFast = 0;
    let voiceSlow = 0;
    let voiceTail = 0;
    let micFast = 0;
    let micSlow = 0;
    let impulse = 0;

    const rotations = new Float64Array(3);
    const radii = new Float32Array(3);
    const apertures = new Float32Array(3);
    const curls = new Float32Array(3);
    const angles = new Float32Array(3);
    const intensities = new Float32Array(3);

    // Samples represent travel time from the nucleus to the bell.
    const history = new Float32Array(24);

    let historyClock = 0;
    let previousSignal = 0;

    function follow(value, target, dt, attack, release) {
      const tau = target > value ? attack : release;
      return value + (target - value) * (1 - Math.exp(-dt / tau));
    }

    function advanceHistory(dt, signal) {
      const step = 1 / 60;
      let elapsed = 0;
      let remaining = dt;

      while (historyClock + remaining >= step) {
        const portion = step - historyClock;

        elapsed += portion;
        remaining -= portion;

        const t = dt > 0 ? clamp(elapsed / dt, 0, 1) : 1;
        const sample = previousSignal + (signal - previousSignal) * t;

        for (let i = history.length - 1; i > 0; --i) {
          history[i] = history[i - 1];
        }

        history[0] = sample;
        historyClock = 0;
      }

      historyClock += remaining;
      history[0] = signal;
      previousSignal = signal;
    }

    function setCommon(
      p, w, idle, listen, think, speak, day,
      voice, mic, energy, tide, leanX, leanY
    ) {
      p.use();

      gl.uniform4f(
        p.u("uClock"),
        slow, breath, flow, tide
      );

      gl.uniform4f(
        p.u("uState"),
        listen, think, speak, day
      );

      gl.uniform4f(
        p.u("uAudio"),
        voice, mic, impulse, energy
      );

      gl.uniform4f(
        p.u("uView"),
        leanX, leanY, w, idle
      );

      gl.uniform3fv(p.u("uPalette[0]"), paletteData);
      gl.uniform1fv(p.u("uHistory[0]"), history);
    }

    function setLayer(p, i) {
      const l = layers[i];

      gl.uniform4f(
        p.u("uLayer"),
        l.count, angles[i], radii[i], apertures[i]
      );

      gl.uniform4f(
        p.u("uForm"),
        l.hand, curls[i], l.latitude, l.depth
      );

      gl.uniform4f(
        p.u("uStyle"),
        l.rear, l.heart, intensities[i], i
      );
    }

    return {
      draw(s) {
        const w = canvas.width;
        const h = canvas.height;

        if (w < 1 || h < 1) return;

        if (w !== width || h !== height) resize(w, h);

        const dt = clamp(
          Number.isFinite(s.dt) ? s.dt : 1 / 60,
          0, 0.05
        );

        const idle = clamp(s.idle, 0, 1);
        const listen = clamp(s.listen, 0, 1);
        const think = clamp(s.think, 0, 1);
        const speak = clamp(s.speak, 0, 1);
        const day = clamp(s.day, 0, 1);

        const rawVoice = clamp(s.voice, 0, 1);
        const rawMic = clamp(s.mic, 0, 1);

        voiceFast = follow(voiceFast, rawVoice, dt, 0.009, 0.061);
        voiceSlow = follow(voiceSlow, voiceFast, dt, 0.053, 0.126);
        voiceTail = follow(voiceTail, voiceSlow, dt, 0.088, 0.197);

        micFast = follow(micFast, rawMic, dt, 0.025, 0.112);
        micSlow = follow(micSlow, micFast, dt, 0.071, 0.213);

        const voice = Math.pow(
          0.57 * rawVoice + 0.43 * voiceFast, 0.74
        );

        const mic = Math.pow(
          0.23 * rawMic + 0.54 * micFast + 0.23 * micSlow, 0.72
        );

        const attack = Math.max(
          0, voiceFast - 0.72 * voiceSlow - 0.28 * voiceTail
        );

        impulse = follow(impulse, attack, dt, 0.009, 0.078);

        const energy = clamp(
          speak * voice + listen * mic * 0.67, 0, 1
        );

        advanceHistory(
          dt,
          clamp(
            (0.67 * voice + 0.33 * voiceFast + 0.68 * impulse)
              * (0.14 + 0.86 * speak),
            0, 1.35
          )
        );

        slow += dt * (
          0.286 + 0.061 * listen + 0.112 * think + 0.073 * speak
        );

        breath += dt * (
          0.754 + 0.103 * sin(slow * 0.59)
          + 0.19 * listen + 0.32 * think + 0.18 * speak
        );

        drift += dt * (
          0.174 + 0.057 * listen + 0.094 * speak
        );

        flow += dt * (
          0.87 + 0.13 * sin(slow * 0.79)
          + 0.53 * listen + 3.72 * think
          + 1.34 * speak + 0.91 * energy
        );

        nucleusPhase += dt * (
          0.31 + 0.09 * listen + 0.64 * think
          + 0.32 * speak + 0.19 * energy
        );

        const tide =
            0.71 * sin(breath)
          + 0.20 * sin(1.61 * breath + 0.63 * slow)
          + 0.09 * cos(2.43 * breath - 0.31 * slow);

        const leanX =
            0.054 * sin(drift)
          + 0.027 * sin(slow * 0.77 + 0.43)
          + 0.012 * listen * mic * cos(drift);

        const leanY =
            0.048 * cos(drift * 0.83 + 0.58)
          + 0.024 * sin(breath * 0.51)
          + 0.026 * listen
          + 0.009 * speak * voice;

        const vocalBody =
          0.54 * voice + 0.28 * voiceSlow
          + 0.18 * voiceTail + 0.13 * impulse;

        const outerRadius =
            idle
          + 1.036 * listen
          + 0.951 * think
          + 0.971 * speak
          + (0.015 * tide + 0.006 * sin(slow + breath * 0.63))
            * (1 - 0.58 * speak)
          + 0.077 * listen * mic
          + 0.158 * speak * vocalBody
          + 0.009 * think * sin(flow * 0.73);

        radii[0] = outerRadius * (
          0.959 + 0.009 * sin(breath - 0.62)
        );

        radii[1] =
            0.155 * idle
          + 0.191 * listen
          + 0.129 * think
          + 0.144 * speak
          + 0.009 * sin(breath - 1.17)
          + 0.038 * listen * mic
          + 0.089 * speak * voice
          + 0.025 * speak * impulse;

        radii[2] = outerRadius;

        apertures[0] =
            0.136 * idle
          + 0.248 * listen
          + 0.106 * think
          + 0.147 * speak
          + 0.011 * sin(breath - 0.91)
          + 0.067 * listen * mic
          + 0.078 * speak * voiceSlow;

        apertures[1] =
            0.165 * idle
          + 0.273 * listen
          + 0.118 * think
          + 0.173 * speak
          + 0.025 * sin(breath + 0.52)
          + 0.088 * speak * voice;

        apertures[2] =
            0.263 * idle
          + 0.445 * listen
          + 0.175 * think
          + 0.241 * speak
          + 0.025 * tide
          + 0.091 * listen * mic
          + 0.111 * speak * voice
          + 0.031 * speak * impulse
          + 0.014 * think * sin(flow + 0.81);

        curls[0] =
          0.73 + 0.079 * sin(breath - 0.71)
          - 0.24 * listen + 0.31 * think
          - 0.16 * speak * voiceSlow;

        curls[1] =
          0.96 + 0.093 * sin(breath - 1.41)
          + 0.36 * think - 0.21 * listen
          - 0.23 * speak * voice;

        curls[2] =
          0.88 + 0.076 * sin(breath + 0.29)
          - 0.43 * listen + 0.34 * think
          - 0.32 * speak * voice
          - 0.089 * listen * mic;

        for (let i = 0; i < layers.length; ++i) {
          const layer = layers[i];

          rotations[i] += dt * layer.hand * (
            (i === 1 ? 0.032 : 0.009)
            + (i === 1 ? 0.171 : 0.065) * think
            + (i === 1 ? 0.021 : 0.009) * speak
          );

          const sway =
            0.062 * sin(drift * (1.07 + i * 0.15) + i * 1.21)
            + 0.033 * sin(breath * 0.57 - 0.87 * i)
            + 0.023 * sin(slow * 1.13 + 0.93 * i);

          const open =
            listen * (0.125 + 0.038 * i)
            * (0.68 + 0.32 * mic);

          const articulation =
            speak * (0.077 + 0.032 * i)
            * (i === 0 ? voiceSlow : voice);

          angles[i] =
            layer.angle + rotations[i] + sway
            - layer.hand * (open + articulation)
            + think * 0.052 * sin(flow - i * 1.63);
        }

        intensities[0] =
          0.49 + 0.065 * listen + 0.042 * think
          + 0.035 * speak + 0.043 * energy;

        intensities[1] =
          1.03 + 0.08 * sin(breath - 0.63)
          + 0.17 * think + 0.21 * listen * mic
          + 0.39 * speak * voice + 0.22 * speak * impulse;

        intensities[2] =
          1.03 + 0.045 * tide
          + 0.11 * listen + 0.06 * think
          + 0.07 * speak + 0.11 * energy;

        blendPalette(idle, listen, think, speak);

        bindTarget(scene);

        gl.disable(gl.BLEND);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);

        mantle.use();

        gl.uniform4f(
          mantle.u("uBody"),
          outerRadius, day, energy,
          1.03 / (0.29 * w * outerRadius)
        );

        gl.uniform4f(
          mantle.u("uHeart"),
          leanX * 0.77,
          leanY * 0.77,
          radii[1] * 0.79,
          nucleusPhase
        );

        gl.uniform3fv(mantle.u("uDeep"), deepColor);
        gl.uniform3fv(mantle.u("uNacre"), heartColor);
        gl.uniform3fv(mantle.u("uFire"), fireColor);

        fullscreen();

        gl.enable(gl.BLEND);
        gl.blendEquation(gl.FUNC_ADD);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

        bindTexture(0, tissueTexture);

        setCommon(
          membrane, w, idle, listen, think, speak, day,
          voice, mic, energy, tide, leanX, leanY
        );

        setCommon(
          organs, w, idle, listen, think, speak, day,
          voice, mic, energy, tide, leanX, leanY
        );

        // Painter order preserves the far wall through the open folds.
        for (let i = 0; i < layers.length; ++i) {
          const layer = layers[i];
          const grid = w < 370 ? layer.smallGrid : layer.grid;

          membrane.use();
          setLayer(membrane, i);

          gl.uniform2i(
            membrane.u("uGrid"),
            grid.columns, grid.rows
          );

          gl.bindVertexArray(grid.vao);

          gl.drawElementsInstanced(
            gl.TRIANGLES,
            grid.count,
            gl.UNSIGNED_SHORT,
            0,
            layer.count * 2
          );

          organs.use();
          setLayer(organs, i);

          gl.bindVertexArray(layer.sites.vao);

          gl.drawArraysInstanced(
            gl.POINTS,
            0,
            layer.sites.count,
            layer.count
          );
        }

        gl.disable(gl.BLEND);

        down.use();

        let source = scene;

        for (let i = 0; i < glow.length; ++i) {
          const destination = glow[i];

          bindTarget(destination);
          bindTexture(0, source.texture);

          const offset = i === 0
            ? (w < 360 ? 0.53 : 1.0)
            : 0.72;

          gl.uniform2f(
            down.u("uStep"),
            offset / source.width,
            offset / source.height
          );

          gl.uniform1f(
            down.u("uFirst"),
            i === 0 ? 1 : 0
          );

          fullscreen();

          source = destination;
        }

        bindTarget(glow[0]);

        spread.use();

        bindTexture(0, glow[1].texture);
        bindTexture(1, glow[2].texture);
        bindTexture(2, glow[3].texture);

        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);

        fullscreen();

        gl.disable(gl.BLEND);

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, w, h);

        finish.use();

        bindTexture(0, scene.texture);
        bindTexture(1, glow[0].texture);

        gl.uniform2f(
          finish.u("uAppearance"),
          day, energy
        );

        fullscreen();
      }
    };
  }
});
