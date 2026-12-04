import * as THREE from 'three';
import { MiniScene } from '../../shared/mini-scene';
import { MaterialMotion } from '../../shared/material-motion';
import { trace, type Game } from './engine';
import { beamArrival, LaserLight } from './laser';
import { PixelBurst } from '../../shared/pixel-burst';
import { loadProp } from '../../shared/polyfork-prop';
import opticsTableUrl from './optics-table.glb?url';

type Point={x:number;y:number};
const turnDuration = .12;

/** Mirror turns are tap-only; the shared camera owns orbit, tilt and pinch. */
export class CrystalScene {
  private mini:MiniScene;
  private game?:Game;
  private laser?:LaserLight;
  private glint = new PixelBurst();
  private opticsMount?: THREE.Group;
  private lit = new Set<string>();
  private moves = 0;
  private pulse?: { elapsed: number; last?: number; target?: Point; arrival: number };
  private mirrorParts: { mesh: THREE.Mesh; yaw: number; from: number }[] = [];
  private motion:MaterialMotion;
  private selected:string|null=null;
  private pointers=new Set<number>();
  private multi=false;
  private press:{id:number;client:Point;mirror?:string;dragged:boolean}|null=null;
  constructor(host:HTMLElement,private onSelect:(id:string)=>void,private onRotate:(id:string)=>void){
    this.mini=new MiniScene(host,this.clearInput,{look:'ceramic'});
    this.mini.effects.add(this.glint.object);
    const brass = new THREE.Color('#bd9a65'), steel = new THREE.Color('#6b6875');
    void loadProp(opticsTableUrl, color => color.r > .5 ? brass : steel).then(asset => {
      const fixtures = asset.getObjectByName('optics')?.children[0];
      if (!fixtures) return;
      // The puzzle draws its own laser and uses only the physical mounts from the model.
      const bounds = new THREE.Box3().setFromObject(fixtures);
      const center = bounds.getCenter(new THREE.Vector3());
      fixtures.position.set(-center.x, -bounds.min.y, -center.z);
      this.opticsMount = new THREE.Group();
      this.opticsMount.add(fixtures);
      this.opticsMount.scale.setScalar(.74);
      this.mini.effects.add(this.opticsMount);
      this.positionOptics();
      this.mini.repaint();
    }).catch(() => { /* The existing emitter remains visible if the accessory cannot load. */ });
    this.motion=new MaterialMotion(this.animate,()=>this.mini.repaint());
    this.mini.canvas.setAttribute('aria-label','3D crystal puzzle. Tap a brass mirror to turn it. Drag with two fingers to rotate the board.');
    this.mini.canvas.addEventListener('pointerdown',this.down);
    this.mini.canvas.addEventListener('pointermove',this.move);
    this.mini.canvas.addEventListener('pointerup',this.up);
    this.mini.canvas.addEventListener('pointercancel',this.cancelInput);
    window.addEventListener('blur',this.cancelInput);

  }
  /** Points the tutorial finger at the top of a mirror, or hides it. */
  pointAt(cell?:Point){if(cell)this.mini.showFinger(cell.x+.5,cell.y+.5,1.02);else this.mini.hideFinger();}
  update(game:Game,selectedId:string|null){
    this.cancelInput();
    const forward = this.game === game && game.moves > this.moves;
    this.game=game;this.moves=game.moves;this.selected=selectedId;this.draw(forward);
  }
  private clearInput=()=>{this.press=null;this.pointers.clear();this.multi=false;};
  cancelInput=()=>{this.mini.cancelInput();};
  private mirrorAt(point:Point){const id=this.mini.pick(point.x,point.y);return this.game?.mirrors.some(mirror=>mirror.id===id)?id:undefined;}
  private down=(event:PointerEvent)=>{
    if(event.button!==0||this.mini.rotating||!this.game||this.game.status==='won')return;
    event.preventDefault();this.mini.canvas.setPointerCapture(event.pointerId);this.pointers.add(event.pointerId);
    if(this.multi||this.pointers.size>1){this.multi=true;this.press=null;return;}
    const client={x:event.clientX,y:event.clientY};
    this.press={id:event.pointerId,client,mirror:this.mirrorAt(client),dragged:false};
  };
  private move=(event:PointerEvent)=>{
    const press=this.press;if(!press||press.id!==event.pointerId)return;
    if(Math.hypot(event.clientX-press.client.x,event.clientY-press.client.y)>8)press.dragged=true;
  };
  private up=(event:PointerEvent)=>{
    if(!this.pointers.has(event.pointerId))return;
    this.pointers.delete(event.pointerId);
    if(this.multi){if(!this.pointers.size)this.multi=false;this.press=null;return;}
    const press=this.press;if(!press||press.id!==event.pointerId)return;this.press=null;
    if(this.mini.rotating||!press.mirror||press.dragged||Math.hypot(event.clientX-press.client.x,event.clientY-press.client.y)>8)return;
    if(this.mirrorAt({x:event.clientX,y:event.clientY})!==press.mirror)return;
    this.onSelect(press.mirror);this.onRotate(press.mirror);
  };
  private animate = (seconds: number) => {
    const pulse = this.pulse;
    if (pulse && seconds > 0) {
      if (pulse.last !== undefined) pulse.elapsed += Math.min(.08, Math.max(0, seconds - pulse.last));
      pulse.last = seconds;
    }
    const t = seconds === 0 ? Infinity : pulse?.elapsed ?? Infinity;
    this.laser?.update(seconds, t - turnDuration);
    const turn = Math.min(1, t / turnDuration);
    for (const { mesh, yaw, from } of this.mirrorParts) {
      mesh.rotation.y = yaw + (from - yaw) * (1 - turn) ** 2;
    }
    if (pulse?.target && t >= pulse.arrival && seconds > 0) {
      const { x, y } = pulse.target;
      this.glint.start(x + .5, .55, y + .5, 'spark', x + y * 17, 7);
      pulse.target = undefined;
    }
    if (seconds === 0) this.glint.clear();
    else if (pulse) this.glint.update(t - pulse.arrival);
    if (t >= 1.1) this.pulse = undefined;
  };

  private positionOptics() {
    if (!this.opticsMount || !this.game) return;
    const {x, y, dir} = this.game.level.source;
    const yaw = { n: Math.PI, e: Math.PI / 2, s: 0, w: -Math.PI / 2 }[dir];
    const side = { n: -.38, e: -.38, s: .38, w: .38 }[dir];
    this.opticsMount.rotation.y = yaw;
    this.opticsMount.position.set(x + .5 + Math.cos(yaw) * side, .165, y + .5 - Math.sin(yaw) * side);
  }

  private draw(forward: boolean){
    const game=this.game;if(!game)return;
    const {width,height,walls,crystals,source}=game.level,light=trace(game);
    const target = forward ? light.lit.find(({x,y}) => !this.lit.has(`${x},${y}`)) : undefined;
    this.lit = new Set(light.lit.map(({x,y}) => `${x},${y}`));
    this.glint.clear();
    this.mirrorParts = [];
    this.mini.clear();
    // The icon tray: honey wood under a raised ivory ceramic rim.
    const m=this.mini;
    m.box(-.3,-.3,width+.3,height+.3,-.6,-.24,'#cf9a62',undefined,'wood',.14);
    m.box(-.22,-.22,width+.22,height+.22,-.26,.1,'#f4e8d4',undefined,'ceramic',.12);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++)m.box(x+.02,y+.02,x+.98,y+.98,-.09,.115,(x+y)%2?'#efe3d1':'#f8eee0',undefined,'ceramic',.04);
    for(const {x,y} of walls){
      m.box(x+.07,y+.07,x+.93,y+.93,.1,.6,'#b4aac4',undefined,'ceramic',.12);
      m.contact(x+.07,y+.07,x+.93,y+.93,.115,.16,.24);
    }
    this.laser=new LaserLight(this.mini,light.segments,forward);
    this.pulse = forward ? { elapsed: 0, target,
      arrival: target ? turnDuration + beamArrival(light.segments, target) / this.laser.pulseSpeed : Infinity } : undefined;
    for(const {x,y} of crystals){
      const lit=light.lit.some(cell=>cell.x===x&&cell.y===y);
      // A sage pedestal holding a faceted, slightly see-through crystal that glows when lit.
      m.box(x+.16,y+.16,x+.84,y+.84,.115,.22,'#9fae8a',undefined,'ceramic',.06);
      m.contact(x+.16,y+.16,x+.84,y+.84,.115,.12,.22);
      const crystal=new THREE.MeshStandardMaterial({color:lit?'#c9b3ee':'#b9acd2',roughness:.18,transparent:true,opacity:.9,emissive:lit?'#9c7fd6':'#000000',emissiveIntensity:.55,flatShading:true});
      m.mesh(new THREE.CylinderGeometry(.22,.24,.42,6),crystal,x+.5,y+.5,.43,`crystal:${x},${y}`);
      m.mesh(new THREE.ConeGeometry(.22,.3,6),crystal,x+.5,y+.5,.79,`crystal:${x},${y}`);
      if(lit)m.glow(x+.5,y+.5,.6,1.5,'#c7a8ff',.55);
    }
    for(const mirror of game.mirrors){
      const {x,y,id,slash}=mirror,yaw=slash?Math.PI/4:-Math.PI/4;
      // A dusty-blue base, brass post and brass-framed mirror, like the icon.
      m.box(x+.15,y+.15,x+.85,y+.85,.115,.24,this.selected===id?'#e0c27a':'#8fa3bd',id,'ceramic',.06);
      m.contact(x+.15,y+.15,x+.85,y+.85,.115,.12,.22);
      m.box(x+.43,y+.43,x+.57,y+.57,.24,.36,'#e0b562',id,'metal',.04);
      const disc = new THREE.CylinderGeometry(.34,.34,.07,40); disc.rotateX(Math.PI/2);
      const frame = m.mesh(new THREE.TorusGeometry(.37,.055,12,48),m.material('#e0b562','metal'),x+.5,y+.5,.72,id,yaw);
      const glass = m.mesh(disc,m.material('#dfeaf0','gloss'),x+.5,y+.5,.72,id,yaw);
      if (forward && id === game.history.at(-1)) {
        const from = -yaw;
        frame.rotation.y = glass.rotation.y = from;
        this.mirrorParts.push({ mesh: frame, yaw, from }, { mesh: glass, yaw, from });
      }
      if(this.selected===id){
        for(const dy of [.07,.9])m.box(x+.07,y+dy,x+.93,y+dy+.03,.115,.145,'#c19944',id,'metal',.01);
        for(const dx of [.07,.9])m.box(x+dx,y+.07,x+dx+.03,y+.93,.115,.145,'#c19944',id,'metal',.01);
      }
    }
    const {x,y,dir}=source;
    // The emitter: an ivory lamp on a sage base with a glowing brass lens.
    m.box(x+.16,y+.16,x+.84,y+.84,.115,.24,'#9fae8a',undefined,'ceramic',.06);
    m.contact(x+.16,y+.16,x+.84,y+.84,.115,.12,.22);
    m.box(x+.25,y+.25,x+.75,y+.75,.24,.66,'#f3e9da',undefined,'ceramic',.14);
    const offsets={n:[0,-.29],e:[.29,0],s:[0,.29],w:[-.29,0]} as const,[dx,dy]=offsets[dir];
    m.box(x+.5+dx-.12,y+.5+dy-.12,x+.5+dx+.12,y+.5+dy+.12,.36,.6,'#ffd98a',undefined,'glow',.08);
    m.glow(x+.5+dx*1.3,y+.5+dy*1.3,.5,.7,'#ffb347',.4);
    this.positionOptics();
    this.mini.render();this.motion.refresh();
  }
}
