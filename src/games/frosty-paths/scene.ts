import * as THREE from 'three';
import type { Direction,Game } from './engine';
import { MiniScene } from '../../shared/mini-scene';
import { roundedBox } from '../../shared/ceramic-look';
import { MaterialMotion } from '../../shared/material-motion';
import { IceEffect,slidePoint,type Point } from './ice-effect';
import { PixelBurst } from '../../shared/pixel-burst';

export function swipeDirection(delta:Point,xAxis:Point,yAxis:Point):Direction|null{
  if(Math.hypot(delta.x,delta.y)<12)return null;
  const determinant=xAxis.x*yAxis.y-xAxis.y*yAxis.x;if(Math.abs(determinant)<1e-6)return null;
  const x=(delta.x*yAxis.y-delta.y*yAxis.x)/determinant,y=(xAxis.x*delta.y-xAxis.y*delta.x)/determinant;
  return Math.abs(x)>Math.abs(y)?x>0?'e':'w':y>0?'s':'n';
}

/** Rules advance immediately; sliding and ice particles are visual only. */
export class FrostScene {
  private mini:MiniScene;
  private motion:MaterialMotion;
  private ice?:IceEffect;
  private game?:Game;
  private logical?:Point;
  private slide?:{from:Point;to:Point;elapsed:number;last:number;duration:number;pickups:Point[]};
  private burst = new PixelBurst();
  private moves = 0;
  private effectTime = 0;
  private lastTime?: number;
  private burstAt = -Infinity;
  private landing?: Point;
  private pendingPickups: Point[] = [];
  private penguin:{mesh:THREE.Mesh;position:THREE.Vector3}[]=[];
  private pointers=new Set<number>();
  private multi=false;
  private press:{id:number;point:Point}|null=null;
  constructor(host:HTMLElement,private onMove:(direction:Direction)=>void){
    this.mini=new MiniScene(host,this.clearInput,{look:'ceramic'});
    this.mini.effects.add(this.burst.object);
    this.motion=new MaterialMotion(this.animate,()=>this.mini.repaint());
    this.mini.canvas.setAttribute('aria-label','3D ice puzzle. Swipe along the ice or tap beside the penguin to slide. Drag with two fingers to rotate the board.');
    this.mini.canvas.addEventListener('pointerdown',this.down);this.mini.canvas.addEventListener('pointerup',this.up);this.mini.canvas.addEventListener('pointercancel',this.cancelInput);
    window.addEventListener('blur',this.cancelInput);
  }
  /** Points the tutorial finger at an ice tile, or hides it. */
  pointAt(cell?:Point){if(cell)this.mini.showFinger(cell.x+.5,cell.y+.5,.2);else this.mini.hideFinger();}
  screenDirection(dir:Direction){const [x,y]=dir==='n'?[0,-1]:dir==='e'?[1,0]:dir==='s'?[0,1]:[-1,0];return this.mini.direction(x,y);}
  update(game:Game){
    this.cancelInput();const from=this.logical,to={...game.player};
    const forward = this.game === game && game.moves > this.moves;
    const previous = forward ? game.history.at(-1)?.collected ?? [] : [];
    const pickups = forward
      ? game.collected.filter(fish => !previous.some(point => point.x === fish.x && point.y === fish.y))
      : [];
    if (from) pickups.sort((a, b) =>
      Math.hypot(a.x - from.x, a.y - from.y) - Math.hypot(b.x - from.x, b.y - from.y));
    this.slide = this.game === game && from && game.moves >= this.moves && (from.x !== to.x || from.y !== to.y)
      ? { from, to, elapsed: 0, last: performance.now() / 1000, pickups,
        duration: Math.min(.29, .15 + Math.hypot(to.x - from.x, to.y - from.y) * .025) }
      : undefined;
    this.moves = game.moves;
    this.burst.clear();
    this.effectTime = 0;
    this.lastTime = undefined;
    this.burstAt = -Infinity;
    this.landing = undefined;
    this.pendingPickups = [];
    this.game=game;this.logical=to;this.draw();
  }
  private clearInput=()=>{this.press=null;this.pointers.clear();this.multi=false;};
  cancelInput=()=>{this.mini.cancelInput();};
  private down=(event:PointerEvent)=>{
    if(event.button!==0||!this.game||this.game.status==='won'||this.mini.rotating)return;
    event.preventDefault();this.mini.canvas.setPointerCapture(event.pointerId);this.pointers.add(event.pointerId);
    if(this.multi||this.pointers.size>1){this.multi=true;this.press=null;return;}
    this.press={id:event.pointerId,point:{x:event.clientX,y:event.clientY}};
  };
  private up=(event:PointerEvent)=>{
    if(!this.pointers.has(event.pointerId))return;this.pointers.delete(event.pointerId);
    if(this.multi){if(!this.pointers.size)this.multi=false;this.press=null;return;}
    const press=this.press;if(press?.id!==event.pointerId)return;this.press=null;
    const game=this.game;if(!game||this.mini.rotating)return;
    const a=this.mini.project(game.player.x,game.player.y),b=this.mini.project(game.player.x+1,game.player.y),c=this.mini.project(game.player.x,game.player.y+1);
    const dir=swipeDirection({x:event.clientX-press.point.x,y:event.clientY-press.point.y},{x:b.x-a.x,y:b.y-a.y},{x:c.x-a.x,y:c.y-a.y});
    if(dir){this.onMove(dir);return;}
    const owner=this.mini.pick(press.point.x,press.point.y),match=owner?.match(/^tile:(\d+),(\d+)$/);
    const tile=match?{x:Number(match[1]),y:Number(match[2])}:this.mini.ground(press.point.x,press.point.y);if(!tile)return;
    const dx=Math.floor(tile.x)-game.player.x,dy=Math.floor(tile.y)-game.player.y;
    if(Math.abs(dx)+Math.abs(dy)===1)this.onMove(dx===1?'e':dx===-1?'w':dy===1?'s':'n');
  };
  private animate=(seconds:number)=>{
    this.ice?.update(seconds);
    if (seconds === 0) {
      this.burst.clear();
      this.landing = undefined;
      this.pendingPickups = [];
    } else {
      if (this.lastTime !== undefined) this.effectTime += Math.min(.08, Math.max(0, seconds - this.lastTime));
      this.lastTime = seconds;
    }
    const slide = this.slide;
    if (slide) {
      if (seconds > 0) {
        slide.elapsed += Math.min(.08, Math.max(0, seconds - slide.last));
        slide.last = seconds;
      }
      const progress = seconds === 0 ? 1 : slide.elapsed / slide.duration;
      const point = slidePoint(slide.from, slide.to, progress);
      for (const part of this.penguin) {
        part.mesh.position.set(part.position.x + (point.x - slide.to.x), part.position.y,
          part.position.z + (point.y - slide.to.y));
      }
      if (seconds > 0) {
        const distance = Math.hypot(point.x - slide.from.x, point.y - slide.from.y);
        while (slide.pickups.length) {
          const fish = slide.pickups[0];
          if (progress < 1 && distance < Math.hypot(fish.x - slide.from.x, fish.y - slide.from.y)) break;
          this.pendingPickups.push(slide.pickups.shift()!);
        }
      }
      if (progress >= 1) {
        if (seconds > 0) this.landing = slide.to;
        this.slide = undefined;
      }
    }
    if (seconds > 0 && this.pendingPickups.length && this.effectTime - this.burstAt >= .14) {
      const {x,y} = this.pendingPickups.shift()!;
      this.burst.start(x + .5, .13, y + .5, 'spark', x + y * 17, 8);
      this.burstAt = this.effectTime;
    }
    if (this.landing && !this.pendingPickups.length && seconds > 0 && this.effectTime - this.burstAt >= .18) {
      const {x,y} = this.landing;
      this.burst.start(x + .5, .02, y + .5, 'ice', x + y * 17, 8);
      this.burstAt = this.effectTime;
      this.landing = undefined;
    }
    this.burst.update(this.effectTime - this.burstAt);
  };
  private draw(){
    const game=this.game;if(!game)return;
    const {width,height,rocks,goal,fish}=game.level,has=(cells:Point[],x:number,y:number)=>cells.some(c=>c.x===x&&c.y===y);
    this.mini.clear();this.penguin=[];
    const m=this.mini;
    // The icon tray: honey wood slab and ivory rim under glossy dusty-blue ice tiles.
    m.box(-.3,-.3,width+.3,height+.3,-.62,-.26,'#cf9a62',undefined,'wood',.14);
    m.box(-.22,-.22,width+.22,height+.22,-.28,-.1,'#f4e8d4',undefined,'ceramic',.1);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const owner=`tile:${x},${y}`;
      m.box(x+.025,y+.025,x+.975,y+.975,-.14,0,(x+y)%2?'#a1c3d9':'#b2d0e3',owner,'gloss',.08);
      if((x+y)%3===0){
        m.box(x+.23,y+.26,x+.65,y+.28,-.004,.006,'#d9ebf3',undefined,'matte',.004);
        m.box(x+.63,y+.27,x+.65,y+.48,-.004,.006,'#d9ebf3',undefined,'matte',.004);
      }
      if(has(rocks,x,y)){
        // A blue-grey stone under a soft snow cap, like the icon's snow mound.
        m.box(x+.08,y+.08,x+.92,y+.92,-.02,.4,'#9eafbb',owner,'ceramic',.16);
        m.box(x+.12,y+.1,x+.9,y+.9,.32,.55,'#fbf7ee',owner,'matte',.11);
        m.box(x+.23,y+.2,x+.72,y+.73,.5,.67,'#fffbf3',owner,'matte',.1);
        m.contact(x+.08,y+.08,x+.92,y+.92,0,.14,.26);
      }
    }
    const home=`tile:${goal.x},${goal.y}`;
    m.box(goal.x+.1,goal.y+.1,goal.x+.9,goal.y+.9,-.01,.05,'#7fb0c9',home,'gloss',.06);
    const ring=m.mesh(new THREE.TorusGeometry(.3,.04,12,40),m.material('#f6efe2'),goal.x+.5,goal.y+.5,.07,home);ring.rotation.x=Math.PI/2;
    m.mesh(new THREE.CylinderGeometry(.022,.022,.6,12),m.material('#e0b562','metal'),goal.x+.78,goal.y+.14,.35,home);
    m.box(goal.x+.79,goal.y+.13,goal.x+.98,goal.y+.17,.48,.64,'#e8806c',home,'ceramic',.015);
    m.mesh(new THREE.SphereGeometry(.04,12,8),m.material('#e0b562','metal'),goal.x+.78,goal.y+.14,.67,home);
    for(const item of fish)if(!has(game.collected,item.x,item.y)){
      // A coral fish with a brass eye, like the icon's fish token.
      const owner=`tile:${item.x},${item.y}`,body=new THREE.SphereGeometry(.18,24,14);body.scale(1.2,.45,.65);
      m.mesh(body,m.material('#ec8a70'),item.x+.53,item.y+.5,.16,owner);
      const tail=m.mesh(new THREE.ConeGeometry(.12,.18,16),m.material('#e27a62'),item.x+.3,item.y+.5,.16,owner);tail.rotation.z=-Math.PI/2;
      const eye=m.mesh(new THREE.SphereGeometry(.026,10,8),m.material('#e0b562','metal'),item.x+.65,item.y+.45,.2,owner);eye.castShadow=false;
      m.contact(item.x+.3,item.y+.38,item.x+.76,item.y+.62,0,.08,.22);
    }
    const {x,y}=game.player,owner=`tile:${x},${y}`;
    const add=(geometry:THREE.BufferGeometry,color:string,px:number,py:number,z:number,yaw=0)=>{
      const mesh=m.mesh(geometry,m.material(color),px,py,z,owner,yaw);mesh.castShadow=false;
      this.penguin.push({mesh,position:mesh.position.clone()});return mesh;
    };
    // A soft round ceramic penguin: charcoal body, ivory belly, honey feet and beak, blush scarf.
    for(const dx of [-.14,.14])add(roundedBox(.19,.07,.28,.03),'#e8b54a',x+.5+dx,y+.62,.06);
    const body=new THREE.SphereGeometry(.33,32,20);body.scale(1,1.5,.9);add(body,'#3f4752',x+.5,y+.5,.51);
    const belly=new THREE.SphereGeometry(.26,32,16);belly.scale(.9,1.2,.28);add(belly,'#f6efe0',x+.5,y+.755,.49);
    add(new THREE.SphereGeometry(.25,32,20),'#3f4752',x+.5,y+.5,.93);
    for(const dx of [-.1,.1])add(new THREE.SphereGeometry(.064,16,10),'#fff8e9',x+.5+dx,y+.705,.96);
    for(const dx of [-.1,.1])add(new THREE.SphereGeometry(.029,12,8),'#2f343c',x+.5+dx,y+.756,.96);
    const beak=add(new THREE.ConeGeometry(.095,.22,16),'#e8b54a',x+.5,y+.79,.88);beak.rotation.x=Math.PI/2;
    add(roundedBox(.48,.1,.48,.045),'#d98f8f',x+.5,y+.5,.76);
    add(roundedBox(.1,.28,.06,.025),'#e3a3a3',x+.7,y+.73,.63);
    for(const dx of [-.3,.3]){const wing=new THREE.SphereGeometry(.14,16,10);wing.scale(.55,1.5,.7);add(wing,'#3f4752',x+.5+dx,y+.5,.52);}
    this.ice=new IceEffect(this.mini,width,height);this.mini.render();this.motion.refresh();
  }
}
