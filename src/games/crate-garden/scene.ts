import { Color, CylinderGeometry, Group, Mesh } from 'three';
import type { Direction, Game } from './engine';
import { MaterialMotion } from '../../shared/material-motion';
import { PixelBurst } from '../../shared/pixel-burst';
import { MiniScene } from '../../shared/mini-scene';
import { roundedBox, type Finish } from '../../shared/ceramic-look';
import { loadProp } from '../../shared/polyfork-prop';
import sackUrl from './grain-sack.glb?url';

type Point = { x: number; y: number };
type Part = { mesh: Mesh; x: number; y: number; z: number };
export type StepCue = 'move' | { blocked: Direction };
const vectors: Record<Direction, Point> = {
  n: { x: 0, y: -1 }, e: { x: 1, y: 0 }, s: { x: 0, y: 1 }, w: { x: -1, y: 0 },
};

/** Resolve a screen swipe against the current camera's two projected ground axes. */
export function swipeDirection(delta:Point,xAxis:Point={x:32,y:16},yAxis:Point={x:-32,y:16}):Direction|null {
  if(Math.hypot(delta.x,delta.y)<12)return null;
  const determinant=xAxis.x*yAxis.y-xAxis.y*yAxis.x;
  if(Math.abs(determinant)<1e-6)return null;
  const x=(delta.x*yAxis.y-delta.y*yAxis.x)/determinant;
  const y=(xAxis.x*delta.y-xAxis.y*delta.x)/determinant;
  return Math.abs(x)>Math.abs(y)?x>0?'e':'w':y>0?'s':'n';
}

/** Three.js miniature; puzzle rules stay independent of camera and picking. */
export class CrateScene {
  private mini:MiniScene;
  private game?:Game;
  private readonly motion: MaterialMotion;
  private readonly burst = new PixelBurst('landing');
  private readonly sackStand = new Group();
  private parts: Part[] = [];
  private crateParts: Part[] = [];
  private moving?: {
    dx: number;
    dy: number;
    crate?: Point;
    planted: boolean;
    blocked: boolean;
    elapsed: number;
    previous?: number;
    contact: boolean;
  };
  private pointers=new Set<number>();
  private multi=false;
  private press:{id:number;client:Point}|null=null;
  constructor(host:HTMLElement,private onDirection:(direction:Direction)=>void){
    this.mini=new MiniScene(host,this.clearInput,{look:'ceramic'});
    this.mini.effects.add(this.burst.object, this.sackStand);
    const burlap = new Color('#c5a674');
    void loadProp(sackUrl, color => color.lerp(burlap, .3)).then(sack => {
      sack.scale.setScalar(.52);
      sack.rotation.y = -.2;
      const stand = new Mesh(roundedBox(.55, .13, .52, .05), this.mini.material('#cf9a62', 'wood'));
      stand.castShadow = stand.receiveShadow = true;
      stand.position.set(-.045, -.065, 0);
      this.sackStand.add(stand, sack);
      this.mini.repaint();
    }).catch(() => { /* The puzzle still runs without the decoration. */ });
    this.motion = new MaterialMotion(this.animate, () => this.mini.repaint());
    this.mini.canvas.setAttribute('role','img');
    this.mini.canvas.setAttribute('aria-label','3D crate garden. Swipe or tap with one finger to move. Drag with two fingers to rotate, or pinch to zoom.');
    this.mini.canvas.addEventListener('pointerdown',this.down);
    this.mini.canvas.addEventListener('pointerup',this.up);
    this.mini.canvas.addEventListener('pointercancel',this.cancelInput);
    window.addEventListener('blur',this.cancelInput);
  }
  /** Points the tutorial finger at a tile, above its crate when there is one, or hides it. */
  pointAt(cell?:Point){if(cell)this.mini.showFinger(cell.x+.5,cell.y+.5,this.game?.crates.some(c=>c.x===cell.x&&c.y===cell.y)?.9:.05);else this.mini.hideFinger();}
  screenDirection(dir:Direction){const [x,y]=dir==='n'?[0,-1]:dir==='e'?[1,0]:dir==='s'?[0,1]:[-1,0];return this.mini.direction(x,y);}
  update(game:Game, cue?: StepCue) {
    this.cancelInput();
    this.motion.stop();
    this.burst.clear();
    this.moving = undefined;
    const previous = cue === 'move' ? game.history[game.history.length - 1] : undefined;
    const direction = previous?.direction ?? (typeof cue === 'object' ? cue.blocked : undefined);
    if (direction) {
      const crate = previous && game.crates.find((cell, i) =>
        cell.x !== previous.crates[i].x || cell.y !== previous.crates[i].y);
      const planted = !!crate && game.level.goals.some(goal => goal.x === crate.x && goal.y === crate.y);
      const { x: dx, y: dy } = vectors[direction];
      this.moving = { dx, dy, crate, planted, blocked: !previous, elapsed: 0, contact: false };
    }
    this.game=game;
    this.draw();
    if (this.moving) this.motion.refresh();
  }
  private clearInput=()=>{this.press=null;this.pointers.clear();this.multi=false;};
  cancelInput=()=>{this.clearInput();this.mini.cancelInput();};
  private down=(event:PointerEvent)=>{
    if(event.button!==0||this.mini.rotating||!this.game||this.game.status==='won')return;
    event.preventDefault();this.mini.canvas.setPointerCapture(event.pointerId);this.pointers.add(event.pointerId);
    if(this.pointers.size>1||this.multi){this.multi=true;this.press=null;return;}
    this.press={id:event.pointerId,client:{x:event.clientX,y:event.clientY}};
  };
  private up=(event:PointerEvent)=>{
    if(!this.pointers.has(event.pointerId))return;
    this.pointers.delete(event.pointerId);
    if(this.multi){if(!this.pointers.size)this.multi=false;this.press=null;return;}
    const press=this.press;this.press=null;
    if(!press||press.id!==event.pointerId||!this.game||this.mini.rotating)return;
    const {player}=this.game,origin=this.mini.project(player.x,player.y,0);
    const east=this.mini.project(player.x+1,player.y,0),south=this.mini.project(player.x,player.y+1,0);
    const direction=swipeDirection({x:event.clientX-press.client.x,y:event.clientY-press.client.y},
      {x:east.x-origin.x,y:east.y-origin.y},{x:south.x-origin.x,y:south.y-origin.y});
    if(direction){this.onDirection(direction);return;}
    const owner=this.mini.pick(press.client.x,press.client.y),match=owner?.match(/^tile:(\d+),(\d+)$/);
    const tile=match?{x:Number(match[1]),y:Number(match[2])}:this.mini.ground(press.client.x,press.client.y);
    if(!tile)return;
    const dx=Math.floor(tile.x)-player.x,dy=Math.floor(tile.y)-player.y;
    if(Math.abs(dx)+Math.abs(dy)===1)this.onDirection(dx===1?'e':dx===-1?'w':dy===1?'s':'n');
  };
  private box(x:number,y:number,w:number,h:number,bottom:number,top:number,color:string,owner?:string,finish:Finish='ceramic',radius=.07){
    return this.mini.box(x,y,x+w,y+h,bottom,top,color,owner,finish,radius);
  }
  private animate = (seconds: number) => {
    const move = this.moving;
    if (!move) return;
    if (move.previous !== undefined) move.elapsed += Math.min(.075, Math.max(0, seconds - move.previous));
    move.previous = seconds;
    const duration = move.blocked ? .12 : move.crate ? .19 : .12;
    const progress = seconds === 0 ? 1 : Math.min(1, move.elapsed / duration);
    const position = (parts: Part[], distance: number, lift = 0) => {
      for (const { mesh, x, y, z } of parts) {
        mesh.position.x = x + move.dx * distance;
        mesh.position.y = y + lift;
        mesh.position.z = z + move.dy * distance;
      }
    };
    const walk = move.blocked ? .1 * Math.sin(progress * Math.PI) : -((1 - progress) ** 2);
    // A push accelerates the crate after the gardener leans into it.
    position(this.parts, walk, move.blocked ? 0 : .055 * Math.sin(progress * Math.PI));
    position(this.crateParts, -(1 - progress * progress * (3 - 2 * progress)));
    if (progress < 1) return;
    if (seconds !== 0 && move.crate) {
      if (!move.contact) {
        move.contact = true;
        move.elapsed = duration;
        this.burst.start(move.crate.x + .5, .03, move.crate.y + .5,
          move.planted ? 'leaf' : 'dust', this.game?.pushes, move.planted ? 12 : 8);
      }
    if (this.burst.update((move.elapsed - duration) * 1.8)) return;
    }
    this.burst.clear();
    this.moving = undefined;
    this.motion.stop();
  };

  private draw(){
    const game=this.game;if(!game)return;
    const {width,height,walls,goals}=game.level,has=(cells:Point[],x:number,y:number)=>cells.some(c=>c.x===x&&c.y===y);
    // The sack rests on a little wooden step off the tray's near corner.
    this.sackStand.position.set(width + .62, -.11, height - .62);
    this.mini.clear();
    this.parts = [];
    this.crateParts = [];
    const m=this.mini;
    // The icon tray: honey wood slab under an ivory ceramic rim; the floor is cream ceramic.
    this.box(-.3,-.3,width+.6,height+.6,-.6,-.24,'#cf9a62',undefined,'wood',.14);
    this.box(width+.2,height-1,.75,.76,-.6,-.24,'#cf9a62',undefined,'wood',.12);
    this.box(-.22,-.22,width+.44,height+.44,-.26,-.03,'#f4e8d4',undefined,'ceramic',.12);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const goal=has(goals,x,y),filled=has(game.crates,x,y),owner=`tile:${x},${y}`;
      this.box(x+.02,y+.02,.96,.96,-.09,0,goal?'#f8efe2':(x+y)%2?'#efe2cc':'#f5ead8',owner,'ceramic',.04);
      // Goals are blush wells, like the icon; they turn sage once a crate fills them.
      if(goal)m.mesh(new CylinderGeometry(.31,.31,.024,40),m.material(filled?'#97b76a':'#e39a8f','matte'),x+.5,y+.5,.008,owner);
      if(has(walls,x,y)){
        this.box(x+.03,y+.03,.94,.94,-.05,.62,'#a1ad87',owner,'ceramic',.14);
        m.contact(x+.03,y+.03,x+.97,y+.97,0,.14,.22);
      }
    }
    for(const crate of game.crates){
      const {x,y}=crate,owner=`tile:${x},${y}`,onGoal=has(goals,x,y),wood=onGoal?'#9bae73':'#cf9a62',trim=onGoal?'#cad69e':'#e2b277';
      const part = (px: number, py: number, w: number, h: number, low: number, high: number, color: string, finish: Finish = 'wood', radius = .02) => {
        const mesh = this.box(px, py, w, h, low, high, color, owner, finish, radius);
        if (mesh && this.moving?.crate === crate) this.crateParts.push({ mesh, ...mesh.position });
        return mesh;
      };
      const body=part(x+.1,y+.1,.8,.8,.02,.7,wood,'wood',.07);
      if(body)m.shadowUnder(body,0,.3);
      part(x+.09,y+.09,.82,.82,.69,.78,trim,'wood',.04);
      part(x+.2,y+.2,.6,.6,.78,.8,wood);
      // Raised slats give the lid a tactile seed-crate construction.
      part(x+.43,y+.17,.14,.66,.8,.85,trim);
      part(x+.17,y+.43,.66,.14,.8,.85,trim);
      for(const u of [.16,.72]){
        part(x+u,y+.895,.1,.035,.08,.65,trim,'wood',.015);
        part(x+.895,y+u,.035,.1,.08,.65,trim,'wood',.015);
      }
      part(x+.22,y+.895,.56,.035,.27,.39,trim,'wood',.015);
      part(x+.895,y+.22,.035,.56,.33,.45,trim,'wood',.015);
      // Brass corner studs.
      for(const [u,v] of [[.11,.11],[.83,.11],[.11,.83],[.83,.83]])part(x+u,y+v,.06,.06,.71,.8,'#e0b562','metal',.03);
      if(onGoal)part(x+.36,y+.36,.28,.28,.85,.96,'#e9dd9e','ceramic',.06);
    }
    const {x,y}=game.player,owner=`tile:${game.player.x},${game.player.y}`;
    const part = (px: number, py: number, w: number, h: number, low: number, high: number, color: string, finish: Finish = 'ceramic', radius = .05) => {
      const mesh = this.box(px, py, w, h, low, high, color, owner, finish, radius);
      if (mesh && this.moving) this.parts.push({ mesh, ...mesh.position });
      return mesh;
    };
    part(x+.25,y+.3,.19,.4,0,.15,'#6e5442','wood',.04);part(x+.55,y+.3,.19,.4,0,.15,'#6e5442','wood',.04);
    const body=part(x+.25,y+.28,.5,.44,.14,.6,'#d98f8f','ceramic',.1);
    if(body)m.shadowUnder(body,0,.25);
    part(x+.19,y+.24,.62,.52,.18,.3,'#8fa3bd','ceramic',.05);
    part(x+.32,y+.32,.36,.36,.6,.91,'#f1cfa6','ceramic',.12);
    part(x+.16,y+.16,.68,.68,.9,.98,'#e3c27f','wood',.04);
    part(x+.29,y+.29,.42,.42,.98,1.15,'#ecd39a','wood',.08);
    this.mini.render();
  }
}
