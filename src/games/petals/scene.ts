import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { clueNeighbors, type Game } from './engine';
import { BoardGesture, type GestureAction, type TileHit } from '../../shared/gestures';
import { clampZoom, defaultYaw, dragPan, fitCamera } from '../../shared/camera';
import { MaterialMotion } from '../../shared/material-motion';
import { PixelBurst } from '../../shared/pixel-burst';
import { appendTouchCameraHint } from '../../shared/touch-camera-hint';
import { ceramicMaterial, roundedBox, type Finish } from '../../shared/ceramic-look';
import '../../shared/mini-scene.css';

const colors = ['#596fa2', '#558976', '#bc657a', '#8573ae', '#b07845', '#4e919c', '#7c7182', '#514454'];
const defaultTilt = Math.atan2(18, 20);
// Edge-on boards on a portrait phone have spare height, so look a little more from above for squarer tiles.
const edgeOnTilt = 1;
export type TileFeedback = TileHit & { kind: 'reveal' | 'flood' | 'flag' | 'unflag' | 'chord' };
const feedback = {
  reveal: { color: '#ba7896', reach: 1, count: 6 },
  flood: { color: '#ba7896', reach: 1.5, count: 10 },
  flag: { color: '#ba6888', reach: .95, count: 8 },
  unflag: { color: '#ba7896', reach: .85, count: 4 },
  chord: { color: '#aa7d43', reach: 1.55, count: 12 },
};
interface Batch {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  matrices: THREE.Matrix4[];
  hits: TileHit[];
}
export class BoardScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera();
  private board = new THREE.Group();
  private targets: THREE.Object3D[] = [];
  private ray = new THREE.Raycaster();
  private yaw = Math.PI / 4;
  private tilt = defaultTilt;
  private zoom = 1;
  private pan = new THREE.Vector3();
  private center = new THREE.Vector3();
  private bounds = new THREE.Box3();
  private observer: ResizeObserver;
  // The shelf-icon look (docs/art/ICON_STYLE.md): soft rounded satin blocks with a brass flag pin.
  private tile = roundedBox(.94, .34, .94, .1);
  private cap = roundedBox(.81, .05, .81, .024);
  private stud = new THREE.CylinderGeometry(.07, .07, .03, 16);
  private glyph = new THREE.PlaneGeometry(.63, .63);
  private pole = new THREE.CylinderGeometry(.024, .024, .62, 12);
  private knob = new THREE.SphereGeometry(.055, 16, 10);
  private flag = roundedBox(.33, .24, .05, .02);
  private flagBase = new THREE.CylinderGeometry(.1, .13, .045, 20);
  private mine = new THREE.IcosahedronGeometry(.23, 0);
  private spike = roundedBox(.08, .12, .08, .025);
  private fuse = roundedBox(.07, .14, .07, .02);
  private materials = new Map<string, THREE.Material>();
  private labelMaterials = new Map<string, THREE.MeshBasicMaterial>();
  private textures = new Map<string, THREE.CanvasTexture>();
  private dimmed = false;
  private gesture = new BoardGesture();
  private game?: Game;
  private active = -1;
  private hold?: ReturnType<typeof setTimeout>;
  private burst = new PixelBurst('mine');
  private chips = new PixelBurst();
  private rippleReach = 1;
  private ripple = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints([[-.4, -.4], [.4, -.4], [.4, .4], [-.4, .4]]
      .map(([x, z]) => new THREE.Vector3(x, 0, z))),
    new THREE.LineBasicMaterial({ color: '#9e6d83', transparent: true, depthWrite: false }),
  );
  private motion: MaterialMotion;
  private effectTime = 0;
  private lastEffectTime?: number;
  private lost = false;
  private exploded = false;
  private sun = new THREE.DirectionalLight('#ffeed8', 3.6);

  constructor(private host: HTMLElement, private action: (floor:number,index:number,flag:boolean,doubleTap?:boolean)=>void) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    // Same ceramic renderer and light as MiniScene's look: 'ceramic'.
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 3));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping; this.renderer.toneMappingExposure = .98;
    this.renderer.setClearColor(0xfaf8f5, 0);
    this.scene.environment = new THREE.PMREMGenerator(this.renderer).fromScene(new RoomEnvironment(), .04).texture;
    this.scene.environmentIntensity = .3;
    host.classList.add('mini-ceramic');
    host.append(this.renderer.domElement);
    appendTouchCameraHint(host);
    this.scene.add(new THREE.HemisphereLight('#fff3e2', '#c9a27a', .7));
    this.sun.position.set(-6, 12, 5); this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.bias = -.0004; this.sun.shadow.normalBias = .02;
    this.ripple.visible = false;
    this.scene.add(this.sun, this.board, this.burst.object, this.chips.object, this.ripple);
    this.motion = new MaterialMotion(this.animateEffect, () => {
      const shadows = this.renderer.shadowMap.autoUpdate;
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.render(this.scene, this.camera);
      this.renderer.shadowMap.autoUpdate = shadows;
    });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(200,200), new THREE.ShadowMaterial({opacity:.08}));
    ground.rotation.x = -Math.PI/2; ground.position.y = -.65; ground.receiveShadow = true; this.scene.add(ground);
    this.observer = new ResizeObserver(()=>this.resize()); this.observer.observe(host);
    host.addEventListener('pointerdown', this.down);
    host.addEventListener('pointermove', this.move);
    host.addEventListener('pointerup', this.up);
    host.addEventListener('pointercancel', this.cancel);
    host.addEventListener('contextmenu', e=>e.preventDefault());
    window.addEventListener('blur', this.cancel);
    host.addEventListener('wheel', e=>{
      e.preventDefault(); this.cancel(); this.changeZoom(this.zoom * Math.exp(-e.deltaY * .001));
    }, {passive:false});
  }
  /** Shared ceramic finishes; floors behind the active one get their own see-through copies. */
  private material(color:string,finish:Finish='ceramic') {
    const shared=ceramicMaterial(color,finish);
    if(!this.dimmed)return shared;
    const key=`${color}|${finish}`;
    if(!this.materials.has(key)){const dim=shared.clone();Object.assign(dim,{transparent:true,opacity:.3,depthWrite:false});this.materials.set(key,dim);}
    return this.materials.get(key)!;
  }
  private label(text:string,color:string) {
    const key=text+color;
    if(!this.textures.has(key)) {
      // 256px glyphs stay sharp at the ceramic look's 3x pixel ratio.
      const c=document.createElement('canvas');c.width=c.height=256;
      const ctx=c.getContext('2d')!;ctx.fillStyle=color;ctx.font=`bold ${text.length > 1 ? 110 : 172}px Arial`;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(text,128,138);
      const texture=new THREE.CanvasTexture(c);texture.colorSpace=THREE.SRGBColorSpace;texture.anisotropy=8;this.textures.set(key,texture);
    }
    const materialKey=key+(this.dimmed?':dim':'');
    if(!this.labelMaterials.has(materialKey)) this.labelMaterials.set(materialKey,new THREE.MeshBasicMaterial({map:this.textures.get(key),transparent:true,depthWrite:false,toneMapped:false,opacity:this.dimmed ? .35 : 1}));
    return this.labelMaterials.get(materialKey)!;
  }
  update(game:Game, active:number, exploded:boolean, inspected?:TileHit, action?:TileFeedback) {
    const hit = game === this.game && game.status === 'lost' && !this.lost ? game.exploded : undefined;
    if (game !== this.game || active !== this.active || exploded !== this.exploded) this.clearEffect();
    this.lost = game.status === 'lost';
    this.exploded = exploded;
    if(game!==this.game){this.pan.set(0,0,0);this.zoom=1;if(game.config.width!==this.game?.config.width){this.yaw=this.startYaw(game);this.tilt=this.yaw===0?edgeOnTilt:defaultTilt;}}
    if(game!==this.game||active!==this.active)this.cancel();
    this.game=game;this.active=active;
    const source=inspected&&game.cells[inspected.floor]?.[inspected.index]?.revealed&&!game.cells[inspected.floor][inspected.index].mine?inspected:undefined;
    const footprint=new Set(source?clueNeighbors(game,source.floor,source.index).map(p=>`${p.floor}:${p.index}`):[]);
    this.board.traverse(o=>{
      if(o instanceof THREE.InstancedMesh)o.dispose();
      else if(o instanceof THREE.Line){o.geometry.dispose();(o.material as THREE.Material).dispose();}
    });
    this.board.clear();this.targets=[];
    const {width,height,floors}=game.config;
    for(let f=0;f<floors;f++) {
      if(!exploded&&f!==active)continue;
      this.dimmed=f!==active;
      const floor=new THREE.Group();
      floor.position.set(exploded?(f-(floors-1)/2)*1.4:0,exploded?f*2.3:0,exploded?-(f-(floors-1)/2)*1.4:0);this.board.add(floor);
      // The icon tray: tiles rest on an ivory ceramic plate over a honey wood slab. Not pickable.
      for(const [pad,y0,y1,color,finish,radius] of [[.34,-.46,-.24,'#cf9a62','wood',.14],[.18,-.27,-.16,'#f4e8d4','ceramic',.1]] as const){
        const tray=new THREE.Mesh(roundedBox(width+pad*2,y1-y0,height+pad*2,radius),this.material(color,finish));
        tray.position.y=(y0+y1)/2;tray.receiveShadow=true;tray.castShadow=!this.dimmed;floor.add(tray);
      }
      const batches=new Map<string,Batch>();
      const add=(geometry:THREE.BufferGeometry,material:THREE.Material,x:number,y:number,z:number,hit?:TileHit,rx=0,rz=0)=>{
        const key=geometry.uuid+material.uuid;
        if(!batches.has(key))batches.set(key,{geometry,material,matrices:[],hits:[]});
        const batch=batches.get(key)!;
        batch.matrices.push(new THREE.Matrix4().compose(new THREE.Vector3(x,y,z),new THREE.Quaternion().setFromEuler(new THREE.Euler(rx,0,rz)),new THREE.Vector3(1,1,1)));
        if(hit)batch.hits.push(hit);
      };
      game.cells[f].forEach((cell,i)=>{
        const x=i%width-(width-1)/2,z=Math.floor(i/width)-(height-1)/2;
        const hit=game.exploded?.floor===f&&game.exploded.index===i;
        const mine=cell.mine&&(cell.revealed||game.status==='lost');
        add(this.tile,this.material(hit?'#c45a66':cell.revealed?'#e9dcc6':f===active?'#d98c88':'#ddaaa2'),x,0,z,f===active?{floor:f,index:i,revealed:cell.revealed&&!cell.mine}:undefined);
        const selected=source?.floor===f&&source.index===i,targeted=footprint.has(`${f}:${i}`);
        add(this.cap,this.material(hit?'#e8848c':selected?'#efcf94':targeted?'#b8dbe0':cell.revealed?'#f7eedf':f===active?'#e59d97':'#ebc3bb'),x,.19,z);
        if(selected||targeted){
          const corners=[[-.43,-.43],[.43,-.43],[.43,.43],[-.43,.43]].map(([dx,dz])=>new THREE.Vector3(x+dx,.235,z+dz));
          floor.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(corners),new THREE.LineBasicMaterial({color:selected?'#957035':'#477c90'})));
        }
        if(cell.flagged&&!mine){
          add(this.pole,this.material('#d8a955','metal'),x,.5,z);
          add(this.knob,this.material('#d8a955','metal'),x,.82,z);
          add(this.flag,this.material('#e8645a'),x+.18,.66,z);
          add(this.flagBase,this.material('#d8a955','metal'),x,.24,z);
        }else if(mine){
          add(this.mine,this.material('#5e5170','gloss'),x,.42,z);
          for(let a=0;a<4;a++)add(this.spike,this.material('#f1e4d2'),x+Math.cos(a*Math.PI/2)*.2,.44,z+Math.sin(a*Math.PI/2)*.2,undefined,0,a*Math.PI/2);
          add(this.fuse,this.material('#d8a955','metal'),x,.65,z);
        }else if(cell.revealed&&(cell.adjacent||cell.clueType==='above'||cell.clueType==='below')){
          const arrow=cell.clueType==='above'?'↑':cell.clueType==='below'?'↓':'';
          add(this.glyph,this.label(`${arrow}${cell.adjacent}`,arrow?'#615486':colors[cell.adjacent-1]??'#514454'),x,.225,z,undefined,-Math.PI/2);
        }else if(!cell.revealed)add(this.stud,this.material('#f3c4bc'),x,.23,z);
      });
      for(const batch of batches.values()){
        const mesh=new THREE.InstancedMesh(batch.geometry,batch.material,batch.matrices.length);
        batch.matrices.forEach((matrix,i)=>mesh.setMatrixAt(i,matrix));mesh.instanceMatrix.needsUpdate=true;
        mesh.computeBoundingBox();mesh.computeBoundingSphere();
        mesh.castShadow=!this.dimmed&&batch.geometry!==this.glyph;mesh.receiveShadow=true;
        if(batch.hits.length){mesh.userData.hits=batch.hits;this.targets.push(mesh);}
        floor.add(mesh);
      }
    }
    this.bounds.setFromObject(this.board);this.bounds.getCenter(this.center);
    const shadowExtent=Math.max(width,height)+floors*3;
    Object.assign(this.sun.shadow.camera,{left:-shadowExtent,right:shadowExtent,top:shadowExtent,bottom:-shadowExtent});this.sun.shadow.camera.updateProjectionMatrix();
    this.resize();
    const cue = hit ?? action;
    if (cue && (exploded || cue.floor === active)) {
      this.clearEffect();
      const offset = exploded ? (cue.floor - (floors - 1) / 2) * 1.4 : 0;
      const x = cue.index % width - (width - 1) / 2 + offset;
      const z = Math.floor(cue.index / width) - (height - 1) / 2 - offset;
      const y = (exploded ? cue.floor * 2.3 : 0) + .235;
      if (hit) this.burst.start(x, y, z, 'dust', cue.index, 10);
      else if (action) {
        const style = feedback[action.kind];
        this.rippleReach = style.reach;
        this.ripple.position.set(x, y, z);
        this.ripple.material.color.set(style.color);
        this.ripple.visible = true;
        this.chips.start(x, y, z, action.kind === 'flag' || action.kind === 'chord' ? 'spark' : 'dust',
          cue.index, style.count);
      }
      this.motion.refresh();
    }
  }

  private clearEffect() {
    this.motion.stop();
    this.burst.clear();
    this.chips.clear();
    this.ripple.visible = false;
    this.effectTime = 0;
    this.lastEffectTime = undefined;
  }

  private animateEffect = (seconds: number) => {
    if (seconds === 0) { this.clearEffect(); return; }
    if (this.lastEffectTime !== undefined) {
      this.effectTime += Math.min(.075, Math.max(0, seconds - this.lastEffectTime));
    }
    this.lastEffectTime = seconds;
    if (this.ripple.visible) {
      const progress = Math.min(1, this.effectTime / .22);
      this.ripple.visible = progress < 1;
      this.ripple.scale.setScalar(.68 + (this.rippleReach - .68) * (1 - (1 - progress) ** 3));
      this.ripple.material.opacity = .66 * (1 - progress) ** 2;
    }
    const impact = this.burst.update(this.effectTime);
    const chips = this.chips.update(this.effectTime * 2.4);
    if (!impact && !chips && !this.ripple.visible) this.clearEffect();
  };

  private resize(){
    const w=this.host.clientWidth,h=this.host.clientHeight;if(!w||!h||this.bounds.isEmpty())return;
    this.renderer.setSize(w,h);fitCamera(this.camera,this.bounds,this.center,this.yaw,this.zoom,this.pan,w/h,this.tilt);this.renderer.render(this.scene,this.camera);
  }
  private pick(x:number,y:number):TileHit|undefined{
    const r=this.host.getBoundingClientRect();this.ray.setFromCamera(new THREE.Vector2((x-r.left)/r.width*2-1,-(y-r.top)/r.height*2+1),this.camera);
    const hit=this.ray.intersectObjects(this.targets)[0];
    return hit?.instanceId===undefined?undefined:hit.object.userData.hits[hit.instanceId];
  }
  private changeZoom(value:number){this.zoom=clampZoom(value);if(this.zoom<=1)this.pan.set(0,0,0);this.resize();}
  private apply(action:GestureAction|undefined){
    if(!action)return;
    if(action.type==='drag'){
      if(this.zoom>1.05)this.pan.add(dragPan(this.camera,action.dx,action.dy,this.host.clientWidth,this.host.clientHeight));
      else this.yaw-=action.dx*.008;
      this.resize();
    }else if(action.type==='zoom'){
      if(action.orbit){
        this.yaw-=action.orbit.dx*.008;
        this.tilt=THREE.MathUtils.clamp(this.tilt+action.orbit.dy*.005,.35,1.25);
      }
      this.changeZoom(this.zoom*action.ratio);
    }
    else this.action(action.tile.floor,action.tile.index,action.type==='flag',action.type==='chord');
  }
  private down=(e:PointerEvent)=>{
    if(e.button!==0&&e.button!==2)return;
    e.preventDefault();this.host.setPointerCapture(e.pointerId);clearTimeout(this.hold);
    this.apply(this.gesture.down(e.pointerId,e.clientX,e.clientY,e.button,this.pick(e.clientX,e.clientY)));
    if(e.button===0)this.hold=setTimeout(()=>{const action=this.gesture.hold();this.apply(action);if(action)navigator.vibrate?.(15);},480);
  };
  private move=(e:PointerEvent)=>{this.apply(this.gesture.move(e.pointerId,e.clientX,e.clientY,e.pointerType==='touch'));};
  private up=(e:PointerEvent)=>{clearTimeout(this.hold);this.apply(this.gesture.up(e.pointerId));};
  private cancel=()=>{clearTimeout(this.hold);this.gesture.cancel();};
  cancelInput(){this.cancel();}
  private startYaw(game:Game){return defaultYaw(this.host.clientWidth/Math.max(1,this.host.clientHeight),game.config.width);}
  reset(){this.cancel();this.yaw=this.game?this.startYaw(this.game):Math.PI/4;this.tilt=this.yaw===0?edgeOnTilt:defaultTilt;this.zoom=1;this.pan.set(0,0,0);this.resize();}
}
