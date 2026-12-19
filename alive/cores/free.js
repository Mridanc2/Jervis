(window.CORES=window.CORES||[]).push({
  id:"free",
  name:"צור",
  make(canvas){
    "use strict";

    const gl=canvas.getContext("webgl2",{
      alpha:true,
      premultipliedAlpha:true,
      antialias:false
    });

    if(!gl) throw new Error("Atlas / צור requires WebGL 2.");

    const TAU=Math.PI*2;
    const clamp=x=>Math.max(0,Math.min(1,Number.isFinite(x)?x:0));
    const mix=(a,b,t)=>a+(b-a)*t;

    function generator(seed){
      let state=seed>>>0;
      return function(){
        state=(Math.imul(state,1664525)+1013904223)>>>0;
        return state/4294967296;
      };
    }

    const random=generator(0x57c3a921);

    function compile(type,source){
      const shader=gl.createShader(type);
      if(!shader) throw new Error("Atlas / צור could not allocate a shader.");
      gl.shaderSource(shader,source);
      gl.compileShader(shader);

      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){
        const error=gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw new Error("Atlas / צור shader compilation failed\n"+error);
      }
      return shader;
    }

    function program(vertex,fragment,names){
      const vs=compile(gl.VERTEX_SHADER,vertex);
      const fs=compile(gl.FRAGMENT_SHADER,fragment);
      const p=gl.createProgram();

      if(!p) throw new Error("Atlas / צור could not allocate a program.");

      gl.attachShader(p,vs);
      gl.attachShader(p,fs);
      gl.linkProgram(p);
      gl.deleteShader(vs);
      gl.deleteShader(fs);

      if(!gl.getProgramParameter(p,gl.LINK_STATUS)){
        const error=gl.getProgramInfoLog(p);
        gl.deleteProgram(p);
        throw new Error("Atlas / צור program linking failed\n"+error);
      }

      const result={p};

      for(const name of names){
        const location=gl.getUniformLocation(p,name);
        if(location===null)
          throw new Error("Atlas / צור missing uniform "+name);
        result[name]=location;
      }
      return result;
    }

    const stoneVertex=`#version 300 es
    precision highp float;
    precision highp int;

    layout(location=0) in vec4 aPoint;
    layout(location=1) in vec4 aPivot;
    layout(location=2) in vec4 aCut;

    uniform mat3 uRotation;
    uniform vec4 uProjection;
    uniform vec4 uState;
    uniform vec4 uSound;
    uniform vec4 uPhase;
    uniform vec4 uMotion;
    uniform int uLayer;

    out vec3 vPosition;
    out vec3 vLocal;
    out vec3 vCut;
    out vec3 vLife;
    flat out float vSeed;
    flat out int vKind;

    void main(){
      vec3 pivot=aPivot.xyz;
      float seed=abs(aPivot.w);
      float side=sign(aPivot.w);
      float listen=uState.y;
      float think=uState.z;
      float speak=uState.w;
      float sound=uSound.x;
      float attention=uSound.y;
      float delayed=uSound.z;

      vec3 axis=uRotation*pivot;
      float facing=max(axis.z,0.0);
      float distanceToPole=length(axis.xy);

      float breath=uMotion.x;
      float passing=sin(uPhase.y+seed*17.23+pivot.x*3.1);
      float wave=cos(
        uPhase.z+distanceToPole*12.8+
        0.65*sin(seed*13.4)
      );
      float response=0.5+0.5*cos(
        uPhase.w-5.8*distanceToPole+1.2*pivot.x
      );

      float fit=1.0;
      float lift=0.0;
      float opening=0.0;

      if(uLayer==0){
        fit=0.894+0.058*seed;
        fit+=0.008*breath+0.008*passing;
        fit-=listen*(0.056+0.035*facing);
        fit-=0.047*attention;
        fit+=think*(0.034+0.012*wave);
        fit-=speak*0.016+0.074*sound+0.023*delayed*response;

        opening=0.047+0.006*breath;
        opening+=0.069*listen+0.052*attention;
        opening-=0.027*think;
        opening+=0.023*speak+0.065*sound+0.026*delayed;

        lift=0.0045*passing;
        lift+=0.006*breath*(0.35+0.65*facing);
        lift+=listen*(0.012+0.018*facing);
        lift+=attention*(0.009+0.019*facing);
        lift+=think*(0.014*wave-0.019*facing);
        lift+=sound*(0.013+0.027*response);
        lift+=0.018*delayed*sin(seed*13.17+uPhase.w);
      }else if(uLayer==1){
        fit=0.755+0.086*seed;
        fit+=0.019*passing+0.022*think*wave;
        fit-=0.052*sound+0.022*attention;

        lift=0.009*passing;
        lift+=0.012*think*wave;
        lift+=0.027*delayed*response;
        lift+=0.014*attention;
      }

      vec3 local=normalize(mix(pivot,aPoint.xyz,fit));

      if(uLayer==0){
        float belt=1.0-local.y*local.y;
        belt*=belt;

        local.y+=side*opening*belt*(0.81+0.32*seed);
        local.x+=side*belt*(
          0.009*breath+0.014*listen+
          0.017*attention+0.019*sound
        );

        float tilt=dot(local-pivot,vec3(0.19,side,0.13));
        lift+=tilt*(
          0.035+0.077*listen+0.066*attention+
          0.072*sound-0.030*think
        );
        local=normalize(local);
      }

      vec3 direction=uRotation*local;

      if(uLayer==1){
        direction.z+=think*(0.064+0.035*wave);
        direction=normalize(direction);
      }

      vec3 p=direction*(aPoint.w+lift);

      vPosition=p;
      vLocal=local;
      vCut=aCut.xyz;
      vLife=vec3(
        0.5+0.5*wave,
        response,
        0.5+0.5*passing
      );
      vSeed=seed;
      vKind=int(aCut.w+0.5);

      gl_Position=vec4(
        p.xy*uProjection.xy,
        -p.z*0.66,
        1.0
      );
    }`;

    const stoneFragment=`#version 300 es
    precision highp float;
    precision highp int;

    in vec3 vPosition;
    in vec3 vLocal;
    in vec3 vCut;
    in vec3 vLife;
    flat in float vSeed;
    flat in int vKind;

    uniform sampler2D uGrain;
    uniform vec3 uPalette[8];
    uniform vec4 uState;
    uniform vec4 uSound;
    uniform vec4 uPhase;
    uniform vec4 uMotion;
    uniform vec4 uLighting;
    uniform vec4 uProjection;
    uniform int uLayer;

    out vec4 frag;

    float sat(float x){return clamp(x,0.0,1.0);}
    float sq(float x){return x*x;}

    float peak(vec3 c){
      return max(c.x,max(c.y,c.z));
    }

    vec3 jewel(float t){
      float a=clamp(t,0.0,0.99998)*7.0;
      int i=int(floor(a));
      float f=fract(a);
      f=f*f*(3.0-2.0*f);
      vec3 c=mix(uPalette[i],uPalette[i+1],f);
      return c/max(peak(c),0.001);
    }

    float narrow(float x,float w,float pixel){
      float b=sqrt(w*w+0.32*pixel*pixel);
      return exp2(-1.442695*sq(x/b))*w/b;
    }

    void main(){
      vec3 p=vPosition;
      vec3 local=normalize(vLocal);
      vec3 radial=normalize(p);
      float seed=vSeed;

      vec3 dx=dFdx(p);
      vec3 dy=dFdy(p);
      vec3 geometric=cross(dx,dy);
      geometric*=inversesqrt(max(dot(geometric,geometric),1e-20));

      float d=vCut.z;
      float pixel=max(fwidth(d),0.00065);

      float listen=uState.y;
      float think=uState.z;
      float speak=uState.w;
      float sound=uSound.x;
      float attention=uSound.y;
      float delayed=uSound.z;
      float day=uSound.w;

      float slow=uPhase.x;
      float drift=uPhase.y;

      vec2 st=vCut.xy;
      vec2 offset=vec2(seed*7.31,seed*13.77);
      vec2 uv=st*vec2(0.83,0.91)+offset;

      vec4 mineral=texture(uGrain,uv);
      vec4 strata=texture(
        uGrain,
        mat2(0.317,0.224,-0.224,0.317)*st+
        offset.yx*0.731
      );

      float noise=mineral.r;
      float field=strata.r;
      float lamina=mineral.g;
      float flecks=mineral.b;
      float etch=mineral.a;

      float current=sin(
        dot(p,vec3(3.43,-2.37,1.85))+
        slow+0.91*(field-0.5)
      );

      float secondary=sin(
        dot(local,vec3(-2.19,3.87,2.64))-
        drift+0.63*current
      );

      float hue=0.49+0.212*current+0.182*secondary;
      hue+=0.106*(seed-0.5)+0.166*(noise-0.5);
      hue+=0.075*(field-0.5);
      hue+=0.042*sin(4.3*p.z+slow);
      hue+=speak*(
        0.084*sin(6.4*p.x+5.1*p.y+drift)
        +0.043*(vLife.y-0.5)
      );

      vec3 gem=jewel(hue);
      vec3 adjacent=jewel(hue+0.090+0.038*(noise-0.5));
      vec3 deep=jewel(hue-0.124);
      vec3 hot=mix(adjacent,vec3(1.0),0.078+0.036*listen);

      float caustic=0.50+
        0.215*sin(
          dot(p,vec3(5.72,2.87,-4.31))+
          drift+1.71*field
        )+
        0.168*sin(
          dot(local,vec3(-4.27,6.73,3.25))-
          slow+seed*1.63
        )+
        0.61*(field-0.5)+0.27*(noise-0.5);

      float pool=smoothstep(0.315,0.865,caustic);
      float fire=0.045+1.18*pool*pool;
      fire*=0.72+0.53*vLife.z;
      fire*=1.0+0.33*attention+0.54*sound;

      float convergence=sq(sq(vLife.x));
      fire+=think*(0.11+0.62*convergence);
      fire+=0.23*delayed*vLife.y;

      float flash=0.5+0.5*sin(
        17.0*mineral.r+32.0*mineral.a+
        14.7*seed+uMotion.y
      );

      float glints=flecks*(
        0.11+3.55*sq(sq(flash))
      );

      float dust=strata.b*(0.15+0.85*sq(1.0-flash));
      float broken=smoothstep(
        0.23,0.82,
        0.48*noise+0.38*field+
        0.33*etch+0.16*lamina
      );

      vec3 key=normalize(vec3(uLighting.xy,0.59));
      vec3 fill=normalize(vec3(0.83,-0.32,0.42));
      vec3 normal=geometric;

      if(vKind==0){
        normal=normalize(mix(geometric,radial,0.26));
      }

      vec3 reflected=reflect(vec3(0.0,0.0,-1.0),normal);
      float incidence=sat(dot(normal,key));
      float facing=sat(normal.z);
      float fresnel=sq(1.0-facing);
      float grazing=sq(1.0-sat(radial.z));

      float soft=sat(dot(reflected,key));
      soft=sq(sq(soft));

      float strip=dot(
        reflected,
        vec3(-0.429,0.838,0.337)
      )-0.22-0.095*uLighting.z;

      float strip2=dot(
        reflected,
        vec3(0.781,0.268,0.563)
      )+0.09+0.074*uLighting.w;

      float silk=exp2(-92.0*strip*strip)*
        (0.17+0.83*sat(reflected.y+0.25));

      float sharp=exp2(-1450.0*strip2*strip2)*
        (0.15+0.85*sat(dot(normal,fill)+0.22));

      float cutLight=0.055+0.64*incidence+
        0.36*sat(dot(normal,fill));

      float inner=float(uLayer==1);
      float opacity=mix(0.964,0.994,day);
      vec3 color=vec3(0.0);

      if(vKind==0){
        float edge=exp2(-45.0*d);
        float shoulder=exp2(-17.0*d);

        float border=narrow(
          d-0.0037,
          0.00165,
          pixel
        );

        float incision=narrow(
          d-0.0155-0.0045*field,
          0.00132,
          pixel
        );

        float fracture=narrow(
          d-0.028-0.005*noise,
          0.00125,
          pixel
        );

        float relief=0.36+0.64*noise;
        float polished=0.19+0.81*field;
        float engraving=0.30+0.70*etch;

        float darkness=0.00115+
          0.0024*incidence+
          0.0023*noise+
          0.0030*field*field;

        float diffuse=0.012*incidence*incidence+
          0.012*fresnel+
          0.017*soft*polished;

        float reflection=(
          0.098*silk+
          0.144*sharp+
          0.078*sq(soft)
        )*polished*relief;

        color=deep*(darkness+diffuse*relief);
        color+=mix(gem,hot,0.24)*reflection;
        color+=vec3(0.0006,0.00082,0.00135);

        color+=gem*(
          0.0055*engraving*incidence+
          0.010*lamina*polished+
          0.011*dust
        );

        float reflectedFire=(
          0.023*shoulder+
          0.066*edge
        )*(0.27+0.73*broken)*fire;

        float hairline=(
          0.29*border+
          0.102*incision*broken+
          0.043*fracture*lamina
        )*fire*(0.15+0.85*etch);

        color+=gem*reflectedFire;
        color+=adjacent*hairline;

        float inclusions=(
          0.078+0.19*edge+0.12*silk
        )*(0.12+0.88*pool);

        color+=hot*glints*inclusions;
        color+=adjacent*sq(lamina)*(
          0.023+0.054*edge
        )*fire;

        if(uLayer==1){
          opacity=mix(0.837,0.976,day);

          float eruption=smoothstep(
            0.35,0.75,
            0.53*noise+0.36*field+
            0.26*lamina
          );

          float bed=(
            0.016+0.115*eruption+
            0.19*lamina+
            0.115*edge
          )*fire;

          color*=0.63;
          color+=deep*(0.012+0.041*field);
          color+=gem*bed;
          color+=adjacent*(
            0.54*border+0.18*incision+
            0.39*sq(lamina)*broken+
            0.24*dust
          )*fire;

          color+=hot*glints*(
            0.38+1.03*fire
          );

          color+=gem*think*convergence*(
            0.034+0.106*lamina
          );
        }

      }else if(vKind==1){
        float across=sat(d);
        float width=max(pixel,0.012);

        float upper=narrow(across-0.115,0.104,width);
        float lower=narrow(across-0.875,0.081,width);

        float polished=0.25+0.75*broken;
        float reflection=(
          0.018+0.079*incidence+
          0.18*fresnel+
          0.36*silk+
          0.45*sharp+
          0.24*soft
        )*cutLight*polished;

        color=deep*(0.006+0.017*noise);
        color+=gem*reflection;

        float bevelEnergy=fire*(
          0.055+0.19*broken+
          0.29*lamina+0.19*etch
        );

        color+=gem*bevelEnergy*(
          0.28+0.72*across
        );

        color+=adjacent*(
          0.39*upper*cutLight+
          1.13*lower*fire
        )*polished;

        color+=hot*(
          0.77*sharp*broken+
          glints*(0.21+0.87*fire)
        );

        if(uLayer==1){
          color*=1.19;
          opacity=mix(0.86,0.98,day);
        }

      }else if(vKind==2){
        float depth=max(d,0.0);
        float recess=smoothstep(0.001,0.032,depth);

        float thread1=narrow(
          depth-0.012-0.003*field,
          0.00215,pixel
        );

        float thread2=narrow(
          depth-0.032-0.005*noise,
          0.00255,pixel
        );

        float thread3=narrow(
          depth-0.067-0.009*field,
          0.0035,pixel
        );

        float strataLight=(
          0.062+0.32*lamina+
          0.20*sq(etch)+
          0.36*dust
        );

        float throat=exp2(-7.5*depth);
        float hotZone=(
          0.16+0.84*recess
        )*(0.25+0.75*throat);

        float occlusion=0.20+
          0.80*smoothstep(0.05,0.75,facing);

        float discontinuity=0.16+0.84*broken;
        float emission=fire*hotZone*(
          0.35+0.65*discontinuity
        );

        float strataLine=(
          0.68*thread1+
          1.19*thread2+
          0.61*thread3
        )*(0.18+0.82*etch);

        color=deep*(
          0.0034+0.014*incidence+
          0.018*noise*recess
        );

        color+=gem*emission*(
          strataLight+0.085*occlusion
        );

        color+=adjacent*strataLine*fire*(
          0.23+0.77*broken
        );

        color+=hot*(
          glints*(0.48+1.31*emission)+
          0.36*sharp*discontinuity+
          0.44*sq(lamina)*emission
        );

        color*=0.56+0.44*occlusion;

        if(uLayer==1){
          color*=1.17;
          opacity=mix(0.78,0.969,day);
        }

      }else{
        opacity=mix(0.67,0.958,day);

        float ember=smoothstep(
          0.36,0.81,
          noise*0.43+field*0.49+
          etch*0.19+lamina*0.31
        );

        float firebed=(
          0.025+0.245*ember*ember+
          0.58*sq(lamina)+
          0.15*dust
        )*fire;

        color=deep*(
          0.003+0.016*field
        );

        color+=gem*firebed;
        color+=adjacent*(
          0.52*ember*lamina+
          0.075*etch*pool
        );

        color+=hot*glints*(
          0.63+1.98*fire
        );

        color*=0.74+0.26*sat(radial.z);
      }

      float silhouette=0.71+0.29*sat(radial.z*3.0);
      color*=silhouette;

      color+=gem*grazing*(
        0.004+0.015*pool
      )*cutLight;

      color*=1.0+0.093*day;
      if(vKind==0)
        color+=day*gem*(0.075+0.20*incidence*incidence+0.10*pool+0.05*field+0.16*soft)*silhouette;
      else
        color*=1.0+0.55*day;
      color=max(color,vec3(0.0));

      float strongest=max(peak(color),0.00001);
      color*=min(1.0,5.9/strongest);

      float grain=fract(
        52.9829189*fract(
          dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))
        )
      )-0.5;

      vec3 encoded=sqrt(color*(1.0/6.0));
      encoded+=grain*(0.74/255.0);

      frag=vec4(clamp(encoded,0.0,1.0),opacity);
    }`;

    const screenVertex=`#version 300 es
    precision highp float;
    out vec2 uv;
    void main(){
      vec2 p=vec2(
        float((gl_VertexID<<1)&2),
        float(gl_VertexID&2)
      );
      uv=p;
      gl_Position=vec4(p*2.0-1.0,0.0,1.0);
    }`;

    const downFragment=`#version 300 es
    precision highp float;
    precision highp int;

    in vec2 uv;
    out vec4 frag;

    uniform sampler2D uSource;
    uniform vec2 uStep;
    uniform int uExtract;

    vec3 readLight(vec2 p){
      vec3 c=texture(uSource,p).rgb;

      if(uExtract==1){
        float a=max(c.r,max(c.g,c.b));
        float gate=smoothstep(0.089,0.281,a);
        return c*c*gate;
      }
      return c*c;
    }

    void main(){
      vec2 x=vec2(uStep.x,0.0);
      vec2 y=vec2(0.0,uStep.y);

      vec3 e=readLight(uv)*4.0;
      e+=2.0*(
        readLight(uv+x)+readLight(uv-x)+
        readLight(uv+y)+readLight(uv-y)
      );

      e+=readLight(uv+x+y);
      e+=readLight(uv-x-y);
      e+=readLight(uv+x-y);
      e+=readLight(uv-x+y);

      frag=vec4(sqrt(max(e*(1.0/16.0),vec3(0.0))),1.0);
    }`;

    const compositeFragment=`#version 300 es
    precision highp float;
    precision highp int;

    in vec2 uv;
    out vec4 frag;

    uniform sampler2D uBody;
    uniform sampler2D uNear;
    uniform sampler2D uMiddle;
    uniform sampler2D uFar;

    uniform vec4 uSteps;
    uniform vec4 uOutput;
    uniform vec2 uAspect;

    vec3 energy(vec3 x){
      return 6.0*x*x;
    }

    float peak(vec3 x){
      return max(x.r,max(x.g,x.b));
    }

    vec3 tone(vec3 c){
      float e=max(peak(c),0.000001);
      float mapped=1.0-exp2(-1.84*e);
      vec3 linear=max(vec3(0.0),c*(mapped/e));
      vec3 low=12.92*linear;
      vec3 high=1.055*pow(linear,vec3(0.41666667))-0.055;
      return mix(low,high,step(vec3(0.0031308),linear));
    }

    float dither(vec2 p){
      return fract(
        52.9829189*fract(dot(p,vec2(0.06711056,0.00583715)))
      )-0.5;
    }

    void main(){
      vec2 dp=(uv-0.5)*uAspect;
      float r2=dot(dp,dp);

      if(r2>=0.228484){
        frag=vec4(0.0);
        return;
      }

      float day=uOutput.x;
      float gain=uOutput.y;

      vec4 body=texture(uBody,uv);
      float alpha=body.a;

      vec3 nearLight=energy(texture(uNear,uv).rgb);

      vec2 mx=vec2(uSteps.x,0.0);
      vec2 my=vec2(0.0,uSteps.y);

      vec3 middle=energy(texture(uMiddle,uv).rgb)*0.36;
      middle+=0.16*(
        energy(texture(uMiddle,uv+mx).rgb)+
        energy(texture(uMiddle,uv-mx).rgb)+
        energy(texture(uMiddle,uv+my).rgb)+
        energy(texture(uMiddle,uv-my).rgb)
      );

      vec2 fx=vec2(uSteps.z,0.0);
      vec2 fy=vec2(0.0,uSteps.w);

      vec3 farLight=energy(texture(uFar,uv).rgb)*0.36;
      farLight+=0.16*(
        energy(texture(uFar,uv+fx+fy).rgb)+
        energy(texture(uFar,uv-fx-fy).rgb)+
        energy(texture(uFar,uv+fx-fy).rgb)+
        energy(texture(uFar,uv-fx+fy).rgb)
      );

      vec3 bloom=gain*(
        0.375*nearLight+
        0.234*middle+
        0.129*farLight
      );

      float coverage=smoothstep(0.0,0.73,alpha);
      vec3 surface=energy(body.rgb);

      surface+=bloom*(
        0.32+0.11*(1.0-day)
      )*coverage;

      vec3 solid=tone(surface);

      vec3 halo=tone(bloom)*(
        0.81-0.31*day
      )*(1.0-coverage);

      vec3 rgb=solid+halo;

      float strength=peak(halo);
      float outAlpha=alpha+
        (1.0-alpha)*strength*mix(0.26,0.93,day);

      float fade=1.0-smoothstep(0.388,0.476,sqrt(r2));

      float grain=dither(
        gl_FragCoord.xy+uOutput.zw
      )*smoothstep(0.001,0.034,peak(rgb));

      rgb+=grain*(1.0/255.0);

      frag=vec4(
        clamp(rgb,0.0,1.0)*fade,
        clamp(outAlpha,0.0,1.0)*fade
      );
    }`;

    const stone=program(stoneVertex,stoneFragment,[
      "uRotation","uProjection","uState","uSound",
      "uPhase","uMotion","uLayer","uGrain",
      "uPalette[0]","uLighting"
    ]);

    const down=program(screenVertex,downFragment,[
      "uSource","uStep","uExtract"
    ]);

    const composite=program(screenVertex,compositeFragment,[
      "uBody","uNear","uMiddle","uFar",
      "uSteps","uOutput","uAspect"
    ]);

    function makeMineral(){
      const size=256;
      const mask=size-1;
      const count=size*size;
      const rng=generator(0x286db17f);

      const data=new Uint8Array(count*4);
      const cloud=new Float32Array(count);
      const chips=new Float32Array(count);
      const sparks=new Float32Array(count);
      const engraving=new Float32Array(count);

      function smooth(x){
        return x*x*(3-2*x);
      }

      function octave(n,weight){
        const lattice=new Float32Array(n*n);
        const m=n-1;

        for(let i=0;i<lattice.length;i++)
          lattice[i]=rng();

        for(let y=0;y<size;y++){
          const py=y*n/size;
          const iy=Math.floor(py);
          const fy=smooth(py-iy);
          const a=(iy&m)*n;
          const b=((iy+1)&m)*n;

          for(let x=0;x<size;x++){
            const px=x*n/size;
            const ix=Math.floor(px);
            const fx=smooth(px-ix);

            const x0=ix&m;
            const x1=(ix+1)&m;

            cloud[y*size+x]+=weight*mix(
              mix(lattice[a+x0],lattice[a+x1],fx),
              mix(lattice[b+x0],lattice[b+x1],fx),
              fy
            );
          }
        }
      }

      octave(4,0.29);
      octave(8,0.25);
      octave(16,0.18);
      octave(32,0.13);
      octave(64,0.09);
      octave(128,0.06);

      function index(x,y){
        return (x&mask)+((y&mask)<<8);
      }

      function deposit(array,x,y,value){
        const i=index(x,y);
        array[i]=Math.max(array[i],value);
      }

      for(let y=0;y<size;y++){
        let run=0;
        let amplitude=0;
        let slope=0;

        for(let x=0;x<size;x++){
          if(run<=0){
            run=2+Math.floor(rng()*23);
            amplitude=Math.pow(rng(),1.65);
            slope=(rng()-0.5)*0.018;
          }

          amplitude=clamp(amplitude+slope);

          const i=y*size+x;
          engraving[i]=clamp(
            0.11+0.66*amplitude+
            0.14*rng()+0.09*cloud[i]
          );
          run--;
        }
      }

      for(let i=0;i<1640;i++){
        const x=Math.floor(rng()*size);
        const y=Math.floor(rng()*size);
        const length=1+Math.floor(Math.pow(rng(),2)*14);
        const intensity=0.17+0.83*Math.pow(rng(),1.1);
        const slope=(rng()-0.5)*0.35;
        const thick=rng()<0.13;

        for(let k=0;k<length;k++){
          const yy=y+Math.round(k*slope);
          const edge=Math.min(k+1,length-k,3)/3;
          const value=intensity*(0.58+0.42*edge)*
            (0.73+0.27*rng());

          deposit(chips,x+k,yy,value);

          if(thick)
            deposit(chips,x+k,yy+1,value*0.57);

          if(rng()<0.23)
            deposit(chips,x+k,yy-1,value*0.16);
        }
      }

      for(let i=0;i<2950;i++){
        const x=Math.floor(rng()*size);
        const y=Math.floor(rng()*size);
        const intensity=0.18+0.82*Math.pow(rng(),1.36);
        const sizeFactor=rng();

        deposit(sparks,x,y,intensity);

        if(sizeFactor>0.66){
          const tail=intensity*(0.19+0.37*rng());
          deposit(sparks,x+1,y,tail);
          deposit(sparks,x-1,y,tail*0.46);
          deposit(sparks,x,y+1,tail*0.56);
        }

        if(sizeFactor>0.93){
          deposit(sparks,x,y-1,intensity*0.36);
          deposit(sparks,x+1,y+1,intensity*0.17);
        }
      }

      for(let i=0;i<count;i++){
        data[i*4]=Math.round(255*clamp(
          0.5+(cloud[i]-0.5)*1.64+
          (rng()-0.5)*0.052
        ));
        data[i*4+1]=Math.round(255*clamp(chips[i]));
        data[i*4+2]=Math.round(255*clamp(sparks[i]));
        data[i*4+3]=Math.round(255*clamp(engraving[i]));
      }

      const texture=gl.createTexture();
      if(!texture) throw new Error("Atlas / צור could not allocate its mineral texture.");

      gl.bindTexture(gl.TEXTURE_2D,texture);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(
        gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,
        gl.LINEAR_MIPMAP_LINEAR
      );

      gl.texStorage2D(gl.TEXTURE_2D,9,gl.RGBA8,size,size);
      gl.texSubImage2D(
        gl.TEXTURE_2D,0,0,0,size,size,
        gl.RGBA,gl.UNSIGNED_BYTE,data
      );
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.bindTexture(gl.TEXTURE_2D,null);

      return texture;
    }

    const mineral=makeMineral();

    function dot(a,b){
      return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
    }

    function subtract(a,b){
      return [a[0]-b[0],a[1]-b[1],a[2]-b[2]];
    }

    function cross(a,b){
      return [
        a[1]*b[2]-a[2]*b[1],
        a[2]*b[0]-a[0]*b[2],
        a[0]*b[1]-a[1]*b[0]
      ];
    }

    function normalize(v){
      const s=1/Math.max(1e-12,Math.hypot(v[0],v[1],v[2]));
      return [v[0]*s,v[1]*s,v[2]*s];
    }

    function midpoint(a,b,t){
      return [
        mix(a[0],b[0],t),
        mix(a[1],b[1],t)
      ];
    }

    function clip(poly,a,b,c){
      if(!poly.length) return [];

      const output=[];
      let p=poly[poly.length-1];
      let last=a*p[0]+b*p[1]+c;

      for(const q of poly){
        const value=a*q[0]+b*q[1]+c;

        if((value>=0)!==(last>=0)){
          const t=last/(last-value);
          output.push(midpoint(p,q,t));
        }

        if(value>=0) output.push(q);

        p=q;
        last=value;
      }

      return output;
    }

    function polygonInfo(poly){
      let area=0;
      let x=0;
      let y=0;
      let perimeter=0;

      for(let i=0;i<poly.length;i++){
        const p=poly[i];
        const q=poly[(i+1)%poly.length];
        const cross2=p[0]*q[1]-q[0]*p[1];

        area+=cross2;
        x+=(p[0]+q[0])*cross2;
        y+=(p[1]+q[1])*cross2;
        perimeter+=Math.hypot(q[0]-p[0],q[1]-p[1]);
      }

      if(Math.abs(area)<1e-10)
        return {area:0,center:[0,0],rho:0};

      return {
        area:Math.abs(area)*0.5,
        center:[x/(3*area),y/(3*area)],
        rho:Math.abs(area)/Math.max(perimeter,1e-8)
      };
    }

    function fault(p){
      return p[1]-
        0.113*Math.sin(3.73*p[0]+1.56*p[2]+0.42)-
        0.041*Math.sin(8.36*p[0]-3.07*p[2]+1.14)-
        0.026*p[2];
    }

    function sites(count,jitter){
      const output=[];
      const golden=Math.PI*(3-Math.sqrt(5));

      for(let i=0;i<count;i++){
        const y=1-2*(i+0.5)/count;
        const radius=Math.sqrt(Math.max(0,1-y*y));
        const angle=i*golden+0.27;

        output.push(normalize([
          radius*Math.cos(angle)+jitter*(random()-0.5),
          y+jitter*(random()-0.5),
          radius*Math.sin(angle)+jitter*(random()-0.5)
        ]));
      }
      return output;
    }

    function uploadMesh(values){
      const vao=gl.createVertexArray();
      const buffer=gl.createBuffer();

      if(!vao||!buffer)
        throw new Error("Atlas / צור could not allocate its geometry.");

      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array(values),
        gl.STATIC_DRAW
      );

      for(let i=0;i<3;i++){
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i,4,gl.FLOAT,false,48,i*16);
      }

      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER,null);

      return {vao,buffer,count:values.length/12};
    }

    function makeShell(layer,count){
      const outer=layer===0;
      const centers=sites(count,outer?0.137:0.064);
      const vertices=[];

      for(let i=0;i<count;i++){
        const n=centers[i];
        const u=normalize(cross(
          Math.abs(n[1])<0.91?[0,1,0]:[1,0,0],n
        ));
        const v=cross(n,u);

        function direction(p){
          return normalize([
            n[0]+u[0]*p[0]+v[0]*p[1],
            n[1]+u[1]*p[0]+v[1]*p[1],
            n[2]+u[2]*p[0]+v[2]*p[1]
          ]);
        }

        let polygon=[
          [-2,-2],[2,-2],[2,2],[-2,2]
        ];

        for(let j=0;j<count;j++){
          if(i===j) continue;

          const neighbor=centers[j];

          if(dot(n,neighbor)<(outer?0.20:0.65))
            continue;

          const delta=subtract(n,neighbor);

          polygon=clip(
            polygon,
            dot(delta,u),
            dot(delta,v),
            dot(delta,n)
          );

          if(!polygon.length) break;
        }

        if(polygon.length<3) continue;

        let pieces=[polygon];

        if(outer){
          const fc=fault(n);
          const epsilon=0.001;
          const a=(fault(direction([epsilon,0]))-fc)/epsilon;
          const b=(fault(direction([0,epsilon]))-fc)/epsilon;
          const c=fc+0.031*(random()-0.5);

          const pos=clip(polygon,a,b,c);
          const neg=clip(polygon,-a,-b,-c);

          if(
            pos.length>=3&&neg.length>=3&&
            polygonInfo(pos).area>0.012&&
            polygonInfo(neg).area>0.012
          ){
            pieces=[pos,neg];
          }
        }

        const fractured=[];

        for(const piece of pieces){
          const info=polygonInfo(piece);
          const chance=outer?
            0.37+0.32*(Math.abs(fault(direction(info.center)))<0.35):
            0.12;

          if(
            info.area>(outer?0.083:0.045)&&
            random()<chance
          ){
            const angle=random()*Math.PI;
            const a=Math.cos(angle);
            const b=Math.sin(angle);
            const offset=(random()-0.5)*info.rho*0.87;
            const c=-a*info.center[0]-b*info.center[1]+offset;

            const p=clip(piece,a,b,c);
            const q=clip(piece,-a,-b,-c);

            const minimum=outer?0.014:0.006;

            if(
              p.length>=3&&q.length>=3&&
              polygonInfo(p).area>minimum&&
              polygonInfo(q).area>minimum
            ){
              fractured.push(p,q);
              continue;
            }
          }

          fractured.push(piece);
        }

        for(const poly of fractured){
          const info=polygonInfo(poly);
          if(info.area<0.0001) continue;

          const center=info.center;
          const pivot=direction(center);
          const side=fault(pivot)<0?-1:1;
          const seed=0.014+0.978*random();
          const signedSeed=side*seed;
          const rho=info.rho;

          const topRadius=outer?
            0.997+(random()-0.5)*0.030:
            0.838+(random()-0.5)*0.044;

          const bottomRadius=outer?
            0.755+0.028*random():
            0.644+0.015*random();

          const bevel=outer?
            Math.min(0.265,0.0135/Math.max(0.04,rho)):
            Math.min(0.31,0.0075/Math.max(0.025,rho));

          const bevelDepth=outer?
            0.012+0.013*random():
            0.007+0.009*random();

          const slopeAngle=random()*TAU;
          const su=Math.cos(slopeAngle);
          const sv=Math.sin(slopeAngle);
          const tilt=(random()-0.5)*(outer?0.097:0.144);
          const rotation=random()*TAU;
          const ct=Math.cos(rotation);
          const st=Math.sin(rotation);
          const ox=random()*5;
          const oy=random()*5;

          function height(p){
            const x=p[0]-center[0];
            const y=p[1]-center[1];

            return topRadius+
              tilt*(x*su+y*sv)-
              (outer?0.071:0.093)*(x*x+y*y);
          }

          function capUV(p){
            const x=p[0]-center[0];
            const y=p[1]-center[1];

            return [
              ox+ct*x+st*y,
              oy-st*x+ct*y
            ];
          }

          function vertex(dir,r,uv,d,kind){
            vertices.push(
              dir[0],dir[1],dir[2],r,
              pivot[0],pivot[1],pivot[2],signedSeed,
              uv[0],uv[1],d,kind
            );
          }

          const edgePoints=[];

          for(let k=0;k<poly.length;k++){
            const a=poly[k];
            const b=poly[(k+1)%poly.length];

            const length=Math.hypot(
              a[0]-b[0],a[1]-b[1]
            );

            const segments=Math.max(
              1,Math.ceil(length/(outer?0.205:0.155))
            );

            for(let j=0;j<segments;j++)
              edgePoints.push(midpoint(a,b,j/segments));
          }

          const crown=topRadius+(outer?0.003:0.002);
          const centerUV=capUV(center);

          let travel=random()*4;

          for(let k=0;k<edgePoints.length;k++){
            const a=edgePoints[k];
            const b=edgePoints[(k+1)%edgePoints.length];
            const ia=midpoint(a,center,bevel);
            const ib=midpoint(b,center,bevel);

            const da=direction(a);
            const db=direction(b);
            const dia=direction(ia);
            const dib=direction(ib);

            const ra=height(a)-bevelDepth;
            const rb=height(b)-bevelDepth;
            const ria=height(ia);
            const rib=height(ib);

            const ua=capUV(a);
            const ub=capUV(b);
            const uia=capUV(ia);
            const uib=capUV(ib);

            const distance=rho*(1-bevel);

            vertex(pivot,crown,centerUV,distance,0);
            vertex(dia,ria,uia,0,0);
            vertex(dib,rib,uib,0,0);

            vertex(dia,ria,uia,0,1);
            vertex(da,ra,ua,1,1);
            vertex(db,rb,ub,1,1);

            vertex(dia,ria,uia,0,1);
            vertex(db,rb,ub,1,1);
            vertex(dib,rib,uib,0,1);

            const length=Math.hypot(
              a[0]-b[0],a[1]-b[1]
            );

            const q0=[travel,oy];
            const q1=[travel+length,oy];
            const depthA=ra-bottomRadius;
            const depthB=rb-bottomRadius;
            const q2=[travel,oy+depthA*1.28];
            const q3=[travel+length,oy+depthB*1.28];

            vertex(da,ra,q0,0,2);
            vertex(da,bottomRadius,q2,depthA,2);
            vertex(db,bottomRadius,q3,depthB,2);

            vertex(da,ra,q0,0,2);
            vertex(db,bottomRadius,q3,depthB,2);
            vertex(db,rb,q1,0,2);

            travel+=length;
          }
        }
      }

      return uploadMesh(vertices);
    }

    function makeInterior(){
      const vertices=[];
      const subdivisions=9;

      const faces=[
        [[1,0,0],[0,0,-1],[0,1,0]],
        [[-1,0,0],[0,0,1],[0,1,0]],
        [[0,1,0],[1,0,0],[0,0,-1]],
        [[0,-1,0],[1,0,0],[0,0,1]],
        [[0,0,1],[1,0,0],[0,1,0]],
        [[0,0,-1],[-1,0,0],[0,1,0]]
      ];

      for(let f=0;f<faces.length;f++){
        const [n,u,v]=faces[f];
        const seed=0.11+0.128*f;

        function emit(x,y){
          const a=x/subdivisions;
          const b=y/subdivisions;
          const s=a*2-1;
          const t=b*2-1;

          const p=normalize([
            n[0]+s*u[0]+t*v[0],
            n[1]+s*u[1]+t*v[1],
            n[2]+s*u[2]+t*v[2]
          ]);

          vertices.push(
            p[0],p[1],p[2],0.683,
            p[0],p[1],p[2],seed,
            a*1.45,b*1.45,0,3
          );
        }

        for(let y=0;y<subdivisions;y++){
          for(let x=0;x<subdivisions;x++){
            emit(x,y);
            emit(x+1,y);
            emit(x+1,y+1);

            emit(x,y);
            emit(x+1,y+1);
            emit(x,y+1);
          }
        }
      }

      return uploadMesh(vertices);
    }

    const meshes=[
      makeShell(0,57),
      makeShell(1,213),
      makeInterior()
    ];

    const screenVAO=gl.createVertexArray();

    if(!screenVAO)
      throw new Error("Atlas / צור could not allocate its screen vertex array.");

    const palettes=[
      [
        [81,29,221],
        [79,51,255],
        [42,84,255],
        [14,134,255],
        [5,190,255],
        [7,235,223],
        [41,248,201],
        [112,222,255]
      ],
      [
        [177,34,9],
        [235,59,8],
        [255,91,7],
        [255,130,11],
        [255,166,18],
        [255,192,37],
        [255,212,75],
        [255,226,119]
      ],
      [
        [66,20,206],
        [93,35,255],
        [130,32,255],
        [167,22,255],
        [201,22,245],
        [242,19,205],
        [255,34,152],
        [255,81,192]
      ],
      [
        [32,86,255],
        [7,202,255],
        [12,240,210],
        [74,72,255],
        [166,31,255],
        [255,23,144],
        [255,94,12],
        [255,204,38]
      ]
    ];

    const linearPalettes=palettes.map(palette=>{
      const values=new Float32Array(24);
      for(let i=0;i<8;i++){
        for(let j=0;j<3;j++){
          values[i*3+j]=Math.pow(palette[i][j]/255,2.2);
        }
      }
      return values;
    });

    const palette=new Float32Array(24);

    gl.disable(gl.BLEND);
    gl.disable(gl.DITHER);
    gl.disable(gl.SCISSOR_TEST);
    gl.depthFunc(gl.LESS);
    gl.frontFace(gl.CCW);
    gl.cullFace(gl.BACK);
    gl.clearColor(0,0,0,0);
    gl.clearDepth(1);

    gl.useProgram(stone.p);
    gl.uniform1i(stone.uGrain,0);

    gl.useProgram(down.p);
    gl.uniform1i(down.uSource,0);

    gl.useProgram(composite.p);
    gl.uniform1i(composite.uBody,0);
    gl.uniform1i(composite.uNear,1);
    gl.uniform1i(composite.uMiddle,2);
    gl.uniform1i(composite.uFar,3);

    function bindTexture(unit,texture){
      gl.activeTexture(gl.TEXTURE0+unit);
      gl.bindTexture(gl.TEXTURE_2D,texture);
    }

    function target(w,h){
      const texture=gl.createTexture();
      const fb=gl.createFramebuffer();

      if(!texture||!fb)
        throw new Error("Atlas / צור could not allocate a render target.");

      gl.bindTexture(gl.TEXTURE_2D,texture);
      gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,w,h);

      gl.texParameteri(
        gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR
      );
      gl.texParameteri(
        gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR
      );
      gl.texParameteri(
        gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE
      );
      gl.texParameteri(
        gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE
      );

      gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,texture,0
      );

      if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE){
        gl.deleteTexture(texture);
        gl.deleteFramebuffer(fb);
        throw new Error("Atlas / צור framebuffer is incomplete.");
      }

      return {texture,fb,w,h};
    }

    const colorSamples=Array.from(
      gl.getInternalformatParameter(
        gl.RENDERBUFFER,gl.RGBA8,gl.SAMPLES
      )||[]
    );

    const depthSamples=Array.from(
      gl.getInternalformatParameter(
        gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,gl.SAMPLES
      )||[]
    );

    const supportedSamples=colorSamples.filter(
      x=>x>=2&&x<=4&&depthSamples.includes(x)
    ).sort((a,b)=>a-b);

    const preferredSamples=supportedSamples[0]||0;

    let width=0;
    let height=0;
    let targets=[];
    let geometryTarget=null;

    function deleteGeometryTarget(){
      if(!geometryTarget) return;

      if(geometryTarget.color)
        gl.deleteRenderbuffer(geometryTarget.color);

      if(geometryTarget.depth)
        gl.deleteRenderbuffer(geometryTarget.depth);

      if(geometryTarget.samples)
        gl.deleteFramebuffer(geometryTarget.fb);

      geometryTarget=null;
    }

    function makeGeometryTarget(samples){
      const fb=samples?gl.createFramebuffer():targets[0].fb;
      const depth=gl.createRenderbuffer();
      const color=samples?gl.createRenderbuffer():null;

      if(!fb||!depth||(samples&&!color))
        throw new Error("Atlas / צור could not allocate its depth buffer.");

      gl.bindFramebuffer(gl.FRAMEBUFFER,fb);

      if(samples){
        gl.bindRenderbuffer(gl.RENDERBUFFER,color);
        gl.renderbufferStorageMultisample(
          gl.RENDERBUFFER,samples,gl.RGBA8,width,height
        );
        gl.framebufferRenderbuffer(
          gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,
          gl.RENDERBUFFER,color
        );
      }

      gl.bindRenderbuffer(gl.RENDERBUFFER,depth);

      if(samples){
        gl.renderbufferStorageMultisample(
          gl.RENDERBUFFER,samples,
          gl.DEPTH_COMPONENT16,width,height
        );
      }else{
        gl.renderbufferStorage(
          gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,width,height
        );
      }

      gl.framebufferRenderbuffer(
        gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,
        gl.RENDERBUFFER,depth
      );

      const complete=
        gl.checkFramebufferStatus(gl.FRAMEBUFFER)===
        gl.FRAMEBUFFER_COMPLETE;

      gl.bindRenderbuffer(gl.RENDERBUFFER,null);

      if(!complete){
        if(color) gl.deleteRenderbuffer(color);
        gl.deleteRenderbuffer(depth);

        if(samples){
          gl.deleteFramebuffer(fb);
          return makeGeometryTarget(0);
        }

        throw new Error("Atlas / צור geometry framebuffer is incomplete.");
      }

      return {fb,depth,color,samples};
    }

    function resize(){
      deleteGeometryTarget();

      for(const t of targets){
        gl.deleteTexture(t.texture);
        gl.deleteFramebuffer(t.fb);
      }

      targets=[];
      width=gl.drawingBufferWidth;
      height=gl.drawingBufferHeight;

      if(!width||!height) return;

      gl.activeTexture(gl.TEXTURE0);

      for(const divisor of [1,3,8,21]){
        targets.push(target(
          Math.max(1,Math.ceil(width/divisor)),
          Math.max(1,Math.ceil(height/divisor))
        ));
      }

      geometryTarget=makeGeometryTarget(preferredSamples);

      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      gl.bindTexture(gl.TEXTURE_2D,null);
    }

    const rotation=new Float32Array(9);

    function setRotation(yaw,pitch,roll){
      const cy=Math.cos(yaw);
      const sy=Math.sin(yaw);
      const cx=Math.cos(pitch);
      const sx=Math.sin(pitch);
      const cz=Math.cos(roll);
      const sz=Math.sin(roll);

      rotation[0]=cz*cy-sz*sx*sy;
      rotation[1]=sz*cy+cz*sx*sy;
      rotation[2]=-cx*sy;

      rotation[3]=-sz*cx;
      rotation[4]=cz*cx;
      rotation[5]=sx;

      rotation[6]=cz*sy+sz*sx*cy;
      rotation[7]=sz*sy-cz*sx*cy;
      rotation[8]=cx*cy;

      gl.uniformMatrix3fv(stone.uRotation,false,rotation);
    }

    let breath=0.47;
    let current=1.16;
    let drift=2.37;
    let thought=0.83;
    let resonance=1.73;
    let illumination=0.42;
    let glimmer=1.28;
    let sway=0.16;
    let mantle=0.39;
    let interior=1.92;
    let heart=4.11;

    let voice=0;
    let mic=0;
    let echo=0;
    let echo2=0;
    let frame=0;

    function advance(value,increment){
      const result=(value+increment)%TAU;
      return result<0?result+TAU:result;
    }

    function renderLayer(index,yaw,pitch,roll){
      setRotation(yaw,pitch,roll);
      gl.uniform1i(stone.uLayer,index);
      gl.bindVertexArray(meshes[index].vao);
      gl.drawArrays(gl.TRIANGLES,0,meshes[index].count);
    }

    return {
      draw(s){
        if(gl.isContextLost()) return;

        if(
          width!==gl.drawingBufferWidth||
          height!==gl.drawingBufferHeight
        ){
          resize();
        }

        if(!width||!height||!geometryTarget) return;

        const dt=Math.min(
          0.05,Math.max(0,Number.isFinite(s.dt)?s.dt:0)
        );

        let idle=clamp(s.idle);
        let listen=clamp(s.listen);
        let think=clamp(s.think);
        let speak=clamp(s.speak);

        const total=idle+listen+think+speak;

        if(total>0.00001){
          idle/=total;
          listen/=total;
          think/=total;
          speak/=total;
        }else{
          idle=1;
        }

        const day=clamp(s.day);
        const targetVoice=Math.pow(clamp(s.voice),0.70);
        const targetMic=Math.pow(clamp(s.mic),0.67);

        voice+=(targetVoice-voice)*(
          1-Math.exp(-dt*(targetVoice>voice?103:13.5))
        );

        mic+=(targetMic-mic)*(
          1-Math.exp(-dt*(targetMic>mic?58:8.6))
        );

        const vocal=Math.max(voice,0.95*targetVoice);
        const heard=Math.max(mic,0.86*targetMic);

        echo+=(vocal-echo)*(1-Math.exp(-dt*21.5));
        echo2+=(echo-echo2)*(1-Math.exp(-dt*13.7));

        const sound=vocal*speak;
        const attention=heard*listen;
        const delayed=echo2*speak;

        breath=advance(
          breath,dt*(0.745+0.18*listen+0.25*think+0.29*speak)
        );

        current=advance(
          current,dt*(0.123+0.119*listen+0.39*think+0.24*speak)
        );

        drift=advance(
          drift,dt*(0.186+0.13*listen+0.44*think+0.29*speak)
        );

        thought=advance(
          thought,dt*(0.75+4.18*think+0.53*speak)
        );

        resonance=advance(
          resonance,dt*(1.03+2.9*speak+3.9*sound)
        );

        illumination=advance(
          illumination,dt*(0.109+0.092*listen+0.23*think+0.18*speak)
        );

        glimmer=advance(
          glimmer,dt*(1.61+0.76*listen+1.14*think+1.63*speak+1.7*sound)
        );

        sway=advance(
          sway,dt*(0.203+0.11*listen+0.22*think)
        );

        mantle=advance(
          mantle,dt*(
            0.038+0.021*listen+0.147*think+
            0.054*speak+0.019*sound+
            0.009*Math.sin(current)
          )
        );

        interior=advance(
          interior,-dt*(
            0.076+0.048*listen+0.39*think+
            0.109*speak+0.085*sound
          )
        );

        heart=advance(
          heart,dt*(
            0.116+0.086*listen+0.58*think+
            0.172*speak+0.154*sound
          )
        );

        const inhale=
          0.74*Math.sin(breath)+
          0.26*Math.sin(current+0.62);

        const radius=0.29*(
          1+0.014*inhale+
          0.026*listen+0.024*attention-
          0.042*think+
          0.014*speak+
          0.108*sound+0.026*delayed
        );

        const pitch=
          0.093*Math.sin(sway)+
          0.056*Math.cos(current+0.43)-
          0.128*listen-
          0.049*attention+
          0.024*think*Math.sin(thought);

        const roll=
          0.806+
          0.083*Math.sin(current)+
          0.045*Math.sin(sway+1.73)+
          0.052*listen-
          0.037*think+
          0.022*delayed*Math.sin(resonance);

        for(let i=0;i<24;i++){
          palette[i]=
            linearPalettes[0][i]*idle+
            linearPalettes[1][i]*listen+
            linearPalettes[2][i]*think+
            linearPalettes[3][i]*speak;
        }

        for(let i=0;i<4;i++)
          bindTexture(i,null);

        gl.bindFramebuffer(gl.FRAMEBUFFER,geometryTarget.fb);
        gl.viewport(0,0,width,height);

        gl.disable(gl.BLEND);
        gl.disable(gl.SCISSOR_TEST);
        gl.disable(gl.DITHER);

        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(true);
        gl.depthFunc(gl.LESS);

        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.BACK);
        gl.frontFace(gl.CCW);

        gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);

        gl.useProgram(stone.p);
        bindTexture(0,mineral);

        gl.uniform4f(
          stone.uProjection,
          2*radius,
          2*radius*width/height,
          1/width,
          1/height
        );

        gl.uniform4f(
          stone.uState,
          idle,listen,think,speak
        );

        gl.uniform4f(
          stone.uSound,
          sound,attention,delayed,day
        );

        gl.uniform4f(
          stone.uPhase,
          current,drift,thought,resonance
        );

        gl.uniform4f(
          stone.uMotion,
          inhale,glimmer,
          Math.sin(sway),Math.cos(illumination)
        );

        gl.uniform4f(
          stone.uLighting,
          -0.62+0.24*Math.sin(illumination),
          0.81+0.13*Math.cos(sway),
          Math.sin(illumination+0.31),
          Math.cos(drift+0.72)
        );

        gl.uniform3fv(stone["uPalette[0]"],palette);

        renderLayer(
          0,
          mantle+0.039*Math.sin(drift),
          pitch,
          roll
        );

        renderLayer(
          1,
          interior+0.042*Math.cos(sway),
          -0.39+0.14*Math.sin(drift)-0.45*pitch,
          -0.29+0.082*Math.cos(current)
        );

        renderLayer(
          2,
          heart,
          0.54+0.23*Math.cos(current),
          0.27+0.16*Math.sin(sway)
        );

        gl.disable(gl.CULL_FACE);
        gl.disable(gl.DEPTH_TEST);

        if(geometryTarget.samples){
          gl.bindFramebuffer(
            gl.READ_FRAMEBUFFER,geometryTarget.fb
          );
          gl.bindFramebuffer(
            gl.DRAW_FRAMEBUFFER,targets[0].fb
          );

          gl.blitFramebuffer(
            0,0,width,height,
            0,0,width,height,
            gl.COLOR_BUFFER_BIT,gl.NEAREST
          );

          gl.bindFramebuffer(
            gl.FRAMEBUFFER,geometryTarget.fb
          );

          gl.invalidateFramebuffer(gl.FRAMEBUFFER,[
            gl.COLOR_ATTACHMENT0,
            gl.DEPTH_ATTACHMENT
          ]);
        }else{
          gl.invalidateFramebuffer(
            gl.FRAMEBUFFER,[gl.DEPTH_ATTACHMENT]
          );
        }

        gl.bindVertexArray(screenVAO);
        gl.useProgram(down.p);

        for(let i=1;i<targets.length;i++){
          const source=targets[i-1];
          const destination=targets[i];

          gl.bindFramebuffer(gl.FRAMEBUFFER,destination.fb);
          gl.viewport(0,0,destination.w,destination.h);

          bindTexture(0,source.texture);

          const spread=i===1?1.04:i===2?1.25:1.43;

          gl.uniform2f(
            down.uStep,
            spread/source.w,
            spread/source.h
          );

          gl.uniform1i(down.uExtract,i===1?1:0);
          gl.drawArrays(gl.TRIANGLES,0,3);
        }

        gl.bindFramebuffer(gl.FRAMEBUFFER,null);
        gl.viewport(0,0,width,height);
        gl.useProgram(composite.p);

        for(let i=0;i<targets.length;i++)
          bindTexture(i,targets[i].texture);

        gl.uniform4f(
          composite.uSteps,
          0.84/targets[2].w,
          0.84/targets[2].h,
          0.69/targets[3].w,
          0.69/targets[3].h
        );

        gl.uniform2f(
          composite.uAspect,
          1,height/width
        );

        gl.uniform4f(
          composite.uOutput,
          day,
          0.91+0.11*listen+0.14*think+
          0.21*sound+0.12*attention,
          (frame&7)*0.375,
          ((frame*3)&7)*0.3125
        );

        frame=(frame+1)&1023;

        gl.drawArrays(gl.TRIANGLES,0,3);
      }
    };
  }
});
