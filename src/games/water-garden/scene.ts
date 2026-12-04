import * as THREE from 'three';
import { MiniScene } from '../../shared/mini-scene';
import { flow,pipePorts,type Game } from './engine';
import { arrivalTime, WaterEffect, waterDistances } from './water-effect';
import { MaterialMotion } from '../../shared/material-motion';

type Point={x:number;y:number};
/** A rounded lip for pots and the basin (a lathed ring; tori stay reserved for decorative water ripples). */
const rim=(radius:number,tube:number)=>new THREE.LatheGeometry(Array.from({length:13},(_,i)=>{const a=i/12*Math.PI*2;return new THREE.Vector2(radius+Math.cos(a)*tube,Math.sin(a)*tube);}),40);

/** Garden geometry and tap input stay separate from channel connectivity rules. */
export class WaterScene {
  private mini:MiniScene;
  private game?:Game;
  private water?:WaterEffect;
  private watered = new Set<string>();
  private moves = 0;
  private pulse?: { elapsed: number; last?: number };
  private arrivals: { ring: THREE.Mesh; material: THREE.MeshBasicMaterial;
    at: number; petals: { mesh: THREE.Mesh; x: number }[] }[] = [];
  private motion:MaterialMotion;
  private selected:string|null=null;
  private pointers=new Set<number>();
  private multi=false;
  private press:{id:number;client:Point;pipe?:string;dragged:boolean}|null=null;
  constructor(host:HTMLElement,private onSelect:(id:string)=>void,private onRotate:(id:string)=>void){
    this.mini=new MiniScene(host,this.clearInput,{look:'ceramic'});
    this.motion=new MaterialMotion(this.animate,()=>this.mini.repaint());
    this.mini.canvas.setAttribute('aria-label','3D water garden. Tap a channel tile to turn it. Drag with two fingers to rotate the board.');
    this.mini.canvas.addEventListener('pointerdown',this.down);
    this.mini.canvas.addEventListener('pointermove',this.move);
    this.mini.canvas.addEventListener('pointerup',this.up);
    this.mini.canvas.addEventListener('pointercancel',this.cancelInput);
    window.addEventListener('blur',this.cancelInput);
  }
  /** Points the tutorial finger at a channel, or hides it. */
  pointAt(cell?:{x:number;y:number}){if(cell)this.mini.showFinger(cell.x+.5,cell.y+.5,.16);else this.mini.hideFinger();}
  update(game:Game,selectedId:string|null){
    this.cancelInput();
    const forward = this.game === game && game.moves > this.moves;
    this.game=game;this.moves=game.moves;this.selected=selectedId;this.draw(forward);
  }
  private clearInput=()=>{this.press=null;this.pointers.clear();this.multi=false;};
  cancelInput=()=>{this.mini.cancelInput();};
  private pipeAt(point:Point){const id=this.mini.pick(point.x,point.y);return this.game?.pipes.some(pipe=>pipe.id===id)?id:undefined;}
  private down=(event:PointerEvent)=>{
    if(event.button!==0||this.mini.rotating||!this.game||this.game.status==='won')return;
    event.preventDefault();this.mini.canvas.setPointerCapture(event.pointerId);this.pointers.add(event.pointerId);
    if(this.multi||this.pointers.size>1){this.multi=true;this.press=null;return;}
    const client={x:event.clientX,y:event.clientY};this.press={id:event.pointerId,client,pipe:this.pipeAt(client),dragged:false};
  };
  private move=(event:PointerEvent)=>{const press=this.press;if(press?.id===event.pointerId&&Math.hypot(event.clientX-press.client.x,event.clientY-press.client.y)>8)press.dragged=true;};
  private up=(event:PointerEvent)=>{
    if(!this.pointers.has(event.pointerId))return;this.pointers.delete(event.pointerId);
    if(this.multi){if(!this.pointers.size)this.multi=false;this.press=null;return;}
    const press=this.press;if(!press||press.id!==event.pointerId)return;this.press=null;
    if(this.mini.rotating||!press.pipe||press.dragged||Math.hypot(event.clientX-press.client.x,event.clientY-press.client.y)>8)return;
    if(this.pipeAt({x:event.clientX,y:event.clientY})!==press.pipe)return;
    this.onSelect(press.pipe);this.onRotate(press.pipe);
  };
  private animate = (seconds: number) => {
    const pulse = this.pulse;
    if (pulse && seconds > 0) {
      if (pulse.last !== undefined) pulse.elapsed += Math.min(.08, Math.max(0, seconds - pulse.last)) * 1.2;
      pulse.last = seconds;
    }
    const elapsed = seconds === 0 ? Infinity : pulse?.elapsed ?? Infinity;
    this.water?.update(seconds, elapsed);
    for (const { ring, material, at, petals } of this.arrivals) {
      const t = elapsed - at;
      const active = t >= 0 && t < .42;
      const progress = active ? t / .42 : 1;
      ring.visible = active;
      ring.scale.setScalar(.28 + (1 - (1 - progress) ** 2) * 1.176);
      material.opacity = active ? .65 * (1 - progress) ** 2 : 0;
      const sway = active ? Math.sin(t * 24) * Math.exp(-t * 8) * .09 : 0;
      for (const { mesh, x } of petals) mesh.position.x = x + sway;
    }
    if (elapsed >= .9) this.pulse = undefined;
  };

  private draw(forward: boolean){
    const game=this.game;if(!game)return;
    const {width,height,source,flowers,rocks}=game.level,water=flow(game),has=(cells:Point[],x:number,y:number)=>cells.some(cell=>cell.x===x&&cell.y===y);
    const previous = this.watered;
    this.watered = new Set(water.watered.map(({x,y}) => `${x},${y}`));
    const distances = forward ? waterDistances(water.segments, source) : undefined;
    this.pulse = forward ? { elapsed: 0 } : undefined;
    this.arrivals = [];
    this.mini.clear();
    const m=this.mini;
    // The icon tray: honey wood slab under an ivory ceramic rim, with a cream garden floor.
    m.box(-.3,-.3,width+.3,height+.3,-.6,-.24,'#cf9a62',undefined,'wood',.14);
    m.box(-.22,-.22,width+.22,height+.22,-.26,-.06,'#f4e8d4',undefined,'ceramic',.12);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++)m.box(x+.02,y+.02,x+.98,y+.98,-.08,0,(x+y)%2?'#e8dbc2':'#f3e9d7',undefined,'ceramic',.03);
    for(const {x,y} of rocks){
      m.box(x+.12,y+.13,x+.88,y+.87,0,.3,'#b5ab9b',`rock:${x},${y}`,'matte',.13);
      m.box(x+.22,y+.23,x+.76,y+.74,.22,.42,'#c8bfaf',`rock:${x},${y}`,'matte',.12);
      m.contact(x+.12,y+.13,x+.88,y+.87,0,.12,.24);
    }
    for(const pipe of game.pipes){
      const {x,y,id}=pipe,ports=pipePorts(pipe),wet=has(water.wet,x,y);
      // A honey wood channel tile with sage ceramic banks, like the icon.
      m.box(x+.04,y+.04,x+.96,y+.96,0,.14,'#d3a46c',id,'wood',.06);
      m.box(x+.055,y+.055,x+.945,y+.945,.13,.155,'#c99a64',id,'wood',.02);
      m.contact(x+.04,y+.04,x+.96,y+.96,0,.1,.2);
      const borders=[.055,.36,.64,.945];
      for(let row=0;row<3;row++)for(let col=0;col<3;col++){
        const channel=(row===1&&col===1)||(row===0&&col===1&&ports.includes('n'))||(row===1&&col===2&&ports.includes('e'))||(row===2&&col===1&&ports.includes('s'))||(row===1&&col===0&&ports.includes('w'));
        if(!channel)m.box(x+borders[col],y+borders[row],x+borders[col+1],y+borders[row+1],.155,.28,'#a9b88c',id,'ceramic',.05);
        else if(wet)m.box(x+borders[col],y+borders[row],x+borders[col+1],y+borders[row+1],.155,.185,'#7ab4cf',id,'gloss',.01);
      }
      if(this.selected===id){
        for(const dy of [.025,.945])m.box(x+.025,y+dy,x+.975,y+dy+.03,.015,.065,'#d2a850',id,'metal',.012);
        for(const dx of [.025,.945])m.box(x+dx,y+.025,x+dx+.03,y+.975,.015,.065,'#d2a850',id,'metal',.012);
      }
    }
    this.water=new WaterEffect(this.mini,water.segments,source);
    for(const {x,y} of flowers){
      const watered=has(water.watered,x,y),owner=`flower:${x},${y}`,top=watered?.82:.67;
      // An ivory ceramic pot with a coral bloom and a brass heart once watered, like the icon.
      m.contact(x+.2,y+.2,x+.8,y+.8,0,.12,.28);
      m.mesh(new THREE.CylinderGeometry(.3,.23,.3,32),m.material('#f1e5d1'),x+.5,y+.5,.18,owner);
      m.mesh(rim(.28,.04),m.material('#f6ecdc'),x+.5,y+.5,.35,owner);
      m.mesh(new THREE.CylinderGeometry(.27,.27,.03,32),m.material(watered?'#6e5442':'#8a7258','matte'),x+.5,y+.5,.34,owner);
      m.box(x+.47,y+.47,x+.53,y+.53,.34,top,'#7f9b5e',owner,'moss',.025);
      m.box(x+.26,y+.44,x+.48,y+.55,.52,.59,watered?'#93ad78':'#a9ad8b',owner,'moss',.04);
      m.box(x+.52,y+.44,x+.74,y+.55,.61,.67,watered?'#93ad78':'#a9ad8b',owner,'moss',.04);
      const bloom: THREE.Mesh[] = [];
      for(let i=0;i<5;i++){
        const angle=i*Math.PI*2/5,geometry=new THREE.SphereGeometry(.14,20,12);geometry.scale(1,.45,1);
        bloom.push(m.mesh(geometry,new THREE.MeshStandardMaterial({color:watered?'#ec8a7e':'#cdb7b1',roughness:.5}),x+.5+Math.cos(angle)*.16,y+.5+Math.sin(angle)*.16,top,owner));
      }
      bloom.push(m.mesh(new THREE.SphereGeometry(.09,20,12),m.material(watered?'#e0b562':'#cbbd98',watered?'metal':'ceramic'),x+.5,y+.5,top+.05,owner));
      const cell = `${x},${y}`;
      const distance = distances?.get(cell);
      if (watered && !previous.has(cell) && distance !== undefined && this.arrivals.length < 3) {
        const material = new THREE.MeshBasicMaterial({ color: '#a8f5f0', transparent: true, depthWrite: false });
        const ring = this.mini.mesh(new THREE.TorusGeometry(.23, .014, 4, 16), material, x + .5, y + .5, .41);
        ring.rotation.x = Math.PI / 2;
        ring.castShadow = ring.receiveShadow = ring.visible = false;
        this.arrivals.push({ ring, material, at: arrivalTime(distance), petals: bloom.map(mesh => ({ mesh, x: mesh.position.x })) });
      }
    }
    const {x,y,dir}=source,owner='spring';
    // The spring: a round ivory basin of glossy water with a brass spout, like the icon's pool.
    m.contact(x+.13,y+.13,x+.87,y+.87,0,.12,.26);
    m.mesh(new THREE.CylinderGeometry(.38,.4,.26,40),m.material('#f3e9d8'),x+.5,y+.5,.13,owner);
    m.mesh(rim(.33,.06),m.material('#f6ecdc'),x+.5,y+.5,.29,owner);
    m.mesh(new THREE.CylinderGeometry(.31,.31,.02,40),m.material('#7ab4cf','gloss'),x+.5,y+.5,.265,owner);
    const offsets={n:[0,-.32],e:[.32,0],s:[0,.32],w:[-.32,0]} as const,[dx,dy]=offsets[dir];
    m.box(x+.5+dx-.11,y+.5+dy-.11,x+.5+dx+.11,y+.5+dy+.11,.17,.26,'#e0b562',owner,'metal',.04);
    m.mesh(new THREE.CylinderGeometry(.05,.06,.12,16),m.material('#e0b562','metal'),x+.5,y+.5,.32,owner);
    this.mini.render();this.motion.refresh();
  }
}
