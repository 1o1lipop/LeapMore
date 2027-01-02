// App wrapper revision. Keep view.html in sync without modifying the model SDK.
const WRAPPER_VERSION = 66;
const q0 = new URLSearchParams(window.viewerParams || location.search);
if (q0.has('app')) {
  // Root cause of the covered-iframe blank: WebKit is free to discard a WebGL
  // drawing buffer after compositing. Keeping the buffer lets the last drawn
  // car frame stay valid when the iframe is uncovered, without any 2D fake
  // frame layered over the live canvas. Must be installed before the SDK loads.
  const rawGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') {
      return rawGetContext.call(this, type, Object.assign({}, attrs, { preserveDrawingBuffer: true }));
    }
    return rawGetContext.call(this, type, attrs);
  };
}
const q = new URLSearchParams(window.viewerParams||location.search);
const year = q.get("year");
let homeView = q.has('home');
let appearanceView = q.has('appearance');
const shared = q.has('shared');
let desiredSurface = 'home', configuredSurface, surfaceFrame = 0;
const appViewer = q.has('app');
if(appViewer)document.documentElement.classList.add('app-viewer');
const cfg = {
  carType:q.get("car")||"C10", year:year ? (/^\d{4}$/.test(year) ? Number(year) : year) : undefined,
  carTypeCode:q.get("trim")||"", colorCode:Number(q.get("color")||0),
  rudder:0, offset:Number(q.get("offset")||.37), radius:Number(q.get("radius")||15),
  seat:Number(q.get("seat")||5), roofColorCode:Number(q.get("roof")||0),
  sdkVersion:q.get("sdk")||"3.15.1", licenseNumber:"", theme:q.get("theme")||"default",
};
if(q.has("alias")) cfg.alias=q.get("alias");
const c01Compat = cfg.carType === 'C01' && q.get('c01Compat') === '1';
let quality = 'high', hostVisible=true, moving=false, testedRenderer=null, softwareRenderer=false, forcedDraw=false, lastAppliedRatio=0;
let ratioViewer=null, desiredRatio=1;
function canDraw(){return hostVisible&&!document.hidden&&innerWidth>0&&innerHeight>0}
function rendererUsesSoftware(renderer){
  if(testedRenderer!==renderer){
    testedRenderer=renderer;
    try{
      const gl=renderer.getContext(), debug=gl.getExtension('WEBGL_debug_renderer_info');
      softwareRenderer=/swiftshader|llvmpipe|lavapipe|software raster|microsoft basic render/i.test(debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER));
    }catch{softwareRenderer=false}
  }
  return softwareRenderer;
}
function applyQuality() {
  const v=window.viewer,renderer=v?.renderer;
  if (!renderer || typeof renderer.setPixelRatio !== 'function') return false;
  if(!appViewer){
    renderer.setPixelRatio(quality==='power'?1:Math.min(2,devicePixelRatio||1));
    return redraw();
  }
  const software=rendererUsesSoftware(renderer);
  // A 1072x1072 WebGL surface running continuously during simulated driving
  // saturates the GPU and degenerates into thermal throttling after a few
  // minutes. Cap the idle ratio and drop further while moving / transitioning.
  const idleCap=quality==='power'?1:software?1.1:1.25;
  const pixelBudget=Math.max(1,Math.sqrt(1400000/Math.max(1,innerWidth*innerHeight)));
  desiredRatio=Math.min(devicePixelRatio||1,idleCap,pixelBudget,moving?1:Infinity);
  let resized=false;
  if(v.getTargetPixelRatio&&v.viewportSetter?.setViewport){
    if(ratioViewer!==v){
      ratioViewer=v;
      const getTarget=v.getTargetPixelRatio.bind(v);
      v.getTargetPixelRatio=()=>Math.min(desiredRatio,getTarget());
    }
    // Only resize the backing store when the desired ratio actually changed;
    // repeated setViewport() calls reallocate WebGL memory and clear the frame.
    if(canDraw()&&Math.abs(desiredRatio-lastAppliedRatio)>.01&&
       Math.abs(renderer.getPixelRatio()-v.getTargetPixelRatio())>.01){
      lastAppliedRatio=desiredRatio;v.viewportSetter.setViewport();resized=true;
    }
  }else if(canDraw()&&Math.abs(renderer.getPixelRatio()-desiredRatio)>.01){
    renderer.setPixelRatio(desiredRatio);resized=true;
  }
  // Resizing the WebGL backing store clears it: paint immediately so a
  // transition never exposes an empty canvas.
  if(resized&&canDraw())redraw(true);
  return true;
}
let radius=cfg.radius, offset=cfg.offset, drop=Number(q.get("drop")||0);
let background=q.get("bg")||"day", paint="", pose={}, full=false, first=false, released=false;
const bootColors={day:"#f3f6fb",night:"#0e1114",studio:"#e9edf2",spring:"#e6eaf9",summer:"#d2eafd",autumn:"#f6ead6",winter:"#e4eefb",dusk:"#e5c8bd",aurora:"#142b35",blueprint:"#15324c"};
let nightFloor=bootColors.night;
document.documentElement.style.setProperty("--boot-bg",bootColors[background]||bootColors.day);
document.documentElement.style.colorScheme=["night","aurora","blueprint"].includes(background)?"dark":"light";
let viewApplied=false, skyCache=null, poseCar=null, appliedPose={}, revealing=false;
const started=performance.now();
const parentOrigin=window.viewerParentOrigin||location.origin;
const post=m=>{if(parent!==window)parent.postMessage(m,parentOrigin)};
let perfProbeOn=false,perfTimer=0,perfRaf=0,perfFrames=0,perfRedraws=0,perfRedrawMs=0,transitionGate=false;
function perfLoop(){if(!perfProbeOn)return;perfFrames++;perfRaf=requestAnimationFrame(perfLoop)}
function perfReport(){
  const c=window.viewer?.renderer?.domElement,info=window.viewer?.renderer?.info;
  post({t:'perf-stat',fps:perfFrames,redraws:perfRedraws,redrawMs:Math.round(perfRedrawMs),drive:driveFrame?1:0,
    geometries:info?.memory?.geometries||0,textures:info?.memory?.textures||0,programs:info?.programs?.length||0,
    canvasW:c?.width||0,canvasH:c?.height||0});
  perfFrames=0;perfRedraws=0;perfRedrawMs=0;
}
function setPerfProbe(on){
  perfProbeOn=on===true;
  if(perfProbeOn){if(!perfTimer){perfTimer=setInterval(perfReport,1000);perfRaf=requestAnimationFrame(perfLoop)}}
  else if(perfTimer){clearInterval(perfTimer);cancelAnimationFrame(perfRaf);perfTimer=0;perfRaf=0}
}
post({t:'viewer-boot'});
window.addEventListener('webglcontextcreationerror', () => post({t:'runtime-error', kind:'webgl-create'}), true);
window.addEventListener('webglcontextlost', () => post({t:'runtime-error', kind:'webgl-lost'}), true);
function reportRuntimeError(error) {
  const message = typeof error === 'string' ? error : error?.message;
  post({t:'runtime-error', kind: /CarModelModules is not defined|Can't find variable: CarModelModules/i.test(message || '') ? 'missing-modules' : 'script'});
}
window.addEventListener('error', event => reportRuntimeError(event.error || event.message));
window.addEventListener('unhandledrejection', event => reportRuntimeError(event.reason));
const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
function sceneOf(){
  let s=window.viewer?.scene||window.viewer?.viewer?.scene;
  if(!s){s=window.car;while(s&&!s.isScene)s=s.parent}
  return s;
}
function skyNode(){
  if(skyCache?.parent)return skyCache;
  sceneOf()?.traverse(o=>{if(o.material?.uniforms?.nightTexture)skyCache=o});
  return skyCache;
}
function redraw(force){
  const t0=perfProbeOn?performance.now():0;
  const v=window.viewer, s=sceneOf();
  if(!v?.renderer||!v.camera||!s||(appViewer&&released&&!canDraw()&&!force))return false;
  const prior=forcedDraw;
  if(force)forcedDraw=true;
  try{
    v.renderer.render(s,v.camera);
  }finally{forcedDraw=prior;if(perfProbeOn){perfRedraws++;perfRedrawMs+=performance.now()-t0}}
  return true;
}
// Page-transition snapshots need one still frame of the live 3D canvas. Only
// an explicit request from the parent triggers readback, throttled and capped
// in resolution so GPU readback never stalls WebGL or the parent's animation.
let previewEnabled=false, previewTimer=0, previewVersion=0, lastPreviewAt=0, previewPending=false;
function captureStill(immediate=false){
  clearTimeout(previewTimer);
  const version=++previewVersion;
  if(!appViewer||!released||!canDraw()||!window.createImageBitmap)return;
  if(!previewEnabled&&!immediate)return;
  // A GPU readback on the same frames as a WAAPI slide costs 20-44ms and
  // stretches every transition. Defer it until the transition gate opens.
  if(transitionGate){ previewPending=true; previewTimer=0; return; }
  // While driving, refresh the poster less often; a click requests an
  // immediate frame so every page snapshot carries the current car.
  const interval=immediate?600:driveFrame?1500:600;
  const wait=Math.max(0,interval-(performance.now()-lastPreviewAt));
  previewTimer=setTimeout(async()=>{
    if(transitionGate){ previewPending=true; return; }
    if(!canDraw())return;
    try{
      if(!redraw(true))return;
      const src=window.viewer.renderer.domElement;
      // Scale from the canvas' own pixel dimensions so the still always keeps
      // the exact aspect ratio of the live WebGL frame, even during a layout pass.
      const srcW=src.width||src.clientWidth, srcH=src.height||src.clientHeight;
      const scale=Math.min(1,400/Math.max(1,srcW));
      const targetW=Math.max(1,Math.round(srcW*scale)), targetH=Math.max(1,Math.round(srcH*scale));
      let frame;
      try{
        frame=await createImageBitmap(src,{resizeWidth:targetW,resizeHeight:targetH,resizeQuality:'medium'});
      }catch{
        const c=document.createElement('canvas');c.width=targetW;c.height=targetH;
        c.getContext('2d')?.drawImage(src,0,0,targetW,targetH);
        frame=await createImageBitmap(c);
      }
      if(!frame||version!==previewVersion||!canDraw()){frame?.close();return}
      lastPreviewAt=performance.now();
      parent.postMessage({t:'model-preview',frame},parentOrigin,[frame]);
    }catch{/* An unavailable preview must never interrupt the live renderer. */}
  },wait);
}
function guardRenderer(){
  const renderer=window.viewer?.renderer;
  if(!appViewer||!renderer||renderer.__leapVisibilityGuard)return;
  renderer.__leapVisibilityGuard=true;
  const render=renderer.render;
  renderer.render=function(...args){
    if(forcedDraw||!released||canDraw())return render.apply(this,args);
  };
}
// setRadius 会 reset 相机方向；只在整车定景时用，后续尺寸变化保留用户旋转角度。
// At 100%+ zoom the enlarged car would lift its roof into the range / battery
// readout and push the wheels into the status row. Cap the home-screen zoom so
// the car stays clear of both; the appearance page still offers 70–120%.
const homeMaxZoom=100/108;
function homeDrop(){return homeView?18:drop;}
function applyHomeDrop(c){
  if(!c||c.__leapBaseY===undefined)return;
  const y=c.__leapBaseY+homeDrop()/100*.335*radius;
  c.target0.y=y;if(c.target)c.target.y=y;c.update?.();
}
function applyView(reset=false){
  const v=window.viewer, c=v?.controls;
  if(!v||!c)return false;
  if(c.target0){
    if(c.__leapBaseY===undefined)c.__leapBaseY=c.target0.y;
    const y=c.__leapBaseY+homeDrop()/100*.335*radius;
    c.target0.y=y;if(!reset&&c.target)c.target.y=y;
  }
  if(reset||!viewApplied)v.setRadius(radius);
  else if(c.setRadiusImmediately)c.setRadiusImmediately(radius);
  else v.setRadius(radius);
  v.setOffsetVertical?.(offset*100);frameHomeSky();commitCamera(c);viewApplied=true;redraw();return true;
}
// Expand the frustum above the original square frame without moving the orbit
// target. The SDK viewport has a small extra strip below the canvas.
let homeLens;
function frameHomeSky(){
  const v=window.viewer, camera=v?.camera;
  if(!shared||!camera?.setViewOffset||!innerWidth||!innerHeight)return;
  if(!homeView){
    if(homeLens){
      camera.zoom=homeLens.zoom;
      camera.clearViewOffset();
      homeLens=null;
    }
    return;
  }
  const pad=v.viewportSetter?.__cur_offset__||0;
  const height=innerHeight+pad, base=innerWidth+pad;
  homeLens??={zoom:camera.zoom,pan:0};
  camera.zoom=homeLens.zoom*base/height;
  const shift=(height-base)/2+.13*innerWidth;
  camera.setViewOffset(innerWidth,height,homeLens.pan*innerWidth/2,-shift,innerWidth,height);
}
const images=new Map(), originals=new WeakMap();
// Night environment. Coordinates here are in panorama pixels.
// Periodic ridgelines meet across the seam, and the seeded stars stay fixed
// in world space when the viewer or theme is reopened.
function moonLake(x,floor){
  const w=2048, shore=308, moon=952, moonY=211;
  let state=42;
  const random=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
  const sky=x.createLinearGradient(0,0,0,shore);
  for(const [at,color] of [[0,'#060e1c'],[.32,'#0d1b33'],[.65,'#193252'],[.88,'#406183'],[1,'#93aecc']])sky.addColorStop(at,color);
  x.fillStyle=sky;x.fillRect(0,0,w,shore);
  for(let i=0;i<2400;i++){
    const px=random()*w, py=random()*270, radius=.26+random()**4*.75;
    x.globalAlpha=(1-(py/280)**3)*(.32+random()*.66);
    x.fillStyle='#e8f4ff';x.beginPath();x.arc(px,py,radius,0,Math.PI*2);x.fill();
  }
  x.globalAlpha=1;
  const glow=x.createRadialGradient(moon,moonY,7,moon,moonY,115);
  glow.addColorStop(0,'#d9efff94');glow.addColorStop(.18,'#a6d5ff38');glow.addColorStop(1,'#87c2ff00');
  x.fillStyle=glow;x.fillRect(moon-116,moonY-116,232,232);
  x.fillStyle='#eef8ff';x.beginPath();x.arc(moon,moonY,8,0,2*Math.PI);x.fill();
  for(const [base,amplitude,color] of [[281,24,'#456283'],[292,18,'#293f5a'],[302,11,'#16283e']]){
    const phases=Array.from({length:8},()=>random()*Math.PI*2);
    const haze=x.createLinearGradient(0,base-amplitude,0,shore);
    haze.addColorStop(0,color);haze.addColorStop(1,base<300?'#597393':'#213449');
    x.fillStyle=haze;x.beginPath();x.moveTo(0,shore);
    for(let i=0;i<=w;i++){
      const t=i*Math.PI*2/w;
      const ridge=phases.reduce((y,p,k)=>y+Math.sin(t*((7<<k)+k)+p)*.67**k,0);
      x.lineTo(i,Math.min(shore-2,base+amplitude*ridge*.60));
    }
    x.lineTo(w,shore);x.closePath();x.fill();
  }
  const water=x.createLinearGradient(0,shore,0,352);
  water.addColorStop(0,'#48627c');water.addColorStop(1,'#1c3249');
  x.fillStyle=water;x.fillRect(0,shore,w,352-shore);
  for(let i=0;i<9000;i++){
    const px=random()*w,py=shore+random()*42;
    x.fillStyle=i%2?'#0a23362c':'#b9daff1c';x.fillRect(px,py,random()*10,.52);
  }
  for(let i=0;i<190;i++){
    const px=moon+(random()+random()-1)*27;
    x.fillStyle='#badcff48';x.fillRect(px,shore+random()*41,random()*7,.66);
  }
  for(let i=0;i<215;i++){
    const px=random()*w;
    x.fillStyle=i%3?'#f6d1a8':'#e4f4ff';x.fillRect(px,shore-1-random()*2,1.35,1.25);
    x.fillStyle='#ffdbac52';x.fillRect(px,shore+1,1,random()*5);
  }
  const ground=x.createLinearGradient(0,350,0,512);
  ground.addColorStop(0,'#243749');ground.addColorStop(.65,'#1b2937');ground.addColorStop(1,floor);
  x.fillStyle=ground;x.fillRect(0,350,w,162);
}
function panorama(name,floor){
  const key=name==="night" ? name+floor : name;
  if(images.has(key))return images.get(key);
  const c=document.createElement("canvas");c.width=name==="night"?4096:1024;c.height=name==="night"?1024:512;
  const x=c.getContext("2d"), g=x.createLinearGradient(0,0,0,512);
  const palettes={studio:["#e7ebf2","#f7f8fa","#bfc9d8"],dusk:["#333b68","#efb49f","#b89a8e"],
    aurora:["#091b32","#237e86","#122e49"],blueprint:["#071831","#174066","#0c284a"]};
  if(name==="night"){
    x.scale(2,2);moonLake(x,floor);
    c.dataset.source="procedural-night";
  }else{
    const p=palettes[name]||palettes.studio;
    g.addColorStop(0,p[0]);g.addColorStop(.55,p[1]);g.addColorStop(1,p[2]);
    x.fillStyle=g;x.fillRect(0,0,1024,512);
  }
  if(name==="blueprint"){
    x.strokeStyle="#8bc8ed25";x.lineWidth=1;
    for(let i=0;i<1024;i+=32){x.beginPath();x.moveTo(i,0);x.lineTo(i,512);x.stroke()}
    for(let j=0;j<512;j+=32){x.beginPath();x.moveTo(0,j);x.lineTo(1024,j);x.stroke()}
  }
  images.set(key,c);return c;
}
function swap(tex,img){
  if(!tex||!img||tex.image===img)return;
  if(!originals.has(tex))originals.set(tex,tex.image);
  tex.dispose();tex.image=img;tex.needsUpdate=true;
}
// Each scene contains two overlapping half-turns stacked vertically. Ground
// lines are fractions of each half. The procedural night uses one full turn.
//                       heading, front, back, floor radius, field scale, overlap
const environments={
  studio: [.165,.765,.762, 7,3.1, .046],
  aurora: [.244,.795,.793,12,3.2, .085],
  spring: [.175,.815,.812,10,3.3, .075],
  summer: [.287,.822,.822,10,3.35,.057],
  autumn: [.207,.815,.815,10,3.35,.064],
  winter: [.311,.806,.804,10,3.3, .065],
  night:  [.42,350/512,-1,12,2.25,.008],
};
let plateImage,plateShader;
function loadPlate(name){
  if(plateImage?.name===name)return plateImage.ready;
  const image=new Image();
  const ready=new Promise((resolve,reject)=>{
    image.onload=()=>resolve(image);
    image.onerror=()=>{
      if(plateImage?.name===name)plateImage=null;
      reject(new Error(image.src));
    };
    image.src='hd-'+name+'.webp';
  });
  plateImage={name,ready};
  return ready;
}
// Shared by the SDK panorama and our seasonal plates. Road markings live on
// the ground plane so orbiting the camera preserves perspective and occlusion.
const roadShader=`
  uniform vec4 trackFrame;
  uniform vec3 road; // half lane width, travel in metres, visibility
  // Featureless studio floors still need near-field detail. Both layers
  // tile every 24 metres (five dash periods) and fade below pixel size.
  float roadGrain(vec2 ground,float scale){
    vec2 p=ground*scale;
    vec2 cell=floor(p),f=fract(p);
    vec2 x=mod(cell.x+vec2(0.,1.),24.*scale);
    vec4 h=fract(x.xyxy*.1031+(cell.y+vec4(0.,0.,1.,1.))*.11369);
    h=fract(h*(h+33.33)*(h+h));
    f=f*f*(3.-2.*f);
    vec2 rows=mix(h.xz,h.yw,f.x);
    return (mix(rows.x,rows.y,f.y)-.5)*(1.-smoothstep(.5,1.6,length(fwidth(p))));
  }
  vec3 roadColor(vec3 ground,vec2 pos){
    if(road.z<.5)return ground;
    vec2 axis=trackFrame.zw;
    vec2 delta=pos-trackFrame.xy;
    float along=dot(delta,axis)-road.y;
    float across=dot(delta,vec2(-axis.y,axis.x));
    float edge=abs(abs(across)-road.x);
    float aa=clamp(fwidth(edge),.008,.10);
    float line=1.-smoothstep(.085-aa,.085+aa,edge);
    float gap=abs(mod(along,4.8)-2.4);
    float blur=clamp(fwidth(along),.025,.26);
    float dash=1.-smoothstep(.70-blur,.70+blur,gap);
    float fade=1.-smoothstep(3.3,8.5,length(pos));
    vec2 uv=vec2(along,across*1.5);
    float grain=.106*roadGrain(uv,3.)+.145*roadGrain(uv,13.);
    float shoulder=1.-smoothstep(road.x+.35,road.x+2.6,abs(across));
    vec3 surface=ground+fade*shoulder*(grain-.045*ground);
    return mix(surface,vec3(1.),fade*line*(.04+.66*dash));
  }`;
function roadPanorama(material){
  // Keep the SDK's own UV transforms and day/night blending.
  return {
    vertex:`#define main sdkVertex
      ${material.vertexShader}
      #undef main
      varying vec3 roadRay;
      void main(){
        sdkVertex();
        roadRay=(modelMatrix*vec4(position,1.)).xyz-cameraPosition;
      }`,
    fragment:`#define main sdkFragment
      ${material.fragmentShader}
      #undef main
      varying vec3 roadRay;
      ${roadShader}
      void main(){
        sdkFragment();
        if(road.z>.5){
          vec3 d=normalize(roadRay);
          vec2 pos=cameraPosition.xz+d.xz*(max(.01,cameraPosition.y)/max(.001,-d.y));
          gl_FragColor.rgb=roadColor(gl_FragColor.rgb,pos);
        }
      }`,
  };
}
// Anchor the impressions and lane edges to the axles, independent of the orbit camera.
function setWheelTracks(uniforms,name){
  const profile=uniforms.trackProfile.value;
  profile.fill(0);
  uniforms.trackFrame.value.set([0,0,1,0]);
  uniforms.road.value[0]=1.75;
  const [lf,rf,lr,rr]=wheelPoints();
  if(!lf||!rf||!lr||!rr)return;
  const front=lf.clone().lerp(rf,.5),rear=lr.clone().lerp(rr,.5);
  const dx=rear.x-front.x,dz=rear.z-front.z,base=Math.hypot(dx,dz);
  if(!(base>1&&base<5))return;
  uniforms.trackFrame.value.set([rear.x,rear.z,dx/base,dz/base]);
  const frontHalf=lf.distanceTo(rf)*.5,rearHalf=lr.distanceTo(rr)*.5;
  uniforms.road.value[0]=bound(Math.max(frontHalf,rearHalf)+.88,1.55,2.1);
  if(name==='winter'||name==='summer')profile.set([frontHalf,rearHalf,base,name==='winter'?1:-1]);
}
function setPlate(node,environment,image,name){
  const m=node.material;
  if(!plateShader){
    plateShader=roadPanorama(m);
    m.fragmentShader=plateShader.fragment;m.vertexShader=plateShader.vertex;m.needsUpdate=true;
    m.uniforms.stage={value:new Float32Array(4)};
    m.uniforms.panoramaSize={value:new Float32Array(4)};
    m.uniforms.trackFrame={value:new Float32Array(4)};
    m.uniforms.trackProfile={value:new Float32Array(4)};
    m.uniforms.trackScroll={value:new Float32Array(2)};
    m.uniforms.road={value:new Float32Array(3)};
  }
  setWheelTracks(m.uniforms,environment?name:null);
  if(!environment){
    m.uniforms.stage.value.fill(0);
    updateTrackScroll(m.uniforms);
    if(m.fragmentShader!==plateShader.fragment){
      m.fragmentShader=plateShader.fragment;m.vertexShader=plateShader.vertex;m.needsUpdate=true;
    }
    return;
  }
  const [heading,front,back,radius,scale,overlap]=environment;
  // Match horizontal and vertical texel density, independent of the phone's aspect ratio.
  const rows=back<0?1:2;
  const texelsPerRadian=image.width*rows*(1-overlap)/(2*Math.PI);
  m.uniforms.stage.value.set([back,heading,front,radius]);
  m.uniforms.panoramaSize.value.set([scale,scale*texelsPerRadian*rows/image.height,overlap,image.width*rows/image.height]);
  updateTrackScroll(m.uniforms);
  if(m.fragmentShader!==plateShader.fragment)return;
  m.vertexShader=`
    varying vec3 ray;
    void main(){
      ray=(modelMatrix*vec4(position,1.)).xyz-cameraPosition;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    }`;
  m.fragmentShader=`
    varying vec3 ray;
    uniform sampler2D dayTexture;
    uniform vec4 stage;
    uniform vec4 panoramaSize;
    ${roadShader}
    uniform vec4 trackProfile; // front/rear half track, wheelbase, snow or sand
    uniform vec2 trackScroll; // floor tile cycles, tread phase in metres
    vec3 wheelTracks(vec3 ground,vec2 pos){
      vec2 delta=pos-trackFrame.xy,axis=trackFrame.zw;
      float along=dot(delta,axis);
      float across=dot(delta,vec2(-axis.y,axis.x));
      float halfTrack=mix(trackProfile.x,trackProfile.y,smoothstep(-trackProfile.z,0.,along));
      // A gentle turn behind the car, straight between the contact patches.
      float trail=max(0.,along);
      float lateral=across-.012*trail*trail;
      float offset=abs(lateral)-halfTrack;
      float pixel=clamp(fwidth(offset),.002,.06);
      float stride=fwidth(along);
      float fade=smoothstep(-.08,.08,along+trackProfile.z)*(1.-smoothstep(2.6,6.4,along));
      if(fade<=0.||abs(offset)>.24)return ground;
      float snow=step(0.,trackProfile.w);
      float phase=along-trackScroll.y+sign(lateral)*.43;
      float rough=sin(phase*18.)*.005+sin(phase*41.)*.003;
      float width=.113+rough;
      float edge=abs(offset)-width;
      float blur=.014+pixel;
      float bed=1.-smoothstep(-blur,blur,edge);
      float rim=1.-smoothstep(.0,blur+.025,abs(edge-.022));
      // Fade fine tread grooves before they alias at grazing angles.
      float tread=sin(69.*phase+abs(offset)*37.)*(1.-smoothstep(.018,.075,stride));
      float depth=bed*(.18+.055*snow+.035*tread+.012*sin(phase*9.));
      vec3 shade=mix(vec3(1.,1.15,1.28),vec3(1.25,1.,.63),snow);
      return ground*(1.+fade*(rim*(.06+.045*snow)-shade*depth));
    }
    // Both samples stay continuous across the join. The discontinuity of
    // each fract() is hidden in the region where that sample has zero weight.
    vec3 ring(float turn,float lift){
      float span=1.-panoramaSize.z;
      float border=.25*panoramaSize.z/span;
      float a=fract(turn+.25)-.25;
      float b=fract(turn-.25)-.25;
      float front=clamp(stage.z-lift,.008,stage.z);
      if(stage.x<0.){
        float u=.5*panoramaSize.z;
        vec3 start=texture2D(dayTexture,vec2(clamp(a*span+u,.001,.999),1.-front)).rgb;
        vec3 end=texture2D(dayTexture,vec2(clamp((b+.5)*span+u,.001,.999),1.-front)).rgb;
        return mix(end,start,smoothstep(-2.*border,2.*border,fract(turn+.5)-.5));
      }
      float back=clamp(stage.x-lift,.008,stage.x);
      vec2 uv=clamp(.5+(vec2(a,b)-.25)*2.*span,.002,.998);
      vec3 first=texture2D(dayTexture,vec2(uv.x,1.-.5*front)).rgb;
      vec3 second=texture2D(dayTexture,vec2(uv.y,.5-.5*back)).rgb;
      return mix(second,first,smoothstep(-border,border,.25-abs(a-.25)));
    }
    void main(){
      vec3 d=normalize(ray);
      vec2 eye=cameraPosition.xz;
      vec3 forward=-vec3(viewMatrix[0][2],viewMatrix[1][2],viewMatrix[2][2]);
      // Pan on the camera's image plane. A cylinder intersection would stretch
      // the sides when the camera orbits outside the floor radius.
      vec3 viewRay=mat3(viewMatrix)*d;
      vec2 screen=viewRay.xy/max(.001,-viewRay.z);
      float heading=atan(forward.x,forward.z);
      float turn=stage.y+(2.30383-heading+screen.x*panoramaSize.x)/6.2831853;
      float r=stage.w;
      float slope=cameraPosition.y/(length(eye)+r);
      float horizontal=length(forward.xz);
      float horizon=(-slope*horizontal-forward.y)/max(.001,horizontal-slope*forward.y);
      float above=screen.y-horizon;
      float lift=above*panoramaSize.y;
      vec3 sky=ring(turn,lift);
      vec3 zenith=texture2D(dayTexture,vec2(.47,.985)).rgb;
      sky=mix(sky,zenith,smoothstep(stage.z-.18,stage.z-.01,lift));
      vec2 floorPos=eye+d.xz*(max(.01,cameraPosition.y)/max(.001,-d.y));
      float dist=length(floorPos);
      if(stage.x<0.){
        vec3 floorColor=texture2D(dayTexture,vec2(.5,clamp(.31-dist*.055,.001,.31))).rgb;
        floorColor+=vec3(.105,.137,.165)*exp(-dist*dist*.052)+vec3(.04,.06,.085)*smoothstep(5.,r,dist);
        gl_FragColor=vec4(mix(roadColor(floorColor,floorPos),sky,smoothstep(-.009,.009,above)),1.);
        return;
      }
      // Keep square texels on the ground, despite the shallow source strip.
      // Crossfade staggered strips from opposite halves on the world plane.
      vec2 axis=trackFrame.zw;
      vec2 plane=clamp(vec2(dot(floorPos,vec2(-axis.y,axis.x)),dot(floorPos,axis))/r,vec2(-1.),vec2(1.));
      float start=max(stage.z,stage.x)+.024;
      float travel=plane.y*.39*panoramaSize.w/(.985-start)-trackScroll.x;
      vec2 row=mix(vec2(start),vec2(.985),fract(vec2(travel,travel+.5)));
      vec3 nearFloor=texture2D(dayTexture,vec2(.5+.39*plane.x,1.-.5*row.x)).rgb;
      vec3 farFloor=texture2D(dayTexture,vec2(.56+.39*plane.x,.5-.5*row.y)).rgb;
      vec3 ground=mix(nearFloor,farFloor,smoothstep(.07,.43,abs(fract(travel)-.5)));
      // The ice moves beneath the broad, stationary reflection of the sky.
      if(r>11.){
        vec3 reflection=texture2D(dayTexture,vec2(.15+.11*floorPos.x/r,.55-.033*floorPos.y/r)).rgb;
        ground=mix(reflection,ground,.24);
      }
      float gloss=r<8. ? .21 : r>11. ? .28 : .055;
      ground=mix(ground,ring(turn,abs(lift)),gloss*smoothstep(1.,r,dist));
      if(trackProfile.w!=0.)ground=wheelTracks(ground,floorPos);
      else ground=roadColor(ground,floorPos);
      gl_FragColor=vec4(mix(ground,sky,smoothstep(-.006,.006,above)),1.);
    }`;
  m.needsUpdate=true;
}
async function setBackground(name){
  const node=skyNode();if(!node)return false;
  node.visible=true;
  if(window.viewer?.frameState?.bg2D)window.viewer.frameState.bg2D.visible=false;
  const u=node.material.uniforms;
  let environment=environments[name],image=null;
  if(environment&&name!=="night"){
    try{image=await loadPlate(name)}catch{environment=null}
  }
  if(background!==name)return false;
  if(!image&&name!=="day")image=panorama(name,nightFloor);
  setPlate(node,environment,image,name);
  for(const key of ["dayTexture","nightTexture"]){
    const tex=u[key]?.value;
    if(image)swap(tex,image);else if(tex&&originals.has(tex))swap(tex,originals.get(tex));
  }
  const night=["night","aurora","blueprint"].includes(name)?1:0,m=node.material;
  m.setDayOrNightImmediately?.(night);if(u.dayOrNight)u.dayOrNight.value=night;
  m.d2n=night;m.d2nAnim=false;m.d2nPoc=1;
  if(u.colorStrength)u.colorStrength.value=night && name!=="night" ? .92 : 1;
  if(window.viewer?.frameState)window.viewer.frameState.updateEnvironment=true;
  redraw();return true;
}
const originalPaint=new WeakMap();
function setPaint(hex){
  if(hex!==""&&!/^#[0-9a-f]{6}$/i.test(hex))return false;
  // 加载期间仅保留最后一次选择，避免把低模或预览色当作原车漆快照。
  if(!full)return false;
  const u=window.car?.carPaint_CarPaintMaterial?.uniforms;
  if(!u?.color?.value?.set||!u?.blendColor?.value?.set)return false;
  if(!originalPaint.has(u)){
    if(!u.color.value.clone||!u.blendColor.value.clone)return false;
    originalPaint.set(u,{color:u.color.value.clone(),blendColor:u.blendColor.value.clone()});
  }
  if(hex===""){
    const original=originalPaint.get(u);
    u.color.value.copy(original.color);u.blendColor.value.copy(original.blendColor);redraw();return true;
  }
  const n=parseInt(hex.slice(1),16),r=(n>>16&255)/255,g=(n>>8&255)/255,b=(n&255)/255;
  u.color?.value?.set(r,g,b,1);u.blendColor?.value?.set(r*.45,g*.45,b*.45,1);redraw();return true;
}
// 只改车漆着色器，不修改共享模型文件或玻璃、饰条材质。
const wrapSides=["left","right","top","front","rear"];
let wrapSerial = 0, wrapConfig = null, wrapTexture = null, wrapApplying = 0;
const wrapAtlasRects = new Map(), wrapImages = new Map(), atlasLayers = new Map();
const wrapMaterials=new Set();let wrapBounds=null,wrapCar=null;
function carBounds(){
  const car=window.car;if(wrapCar===car&&wrapBounds)return wrapBounds;let bounds=null;
  car?.updateMatrixWorld?.(true);
  car?.traverse?.(node=>{
    const materials=Array.isArray(node.material)?node.material:[node.material];
    if(!node.geometry||!materials.some(m=>m?.uniforms?.blendColor&&m?.fragmentShader?.includes('fresnelCol')))return;
    if(!node.geometry.boundingBox)node.geometry.computeBoundingBox?.();const box=node.geometry.boundingBox?.clone();if(!box)return;
    box.applyMatrix4(node.matrixWorld);if(bounds)bounds.union(box);else bounds=box;
  });wrapCar=car;wrapBounds=bounds;return bounds;
}
function wheelNodes(){
  const car=window.car;
  return ['LF','RF','LR','RR'].map(key=>car?.['wheel'+key+'2']||
    car?.getObjectByName?.('Wheel_'+key+'_Main2')||car?.['wheel'+key]||car?.getObjectByName?.('Wheel_'+key+'_Main'));
}
// SDK inner rolling pivots (wheelLF2 etc.) sit off the real wheel centers.
// Measure the visible tire bounding boxes so wheel rotation, lane alignment,
// tire labels and wraps all share the same physical axle geometry.
function measuredWheelCenters(){
  const nodes=wheelNodes();
  const groups=['LF','RF','LR','RR'].map((key,i)=>window.car?.['wheel'+key]||nodes[i]);
  const centers=groups.map(group=>{
    group?.updateWorldMatrix?.(true,true);
    let center=null,height=0;
    group?.traverseVisible?.(part=>{
      const geometry=part.geometry;if(!geometry)return;
      if(!geometry.boundingBox)geometry.computeBoundingBox?.();
      const box=geometry.boundingBox?.clone().applyMatrix4(part.matrixWorld);
      if(!box||box.isEmpty())return;
      const size=box.getSize(part.position.clone());
      // A rim and the tire can be separate meshes. Prefer the larger round tire.
      if(size.y>height&&Math.abs(Math.max(size.x,size.z)-size.y)<size.y*.35){
        height=size.y;center=box.getCenter(part.position.clone());
      }
    });
    return center;
  });
  if(centers.some(p=>!p||!(p.y>.2&&p.y<.6)))return null;
  const forward=centers[0].clone().add(centers[1]).sub(centers[2]).sub(centers[3]);
  if(!(forward.length()>2&&forward.length()<10))return null;
  return centers;
}
function wheelPoints(nodes=wheelNodes()){
  return measuredWheelCenters()||nodes.map(node=>node?.getWorldPosition?.(node.position.clone())||null);
}
function wrapFrame(side,box){
  const points=wheelPoints(),up=box.min.clone().set(0,1,0);
  if(!points[0]||!points[1]||!points[2])return null;
  const front=points[0].clone().sub(points[2]).normalize(),left=points[0].clone().sub(points[1]).normalize();
  return side==='top'?{u:left.clone().negate(),v:front,n:up}:side==='front'?{u:left.clone(),v:up,n:front}:side==='rear'?{u:left.clone().negate(),v:up,n:front.clone().negate()}:side==='right'?{u:front.clone().negate(),v:up,n:left.clone().negate()}:{u:front,v:up,n:left};
}
function wrapUniforms(side){return `haWrap${side[0].toUpperCase()+side.slice(1)}`}
// 全景天幕与风挡可能共享材质，每次绘制时按玻璃网格选择是否显示车衣。
const roofGlassMaterials=new Map();
function restoreRoofGlass(){
  for(const [material,{vertex,fragment,before}] of roofGlassMaterials){
    material.vertexShader=vertex;material.fragmentShader=fragment;material.onBeforeRender=before;
    for(const key of Object.keys(material.uniforms))if(key==='haWrapTexture'||key.startsWith('haWrapTop'))delete material.uniforms[key];
    material.needsUpdate=true;
  }
  roofGlassMaterials.clear();
}
function roofGlassLayer(node,box){
  const original=node.material,geometry=node.geometry;
  const installed=roofGlassMaterials.get(original);
  if(installed?.nodes.has(node))return original;
  if(!geometry||!original?.transparent||!original.vertexShader||!original.fragmentShader?.includes('gl_FragColor')||
      !/glass|panoram|sunroof|skylight|天窗/i.test(node.name+' '+original.name))return;
  if(!geometry.boundingBox)geometry.computeBoundingBox();
  const pane=geometry.boundingBox.clone().applyMatrix4(node.matrixWorld);
  const body=box.getSize(box.min.clone()),size=pane.getSize(box.min.clone());
  if(pane.min.y<box.max.y-.19*body.y||size.y>.19*body.y||size.x<body.x*.18||size.z<body.z*.18)return;
  if(installed){installed.nodes.add(node);return original;}
  const main=/void\s+main\s*\(\s*(?:void\s*)?\)\s*\{/;
  const end=original.fragmentShader.lastIndexOf('}');
  if(!main.test(original.vertexShader)||end<0)return;
  const nodes=new Set([node]),before=original.onBeforeRender;
  roofGlassMaterials.set(original,{nodes,before,vertex:original.vertexShader,fragment:original.fragmentShader});
  original.uniforms.haWrapTopEnabled={value:0};
  original.onBeforeRender=function(renderer,scene,camera,geometry,object,group){
    before?.call(this,renderer,scene,camera,geometry,object,group);
    this.uniforms.haWrapTopEnabled.value=nodes.has(object)?1:0;
    this.uniformsNeedUpdate=true;
  };
  original.vertexShader='varying highp vec3 wrapRoofPosition;\n'+original.vertexShader.replace(main,match=>match+'\nwrapRoofPosition=(modelMatrix*vec4(position,1.0)).xyz;');
  original.fragmentShader=`varying highp vec3 wrapRoofPosition;
uniform highp sampler2D haWrapTexture;
uniform highp vec3 haWrapTopCenter,haWrapTopU,haWrapTopV;
uniform highp vec2 haWrapTopSize,haWrapTopRotation;
uniform highp vec4 haWrapTopRect;
uniform highp float haWrapTopOpacity,haWrapTopEnabled;
`+original.fragmentShader.slice(0,end)+`
vec3 wrapDelta=wrapRoofPosition-haWrapTopCenter;
vec2 wrapUV=vec2(dot(wrapDelta,haWrapTopU),dot(wrapDelta,haWrapTopV));
wrapUV=mat2(haWrapTopRotation.x,-haWrapTopRotation.y,haWrapTopRotation.y,haWrapTopRotation.x)*wrapUV/haWrapTopSize+0.5;
if(haWrapTopEnabled>0.5&&all(greaterThanEqual(wrapUV,vec2(0.0)))&&all(lessThanEqual(wrapUV,vec2(1.0)))){
  vec4 decal=texture2D(haWrapTexture,haWrapTopRect.xy+wrapUV*haWrapTopRect.zw);
  gl_FragColor=mix(gl_FragColor,vec4(decal.rgb,1.0),decal.a*haWrapTopOpacity);
}
`+original.fragmentShader.slice(end);
  original.needsUpdate=true;
  return original;
}
function updateWrap(values, centerBase, box){
  if(!values.top)restoreRoofGlass();
  window.car.traverse(node=>{
    const top=values.top,glass=top&&roofGlassLayer(node,box);
    if(glass){
      const uniforms=glass.uniforms;
      uniforms.haWrapTexture={value:wrapTexture};
      for(const [key,value] of Object.entries({Center:top.center,U:top.frame.u,V:top.frame.v,Size:top.size,Rotation:top.rotation,Rect:wrapAtlasRects.get('top'),Opacity:top.opacity}))uniforms['haWrapTop'+key]={value};
      return;
    }
    for(const m of Array.isArray(node.material)?node.material:[node.material]){
    if(!m?.uniforms?.blendColor||!m.fragmentShader?.includes('fresnelCol'))continue;
    if(!m.uniforms.haWrapLeftOpacity){const needle='vec3 diffuse = fresnelCol * NdotL;';if(!m.fragmentShader.includes(needle))continue;
      const declarations=`uniform highp sampler2D haWrapTexture;`+wrapSides.map(side=>{const p=wrapUniforms(side);return `uniform highp vec3 ${p}Center;uniform highp vec3 ${p}U;uniform highp vec3 ${p}V;uniform highp vec3 ${p}N;uniform highp vec2 ${p}Size;uniform highp vec2 ${p}Rotation;uniform highp vec4 ${p}Rect;uniform highp float ${p}Opacity;`}).join('');
      const projections=wrapSides.map(side=>{const p=wrapUniforms(side);return `if(${p}Opacity>0.0){vec3 ${p}wp=posWS.xyz-${p}Center;vec2 ${p}uv=vec2(dot(${p}wp,${p}U),dot(${p}wp,${p}V));${p}uv=mat2(${p}Rotation.x,-${p}Rotation.y,${p}Rotation.y,${p}Rotation.x)*${p}uv/${p}Size+0.5;float ${p}mask=step(0.0,${p}uv.x)*step(${p}uv.x,1.0)*step(0.0,${p}uv.y)*step(${p}uv.y,1.0)*smoothstep(0.15,0.55,dot(normalize(nDirWS),${p}N));vec4 ${p}decal=texture2D(haWrapTexture,clamp(${p}Rect.xy+${p}uv*${p}Rect.zw,0.0,1.0));fresnelCol=mix(fresnelCol,${p}decal.rgb,${p}mask*${p}decal.a*${p}Opacity);}`}).join('');
      m.fragmentShader=`${declarations}\n`+m.fragmentShader.replace(needle,`${projections}\n${needle}`);m.needsUpdate=true;wrapMaterials.add(m);
    }
    for(const side of wrapSides){const p=wrapUniforms(side),v=values[side];Object.assign(m.uniforms,{haWrapTexture:{value:wrapTexture},[p+'Center']:{value:v?.center||centerBase},[p+'U']:{value:v?.frame.u||centerBase},[p+'V']:{value:v?.frame.v||centerBase},[p+'N']:{value:v?.frame.n||centerBase},[p+'Size']:{value:v?.size||[1,1]},[p+'Rotation']:{value:v?.rotation||[1,0]},[p+'Rect']:{value:wrapAtlasRects.get(side)||[0,0,0,0]},[p+'Opacity']:{value:v?.opacity||0}});}
  }});redraw();return wrapMaterials.size>0;
}
function clearWrap() {
  ++wrapSerial;
  wrapConfig = null;
  restoreRoofGlass();
  for (const material of wrapMaterials) {
    material.uniforms.haWrapTexture.value = null;
    for (const side of wrapSides) material.uniforms[wrapUniforms(side) + 'Opacity'].value = 0;
  }
  wrapTexture?.dispose();
  wrapTexture = null;
  wrapAtlasRects.clear();
  wrapImages.clear();
  atlasLayers.clear();
  redraw();
  return true;
}

function normalizeWrap(value) {
  const faces = value.version === 3 || value.version === 2 ? value.faces
    : value.image ? { [wrapSides.includes(value.side) ? value.side : 'left']: value } : null;
  if (!faces || typeof faces !== 'object') return null;
  const result = {};
  for (const side of wrapSides) {
    if (!faces[side]) continue;
    const layers = Array.isArray(faces[side]) ? faces[side] : [faces[side]];
    if (layers.length > 4) return null;
    result[side] = [];
    for (const layer of layers) {
      if (!layer || (layer.side && layer.side !== side)) return null;
      for (const [key,min,max] of [['x',-100,200],['y',-100,200],['scale',5,200],['rotation',-180,180],['opacity',0,100]]) {
        if (!Number.isFinite(layer[key]) || layer[key] < min || layer[key] > max) return null;
      }
      const image = layer.image ?? wrapConfig?.faces[side]?.[result[side].length]?.image;
      if (typeof image !== 'string' || image.length > 1400000 || !/^data:image\/(png|jpeg|webp);base64,/.test(image)) return null;
      result[side].push({ image, kind: layer.kind, x: layer.x, y: layer.y, scale: layer.scale, rotation: layer.rotation, opacity: layer.opacity });
    }
  }
  return { version: 3, faces: result };
}

function decodeWrapImage(source) {
  if (!wrapImages.has(source)) {
    wrapImages.set(source, new Promise(resolve => {
      const image = new Image();
      image.onload = () => resolve(image.width <= 1024 && image.height <= 1024 ? image : null);
      image.onerror = () => resolve(null);
      image.src = source;
    }));
  }
  return wrapImages.get(source);
}

function layerGeometry(side, layer, image, span, height) {
  const angle = layer.rotation * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  let width = span * layer.scale / 100;
  if (side === 'top' && layer.kind !== 'image' && layer.kind && layer.scale > 100) {
    const across = span * Math.abs(cos) + height * Math.abs(sin);
    const along = span * Math.abs(sin) + height * Math.abs(cos);
    const cover = Math.max(across, along * image.width / image.height);
    width += Math.max(0, cover * 1.01 - span * 1.8) * (layer.scale - 100) / 80;
  }
  return { angle, width, height: width * image.height / image.width };
}

function sameTile(previous, layers) {
  if (!previous || layers.length !== previous.length) return false;
  return layers.every((layer, index) => {
    const before = previous[index];
    return layer.image === before.image && (layers.length === 1 ||
      ['x','y','scale','rotation','opacity','kind'].every(key => layer[key] === before[key]));
  });
}

// Each face uses one atlas tile. Composite additional slots in vehicle coordinates so the
// physical scale, rotation and image aspect ratio match the single-slot shader.
function drawWrapTile(canvas, side, layers, images, span, height) {
  const index = wrapSides.indexOf(side);
  const cellWidth = 1024, cellHeight = 682;
  const left = (index % 2) * cellWidth, top = Math.floor(index / 2) * cellHeight;
  const first = images.get(layers[0].image);
  const iw = layers.length === 1 ? first.width : span, ih = layers.length === 1 ? first.height : height;
  const zoom = Math.min((cellWidth - 4) / iw, (cellHeight - 4) / ih);
  const w = iw * zoom, h = ih * zoom, x = left + (cellWidth - w) / 2, y = top + (cellHeight - h) / 2;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(left, top, cellWidth, cellHeight);
  ctx.imageSmoothingQuality = 'high';
  if (layers.length === 1) {
    ctx.drawImage(first, x, y, w, h);
  } else {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.translate(x, y);
    ctx.scale(w / span, h / height);
    for (const layer of layers) {
      const image = images.get(layer.image);
      const size = layerGeometry(side, layer, image, span, height);
      ctx.save();
      ctx.translate(layer.x * span / 100, (1 - layer.y / 100) * height);
      ctx.rotate(-size.angle);
      ctx.globalAlpha = layer.opacity / 100;
      ctx.drawImage(image, -size.width / 2, -size.height / 2, size.width, size.height);
      ctx.restore();
    }
    ctx.restore();
  }
  return [(x + .5) / canvas.width, (canvas.height - y - h + .5) / canvas.height,
    (w - 1) / canvas.width, (h - 1) / canvas.height];
}

async function setWrap(value) {
  if (!value) return clearWrap();
  const config = normalizeWrap(value);
  if (!config) return false;
  const sources = new Set(Object.values(config.faces).flat().map(layer => layer.image));
  if (!sources.size) return clearWrap();
  wrapConfig = config;
  const serial = ++wrapSerial;
  if (!full) return true;
  const box = carBounds();
  const original = window.car?.carPaint_CarPaintMaterial?.uniforms?.mainTexture?.value;
  if (!box || !original?.clone) return false;
  const gl = window.viewer?.renderer?.getContext?.();
  if (gl && (gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) < 8 || gl.getParameter(gl.MAX_TEXTURE_SIZE) < 2048)) return false;
  const paint = window.car.carPaint_CarPaintMaterial;
  const samplers = paint.fragmentShader?.match(/uniform\s+(?:lowp|mediump|highp)?\s*sampler\w*\s+(\w+)/g) || [];
  if (gl && samplers.filter(decl => !/\bhaWrapTexture\b/.test(decl)).length + 1 > gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)) return false;
  for (const source of wrapImages.keys()) if (!sources.has(source)) wrapImages.delete(source);
  const images = new Map(await Promise.all([...sources].map(async source => [source, await decodeWrapImage(source)])));
  if (serial !== wrapSerial) return true;
  for (const [source, image] of images) if (!image) { wrapImages.delete(source); return false; }

  const centerBase = box.min.clone().add(box.max).multiplyScalar(.5);
  const bounds = box.getSize(box.min.clone());
  const extent = axis => Math.abs(axis.x) * bounds.x + Math.abs(axis.y) * bounds.y + Math.abs(axis.z) * bounds.z;
  if (!wrapTexture) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 2048;
    wrapTexture = original.clone();
    if (original.source?.constructor) wrapTexture.source = new original.source.constructor(canvas);
    else wrapTexture.image = canvas;
    wrapTexture.flipY = true;
    wrapTexture.generateMipmaps = false;
    wrapTexture.minFilter = original.magFilter ?? original.minFilter;
  }
  const values = {};
  for (const side of wrapSides) {
    const layers = config.faces[side];
    if (!layers?.length) { atlasLayers.delete(side); wrapAtlasRects.delete(side); continue; }
    const frame = wrapFrame(side, box);
    if (!frame) continue;
    const span = extent(frame.u), height = extent(frame.v);
    if (span <= 0 || height <= 0) continue;
    if (!sameTile(atlasLayers.get(side), layers)) {
      wrapAtlasRects.set(side, drawWrapTile(wrapTexture.image, side, layers, images, span, height));
      atlasLayers.set(side, layers);
      wrapTexture.needsUpdate = true;
    }
    if (layers.length === 1) {
      const layer = layers[0], size = layerGeometry(side, layer, images.get(layer.image), span, height);
      const center = centerBase.clone().addScaledVector(frame.u, (layer.x / 100 - .5) * span).addScaledVector(frame.v, (layer.y / 100 - .5) * height);
      values[side] = { center, frame, size: [size.width, size.height], rotation: [Math.cos(size.angle), Math.sin(size.angle)], opacity: layer.opacity / 100 };
    } else {
      values[side] = { center: centerBase, frame, size: [span, height], rotation: [1, 0], opacity: 1 };
    }
  }
  return updateWrap(values, centerBase, box);
}
let tireView=false,savedView=null,inView=true,tireFrame=0,tireTransition=false;
let tireLayoutKey='',tireLabels=null,tireOpacity=0,tireResizeFrame=0;
// Dashboard geometry is independent of live body poses and carries no vehicle data.
let dashboardTires=null;
const tireKeys=['tire_fl','tire_fr','tire_rl','tire_rr'];
const reduced=typeof matchMedia==='function'?matchMedia('(prefers-reduced-motion: reduce)'):null;
// SDK 的 update 在没有角度标记时会从旧位置重算半径；锁定 controls 后也需标记才能更新。
function commitCamera(c){const theta=c.getAzimuthalAngle?.();if(Number.isFinite(theta))c.setThetaImmediately?.(theta);c.update?.();}
const bound=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const smoothStep=p=>p*p*(3-2*p);
function tireBounds(){
  if(dashboardTires){
    const top=bound(dashboardTires.top,0,innerHeight),bottom=bound(dashboardTires.bottom,0,innerHeight);
    return {top,bottom,inline:true,valid:innerWidth>=220&&bottom-top>=88};
  }
  const width=Number.isFinite(pose.tireWidth)?pose.tireWidth:64,height=Number.isFinite(pose.tireHeight)?pose.tireHeight:34;
  const top=bound(Number.isFinite(pose.tireTop)?pose.tireTop:120,0,innerHeight);
  const bottom=bound(Number.isFinite(pose.tireBottom)?pose.tireBottom:innerHeight-85,0,innerHeight);
  return {width,height,top,bottom,left:width/2+8,right:innerWidth-width/2-8,
    first:top+height/2,last:bottom-height/2,gap:width/2+12,
    valid:innerWidth>=width*2+24&&bottom-top>=height*2+8};
}
function projectWheels(points){
  const v=window.viewer;if(!v?.camera||points.some(p=>!p))return null;
  v.camera.updateMatrixWorld?.();
  const h=innerHeight+(v.viewportSetter?.__cur_offset__||0);
  const out=points.map(p=>{const n=p.clone().project(v.camera);return {x:(n.x+1)*innerWidth/2,y:(1-n.y)*h/2}});
  return out.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y))?out:null;
}
function fitTireCamera(points,b){
  const v=window.viewer,c=v.controls;
  // 用两根轮轴的中心求车头方向，避免单个轮位误差；世界 Y 为查看器的竖直轴。
  const front=points[0].clone().addScaledVector(points[1],1).addScaledVector(points[2],-1).addScaledVector(points[3],-1);
  if(!Number.isFinite(front.x)||!Number.isFinite(front.z)||Math.hypot(front.x,front.z)<.001)return null;
  const center=points[0].clone();center.x=center.y=center.z=0;
  points.forEach(p=>center.addScaledVector(p,.25));
  cameraAt(c,{theta:Math.atan2(-front.x,-front.z),phi:.001,radius,target:center});
  let projected=projectWheels(points);if(!projected)return null;
  const span=key=>Math.max(...projected.map(p=>p[key]))-Math.min(...projected.map(p=>p[key]));
  // Allow for both overhangs beyond the axles and leave two columns for the readings.
  const distance=b.inline
    ? radius*Math.max(span('x')/(innerWidth*.32),span('y')/((b.bottom-b.top)*.55))
    : radius*Math.max(1,span('x')/Math.max(1,b.right-b.left-2*b.gap),span('y')/Math.max(1,b.last-b.first-8))*1.08;
  if(!Number.isFinite(distance)||distance<=0)return null;
  c.setRadiusImmediately?.(distance);commitCamera(c);
  projected=projectWheels(points);if(!projected)return null;
  const dx=innerWidth/2-(Math.min(...projected.map(p=>p.x))+Math.max(...projected.map(p=>p.x)))/2;
  const dy=(b.top+b.bottom-Math.min(...projected.map(p=>p.y))-Math.max(...projected.map(p=>p.y)))/2;
  const scale=2*Math.tan(v.camera.fov*Math.PI/360)*distance/((innerHeight+(v.viewportSetter?.__cur_offset__||0))*(v.camera.zoom||1));
  if(!Number.isFinite(scale))return null;
  const matrix=v.camera.matrixWorld?.elements;if(!matrix||matrix.length<11)return null;
  const right=center.clone(),up=center.clone();
  [right.x,right.y,right.z]=matrix.slice(0,3);[up.x,up.y,up.z]=matrix.slice(4,7);
  c.target.addScaledVector(right,-dx*scale).addScaledVector(up,dy*scale);commitCamera(c);
  projected=projectWheels(points);if(!projected)return null;
  if(b.inline)return projected;
  // 四轮身份决定左右列；不再以当前屏幕中线作 ±48px 的不连续判断。
  // 部分素材的 LF/RF 节点在世界空间镜像；仅在车头已朝上后取屏幕左右轮列。
  // 标签仍按车辆语义固定为左前/右前/左后/右后，不随起始视角重新分配。
  const left=bound(Math.min(...projected.map(p=>p.x))-b.gap,b.left,innerWidth/2-b.width/2-4);
  const rightX=bound(Math.max(...projected.map(p=>p.x))+b.gap,innerWidth/2+b.width/2+4,b.right);
  const frontY=(projected[0].y+projected[1].y)/2,rearY=(projected[2].y+projected[3].y)/2;
  const separation=bound(rearY-frontY,b.height+8,b.last-b.first);
  const middle=bound((frontY+rearY)/2,b.first+separation/2,b.last-separation/2);
  return [0,1,2,3].map(i=>({x:i%2?rightX:left,y:middle+(i<2?-1:1)*separation/2}));
}
function projectTires(){
  if(!tireView||!tireLabels||innerWidth<=0||innerHeight<=0)return;
  if(dashboardTires){
    // Send only the final axle positions. All animation stays inside the renderer.
    if(tireTransition)return;
    const {top,bottom}=tireBounds();
    const x=tireLabels.map(p=>p.x/innerWidth);
    const y=i=>((tireLabels[i].y+tireLabels[i+1].y)*.5-top)/(bottom-top);
    post({t:'tire-projection',id:dashboardTires.id,wheels:{left:Math.min(...x),right:Math.max(...x),front:y(0),rear:y(2)}});
    return;
  }
  post({t:'tires',opacity:tireOpacity,points:JSON.stringify(tireLabels.map((p,i)=>({key:tireKeys[i],x:p.x/innerWidth*100,y:p.y/innerHeight*100})))});
}
function cameraState(c){return {theta:c.getAzimuthalAngle?.(),phi:c.getPolarAngle?.(),radius:c.getDistance?.()||window.viewer?.camera?.position?.distanceTo?.(c.target)||radius,target:c.target?.clone?.(),enabled:c.enabled};}
function cameraAt(c,s){if(Number.isFinite(s.theta))c.setThetaImmediately?.(s.theta);if(Number.isFinite(s.phi))c.setPhiImmediately?.(s.phi);c.setRadiusImmediately?.(s.radius);if(s.target)c.target?.copy?.(s.target);c.update?.();}
function projectedCarFrame(camera,xLimit,yLimit){
  const box=carBounds();if(!box)return {scale:1,center:0};
  camera.updateMatrixWorld();
  let scale=0,left=Infinity,right=-Infinity;
  for(const x of [box.min.x,box.max.x])for(const y of [box.min.y,box.max.y])for(const z of [box.min.z,box.max.z]){
    const point=box.min.clone().set(x,y,z).project(camera);
    const xInFrame=point.x+(homeLens?.pan??0);
    const yInFrame=homeLens?(point.y+camera.projectionMatrix.elements[9])*homeLens.zoom/camera.zoom:point.y;
    left=Math.min(left,xInFrame);right=Math.max(right,xInFrame);
    scale=Math.max(scale,Math.abs(xInFrame)/xLimit,Math.abs(yInFrame)/yLimit);
  }
  return Number.isFinite(scale)&&scale>0?{scale,center:(left+right)/2}:{scale:1,center:0};
}
function fitPreviewCamera(){
  const v=window.viewer,c=v?.controls;
  if(!c?.setRadiusImmediately)return;
  const editing=configuredSurface==='wrap';
  if(editing){
    const box=carBounds();
    if(box&&c.target){box.getCenter(c.target);commitCamera(c);}
  }
  // 车身边缘随车型和取景宽高比变化，两次投影为左右与顶部留出余量。
  for(let i=0;i<2;i++){
    const {scale}=projectedCarFrame(v.camera,editing ? .94 : homeView ? .91 : .78,editing ? .79 : homeView ? .65 : .63);
    if(Math.abs(scale-1)<.04)break;
    radius=bound(radius*scale,editing ? (c.minDistance??7) : homeView ? 8 : 9.75,homeView?22:28);
    c.setRadiusImmediately(radius);commitCamera(c);
  }
}
let defaultOrbit=null, orbitZoom=1, preferredZoom=1, orbitFrame=0, motionIdle=0;
const surfaceOrbits=new Map();
const maxScalePercent=120;
function setModelScale(percent){
  // Orbit zoom is a distance multiplier. Keep the fitted radius and the current angles.
  const zoom=100/bound(percent,70,maxScalePercent);
  if(zoom===preferredZoom)return;
  preferredZoom=zoom;
  for(const memory of surfaceOrbits.values())memory.zoom=zoom;
  const v=window.viewer,c=v?.controls;
  if(!c||!defaultOrbit||configuredSurface==='wrap'||savedView)return;
  stopOrbit();
  orbitZoom=zoom;
  if(released&&canDraw())markMoving();
  placeOrbit(v,c,cameraState(c));
}
function configureCamera(){
  const controls=window.viewer?.controls;
  if(!controls)return;
  if(shared){
    if(savedView)finishTireView(controls);
    if(configuredSurface&&configuredSurface!=='wrap'&&defaultOrbit)surfaceOrbits.set(configuredSurface,{view:cameraState(controls),zoom:orbitZoom});
    configuredSurface=desiredSurface;
    homeView=configuredSurface==='home';appearanceView=!homeView;
    radius=homeView ? 11.5 : cfg.radius;offset=homeView ? .04 : 0;
    // Leave room for the floating mode and settings buttons above the roof.
    drop=homeView ? 18 : configuredSurface==='appearance' ? 10 : 0;
  }
  controls.minPolarAngle=.001;
  controls.maxPolarAngle=appearanceView?5*Math.PI/12:Math.PI/2;
  applyView(true);
  const view=cameraState(controls);
  if(view.phi>controls.maxPolarAngle)cameraAt(controls,{...view,phi:controls.maxPolarAngle});
  if(homeView||appearanceView)fitPreviewCamera();
  defaultOrbit=cameraState(controls);
  const memory=surfaceOrbits.get(configuredSurface);
  orbitZoom=memory?.zoom??(configuredSurface==='wrap'?1:preferredZoom);
  if(memory||orbitZoom!==1)placeOrbit(window.viewer,controls,memory?
    {...defaultOrbit,theta:memory.view.theta,phi:memory.view.phi}:defaultOrbit);
}
function scheduleSurface(){
  if(!shared||!released||desiredSurface===configuredSurface)return;
  stopOrbit();cancelAnimationFrame(surfaceFrame);
  surfaceFrame=requestAnimationFrame(()=>{
    if(canDraw()&&desiredSurface!==configuredSurface){configureCamera();redraw();}
  });
}
function orbitDistanceLimits(c){return {min:homeView ? 8 : c.minDistance ?? 7,max:Math.min(40,c.maxDistance??40)};}
function placeOrbit(v,c,view){
  const base=defaultOrbit.radius,{min,max}=orbitDistanceLimits(c);
  const next={...view,radius:base};
  let fit=base;
  if(homeView){
    cameraAt(c,next);
    applyHomeDrop(c);
    // 俯视时车身投影会变长，先留出完整取景，再应用缩放比例。
    const {scale,center}=projectedCarFrame(v.camera,.92,.78);
    fit*=Math.max(1,scale);
    // At a three-quarter angle the nearer bumper projects farther than the rear.
    // Ease the framing toward the projected center as the saved car size grows.
    const pan=center*Math.max(0,100/Math.max(preferredZoom,orbitZoom)-100)/(maxScalePercent-100);
    if(homeLens&&homeLens.pan!==pan){homeLens.pan=pan;frameHomeSky();}
  }
  const distance=bound(fit*(homeView?Math.max(orbitZoom,homeMaxZoom):orbitZoom),min,max);
  if(!homeView||Math.abs(distance-base)>.01)cameraAt(c,{...next,radius:distance});
  if(driveFrame)driveOrbit=cameraState(c);
  redraw();
}
function orbitCamera(azimuth,pitch,zoom=1){
  const v=window.viewer,c=v?.controls;
  if(!released||!defaultOrbit||!c||savedView||![azimuth,pitch,zoom].every(Number.isFinite)||zoom<=0)return;
  const view=cameraState(c), base=defaultOrbit.radius, {min,max}=orbitDistanceLimits(c);
  orbitZoom=bound(orbitZoom*zoom,homeView ? .7 : min/base,homeView ? 4 : max/base);
  placeOrbit(v,c,{...view,theta:view.theta+azimuth,phi:bound(view.phi+pitch,c.minPolarAngle,c.maxPolarAngle)});
}
function stopOrbit(){cancelAnimationFrame(orbitFrame);orbitFrame=0;}
function markMoving(wait=165){
  if(!appViewer)return;
  clearTimeout(motionIdle);
  if(!moving){moving=true;applyQuality()}
  motionIdle=setTimeout(()=>{
    moving=false;
    if(canDraw()){applyQuality();redraw()}
  },wait);
}
function releaseOrbit(azimuth,pitch){
  stopOrbit();
  const speed=Math.hypot(azimuth,pitch);
  if(reduced?.matches||!Number.isFinite(speed)||speed<.4||!released||savedView||!canDraw())return;
  const friction=20, maxSpeed=4.5, duration=.2;
  markMoving(duration*1000+95);
  const scale=Math.min(1,maxSpeed/speed)/friction;
  const began=performance.now();let previous=1;
  function step(now){
    if(!canDraw()){stopOrbit();return;}
    const elapsed=bound((now-began)/1000,0,duration);
    const decay=Math.exp(-friction*elapsed);
    const distance=(previous-decay)*scale;
    previous=decay;
    if(distance>0)orbitCamera(azimuth*distance,pitch*distance);
    orbitFrame=elapsed<duration?requestAnimationFrame(step):0;
  }
  orbitFrame=requestAnimationFrame(step);
}
function resetOrbit(animate,face){
  stopOrbit();
  const v=window.viewer,c=v?.controls;
  if(!released||!c||!defaultOrbit||savedView||!canDraw())return;
  const end={...defaultOrbit},start=cameraState(c),zoom=orbitZoom;
  if(configuredSurface!=='wrap'&&preferredZoom!==1){
    const {min,max}=orbitDistanceLimits(c);
    end.radius=bound(defaultOrbit.radius*preferredZoom,min,max);
  }
  if(face){
    const bounds=carBounds(),frame=bounds&&wrapFrame(face,bounds);
    if(!appearanceView||!frame)return;
    const direction=face==='top'?frame.v:frame.n;
    end.theta=Math.atan2(direction.x,direction.z);
    end.phi=face==='top'?c.minPolarAngle:c.maxPolarAngle;
    if(configuredSurface==='wrap'){
      cameraAt(c,end);
      const {min,max}=orbitDistanceLimits(c);
      end.radius=bound(end.radius*projectedCarFrame(v.camera,.93,.79).scale,min,max);
      cameraAt(c,start);
    }
  }
  const turn=Math.atan2(Math.sin(end.theta-start.theta),Math.cos(end.theta-start.theta));
  const tilt=end.phi-start.phi;
  function finish(){
    orbitFrame=0;orbitZoom=end.radius/defaultOrbit.radius;
    if(homeView&&preferredZoom<1)placeOrbit(v,c,end);
    else{cameraAt(c,end);if(driveFrame)driveOrbit=cameraState(c);redraw();}
  }
  if(!animate||reduced?.matches||Math.abs(turn)+Math.abs(tilt)+Math.abs(end.radius-start.radius)<.01){finish();return;}
  markMoving(315);
  const began=performance.now();
  function step(now){
    const progress=bound((now-began)/220,0,1);
    if(progress===1){finish();return;}
    const t=smoothStep(progress);
    orbitZoom=zoom+(end.radius/defaultOrbit.radius-zoom)*t;
    placeOrbit(v,c,{...start,theta:start.theta+turn*t,phi:start.phi+tilt*t});
    orbitFrame=requestAnimationFrame(step);
  }
  orbitFrame=requestAnimationFrame(step);
}
function transitionCamera(c,start,end,done,labels=tireLabels){
  cancelAnimationFrame(tireFrame);tireTransition=true;
  const fromLabels=tireLabels,fromOpacity=tireOpacity,toOpacity=tireView?1:0;
  const placeLabels=t=>{
    if(shared){if(t===1)tireLabels=labels;return;}
    if(labels&&fromLabels)tireLabels=labels.map((p,i)=>({x:fromLabels[i].x+(p.x-fromLabels[i].x)*t,y:fromLabels[i].y+(p.y-fromLabels[i].y)*t}));
    tireOpacity=fromOpacity+(toOpacity-fromOpacity)*t;projectTires();
  };
  const finish=()=>{cameraAt(c,end);placeLabels(1);tireFrame=0;tireTransition=false;done();};
  if(reduced?.matches||!start.target?.lerp||!Number.isFinite(start.theta)||!Number.isFinite(start.phi)){finish();return;}
  const began=performance.now();let last=-Infinity;const delta=Math.atan2(Math.sin(end.theta-start.theta),Math.cos(end.theta-start.theta));
  if(shared)markMoving(560);
  function step(now){
    const p=bound((now-began)/460,0,1);
    if(p===1){finish();return;}
    if(shared||now-last>=1000/30){
      last=now;
      const t=smoothStep(p);
      cameraAt(c,{theta:start.theta+delta*t,phi:start.phi+(end.phi-start.phi)*t,
        radius:start.radius+(end.radius-start.radius)*t,target:start.target.clone().lerp(end.target,t)});
      redraw();placeLabels(t);
    }
    tireFrame=requestAnimationFrame(step);
  }
  cameraAt(c,start);placeLabels(0);tireFrame=requestAnimationFrame(step);
}
function finishTireView(c){
  cancelAnimationFrame(tireFrame);
  tireFrame=0;tireTransition=false;tireView=false;tireLayoutKey='';tireLabels=null;tireOpacity=0;
  const restore=savedView;if(!restore)return;
  cameraAt(c,restore);
  c.minPolarAngle=restore.minPolar;c.maxDistance=restore.maxDistance;
  c.minAzimuthAngle=restore.minAzimuth;c.maxAzimuthAngle=restore.maxAzimuth;
  c.enableDamping=restore.damping;c.autoRotate=restore.autoRotate;c.enabled=restore.enabled;
  savedView=null;redraw();syncMotion();
}
function restoreTireView(c,start){
  if(savedView)transitionCamera(c,start,savedView,()=>finishTireView(c));
}
function unavailableTires(c){
  finishTireView(c);
  post(dashboardTires?{t:'tire-projection',id:dashboardTires.id,wheels:null}:{t:'tires',available:false});
}
function setTireView(on,force=false){
  const c=window.viewer?.controls;if(!c||!full)return;
  if(!on){if(savedView&&(tireView||force||!tireTransition)){tireView=false;restoreTireView(c,cameraState(c));}return;}
  const b=tireBounds(),key=JSON.stringify([radius,offset,drop,innerWidth,innerHeight,b]);
  if(tireView&&key===tireLayoutKey&&!force)return;
  stopOrbit();
  const points=wheelPoints(),initial=projectWheels(points);
  if(!b.valid||!initial)return unavailableTires(c);
  const start=cameraState(c);
  if(!savedView){
    savedView={...start,minPolar:c.minPolarAngle,maxDistance:c.maxDistance,minAzimuth:c.minAzimuthAngle,maxAzimuth:c.maxAzimuthAngle,damping:c.enableDamping,autoRotate:c.autoRotate};
    c.stopViewControl?.();c.enabled=false;c.autoRotate=false;c.enableDamping=false;
    // stopViewControl 不清除 SDK 的 sphericalDelta。无阻尼提交一次可消费并清空惯性，
    // 再还原快照；两次更新之间不绘制，避免这次消费造成可见的首帧跳动。
    commitCamera(c);cameraAt(c,start);
  }
  if(!b.inline&&!tireLabels){tireLabels=initial.map(p=>({x:bound(p.x,b.left,b.right),y:bound(p.y,b.first,b.last)}));tireOpacity=0;}
  c.minPolarAngle=.001;c.maxDistance=Infinity;c.minAzimuthAngle=-Infinity;c.maxAzimuthAngle=Infinity;
  const labels=fitTireCamera(points,b),end=cameraState(c);cameraAt(c,start);
  if(!labels)return unavailableTires(c);
  tireView=true;tireLayoutKey=key;
  transitionCamera(c,start,end,()=>{redraw();projectTires();},labels);
}
// Rotate visible tire meshes around their measured wheel centers. Some SDK
// exports attach the inner rolling pivots (wheelLF2 etc.) off-center, so
// rotateOnAxis() on those nodes makes the entire wheel orbit out of the arch.
// Rebuild each tire mesh from its bind pose with
// T(center) * R(axle, angle) * T(-center), the same way importedRollers()
// handles local models; steering pivots and calipers stay on the body.
function rollingWheels(){
  const nodes=wheelNodes();
  if(nodes.some(node=>!node?.matrixWorld)||new Set(nodes).size!==4)return null;
  const groups=['LF','RF','LR','RR'].map((key,i)=>window.car?.['wheel'+key]||nodes[i]);
  const centers=measuredWheelCenters();
  if(!centers)return null;
  const forward=centers[0].clone().add(centers[1]).sub(centers[2]).sub(centers[3]);
  if(!(forward.length()>2&&forward.length()<10))return null;
  forward.normalize();
  const axle=forward.clone().set(0,1,0).cross(forward).normalize();
  const result=[];
  for(let i=0;i<4;i++){
    const center=centers[i],radius=center.y,parts=[];
    groups[i]?.traverseVisible?.(part=>{
      if(!part?.geometry||!part?.material||!part.parent)return;
      if(/brake|caliper|卡钳|刹车|arch|fender|挡泥/i.test(part.name))return;
      if(!part.geometry.boundingBox)part.geometry.computeBoundingBox?.();
      const box=part.geometry.boundingBox?.clone().applyMatrix4(part.matrixWorld);
      if(!box||box.isEmpty())return;
      const c=box.getCenter(center.clone()),size=box.getSize(center.clone());
      if(size.y<radius*.45||Math.abs(Math.max(size.x,size.z)-size.y)>size.y*.35)return;
      if(Math.hypot(c.x-center.x,c.y-center.y,c.z-center.z)>radius*.5)return;
      const pivot=part.matrix.clone().makeTranslation(center.x,center.y,center.z);
      parts.push({part,local:pivot,bind:pivot.clone().invert().multiply(part.matrixWorld)});
    });
    if(!parts.length)return null;
    let angle=0;
    const sign=Math.sign(nodes[i].matrixWorld.determinant())||1;
    result.push({rate:sign/radius,turn:step=>{
      angle+=step;
      const turn=parts[0].part.matrix.clone().makeRotationAxis(axle,angle);
      for(const item of parts){
        item.part.matrixAutoUpdate=false;
        item.part.matrix.copy(item.part.parent.matrixWorld.clone().invert()).multiply(item.local)
          .multiply(turn).multiply(item.bind);
        item.part.matrixWorldNeedsUpdate=true;
      }
    }});
  }
  return result;
}
let driveLevel=0,driveFrame=0,driveTime=0,driveSpeed=0,driveDistance=0,wheels,driveOrbit=null;
// Re-anchor the lane direction to the measured axles when motion starts, in
// case the background plate was installed before the 3D model finished loading.
function syncTrackFrame(){
  const u=skyNode()?.material?.uniforms;
  if(!u?.trackFrame)return;
  const [lf,rf,lr,rr]=wheelPoints();
  if(!lf||!rf||!lr||!rr)return;
  const front=lf.clone().lerp(rf,.5),rear=lr.clone().lerp(rr,.5);
  const dx=rear.x-front.x,dz=rear.z-front.z,base=Math.hypot(dx,dz);
  if(!(base>1&&base<5))return;
  u.trackFrame.value.set([rear.x,rear.z,dx/base,dz/base]);
}
function updateTrackScroll(u){
  if(!u?.trackScroll)return;
  const scroll=u.trackScroll.value;
  u.road.value[1]=driveDistance%24;
  u.road.value[2]=driveFrame&&!u.trackProfile.value[3]?1:0;
  // Wrap the two periodic signals separately to preserve shader precision.
  const [back,,front,radius]=u.stage.value;
  if(!radius||back<0){scroll.fill(0);return;}
  const cycles=.39*u.panoramaSize.value[3]/(radius*(.985-Math.max(front,back)-.024));
  scroll[0]=(driveDistance*cycles)%1;
  scroll[1]=driveDistance%(2*Math.PI);
}
function driveTick(now){
  driveFrame=requestAnimationFrame(driveTick);
  // The 2D poster covers the iframe for the whole slide. Rendering WebGL at
  // 12fps behind it only competes with the WAAPI slide on WebKit's shared
  // main thread; pause redraws while gated and resume on the first frame after.
  if(transitionGate){ driveTime=now; return; }
  const interval=quality==='power'?1000/15:1000/20;
  // The vendor SDK may keep auto-rotating its orbit controls while the render
  // loop is active, which turns the whole scene (car + road + horizon) during
  // driving and makes the car look like it drives sideways. Hold the camera at
  // the angle captured when motion began; explicit user drags / resets update
  // driveOrbit through placeOrbit() / resetOrbit().
  const controls=window.viewer?.controls;
  if(driveOrbit&&controls&&!orbitFrame){
    const view=cameraState(controls);
    if(Math.abs(view.theta-driveOrbit.theta)>1e-4||Math.abs(view.phi-driveOrbit.phi)>1e-4||
       view.target&&driveOrbit.target&&view.target.distanceTo(driveOrbit.target)>1e-4)
      cameraAt(controls,driveOrbit);
  }
  const elapsed=now-driveTime;
  if(elapsed<interval-1)return;
  driveTime=now;
  const dt=Math.min(.08,elapsed/1000);
  driveSpeed+=(driveLevel*.09-driveSpeed)*(1-Math.exp(-dt*6));
  const step=driveSpeed*dt;
  driveDistance+=step;
  for(const wheel of wheels)wheel.turn(step*wheel.rate);
  updateTrackScroll(skyNode()?.material?.uniforms);
  redraw();
}
function syncMotion(){
  syncChargeFlow();
  if(driveLevel&&full&&released&&canDraw()&&inView&&!document.hidden&&!reduced?.matches&&
     (shared?desiredSurface==='home':homeView)&&!savedView&&!dashboardTires&&!tireView){
    if(wheels===undefined)wheels=rollingWheels()||[];
    if(!driveFrame){
      syncTrackFrame();
      const controls=window.viewer?.controls;
      if(controls?.autoRotate)controls.autoRotate=false;
      driveOrbit=controls?cameraState(controls):null;
      driveTime=performance.now();driveFrame=requestAnimationFrame(driveTick);
    }
    return;
  }
  if(!driveFrame)return;
  cancelAnimationFrame(driveFrame);driveFrame=0;driveSpeed=0;driveOrbit=null;
  updateTrackScroll(skyNode()?.material?.uniforms);
  if(canDraw()&&inView)redraw();
}
reduced?.addEventListener?.('change',()=>{
  if(reduced.matches)stopOrbit();
  if(pose.snapshot&&pose.demist)applyPose();
  syncMotion();
  if(savedView)setTireView(tireView,true);
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopOrbit();syncMotion();});
window.addEventListener('resize',()=>{
  cancelAnimationFrame(tireResizeFrame);
  // 包装层监听先于 SDK 注册；等 SDK 更新 viewport/aspect 后再计算投影。
    tireResizeFrame=requestAnimationFrame(()=>{
      tireResizeFrame=0;
      syncMotion();
      applyQuality();
      if(savedView&&canDraw()){frameHomeSky();setTireView(tireView,true);}
      else if(shared&&released&&canDraw()){
        // Opening or closing the settings panel changes the preview's aspect ratio.
        if(configuredSurface==='appearance'&&desiredSurface===configuredSurface){
          stopOrbit();configureCamera();
        }else{frameHomeSky();scheduleSurface();}
        redraw(true);
      }
    });
});
if(typeof IntersectionObserver==='function')new IntersectionObserver(entries=>{inView=entries.some(e=>e.isIntersecting);syncMotion()}).observe(document.documentElement);
let plateRequest=0,plateOriginal,plateCustom;
// The visible license face occupies only the middle strip of the square atlas.
// Exclude UVs on the holder and bevels when fitting the rectangular artwork.
function plateAtlas(image,material){
  let left=1,right=0,top=1,bottom=0;
  window.car.traverseVisible(node=>{
    const uv=node.material===material&&node.geometry?.attributes?.uv;
    if(!uv)return;
    for(let i=0;i<uv.count;i++){
      const x=uv.getX(i),y=uv.getY(i);
      if(y<.27||y>.73)continue;
      left=Math.min(left,x);right=Math.max(right,x);
      top=Math.min(top,1-y);bottom=Math.max(bottom,1-y);
    }
  });
  if(right-left<.7||bottom-top<.23){left=.04;right=.96;top=.33;bottom=.67;}
  left=Math.max(0,left);right=Math.min(1,right);
  const atlas=document.createElement('canvas');
  atlas.width=atlas.height=512;
  const ctx=atlas.getContext('2d');
  ctx.scale(512,512);
  ctx.drawImage(image,0,0,image.width,1,0,0,1,top);
  ctx.drawImage(image,0,image.height-1,image.width,1,0,bottom,1,1-bottom);
  ctx.drawImage(image,0,0,1,image.height,0,top,left,bottom-top);
  ctx.drawImage(image,image.width-1,0,1,image.height,right,top,1-right,bottom-top);
  ctx.drawImage(image,left,top,right-left,bottom-top);
  return atlas;
}
function applyPlate(data){
  const request=++plateRequest;
  const material=window.car?.litLicense_LeapLitMaterial,slot=material?.uniforms?.baseMap;
  if(!slot?.value)return;
  if(!plateOriginal)plateOriginal=slot.value;
  function replace(next){
    slot.value=next||plateOriginal;
    material.uniformsNeedUpdate=true;
    plateCustom?.dispose();plateCustom=next;
    redraw();
  }
  if(!data){if(plateCustom)replace(null);return;}
  if(typeof data!=='string'||data.length>1600000||!data.startsWith('data:image/png;base64,'))return;
  const image=new Image();
  image.onload=()=>{
    if(request!==plateRequest||image.width!==960||image.height!==280)return;
    const texture=new plateOriginal.constructor(plateAtlas(image,material));
    texture.flipY=plateOriginal.flipY;
    texture.needsUpdate=true;
    replace(texture);
  };
  image.onerror=()=>{if(request===plateRequest)replace(null)};
  image.src=data;
}
// The SDK's insert animation always ramps up additiveIntensity. Gate its glow
// independently so a connected, idle cable retains its ordinary base color.
const cableColors=new WeakMap();
let chargeAnimating=false;
function syncChargeFlow(){
  const viewer=window.viewer;
  const color=window.car?.__charger__?.lineMaterial?.uniforms?.additiveColor;
  const active=appliedPose.charger===1&&pose.charging===1;
  if(color?.value?.clone){
    if(!cableColors.has(color))cableColors.set(color,{lit:color.value,off:color.value.clone().multiplyScalar(0)});
    const colors=cableColors.get(color);
    const next=active?colors.lit:colors.off;
    if(color.value!==next){color.value=next;if(released&&canDraw())redraw();}
  }
  const animate=!!color&&active&&full&&released&&canDraw()&&inView&&!reduced?.matches&&!savedView&&!dashboardTires;
  if(animate!==chargeAnimating){
    chargeAnimating=animate;
    viewer?.setFPS?.(15,animate?Infinity:0,'LeapChargeFlow');
  }
}
const parts={
  lf:'handleDoorLFWindow',rf:'handleDoorRFWindow',lr:'handleDoorLRWindow',rr:'handleDoorRRWindow',
  doorLF:'handleLFDoor',doorRF:'handleRFDoor',doorLR:'handleLRDoor',doorRR:'handleRRDoor',
  trunk:'handleTrunk',mirrors:'handleRearViewWarmEffect',demist:'handleDemist',charger:'charger',
  bonnet:'handleBonnet',lowBeam:'handleLowBeamLight',
};
function applyPose(){
  const car=window.car,v=window.viewer;
  if(!full||!car||!v?.controls)return false;
  if(poseCar!==car){poseCar=car;appliedPose={}}
  const enabled=v.controls.enabled;v.controls.enabled=false;let changed=false;
  try{
    for(const [key,method] of Object.entries(parts)){
      const value=pose[key],windowPart=method.endsWith('Window');
      const known=Number.isFinite(value)&&(windowPart?value>=0&&value<=1:value===0||value===1);
      if(!known&&!pose.snapshot)continue;
      // A missing signal clears only a previously drawn effect, without a closing animation.
      const val=known&&(key!=='demist'||canDraw()&&!reduced?.matches)?value:0;
      if((appliedPose[key]??0)===val)continue;
      const instant=!known||!released||!!reduced?.matches;
      try{
        if(key==='charger'){
          // handleCharge takes over the camera and locks orbit gestures.
          const plug=car.__charger__,action=val?'charge':'uncharge';
          if(typeof plug?.[action]!=='function')continue;
          plug[action](instant);
        }else{
          if(typeof car[method]!=='function'||key==='demist'&&!car.fogglass_LeapGlassMaterial)continue;
          car[method](windowPart?val:val===1,instant);
        }
        appliedPose[key]=val;changed=true;
      }catch{/* Optional effects differ across SDK/trim versions. */}
    }
    syncChargeFlow();
    if(changed){car.update?.();v.setFPS?.(30,released?4600:120,"ha-state");redraw()}
    return true;
  }finally{v.controls.enabled=enabled;if(released&&!pose.snapshot){setTireView(!!dashboardTires||pose.tires===1);syncMotion();}}
}
let appearance=null, appliedAppearance=null, resolveAppearance;
const initialAppearance=new Promise(resolve=>{resolveAppearance=resolve});
async function applyAppearance(current, force=false){
  if(released&&!canDraw())return;
  const was=appliedAppearance;
  if(force||!was||was.background!==background||background==="night"&&was.floor!==nightFloor)await setBackground(background);
  if(current!==appearance||released&&!canDraw())return;
  if(force||!was||was.paint!==paint)setPaint(paint);
  if(force||was?.plate!==current?.plate)applyPlate(current?.plate);
  if(force||!was||was.quality!==quality){applyQuality();redraw()}
  if(!current||force||was?.wrap!==current.wrap||wrapApplying){
    const value=current?JSON.parse(current.wrap):wrapConfig;
    // Skip clearing an already unwrapped model. This otherwise submits an extra draw.
    if(value||wrapTexture||wrapConfig){wrapApplying++;try{await setWrap(value)}catch{}finally{wrapApplying--}}
  }
  if(current===appearance)appliedAppearance=current;
}
function updateVisibility(){
  if(pose.snapshot&&(pose.demist||appliedPose.demist))applyPose();
  if(!canDraw()){
    stopOrbit();
    if(!hostVisible&&shared&&savedView)finishTireView(window.viewer.controls);
    clearTimeout(motionIdle);moving=false;
  }else if(released){
    applyQuality();
    scheduleSurface();
    if(appearance&&appearance!==appliedAppearance)void applyAppearance(appearance);
    redraw(true);
  }
  syncMotion();
}
async function reveal(){
  if(released||revealing)return;
  revealing=true;
  if(appViewer&&!appearance)await Promise.race([initialAppearance,new Promise(resolve=>setTimeout(resolve,800))]);
  let applied;
  do{applied=appearance;await applyAppearance(applied,true)}while(applied!==appearance);
  applyPose();
  configureCamera();
  if(appViewer&&window.viewer?.controls?.autoRotate)window.viewer.controls.autoRotate=false;
  setTireView(pose.tires===1);await nextFrame();await nextFrame();redraw();projectTires();
  document.documentElement.classList.remove("pending");released=true;syncMotion();scheduleSurface();
  post({t:"ready",full,ms:performance.now()-started});
}
window.onFirstFrame=()=>{
  first=true;guardRenderer();applyQuality();post({t:"first",ms:performance.now()-started});
  if(c01Compat&&full&&!released)void reveal();
};
window.onFullCarLoaded=()=>{
  full=true;guardRenderer();clearTimeout(timeout);
  post({t:"full",ms:performance.now()-started});
  // C01 loads its trim table after starting the full-model worker.
  if(c01Compat&&!first)return;
  if(released)void applyAppearance(appearance,true).then(async()=>{
    await nextFrame();redraw();post({t:"ready",full:true,ms:performance.now()-started});
  });else void reveal();
};
window.addEventListener("message",ev=>{
  if(ev.source!==parent||ev.origin!==parentOrigin)return;
  const d=ev.data;if(!d||typeof d!=="object")return;
  if(d.t==='model-preview'&&appViewer&&shared){
    const initial=!previewEnabled;
    previewEnabled=d.enabled===true;captureStill(initial);
  }else if(d.t==='preview-now'&&appViewer&&shared){
    captureStill(true);
  }else if(d.t==='perf-probe'){
    setPerfProbe(d.enabled===true);
  }else if(d.t==='motion-gate'){
    // The 2D poster covers the iframe during the slide: never resize the WebGL
    // backing store here, or every transition reallocates the GPU buffer twice.
    transitionGate=d.active===true;
    driveTime=performance.now();
    // A readback on the very frame the Back slide finishes is felt as a
    // distinct hitch right at the end of the animation. Wait until the page
    // has been idle for 600ms before refreshing the resident still.
    if(!transitionGate&&previewPending){
      previewPending=false;
      clearTimeout(previewTimer);
      previewTimer=setTimeout(()=>{ if(!transitionGate&&canDraw())captureStill(true); },600);
    }
  }else if(d.t==="surface"&&shared&&['home','appearance','wrap'].includes(d.view)){
    if(d.view!=='home'){
      dashboardTires=null;
      if(savedView)finishTireView(window.viewer.controls);
    }
    desiredSurface=d.view;scheduleSurface();syncMotion();
  }else if(d.t==='model-scale'&&appViewer&&shared&&Number.isFinite(d.percent)){
    setModelScale(d.percent);
  }else if(d.t==='motion'&&appViewer&&Number.isInteger(d.level)&&d.level>=0&&d.level<=20){
    driveLevel=d.level;syncMotion();
  }else if(d.t==='tire-view'&&shared&&appViewer&&Number.isSafeInteger(d.id)){
    if(d.open===true&&desiredSurface==='home'&&Number.isFinite(d.top)&&Number.isFinite(d.bottom)){
      dashboardTires={id:d.id,top:d.top,bottom:d.bottom};
      syncMotion();
      if(!released||!full){post({t:'tire-projection',id:d.id,wheels:null});return;}
      setTireView(true,true);
    }else if(d.open===false){
      dashboardTires=null;
      setTireView(false);
      syncMotion();
    }
  }else if(d.t==="visibility"&&appViewer){
    const visible=d.visible===true;
    if(hostVisible!==visible){
      hostVisible=visible;updateVisibility();
    }
  }else if(d.t==="appearance"&&appViewer){
    if(typeof d.wrap!=="string"||!Object.hasOwn(bootColors,d.background)||!(d.paint===""||/^#[0-9a-f]{6}$/i.test(d.paint)))return;
    const floor=typeof d.floor==="string"&&/^#[0-9a-f]{6}$/i.test(d.floor)?d.floor:bootColors.night;
    if(appearance?.background===d.background&&appearance.floor===floor&&appearance.paint===d.paint&&appearance.quality===d.quality&&appearance.wrap===d.wrap&&appearance.plate===d.plate)return;
    appearance={...d,floor};background=d.background;nightFloor=floor;paint=d.paint;quality=d.quality==="power"?"power":"high";
    document.documentElement.style.setProperty("--boot-bg",background==="night"?nightFloor:bootColors[background]);
    resolveAppearance();
    if(released&&canDraw())void applyAppearance(appearance);
  }else if(d.t==="background"||d.t==="daynight"){
    background=d.t==="daynight"?(Number(d.v)===1?"night":"day"):String(d.name);
    if(!Object.hasOwn(bootColors,background))background="day";
    void setBackground(background).then(ok=>post({t:"ack",of:"background",ok}));
  }else if(d.t==="paint"){
    if(typeof d.hex!=="string"||(d.hex!==""&&!/^#[0-9a-f]{6}$/i.test(d.hex)))return;
    paint=d.hex;post({t:"ack",of:"paint",ok:setPaint(paint)});
  }
  else if(d.t==="vehicle"){pose=d;post({t:"ack",of:"vehicle",ok:applyPose()})}
  else if(d.t==="quality"){quality=d.name==="power"?"power":"high";post({t:"ack",of:"quality",ok:applyQuality()})}
  else if(d.t==="orbit"&&released&&canDraw()){stopOrbit();markMoving();orbitCamera(d.azimuth,d.pitch,d.zoom);}
  else if(d.t==="orbit-stop")stopOrbit();
  else if(d.t==="orbit-release")releaseOrbit(d.azimuth,d.pitch);
  else if(d.t==="orbit-reset")resetOrbit(d.animate===true);
  else if(d.t==='wrap-face'&&wrapSides.includes(d.face))resetOrbit(true,d.face);
  else if(d.t==='wrap'){try{void setWrap(JSON.parse(d.value)).then(ok=>post({t:'ack',of:'wrap',ok}),()=>post({t:'ack',of:'wrap',ok:false}))}catch{post({t:'ack',of:'wrap',ok:false})}}
  else if(d.t==="view"){
    if(Number.isFinite(d.radius)&&d.radius>0)radius=d.radius;
    if(Number.isFinite(d.offset))offset=d.offset;
    if(Number.isFinite(d.drop))drop=d.drop;
    if(released&&savedView){
      // 记住新尺寸下的普通取景；胎压过渡由同一个动画接管，不能被 applyView 抢写。
      savedView.radius=radius;
      if(savedView.target&&window.viewer.controls.__leapBaseY!==undefined)savedView.target.y=window.viewer.controls.__leapBaseY+drop/100*.335*radius;
      window.viewer.setOffsetVertical?.(offset*100);setTireView(tireView,true);
      post({t:'ack',of:'view',ok:true});
    }else post({t:"ack",of:"view",ok:released?applyView():true});
  }else if(d.t==="probe")post({t:"ack",of:"probe",version:WRAPPER_VERSION,full,first,released,
    hasPaint:!!window.car?.carPaint_CarPaintMaterial,hasSky:!!skyNode(),background,
    stateMethods:["handleDoorLFWindow","handleDoorRFWindow","handleDoorLRWindow","handleDoorRRWindow","handleTrunk"].filter(k=>typeof window.car?.[k]==="function")});
});
if(appViewer)post({t:"appearance-request"});
window.__api={setBackground,setPaint,setWrap,applyView,applyPose,redraw,sceneOf,skyNode,version:WRAPPER_VERSION};
const timeout=setTimeout(()=>{if(!full){if(first)void reveal();post({t:"err",msg:first?"完整模型未就绪，当前显示简化车模":"车模加载超时，请导出诊断检查素材完整性"})}},25000);
try{
  window.web3dPerformanceOptions={metricsEnabled:false,dynamicDprEnabled:true,transitionPixelRatioCap:1.25};
  const entry = c01Compat ? './index.c01-v1.js' : './index.js';
  await import(window.viewerAsset ? window.viewerAsset(entry) : entry + '?v=' + WRAPPER_VERSION);
  await window.newInit(JSON.stringify(cfg),JSON.stringify({width:innerWidth,height:innerHeight,energy:0,inland:0}));
}catch(e){clearTimeout(timeout);reportRuntimeError(e);post({t:"err",msg:"查看器初始化失败"})}
document.addEventListener("visibilitychange",()=>{
  if(appViewer)updateVisibility();
  else{syncMotion();if(document.hidden)window.onBackend?.();else window.onFrontend?.()}
});
