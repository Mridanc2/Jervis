(window.CORES=window.CORES||[]).push({
  id:"pearl",
  name:"אופל שחור",

  make(canvas){
    const gl=canvas.getContext("webgl2",{
      alpha:true,
      premultipliedAlpha:true,
      antialias:false
    });

    if(!gl) throw new Error("Atlas Black Opal requires WebGL2.");

    const vertex=`#version 300 es
    precision highp float;
    precision highp int;

    out vec2 vUV;

    void main(){
      vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
      vUV=p;
      gl_Position=vec4(p*2.0-1.0,0.0,1.0);
    }`;

    function compile(type,source){
      const sh=gl.createShader(type);
      gl.shaderSource(sh,source);
      gl.compileShader(sh);

      if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS)){
        const log=gl.getShaderInfoLog(sh);
        gl.deleteShader(sh);
        throw new Error("Atlas Black Opal shader compilation failed:\n"+log);
      }

      return sh;
    }

    function program(source,names){
      const vs=compile(gl.VERTEX_SHADER,vertex);
      const fs=compile(gl.FRAGMENT_SHADER,source);
      const id=gl.createProgram();

      gl.attachShader(id,vs);
      gl.attachShader(id,fs);
      gl.linkProgram(id);

      gl.deleteShader(vs);
      gl.deleteShader(fs);

      if(!gl.getProgramParameter(id,gl.LINK_STATUS)){
        const log=gl.getProgramInfoLog(id);
        gl.deleteProgram(id);
        throw new Error("Atlas Black Opal shader link failed:\n"+log);
      }

      const u={};

      for(const name of names){
        u[name]=gl.getUniformLocation(id,name);
      }

      return {id,u};
    }

    const vao=gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.DITHER);
    gl.disable(gl.SCISSOR_TEST);

    function texture(w,h,mips=false){
      const t=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D,t);

      gl.texStorage2D(
        gl.TEXTURE_2D,
        mips?1+Math.floor(Math.log2(Math.max(w,h))):1,
        gl.RGBA8,w,h
      );

      gl.texParameteri(
        gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,
        mips?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR
      );
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(
        gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,
        mips?gl.REPEAT:gl.CLAMP_TO_EDGE
      );
      gl.texParameteri(
        gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,
        mips?gl.REPEAT:gl.CLAMP_TO_EDGE
      );

      return t;
    }

    function target(w,h){
      const tex=texture(w,h);
      const fb=gl.createFramebuffer();

      gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,tex,0
      );

      if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE){
        throw new Error("Atlas Black Opal could not create a render target.");
      }

      return {tex,fb,w,h};
    }

    function dispose(t){
      if(!t) return;
      gl.deleteFramebuffer(t.fb);
      gl.deleteTexture(t.tex);
    }

    function bind(unit,tex){
      gl.activeTexture(gl.TEXTURE0+unit);
      gl.bindTexture(gl.TEXTURE_2D,tex);
    }

    function pass(p,t){
      gl.bindFramebuffer(gl.FRAMEBUFFER,t?t.fb:null);
      gl.viewport(0,0,t?t.w:width,t?t.h:height);
      gl.useProgram(p.id);
    }

    function triangle(){
      gl.drawArrays(gl.TRIANGLES,0,3);
    }

    // Bake a seamless mineral section. The two maps retain independent
    // orientations for the large plates, splinters and microscopic flecks.
    const bakeProgram=program(`#version 300 es
    precision highp float;
    precision highp int;

    in vec2 vUV;

    layout(location=0) out vec4 rock;
    layout(location=1) out vec4 foil;

    float sat(float x){return clamp(x,0.0,1.0);}
    float bell(float x){return exp2(-x*x);}

    vec3 hash3(vec2 p){
      uvec3 v=uvec3(uvec2(p),uint(1973));
      v=v*1664525u+1013904223u;
      v.x+=v.y*v.z;
      v.y+=v.z*v.x;
      v.z+=v.x*v.y;
      v^=v>>16u;
      v.x+=v.y*v.z;
      v.y+=v.z*v.x;
      v.z+=v.x*v.y;
      return vec3(v>>8u)*(1.0/16777216.0);
    }

    vec2 noise2(vec2 uv,float n){
      vec2 p=uv*n;
      vec2 b=floor(p);
      vec2 f=fract(p);

      f=f*f*f*(f*(f*6.0-15.0)+10.0);

      vec2 a=hash3(mod(b,n)).xy;
      vec2 c=hash3(mod(b+vec2(1,0),n)).xy;
      vec2 d=hash3(mod(b+vec2(0,1),n)).xy;
      vec2 e=hash3(mod(b+vec2(1,1),n)).xy;

      return mix(mix(a,c,f.x),mix(d,e,f.x),f.y)-.5;
    }

    struct Cell{
      vec3 seed;
      vec2 delta;
      float gap;
    };

    Cell cells(vec2 uv,vec2 count,vec2 salt){
      vec2 p=uv*count;
      vec2 b=floor(p);
      vec2 f=fract(p);

      float d0=10.0;
      float d1=10.0;
      vec2 winner=vec2(0);
      vec2 local=vec2(0);

      for(int j=-1;j<=1;j++){
        for(int i=-1;i<=1;i++){
          vec2 g=vec2(float(i),float(j));
          vec2 id=mod(b+g,count);
          vec3 h=hash3(id+salt);
          vec2 delta=g+.075+.85*h.xy-f;
          float d=dot(delta,delta);

          if(d<d0){
            d1=d0;
            d0=d;
            winner=id;
            local=delta;
          }else{
            d1=min(d1,d);
          }
        }
      }

      Cell c;
      c.seed=hash3(winner+salt+vec2(351,727));
      c.delta=local;
      c.gap=sqrt(d1)-sqrt(d0);
      return c;
    }

    void main(){
      vec2 uv=vUV;

      vec2 a=noise2(uv,8.0);
      vec2 b=noise2(uv+.039*a.yx,16.0);
      vec2 c=noise2(uv+.021*a-.009*b,32.0);
      vec2 d=noise2(uv+.008*b,64.0);
      vec2 e=noise2(uv+.004*c,128.0);
      vec2 f=noise2(uv,256.0);

      vec2 field=.5+.84*a+.45*b+.25*c+.126*d+.056*e;
      field=clamp(field,0.0,1.0);

      vec2 warped=uv+
                  .030*a.yx+
                  .012*b+
                  .0046*c.yx+
                  .0019*d+
                  .00076*e;

      vec2 plateUV=vec2(
        warped.x+warped.y,
        warped.y
      );

      Cell plate=cells(plateUV,vec2(23,39),vec2(73,19));

      vec2 chipUV=vec2(
        warped.x,
        warped.y-warped.x
      );

      chipUV+=.0021*e.yx+.0007*f;

      Cell chip=cells(chipUV,vec2(83,117),vec2(481,213));

      vec2 gritUV=vec2(
        uv.x+uv.y,
        uv.y
      )+.008*c+.0029*d+.0012*e;

      Cell grit=cells(gritUV,vec2(211,307),vec2(881,439));

      vec2 axis=normalize(plate.seed.xy*2.0-1.0+vec2(.001));
      float cleavage=dot(plate.delta,axis);

      float stepA=smoothstep(
        -.023,.023,
        cleavage+.12*(plate.seed.z-.5)+.048*d.x
      );

      float stepB=smoothstep(
        -.021,.021,
        cleavage-.23+.075*c.y
      );

      float terrace=.48+.37*stepA+.15*stepB;

      float cut=smoothstep(
        -.22,.08,
        cleavage+.29*(chip.seed.y-.5)+.19*c.x+.18
      );

      float mainGap=smoothstep(.006,.115,plate.gap);
      float chipGap=smoothstep(.018,.195,chip.gap);
      float gritGap=smoothstep(.012,.22,grit.gap);

      float plateShade=(.24+.76*plate.seed.z)*
                       (.42+.58*terrace)*
                       (.32+.68*cut);

      plateShade*=.12+.88*mainGap;
      plateShade*=.72+.28*chipGap;

      float orientation=plate.seed.x+
                        .064*(stepA-.5)+
                        .037*(stepB-.5)+
                        .038*cleavage;

      vec2 chipAxis=normalize(chip.seed.yz*2.0-1.0+vec2(.003));
      float slant=dot(chip.delta,chipAxis);
      float chipCut=smoothstep(-.035,.035,slant+.1*e.y);

      float shard=(.18+.82*chip.seed.z)*
                  (.42+.58*chipCut)*
                  (.14+.86*chipGap);

      float foliation=dot(plate.delta,vec2(.83,-.56))*
                      (15.0+12.0*plate.seed.y)+
                      1.3*e.x+.53*f.y;

      float stria=bell((fract(foliation)-.5)*7.1);

      shard*=.76+.24*stria;
      shard+=.16*stria*mainGap*chipGap;

      float mineral=mix(plate.seed.y,chip.seed.y,.43);
      mineral+=.055*slant+.053*(stepA-.5);

      float grainShape=dot(
        grit.delta,
        normalize(grit.seed.xy*2.0-1.0+vec2(.001))
      );

      float pin=smoothstep(.62,.99,grit.seed.z);
      pin*=gritGap*(.21+.79*bell(grainShape*4.7));
      pin*=.46+.54*chipGap;

      float foilEdge=bell((chip.gap-.125)*13.5)*
                     smoothstep(.58,.97,chip.seed.z);

      pin+=.45*foilEdge*(.28+.72*grit.seed.x);
      pin+=.18*stria*smoothstep(.64,.94,grit.seed.y);

      rock=vec4(
        field,
        sat(orientation),
        sat(plateShade)
      );

      foil=vec4(
        sat(chip.seed.x+.075*(chipCut-.5)+.024*slant),
        sat(mineral),
        sat(shard),
        sat(pin)
      );
    }`,[]);

    gl.activeTexture(gl.TEXTURE0);

    const stoneMap=texture(1024,1024,true);
    const flakeMap=texture(1024,1024,true);
    const bakeFB=gl.createFramebuffer();

    gl.bindFramebuffer(gl.FRAMEBUFFER,bakeFB);

    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,stoneMap,0
    );

    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT1,
      gl.TEXTURE_2D,flakeMap,0
    );

    gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1]);

    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE){
      throw new Error("Atlas Black Opal could not bake its mineral maps.");
    }

    gl.viewport(0,0,1024,1024);
    gl.useProgram(bakeProgram.id);
    triangle();

    gl.bindFramebuffer(gl.FRAMEBUFFER,null);

    bind(0,stoneMap);
    gl.generateMipmap(gl.TEXTURE_2D);

    bind(0,flakeMap);
    gl.generateMipmap(gl.TEXTURE_2D);

    gl.deleteFramebuffer(bakeFB);
    gl.deleteProgram(bakeProgram.id);

    const stone=program(`#version 300 es
    precision highp float;
    precision highp int;
    precision highp sampler2D;

    in vec2 vUV;
    out vec4 frag;

    uniform sampler2D uRock;
    uniform sampler2D uFoil;

    uniform vec2 uSize;
    uniform vec4 uState;
    uniform vec4 uTime;
    uniform vec4 uPose;
    uniform vec4 uShape;
    uniform vec4 uAudio;
    uniform vec4 uHistory;
    uniform vec4 uTilt;
    uniform vec4 uDrift;
    uniform vec4 uGlint;
    uniform vec3 uColor[7];
    uniform vec3 uInk;

    float sat(float x){return clamp(x,0.0,1.0);}
    float sq(float x){return x*x;}
    float bell(float x){return exp2(-x*x);}

    vec2 cmul(vec2 a,vec2 b){
      return vec2(a.x*b.x-a.y*b.y,a.x*b.y+a.y*b.x);
    }

    vec3 dye(float x){
      float t=clamp(x*6.0,0.0,6.0);
      vec3 c=mix(uColor[0],uColor[1],sat(t));
      c=mix(c,uColor[2],sat(t-1.0));
      c=mix(c,uColor[3],sat(t-2.0));
      c=mix(c,uColor[4],sat(t-3.0));
      c=mix(c,uColor[5],sat(t-4.0));
      return mix(c,uColor[6],sat(t-5.0));
    }

    float soundAt(float x){
      float t=sat(x)*3.0;
      float a=mix(uHistory.x,uHistory.y,sat(t));
      a=mix(a,uHistory.z,sat(t-1.0));
      return mix(a,uHistory.w,sat(t-2.0));
    }

    // Each crystal has a narrow acceptance angle. As the stone turns,
    // neighbouring plates catch and lose the illumination independently.
    vec4 stratum(
      vec4 rockData,
      vec4 foilData,
      vec2 incidence,
      float orientation,
      float spectralBias,
      float illumination,
      float agitation,
      float depth
    ){
      vec2 field=rockData.rg*2.0-1.0;

      float plate=rockData.b-.5;
      float chip=foilData.r-.5;
      float mineral=foilData.g-.5;

      float angle=.67*plate+.35*field.x+
                  .126*field.y+incidence.x+
                  orientation;

      float chipAngle=.92*chip+.42*angle+
                      .12*mineral+incidence.y;

      float broad=bell(angle*(7.3-1.55*agitation));
      float narrow=bell(chipAngle*(13.4-2.7*agitation));

      float slope=.51+.515*field.y-.17*field.x+
                  .26*mineral+.12*plate+
                  illumination;

      float gate=smoothstep(.165,.81,slope);
      gate=.009+.991*gate*gate;

      float facet=rockData.a;
      float shard=foilData.b;

      float sheet=broad*facet*(.31+1.04*shard);
      float splinter=narrow*shard*(.28+1.08*facet);

      float diffraction=.55*chipAngle-.41*angle+
                        .43*field.y+.36*plate+
                        .54*mineral+incidence.y;

      float pinpoint=foilData.a*
                     (.085+.915*bell(diffraction*5.8));

      float grazing=bell((angle+.155*chip)*16.0);

      float hot=pinpoint*(.36+1.16*broad+.72*narrow);
      hot+=.34*grazing*foilData.a*facet;
      hot+=.085*foilData.a*narrow;

      float hue=spectralBias+
                .255*field.x-.123*field.y+
                .43*mineral+.16*plate+
                .115*incidence.y;

      float shift=.095*chip+.06*angle+
                  .047*field.y+.037*agitation;

      vec3 plateColor=dye(hue);
      vec3 chipColor=dye(hue+shift+.046);

      float fire=gate*(1.0+.45*agitation);
      float microGate=.105+.895*sqrt(gate);

      vec3 emission=plateColor*(1.84*sheet*fire);
      emission+=chipColor*(2.86*splinter*fire);

      vec3 sparkColor=dye(hue+.105+.115*mineral-.065*chip);

      emission+=sparkColor*hot*microGate*
                (5.8+2.1*agitation);

      emission+=plateColor*gate*
                (.009+.024*facet)*(.24+.76*broad);

      float cut=smoothstep(.12,.68,facet+.15*field.x);
      float density=.09+.47*cut+.13*shard;

      float occlusion=sat(
        density+
        .48*gate*sheet+
        .44*gate*splinter+
        .22*pinpoint
      );

      float transmission=1.0-occlusion*(.90-.08*depth);

      return vec4(emission,transmission);
    }

    void main(){
      vec2 xy=(vUV-.5)*vec2(1.0,uSize.y/uSize.x);

      float listen=uState.y;
      float think=uState.z;
      float speak=uState.w;

      float tide=uTime.x;
      float turn=uTime.y;
      float wave=uTime.z;
      float gather=uTime.w;

      float radius=uPose.x;
      float breath=uPose.y;
      float energy=uPose.z;
      float day=uPose.w;

      float voice=uAudio.x;
      float mic=uAudio.y;
      float echo=uAudio.z;
      float ringing=uAudio.w;

      vec2 base=xy/radius;
      float base2=dot(base,base);

      if(base2>1.26){
        frag=vec4(0);
        return;
      }

      vec2 az=base*inversesqrt(max(.055,base2));
      vec2 m2=cmul(az,az);
      vec2 m3=cmul(m2,az);
      vec2 m5=cmul(m2,m3);

      float displacement=dot(m2,uShape.xy)+dot(m3,uShape.zw);
      displacement+=.0105*energy*dot(m5,uGlint.zw);

      float localRadius=radius*(1.0+displacement);
      vec2 p=xy/localRadius;
      float r2=dot(p,p);
      float r=sqrt(r2);
      float px=1.0/(uSize.x*localRadius);

      if(r>1.0+1.3*px){
        frag=vec4(0);
        return;
      }

      float z=sqrt(max(0.0,1.0-r2));
      vec3 n=normalize(vec3(p,z)+vec3(0,0,.00001));

      vec2 key=vec2(-.552,.834);
      vec2 tangent=vec2(.834,.552);

      float keySide=dot(az,key);
      float glancing=1.0-z;

      // A travelling pressure disturbance reaches each depth at
      // a different time. The acoustic history follows the surface.
      float delayR=sat(.84*r+.12*p.y-.055*p.x);
      float syllable=soundAt(delayR);

      float inward=10.7*r2+gather+
                   1.36*p.x-.73*p.y;

      float thought=think*sin(inward);
      float concentration=think*bell(r*1.64);

      float planeA=dot(n,vec3(.68,.41,.608));
      float planeB=dot(n,vec3(-.38,.835,.398));

      float phaseA=16.1*planeA-wave;
      float phaseB=22.7*planeB-wave*1.31;

      float waveA=sin(phaseA);
      float waveB=sin(phaseB);

      float pressure=(.68*waveA+.32*waveB)*
                     (.22*energy+.78*syllable);

      float opening=listen*(.105+.105*mic);
      float opticalPull=.047*thought-.047*concentration;

      vec2 slope=(
        .65*vec2(.68,.41)*cos(phaseA)+
        .39*vec2(-.38,.835)*cos(phaseB)
      )*(.052*energy+.038*syllable);

      slope+=think*.019*cos(inward)*p;
      slope+=.009*ringing*vec2(-p.y,p.x);

      vec3 wet=normalize(n+vec3(slope*z,0));

      // Three intersections behind the polished cabochon.
      vec3 ray=refract(vec3(0,0,-1),wet,.682);
      float k=max(.001,-dot(ray,n));

      float d0=k-sqrt(max(.0001,k*k-.127));
      float d1=k-sqrt(max(.0001,k*k-.403));

      vec3 front=(n+ray*d0)*1.070;
      vec3 middle=(n+ray*d1)*1.294;
      vec3 rear=n+ray*(1.23*k);

      vec2 tilt=uTilt.xy;

      vec2 a=front.xy+tilt*(front.z-.29);
      vec2 b=middle.xy+tilt*(middle.z-.09)*1.22;
      vec2 c=rear.xy*1.83+tilt*(rear.z-.17)*1.53;

      mat2 spin=mat2(uTilt.z,uTilt.w,-uTilt.w,uTilt.z);

      a=spin*a;
      b=spin*b;
      c=spin*c;

      float lens=1.0-opening*(.38+.62*z);

      a*=lens+.021*thought+.017*pressure;
      b*=lens+.044*thought+.037*pressure;
      c*=lens+opticalPull+.063*pressure;

      vec2 uv0=vec2(.268,.245)*a+uDrift.xy;

      vec2 uv1=mat2(.814,-.581,.581,.814)*b;
      uv1=uv1*vec2(.327,.303)+uDrift.zw;

      vec2 uv2=mat2(.458,.889,-.889,.458)*c;
      uv2=uv2*vec2(.372,.398)+vec2(.137,.816)-
          .63*uDrift.xy;

      float lod=max(0.0,log2(260.0*px));
      float edgeLod=1.0-smoothstep(.038,.28,z);

      vec4 rock0=textureLod(uRock,uv0,lod+.47*edgeLod);
      vec4 foil0=textureLod(uFoil,uv0,lod+.47*edgeLod);

      vec2 relief=rock0.rg-.5;

      uv1+=.018*relief+.0036*slope;
      uv2+=.035*relief.yx+.011*slope;

      vec4 rock1=textureLod(uRock,uv1,lod+.42+.62*edgeLod);
      vec4 foil1=textureLod(uFoil,uv1,lod+.42+.62*edgeLod);

      uv2+=.023*(rock1.rg-.5);

      vec4 rock2=textureLod(uRock,uv2,lod+1.12);
      vec4 foil2=textureLod(uFoil,uv2,lod+1.12);

      // Broad internal illumination is broken up by the crystal beds.
      float flow=1.23*relief.x+.66*(rock1.g-.5);
      float acoustic=wave-9.6*r+2.24*flow+
                     1.09*p.y-.72*p.x;

      float travelling=.5+.5*cos(acoustic);
      travelling*=travelling;

      float pulse=syllable*(.26+.92*travelling);
      float response=.34*voice+.79*pulse;

      float gatherLight=.5+.5*cos(inward+2.2*flow);
      gatherLight*=gatherLight;

      float fireDoor=listen*(
        .1+.9*bell(
          length(p*vec2(.87,1.07)+.17*relief)*
          (1.65-.54*mic)
        )
      );

      float inside=bell(
        length(p-vec2(.045,-.064)+.12*relief)*1.42
      );

      float tilt0=uGlint.x+.043*breath;
      float tilt1=uGlint.y;

      vec2 view0=vec2(
        .131*a.x-.087*a.y,
        -.107*a.x-.139*a.y
      );

      vec2 view1=vec2(
        -.103*b.x-.137*b.y,
        .143*b.x-.061*b.y
      );

      vec2 view2=vec2(
        .081*c.x+.097*c.y,
        -.093*c.x+.139*c.y
      );

      float hush=.11*think;

      float light0=-.045-hush+
                   .077*dot(p,key)+
                   .177*response+
                   .117*fireDoor+
                   think*(.215*gatherLight-.032)+
                   .035*breath;

      float light1=.014+
                   .164*inside+
                   .198*response+
                   .247*fireDoor+
                   think*(.23*gatherLight-.095)+
                   .064*flow;

      float light2=.019+.105*inside+
                   .26*fireDoor+
                   .15*pulse+
                   .12*concentration;

      float flicker=.17*pressure+.075*echo;
      float thoughtTilt=.076*think*sin(inward+flow);

      float hue0=.548+.087*uGlint.x+.058*p.y+
                 .037*breath+.084*response;

      float hue1=.355-.096*uGlint.y-.055*p.x+
                 .115*listen+.051*speak;

      float hue2=.218+.115*rock1.r+
                 .099*listen+.102*speak;

      hue0+=speak*(.108*sin(3.1*a.x+turn)+.065*travelling);
      hue1+=speak*.157*sin(2.9*b.y-turn*.83);

      vec4 backFire=stratum(
        rock2,foil2,view2,
        -.76*tilt0+.48*tilt1-.072*pressure-.032*thought,
        hue2,light2,.37*energy,.98
      );

      vec4 middleFire=stratum(
        rock1,foil1,view1,
        tilt1-.43*tilt0-.091*pressure+thoughtTilt,
        hue1,light1,.58*energy+.42*pulse,.55
      );

      vec4 frontFire=stratum(
        rock0,foil0,view0,
        tilt0+.41*tilt1+flicker-.53*thoughtTilt,
        hue0,light0,.61*energy+.39*pulse,.0
      );

      // The opaque portions of each deposit cast shadows into the next.
      float buriedShadow=smoothstep(
        .08,.82,
        .64*rock0.a+.41*rock1.b+.23*relief.x
      );

      float deepTransmission=.11+.89*smoothstep(.03,.88,z);
      float middleTransmission=.19+.81*smoothstep(.02,.68,z);

      vec3 matrixColor=uInk*(
        .0042+.0068*inside+
        .0038*(.5+.5*rock2.g)+
        .0025*breath
      );

      vec3 light=matrixColor;

      vec3 deepLight=backFire.rgb*
                     (.34+.27*inside)*
                     deepTransmission*
                     (1.0-.63*buriedShadow);

      // A submerged caustic moves across the rear mineral bed.
      float causticField=rock2.r-.52+
                         .25*(rock1.g-.5)+
                         .105*uGlint.y+
                         .061*pressure;

      float caustic=bell(causticField*13.0)*
                     smoothstep(.36,.8,rock2.g)*
                     (.14+.86*foil2.b);

      deepLight+=dye(hue2+.235)*
                 caustic*(.17+.23*inside+.44*fireDoor)*
                 deepTransmission;

      deepLight+=dye(.72+.15*relief.y)*
                 fireDoor*(.08+.23*mic)*
                 (.21+.79*rock2.a)*inside;

      deepLight+=dye(.45+.16*rock2.g)*
                 concentration*(.045+.13*gatherLight)*
                 (.28+.72*rock2.a);

      light+=deepLight*middleFire.a*frontFire.a;

      light+=middleFire.rgb*
             (.83+.28*fireDoor+.17*response)*
             middleTransmission*frontFire.a;

      float frontTransmission=.22+.78*smoothstep(.025,.48,z);

      light+=frontFire.rgb*
             (1.01+.13*fireDoor+.22*response)*
             frontTransmission;

      // Very fine near-surface fire. Its parallax separates the polish
      // from the larger areas of colour beneath it.
      vec2 dustUV=uv0*2.176+
                  .031*relief.yx+
                  .022*tilt+
                  vec2(.331,.075);

      vec4 dust=textureLod(uFoil,dustUV,lod+.54);

      float dustAngle=dust.r-.5+
                      .19*relief.y+
                      .137*a.y+
                      .77*tilt1+.084*pressure;

      float dustFlash=bell(dustAngle*11.8)*dust.a;
      float dustGate=smoothstep(
        .21,.82,
        .52*rock0.g+.38*rock1.r+.31*dust.g
      );

      light+=dye(.54+.52*(dust.g-.5)+.13*relief.x)*
             dustFlash*dustGate*
             (2.27+1.69*response)*frontTransmission;

      // The upper skin absorbs light at oblique incidence.
      float extinction=.19+.81*smoothstep(.008,.33,z);
      light*=extinction;

      // Precise reflections on the curved polishing surface.
      vec2 microSlope=.0054*relief+
                      .0025*(rock1.rg-.5);

      vec3 polished=normalize(wet+vec3(microSlope*z,0));
      vec3 reflected=reflect(vec3(0,0,-1),polished);

      float along=dot(reflected.xy,tangent);
      float toward=dot(reflected.xy,key);

      float arc=reflected.z-.102+
                .132*along*along+.051*along+
                .025*uGlint.y;

      float aa=max(.004,px*1.63);
      float litSide=smoothstep(.48,.86,toward);

      float mainSpec=bell(arc/(.012+aa))*
                     bell((along+.087)*9.3)*litSide;

      float tip=bell((arc+.012)/(.008+aa))*
                bell((along-.078)*25.0)*litSide;

      float chipSpec=bell((arc-.047)/(.007+aa))*
                     bell((along+.178)*31.0)*litSide;

      float polish=bell(arc*7.3)*
                   bell((along+.072)*4.1)*litSide;

      float shoulder=bell((reflected.z+.226)*3.2)*
                     bell((along+.14)*2.09)*litSide;

      vec3 reflectionColor=dye(.724+.083*uGlint.x);
      reflectionColor=mix(
        reflectionColor,
        vec3(.42,.81,1.0),
        .19*(1.0-listen)
      );

      light+=reflectionColor*(
        2.85*mainSpec+
        3.15*tip+
        1.45*chipSpec+
        .052*polish+
        .009*shoulder
      );

      float lowerSide=smoothstep(.45,.88,-toward);

      float lowerArc=reflected.z+.48-
                     .115*along+.094*along*along;

      float lowerSpec=bell(lowerArc/(.014+aa))*
                      bell((along-.27)*12.7)*lowerSide;

      light+=dye(.23+.12*rock0.r)*lowerSpec*.73;

      // A thin iridescent edge is lit only where the environment
      // meets the changing surface normal.
      float fresnel=sq(sq(1.0-z))*(1.0-z);

      float edgeKey=bell((keySide-.91)*5.2);
      float edgeBack=bell((keySide+.75)*6.3);

      float edgeSector=.078+
                       .61*edgeKey+
                       .32*edgeBack+
                       .16*sq(.5+.5*az.x);

      float rimHue=.48+.183*keySide+
                   .107*az.x+.104*relief.y+
                   .075*uGlint.y;

      float fineRim=bell((1.0-r)/max(.0037,px*.88));
      float rimDepth=.142+.027*relief.x+.012*pressure;

      float secondRim=bell(
        (z-rimDepth)/(.027+px*1.75)
      );

      float shellLight=bell((z-.267-.043*relief.y)*12.3)*
                       smoothstep(.19,.74,rock0.g);

      light+=dye(rimHue)*
             edgeSector*(
               .47*fresnel+
               .46*fineRim+
               .23*secondRim
             );

      light+=dye(rimHue+.148)*
             shellLight*edgeSector*
             (.026+.143*foil0.a);

      light+=uInk*(.00085+.0017*glancing);

      light*=1.0+.052*breath+.077*day;

      // Hue-preserving HDR encoding into an ordinary RGBA8 target.
      light=max(light,vec3(0.0));

      float peak=max(light.r,max(light.g,light.b));
      vec3 encoded=sqrt(light/(1.0+peak));

      float cover=1.0-smoothstep(
        1.0-.73*px,
        1.0+.73*px,
        r
      );

      frag=vec4(encoded,cover);
    }`,[
      "uRock","uFoil","uSize","uState","uTime","uPose",
      "uShape","uAudio","uHistory","uTilt","uDrift",
      "uGlint","uColor[0]","uInk"
    ]);

    // Extract only the bright mineral flashes, keeping their hue.
    const extract=program(`#version 300 es
    precision highp float;
    precision highp sampler2D;

    in vec2 vUV;
    out vec4 frag;

    uniform sampler2D uScene;
    uniform vec2 uStep;

    vec3 source(vec2 uv){
      vec4 a=texture(uScene,uv);
      float m=max(a.r,max(a.g,a.b));

      float w=smoothstep(.235,.735,m);
      w*=.31+.69*m;

      return a.rgb*w*a.a;
    }

    void main(){
      vec2 d=uStep;

      vec3 c=source(vUV+vec2(-d.x,-d.y));
      c+=source(vUV+vec2( d.x,-d.y));
      c+=source(vUV+vec2(-d.x, d.y));
      c+=source(vUV+vec2( d.x, d.y));

      frag=vec4(.25*c,1.0);
    }`,["uScene","uStep"]);

    const diffuse=program(`#version 300 es
    precision highp float;
    precision highp sampler2D;

    in vec2 vUV;
    out vec4 frag;

    uniform sampler2D uInput;
    uniform vec2 uStep;

    void main(){
      vec2 d=uStep;

      vec3 c=texture(uInput,vUV).rgb*4.0;

      c+=texture(uInput,vUV+vec2(-d.x,-d.y)).rgb;
      c+=texture(uInput,vUV+vec2( d.x,-d.y)).rgb;
      c+=texture(uInput,vUV+vec2(-d.x, d.y)).rgb;
      c+=texture(uInput,vUV+vec2( d.x, d.y)).rgb;

      frag=vec4(c*.125,1.0);
    }`,["uInput","uStep"]);

    const bloom=program(`#version 300 es
    precision highp float;
    precision highp sampler2D;

    in vec2 vUV;
    out vec4 frag;

    uniform sampler2D uFine;
    uniform sampler2D uWide;
    uniform sampler2D uFar;
    uniform vec2 uFineStep;
    uniform vec2 uWideStep;
    uniform vec2 uFarStep;

    vec3 four(sampler2D tex,vec2 d){
      vec3 c=texture(tex,vUV+vec2(-d.x,-d.y)).rgb;
      c+=texture(tex,vUV+vec2( d.x,-d.y)).rgb;
      c+=texture(tex,vUV+vec2(-d.x, d.y)).rgb;
      c+=texture(tex,vUV+vec2( d.x, d.y)).rgb;
      return c*.25;
    }

    void main(){
      vec3 a=four(uFine,uFineStep);
      vec3 b=four(uWide,uWideStep);
      vec3 c=four(uFar,uFarStep);

      frag=vec4(.54*a+.31*b+.15*c,1.0);
    }`,[
      "uFine","uWide","uFar",
      "uFineStep","uWideStep","uFarStep"
    ]);

    const finish=program(`#version 300 es
    precision highp float;
    precision highp sampler2D;

    in vec2 vUV;
    out vec4 frag;

    uniform sampler2D uScene;
    uniform sampler2D uBloom;
    uniform vec2 uSize;
    uniform float uDay;

    float grain(vec2 p){
      return fract(
        52.9829189*fract(dot(p,vec2(.06711056,.00583715)))
      )-.5;
    }

    vec3 srgb(vec3 c){
      c=max(c,vec3(0));
      vec3 lo=c*12.92;
      vec3 hi=1.055*pow(c,vec3(.41666667))-.055;
      return mix(lo,hi,step(vec3(.0031308),c));
    }

    void main(){
      vec2 p=(vUV-.5)*vec2(1.0,uSize.y/uSize.x);
      float r2=dot(p,p);

      if(r2>=.478*.478){
        frag=vec4(0);
        return;
      }

      vec4 scene=texture(uScene,vUV);
      vec3 glow=texture(uBloom,vUV).rgb;

      float cover=scene.a;
      float peak=max(scene.r,max(scene.g,scene.b));
      float peak2=peak*peak;

      vec3 radiance=scene.rgb*scene.rgb/
                    max(.008,1.0-peak2);

      float m=max(radiance.r,max(radiance.g,radiance.b));

      // A soft photographic shoulder preserves spectral highlights.
      float value=1.0-exp2(-1.71*m);
      vec3 mapped=radiance*(value/max(m,.000001));

      float bright=smoothstep(1.02,4.7,m);
      mapped=mix(
        mapped,
        mapped+.057*value*(1.0-mapped),
        bright
      );

      vec3 rgb=srgb(mapped);

      float falloff=1.0-smoothstep(.376,.476,sqrt(r2));

      vec3 haze=glow*(.91-.33*uDay)*falloff;
      haze*=.76+.54*sqrt(max(glow.r,max(glow.g,glow.b)));

      rgb+=haze*(1.0-rgb)*.83;

      float opacity=mix(.959,.994,uDay);
      vec4 body=vec4(rgb*opacity,opacity);

      vec3 outside=haze*1.25;
      float haloAlpha=max(outside.r,max(outside.g,outside.b));

      haloAlpha*=1.0+.37*uDay;
      haloAlpha=min(1.0,haloAlpha);

      vec4 result=mix(
        vec4(outside,haloAlpha),
        body,
        cover
      );

      float dither=grain(gl_FragCoord.xy)/255.0;
      result.rgb+=dither*min(1.0,result.a*160.0);

      result.rgb=clamp(result.rgb,vec3(0),vec3(result.a));

      frag=result;
    }`,["uScene","uBloom","uSize","uDay"]);

    // Spectral reflectance samples in linear light.
    const palettes=[
      [
        .930,.009,.294,
        .351,.015,.978,
        .044,.071,.976,
        .006,.318,.984,
        .004,.837,.981,
        .006,.981,.469,
        .324,.974,.109
      ],
      [
        .674,.013,.041,
        .932,.049,.008,
        .991,.141,.006,
        .991,.302,.009,
        .998,.539,.022,
        .993,.759,.082,
        .985,.879,.297
      ],
      [
        .045,.035,.949,
        .145,.016,.986,
        .317,.012,.976,
        .613,.014,.993,
        .904,.012,.651,
        .978,.021,.335,
        .977,.083,.187
      ],
      [
        .411,.012,.971,
        .032,.086,.994,
        .002,.681,.983,
        .009,.975,.439,
        .986,.608,.014,
        .991,.108,.017,
        .968,.009,.373
      ]
    ];

    const inkPalettes=[
      [.086,.176,.586],
      [.473,.157,.039],
      [.226,.061,.539],
      [.119,.117,.527]
    ];

    const colors=new Float32Array(21);
    const ink=new Float32Array(3);

    let width=0;
    let height=0;

    let scene=null;
    let fine=null;
    let wide=null;
    let far=null;
    let combined=null;

    function resize(w,h){
      dispose(scene);
      dispose(fine);
      dispose(wide);
      dispose(far);
      dispose(combined);

      width=w;
      height=h;

      const scale=w<400?2:4;

      scene=target(w,h);

      fine=target(
        Math.max(1,Math.ceil(w/scale)),
        Math.max(1,Math.ceil(h/scale))
      );

      wide=target(
        Math.max(1,Math.ceil(fine.w/2)),
        Math.max(1,Math.ceil(fine.h/2))
      );

      far=target(
        Math.max(1,Math.ceil(fine.w/5)),
        Math.max(1,Math.ceil(fine.h/5))
      );

      combined=target(fine.w,fine.h);

      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    }

    gl.useProgram(stone.id);
    gl.uniform1i(stone.u.uRock,0);
    gl.uniform1i(stone.u.uFoil,1);

    gl.useProgram(extract.id);
    gl.uniform1i(extract.u.uScene,0);

    gl.useProgram(diffuse.id);
    gl.uniform1i(diffuse.u.uInput,0);

    gl.useProgram(bloom.id);
    gl.uniform1i(bloom.u.uFine,0);
    gl.uniform1i(bloom.u.uWide,1);
    gl.uniform1i(bloom.u.uFar,2);

    gl.useProgram(finish.id);
    gl.uniform1i(finish.u.uScene,0);
    gl.uniform1i(finish.u.uBloom,1);

    let tide=.731;
    let turn=1.839;
    let wave=.413;
    let gather=2.146;
    let breathing=.13;
    let precession=2.917;
    let shimmer=.614;
    let inclination=4.119;

    let voiceTail=0;
    let micTail=0;

    let resonance=0;
    let velocity=0;
    let previousDrive=0;

    let historyTime=0;
    let historyHead=0;

    const history=new Float32Array(48);

    function unit(x){
      return Math.max(0,Math.min(1,Number.isFinite(x)?x:0));
    }

    function delayed(seconds){
      const offset=Math.max(0,seconds*90-historyTime);
      const i=Math.floor(offset);
      const f=offset-i;

      const a=(historyHead-i+48)%48;
      const b=(a+47)%48;

      return history[a]+(history[b]-history[a])*f;
    }

    return {
      draw(s){
        const w=canvas.width;
        const h=canvas.height;

        if(!w||!h||gl.isContextLost()) return;

        gl.bindVertexArray(vao);
        gl.disable(gl.SCISSOR_TEST);

        if(w!==width||h!==height){
          resize(w,h);
        }

        const dt=Math.max(
          0,
          Math.min(.05,Number.isFinite(s.dt)?s.dt:1/60)
        );

        const idle=unit(s.idle);
        const listen=unit(s.listen);
        const think=unit(s.think);
        const speak=unit(s.speak);
        const day=unit(s.day);

        const rawVoice=unit(s.voice);
        const rawMic=unit(s.mic);

        voiceTail=Math.max(rawVoice,voiceTail*Math.exp(-12.5*dt));
        micTail=Math.max(rawMic,micTail*Math.exp(-8.1*dt));

        const voice=speak*(.79*rawVoice+.21*voiceTail);
        const mic=listen*(.62*rawMic+.38*micTail);

        const drive=voice+.67*mic;

        // A short propagation history carries syllables through the stone.
        historyTime+=dt*90;

        while(historyTime>=1){
          historyTime-=1;
          historyHead=(historyHead+1)%48;
          history[historyHead]=drive;
        }

        const h1=delayed(.071);
        const h2=delayed(.147);
        const h3=delayed(.238);

        velocity+=12.7*(drive-previousDrive);
        previousDrive=drive;

        const substeps=Math.max(1,Math.ceil(dt*120));
        const sub=dt/substeps;

        for(let i=0;i<substeps;i++){
          velocity+=(-207*resonance-12.1*velocity)*sub;
          resonance+=velocity*sub;
        }

        const echo=Math.max(-.57,Math.min(.57,resonance));

        const ringing=Math.min(
          1,
          Math.abs(echo)*1.52+
          Math.abs(velocity)*.021
        );

        const energy=Math.min(
          1,
          .042*listen+.062*speak+
          .94*voice+.69*mic+.23*ringing
        );

        tide+=dt*(.192+.083*listen+.133*think+.116*speak+.105*drive);

        turn+=dt*(.089+.041*listen+.112*think+.078*speak+.132*drive);

        wave+=dt*(.83+1.09*listen+1.37*think+3.48*speak+4.16*drive);

        gather+=dt*(.27+3.73*think+.48*speak);

        breathing+=dt*(.887+.216*listen+.422*think+.283*speak+.22*drive);

        precession+=dt*(.057+.028*listen+.077*think+.058*speak+.053*drive);

        shimmer+=dt*(.262+.122*listen+.249*think+.186*speak+.39*drive);

        inclination+=dt*(.119+.047*listen+.096*think+.11*speak+.08*drive);

        const breath=.76*Math.sin(breathing)+
                     .24*Math.sin(.619*breathing+1.83);

        const radius=.29*(
          1+
          .0125*breath+
          .058*listen-
          .057*think+
          .025*speak+
          .139*voice+
          .072*mic+
          .032*echo+
          .0085*think*Math.sin(gather)
        );

        const q=.0015*idle+
                .004*listen+
                .006*think+
                .008*speak+
                .037*voice+
                .019*mic+
                .008*ringing;

        const third=.0009*idle+
                    .002*listen+
                    .0033*think+
                    .004*speak+
                    .019*voice+
                    .009*mic;

        const axis=.451*wave+.61*Math.sin(inclination);
        const axis3=.681*wave+1.93;

        const angle=.247+
                    .149*Math.sin(precession)+
                    .055*Math.sin(turn*.681)+
                    .036*Math.sin(inclination*.713)-
                    .083*listen+
                    .079*think+
                    .029*echo;

        const tiltX=.101*Math.sin(turn)+
                    .047*Math.sin(precession*.731)+
                    .032*listen+
                    .016*echo;

        const tiltY=.075*Math.cos(turn*.817+.31)+
                    .042*Math.sin(inclination*.593)-
                    .091*listen-
                    .033*mic+
                    .015*echo;

        const flashX=.147*Math.sin(shimmer*.829)+
                     .052*Math.cos(inclination*1.317)+
                     .021*Math.sin(tide*1.831);

        const flashY=.121*Math.cos(shimmer*.677+1.163)+
                     .064*Math.sin(turn*1.92)+
                     .029*Math.cos(tide*1.473);

        for(let i=0;i<21;i++){
          colors[i]=palettes[0][i]*idle+
                    palettes[1][i]*listen+
                    palettes[2][i]*think+
                    palettes[3][i]*speak;
        }

        for(let i=0;i<3;i++){
          ink[i]=inkPalettes[0][i]*idle+
                 inkPalettes[1][i]*listen+
                 inkPalettes[2][i]*think+
                 inkPalettes[3][i]*speak;
        }

        pass(stone,scene);

        gl.clearColor(0,0,0,0);
        gl.clear(gl.COLOR_BUFFER_BIT);

        const extent=Math.ceil(
          w*radius*(1.025+q+third+.013*energy+.024*Math.abs(echo))
        )+3;

        const left=Math.max(0,Math.floor(w*.5-extent));
        const bottom=Math.max(0,Math.floor(h*.5-extent));
        const right=Math.min(w,Math.ceil(w*.5+extent));
        const top=Math.min(h,Math.ceil(h*.5+extent));

        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(left,bottom,right-left,top-bottom);

        bind(0,stoneMap);
        bind(1,flakeMap);

        const u=stone.u;

        gl.uniform2f(u.uSize,w,h);
        gl.uniform4f(u.uState,idle,listen,think,speak);
        gl.uniform4f(u.uTime,tide,turn,wave,gather);
        gl.uniform4f(u.uPose,radius,breath,energy,day);

        gl.uniform4f(
          u.uShape,
          q*Math.cos(axis)+.013*echo,
          q*Math.sin(axis)-.009*echo,
          third*Math.cos(axis3),
          third*Math.sin(axis3)
        );

        gl.uniform4f(u.uAudio,voice,mic,echo,ringing);
        gl.uniform4f(u.uHistory,drive,h1,h2,h3);

        gl.uniform4f(
          u.uTilt,
          tiltX,tiltY,
          Math.cos(angle),Math.sin(angle)
        );

        gl.uniform4f(
          u.uDrift,
          .277+.012*Math.sin(precession*.683)+.007*Math.sin(turn*.491),
          .419+.011*Math.cos(precession*.791)+.006*Math.sin(tide*.372),
          .723+.017*Math.cos(turn*.613)+.009*Math.sin(inclination*.71),
          .168+.016*Math.sin(turn*.527)+.008*Math.cos(tide*.619)
        );

        gl.uniform4f(
          u.uGlint,
          flashX,flashY,
          Math.cos(wave*.817),
          Math.sin(wave*.817)
        );

        gl.uniform3fv(u["uColor[0]"],colors);
        gl.uniform3fv(u.uInk,ink);

        triangle();

        gl.disable(gl.SCISSOR_TEST);

        pass(extract,fine);
        bind(0,scene.tex);

        gl.uniform2f(
          extract.u.uStep,
          .25/fine.w,
          .25/fine.h
        );

        triangle();

        pass(diffuse,wide);
        bind(0,fine.tex);

        gl.uniform2f(
          diffuse.u.uStep,
          1.14/fine.w,
          1.14/fine.h
        );

        triangle();

        pass(diffuse,far);
        bind(0,wide.tex);

        gl.uniform2f(
          diffuse.u.uStep,
          1.39/wide.w,
          1.39/wide.h
        );

        triangle();

        pass(bloom,combined);

        bind(0,fine.tex);
        bind(1,wide.tex);
        bind(2,far.tex);

        gl.uniform2f(
          bloom.u.uFineStep,
          .77/fine.w,
          .77/fine.h
        );

        gl.uniform2f(
          bloom.u.uWideStep,
          1.12/wide.w,
          1.12/wide.h
        );

        gl.uniform2f(
          bloom.u.uFarStep,
          1.04/far.w,
          1.04/far.h
        );

        triangle();

        pass(finish,null);

        bind(0,scene.tex);
        bind(1,combined.tex);

        gl.uniform2f(finish.u.uSize,w,h);
        gl.uniform1f(finish.u.uDay,day);

        triangle();
      }
    };
  }
});
