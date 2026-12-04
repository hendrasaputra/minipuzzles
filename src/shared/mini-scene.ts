import * as THREE from 'three';
import { BoardGesture, type GestureAction } from './gestures';
import { clampZoom, fitCamera } from './camera';
import { appendTouchCameraHint } from './touch-camera-hint';
import { ceramicLighting, ceramicMaterial, contactGeometry, contactMaterial, resizeContact, glowMaterial, roundedBox, SUN_OFFSET, type Finish } from './ceramic-look';
import './mini-scene.css';

export interface Point { x:number;y:number }
export function screenArrow(dx:number,dy:number):string{return ['→','↘','↓','↙','←','↖','↑','↗'][(Math.round(Math.atan2(dy,dx)/(Math.PI/4))+8)%8];}
export function cameraPoint(camera:THREE.Camera,point:THREE.Vector3,rect:{left:number;top:number;width:number;height:number}):Point{
  const p=point.clone().project(camera);return{x:rect.left+(p.x+1)*rect.width/2,y:rect.top+(1-p.y)*rect.height/2};
}
/** Board labels grow (up to 1.6x) when the view makes them shorter than about 26 px, so digits stay readable on phones. */
export function labelScale(pixelsPerUnit:number,tilt:number):number{
  const height=.55*Math.sin(tilt)*pixelsPerUnit;
  return height>0?Math.min(1.6,Math.max(1,26/height)):1;
}
export function cameraGround(camera:THREE.Camera,x:number,y:number,rect:{left:number;top:number;width:number;height:number},height=0):Point|null{
  if(rect.width<=0||rect.height<=0)return null;
  const ray=new THREE.Raycaster();ray.setFromCamera(new THREE.Vector2((x-rect.left)/rect.width*2-1,1-(y-rect.top)/rect.height*2),camera);
  const hit=ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),-height),new THREE.Vector3());
  return hit?{x:hit.x,y:hit.z}:null;
}

/** Shared miniature camera; puzzle scenes own their geometry and game gestures. */
export class MiniScene {
  readonly canvas:HTMLCanvasElement;
  readonly camera=new THREE.OrthographicCamera();
  readonly effects = new THREE.Group();
  private renderer:THREE.WebGLRenderer;
  private scene=new THREE.Scene();
  private board=new THREE.Group();
  private geometry=new THREE.BoxGeometry(1,1,1);
  private materials=new Map<string,THREE.MeshLambertMaterial>();
  private labels:THREE.Mesh[]=[];
  private shapes:THREE.Mesh[]=[];
  private bounds=new THREE.Box3();
  private center=new THREE.Vector3();
  private ray=new THREE.Raycaster();
  private yaw=Math.PI/4;
  private tilt=Math.atan2(18,20);
  private zoom=1;
  private mode:'play'|'rotate'='play';
  private gesture=new BoardGesture();
  private pointers=new Set<number>();
  private multi=false;
  private controls:HTMLDivElement;
  private rotateButton:HTMLButtonElement;
  private playButton:HTMLButtonElement;
  private observer:ResizeObserver;
  private sun:THREE.DirectionalLight;
  private decals:THREE.Object3D[]=[];
  private followers:{plane:THREE.Mesh;target:THREE.Object3D;z:number;opacity:number;last:string}[]=[];
  /** The shelf-icon look (see ceramic-look.ts): rounded satin materials, soft light and contact shadows. Opt-in per game. */
  readonly ceramic:boolean;
  get rotating(){return this.mode==='rotate';}

  constructor(private host:HTMLElement,private onCancel:()=>void,options:{look?:'classic'|'ceramic'}={}){
    this.ceramic=options.look==='ceramic';
    this.renderer=new THREE.WebGLRenderer({alpha:true,antialias:true});
    // ponytail: ceramic boards allow 3x on phones for crisp edges; drop to 2 if older phones struggle.
    this.renderer.setPixelRatio(Math.min(devicePixelRatio||1,this.ceramic?3:2));
    this.renderer.shadowMap.enabled=true;this.renderer.shadowMap.type=THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace=THREE.SRGBColorSpace;
    this.canvas=this.renderer.domElement;this.canvas.setAttribute('role','img');
    this.canvas.setAttribute('aria-label','3D puzzle board. Choose Rotate to look around; choose Play to interact.');
    this.canvas.style.touchAction='none';host.append(this.canvas);
    this.scene.add(this.board,this.effects);
    if(this.ceramic){this.sun=ceramicLighting(this.renderer,this.scene).sun;host.classList.add('mini-ceramic');}
    else{
      this.scene.add(new THREE.AmbientLight('#fff7ec',2));
      this.sun=new THREE.DirectionalLight('#fff7e8',3);this.sun.castShadow=true;
      this.sun.shadow.mapSize.set(1024,1024);this.sun.shadow.bias=-.001;this.scene.add(this.sun,this.sun.target);
    }
    this.controls=document.createElement('div');this.controls.className='mini-camera';this.controls.setAttribute('role','group');this.controls.setAttribute('aria-label','Board camera');
    this.playButton=this.button('Play',()=>this.setMode('play'));
    this.rotateButton=this.button('Rotate',()=>this.setMode('rotate'));
    const reset=this.button('↺',()=>this.reset());reset.setAttribute('aria-label','Reset camera');
    this.host.append(this.controls);this.syncMode();
    appendTouchCameraHint(host);
    host.addEventListener('pointerdown',this.down,{capture:true});host.addEventListener('pointermove',this.move,{capture:true});
    host.addEventListener('pointerup',this.up,{capture:true});host.addEventListener('pointercancel',this.cancel,{capture:true});
    this.canvas.addEventListener('wheel',this.wheel,{passive:false});this.canvas.addEventListener('contextmenu',event=>event.preventDefault());
    host.addEventListener('keydown',this.key,{capture:true});window.addEventListener('blur',()=>this.cancelInput());
    this.observer=new ResizeObserver(()=>this.resize());this.observer.observe(host);
  }
  private button(label:string,action:()=>void){const button=document.createElement('button');button.type='button';button.textContent=label;button.onclick=action;this.controls.append(button);return button;}
  private syncMode(){this.playButton.setAttribute('aria-pressed',String(!this.rotating));this.rotateButton.setAttribute('aria-pressed',String(this.rotating));this.host.dataset.cameraMode=this.mode;this.canvas.style.cursor=this.rotating?'grab':'default';}
  setMode(mode:'play'|'rotate'){this.cancelInput();this.mode=mode;this.syncMode();this.host.focus({preventScroll:true});}
  reset(){this.cancelInput();this.yaw=Math.PI/4;this.tilt=Math.atan2(18,20);this.zoom=1;this.resize();}
  cancelInput(){this.gesture.cancel();this.pointers.clear();this.multi=false;this.onCancel();}
  clear(){
    for(const label of this.labels){label.geometry.dispose();const material=label.material as THREE.MeshBasicMaterial;material.map?.dispose();material.dispose();}
    for(const shape of this.shapes){if(!shape.geometry.userData.shared)shape.geometry.dispose();const materials=Array.isArray(shape.material)?shape.material:[shape.material];materials.forEach(material=>{if(!material.userData.shared)material.dispose();});}
    for(const decal of this.decals){decal.removeFromParent();if(decal instanceof THREE.Mesh){decal.geometry.dispose();(decal.material as THREE.Material).dispose();}else if(decal instanceof THREE.Sprite)decal.material.dispose();}
    this.shapes=[];this.labels=[];this.decals=[];this.followers=[];this.board.clear();
  }
  /** A material for custom meshes: the ceramic finish when this board uses that look, otherwise the classic matte one. */
  material(color:string,finish:Finish='ceramic'):THREE.Material{
    return this.ceramic?ceramicMaterial(color,finish):new THREE.MeshLambertMaterial({color,...(finish==='glow'?{emissive:color,emissiveIntensity:.45}:{})});
  }
  box(x0:number,y0:number,x1:number,y1:number,z0:number,z1:number,color:string,owner?:string,finish:Finish='ceramic',radius=.07){
    if(this.ceramic){
      const mesh=new THREE.Mesh(roundedBox(x1-x0,z1-z0,y1-y0,radius),ceramicMaterial(color,finish));mesh.position.set((x0+x1)/2,(z0+z1)/2,(y0+y1)/2);
      mesh.castShadow=true;mesh.receiveShadow=true;mesh.userData.owner=owner;this.board.add(mesh);return mesh;
    }
    let material=this.materials.get(color);if(!material){material=new THREE.MeshLambertMaterial({color});this.materials.set(color,material);}
    const mesh=new THREE.Mesh(this.geometry,material);mesh.position.set((x0+x1)/2,(z0+z1)/2,(y0+y1)/2);mesh.scale.set(x1-x0,z1-z0,y1-y0);
    mesh.castShadow=true;mesh.receiveShadow=true;mesh.userData.owner=owner;this.board.add(mesh);return mesh;
  }
  mesh(geometry:THREE.BufferGeometry,material:THREE.Material,x:number,y:number,z:number,owner?:string,yaw=0){
    const mesh=new THREE.Mesh(geometry,material);mesh.position.set(x,z,y);mesh.rotation.y=yaw;mesh.userData.owner=owner;mesh.castShadow=true;mesh.receiveShadow=true;
    if(owner===undefined)mesh.raycast=()=>{};
    this.board.add(mesh);this.shapes.push(mesh);return mesh;
  }
  private contactPlane(w:number,d:number,margin:number,opacity:number){
    const mesh=new THREE.Mesh(contactGeometry(w,d,margin),contactMaterial(opacity));
    mesh.rotation.x=-Math.PI/2;mesh.raycast=()=>{};mesh.renderOrder=1;
    this.effects.add(mesh);this.decals.push(mesh); // In effects, so the soft edge does not count toward the camera fit.
    return mesh;
  }
  /** Soft darkening around a raised footprint, so shapes sit on the board. `spread` is the width of the soft edge. Ceramic look only. */
  contact(x0:number,y0:number,x1:number,y1:number,z=0,spread=.22,opacity=.28){
    if(!this.ceramic)return;
    this.contactPlane(x1-x0,y1-y0,spread,opacity).position.set((x0+x1)/2,z+.004,(y0+y1)/2);
  }
  /**
   * A soft shadow at ground height `z` under a moving piece (train, robot, marble, rolling stone). Every frame it takes
   * the piece's real footprint, so a block lying down gets a long shadow, and it fades as the piece lifts. Ceramic look only.
   */
  shadowUnder(target:THREE.Object3D,z=0,opacity=.3){
    if(!this.ceramic)return;
    const plane=this.contactPlane(1,1,.18,opacity);
    this.followers.push({plane,target,z,opacity,last:''});this.follow();
  }
  private followBox=new THREE.Box3();
  /** Updates moving pieces' soft shadows. Returns true when a piece moved, so the sun's shadows need redrawing too. */
  private follow(){
    let moved=false;
    for(const f of this.followers){
      const box=this.followBox.setFromObject(f.target);
      if(box.isEmpty()||!f.target.visible||!f.target.parent){f.plane.visible=false;continue;}
      const key=[box.min.x,box.min.y,box.min.z,box.max.x,box.max.y,box.max.z].map(n=>n.toFixed(3)).join();
      if(key!==f.last){moved=true;f.last=key;}
      resizeContact(f.plane.geometry,box.max.x-box.min.x,box.max.z-box.min.z,.18);
      f.plane.position.set((box.min.x+box.max.x)/2,f.z+.004,(box.min.z+box.max.z)/2);
      f.plane.visible=true;
      (f.plane.material as THREE.MeshBasicMaterial).opacity=f.opacity*Math.max(0,1-Math.max(0,box.min.y-f.z)*1.5);
    }
    return moved;
  }
  /** A soft additive glow around a light source. Ceramic look only. */
  glow(x:number,y:number,z:number,size:number,color:string,opacity=.5){
    if(!this.ceramic)return;
    const sprite=new THREE.Sprite(glowMaterial(color,opacity));sprite.position.set(x,z,y);sprite.scale.setScalar(size);sprite.raycast=()=>{};
    this.effects.add(sprite);this.decals.push(sprite);return sprite;
  }
  label(text:string,x:number,y:number,z:number){
    const canvas=document.createElement('canvas');canvas.width=128;canvas.height=128;const ctx=canvas.getContext('2d');if(!ctx)return;
    ctx.font='bold 82px ui-monospace,monospace';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#fff9eb';ctx.fillText(text,64,67);
    const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;
    const mesh=new THREE.Mesh(new THREE.PlaneGeometry(.55,.55),new THREE.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1}));
    mesh.rotation.x=-Math.PI/2;mesh.position.set(x,z,y);mesh.raycast=()=>{};this.board.add(mesh);this.labels.push(mesh);return mesh;
  }
  render(){
    this.bounds.setFromObject(this.board);if(this.bounds.isEmpty())return;this.bounds.getCenter(this.center);
    this.sun.target.position.copy(this.center);this.sun.position.copy(this.center).add(this.ceramic?SUN_OFFSET:new THREE.Vector3(-6,14,5));
    const extent=Math.max(this.bounds.max.x-this.bounds.min.x,this.bounds.max.z-this.bounds.min.z)+2;
    Object.assign(this.sun.shadow.camera,{left:-extent,right:extent,top:extent,bottom:-extent,far:50});this.sun.shadow.camera.updateProjectionMatrix();this.resize();
  }
  private resize(){const w=this.host.clientWidth,h=this.host.clientHeight;if(!w||!h||this.bounds.isEmpty())return;
    this.renderer.setSize(w,h);fitCamera(this.camera,this.bounds,this.center,this.yaw,this.zoom,new THREE.Vector3(),w/h,this.tilt);const scale=labelScale(h/(this.camera.top-this.camera.bottom),this.tilt);for(const label of this.labels)label.scale.set(scale,scale,1);this.placeFinger();this.follow();this.renderer.render(this.scene,this.camera);this.host.dispatchEvent?.(new Event('camerachange'));
  }
  repaint(){
    // Sun shadows are redrawn only on frames where a piece moved; decorative loops (water, fire) reuse them.
    const moved=this.follow();
    const autoUpdate=this.renderer.shadowMap.autoUpdate;this.renderer.shadowMap.autoUpdate=moved;
    this.renderer.render(this.scene,this.camera);this.renderer.shadowMap.autoUpdate=autoUpdate;
  }
  private finger?:HTMLElement;private fingerAt?:[number,number,number];
  /** Shows a pulsing finger mark on a board point, for first-level tutorials. It follows the camera and never blocks taps. */
  showFinger(x:number,y:number,z=0){
    if(!this.finger){this.finger=document.createElement('div');this.finger.className='board-finger';this.finger.setAttribute('aria-hidden','true');this.host.append(this.finger);}
    this.fingerAt=[x,y,z];this.placeFinger();
  }
  hideFinger(){this.fingerAt=undefined;if(this.finger)this.finger.hidden=true;}
  private placeFinger(){
    const finger=this.finger,at=this.fingerAt;if(!finger||!at)return;
    const point=this.project(at[0],at[1],at[2]),rect=this.host.getBoundingClientRect();
    finger.hidden=false;finger.style.transform=`translate(${point.x-rect.left}px,${point.y-rect.top}px)`;
  }
  project(x:number,y:number,z=0):Point{return cameraPoint(this.camera,new THREE.Vector3(x,z,y),this.canvas.getBoundingClientRect());}
  direction(dx:number,dy:number):string{const a=this.project(this.center.x,this.center.z),b=this.project(this.center.x+dx,this.center.z+dy);return screenArrow(b.x-a.x,b.y-a.y);}
  ground(x:number,y:number,z=0){return cameraGround(this.camera,x,y,this.canvas.getBoundingClientRect(),z);}
  pick(x:number,y:number):string|undefined{
    const rect=this.canvas.getBoundingClientRect();if(!rect.width||!rect.height)return;
    this.ray.setFromCamera(new THREE.Vector2((x-rect.left)/rect.width*2-1,1-(y-rect.top)/rect.height*2),this.camera);this.board.updateMatrixWorld(true);
    return this.ray.intersectObjects(this.board.children,false)[0]?.object.userData.owner;
  }
  private apply(action:GestureAction|undefined){
    const orbit=action?.type==='drag'?action:action?.type==='zoom'?action.orbit:undefined;
    if(orbit){
      this.yaw-=orbit.dx*.008;
      this.tilt=THREE.MathUtils.clamp(this.tilt+orbit.dy*.005,.35,1.25);
    }
    if(action?.type==='zoom')this.zoom=clampZoom(this.zoom*action.ratio);
    if(orbit||action?.type==='zoom')this.resize();
  }
  private down=(event:PointerEvent)=>{
    const onBoard = event.target === this.canvas || (event.pointerType === 'touch'
      && (event.target as Element | null)?.closest('[data-board-input]'));
    if(event.button!==0||!onBoard)return;
    this.pointers.add(event.pointerId);
    this.gesture.down(event.pointerId,event.clientX,event.clientY,0);
    if(this.pointers.size>1&&!this.multi){
      this.multi=true;
      this.onCancel();
      // Take both pointers so the original touch can't click a board overlay on release.
      for(const pointer of this.pointers)if(pointer!==event.pointerId)this.canvas.setPointerCapture(pointer);
    }
    if(this.rotating||this.multi){
      event.preventDefault();
      event.stopImmediatePropagation();
      this.canvas.setPointerCapture(event.pointerId);
    }
  };
  private move=(event:PointerEvent)=>{
    if(!this.pointers.has(event.pointerId))return;
    const action=this.gesture.move(event.pointerId,event.clientX,event.clientY,event.pointerType==='touch');
    if(this.rotating||this.multi){event.preventDefault();event.stopImmediatePropagation();this.apply(action);}
  };
  private up=(event:PointerEvent)=>{
    if(!this.pointers.has(event.pointerId))return;
    const consume=this.rotating||this.multi;this.pointers.delete(event.pointerId);this.gesture.up(event.pointerId);if(!this.pointers.size)this.multi=false;
    if(consume){event.preventDefault();event.stopImmediatePropagation();}
  };
  private cancel=(event:PointerEvent)=>{
    if(!this.pointers.has(event.pointerId))return;
    const consume=this.rotating||this.multi;
    this.cancelInput();
    if(consume)event.stopImmediatePropagation();
  };
  private wheel=(event:WheelEvent)=>{event.preventDefault();this.cancelInput();this.zoom=clampZoom(this.zoom*Math.exp(-event.deltaY*.001));this.resize();};
  private key=(event:KeyboardEvent)=>{
    if(!this.rotating||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home'].includes(event.key))return;
    event.preventDefault();event.stopPropagation();if(event.key==='Home'){this.reset();return;}
    if(event.key==='ArrowLeft')this.yaw+=.15;if(event.key==='ArrowRight')this.yaw-=.15;
    if(event.key==='ArrowUp')this.tilt=Math.min(1.25,this.tilt+.1);if(event.key==='ArrowDown')this.tilt=Math.max(.35,this.tilt-.1);this.resize();
  };
}
