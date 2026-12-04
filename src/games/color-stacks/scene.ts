import * as THREE from 'three';
import { roundedBox } from '../../shared/ceramic-look';
import { MiniScene } from '../../shared/mini-scene';
import { MaterialMotion } from '../../shared/material-motion';
import { PixelBurst } from '../../shared/pixel-burst';
import { sorted, type Game, type Move } from './engine';

export const palette = [
  { name: 'Coral', mark: 'C', paint: '#c9705f' },
  { name: 'Blue', mark: 'B', paint: '#5f8fb4' },
  { name: 'Green', mark: 'G', paint: '#7e9a64' },
  { name: 'Purple', mark: 'P', paint: '#8f74a6' },
  { name: 'Yellow', mark: 'Y', paint: '#c18d3a' },
];

export function stackName(index: number): string {
  return String.fromCharCode(65 + index);
}

const pitch = 1.17;
const blockHeight = .53;
const travelTime = .20;
const settleTime = .10;

function stackPoint(game: Game, index: number) {
  const columns = Math.min(4, game.stacks.length);
  const row = Math.floor(index / columns);
  const count = Math.min(columns, game.stacks.length - row * columns);
  return [(index % columns + (columns - count) / 2) * pitch + .57, row * pitch + .57] as const;
}

export class StackScene {
  private readonly mini: MiniScene;
  private readonly motion: MaterialMotion;
  private press?: { id: number; x: number; y: number; owner: string };
  private readonly dust = new PixelBurst();
  private moving?: {
    mesh: THREE.Mesh; from: THREE.Vector3; to: THREE.Vector3;
    elapsed: number; previous?: number; landed: boolean; sorted: boolean;
    /** The landing stack's top letter, hidden until the block arrives. */
    mark?: THREE.Object3D;
  };

  constructor(host: HTMLElement, onStack: (index: number) => void) {
    this.mini = new MiniScene(host, this.cancelInput, { look: 'ceramic' });
    this.motion = new MaterialMotion(this.animate, () => this.mini.repaint());
    this.mini.effects.add(this.dust.object);
    const canvas = this.mini.canvas;
    canvas.setAttribute('aria-label', '3D colored stacks. Tap a source stack, then a destination.');
    canvas.addEventListener('pointerdown', event => {
      if (this.mini.rotating || event.button !== 0) return;
      const owner = this.mini.pick(event.clientX, event.clientY);
      if (owner === undefined) return;
      canvas.setPointerCapture(event.pointerId);
      this.press = { id: event.pointerId, x: event.clientX, y: event.clientY, owner };
    });
    canvas.addEventListener('pointermove', event => {
      const press = this.press;
      if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) {
        this.cancelInput();
      }
    });
    canvas.addEventListener('pointerup', event => {
      const press = this.press;
      this.cancelInput();
      if (press?.id !== event.pointerId || this.mini.rotating
        || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) return;
      if (this.mini.pick(event.clientX, event.clientY) === press.owner) onStack(Number(press.owner));
    });
    canvas.addEventListener('pointercancel', this.cancelInput);
  }

  cancelInput = () => { this.press = undefined; };

  /** Points the tutorial finger at the top of a stack, or hides it. */
  pointAt(game: Game, index?: number) {
    if (index === undefined) return this.mini.hideFinger();
    const [x, y] = stackPoint(game, index);
    this.mini.showFinger(x, y, .1 + blockHeight * game.stacks[index].length);
  }

  private animate = (time: number) => {
    const moving = this.moving;
    if (!moving) return;
    if (time === 0) {
      moving.mesh.position.copy(moving.to);
      moving.mesh.scale.y = 1;
      if (moving.mark) moving.mark.visible = true;
      this.dust.clear();
      this.moving = undefined;
      this.motion.stop();
      return;
    }
    if (moving.previous !== undefined) moving.elapsed += Math.min(.075, Math.max(0, time - moving.previous));
    moving.previous = time;
    const progress = Math.min(1, moving.elapsed / travelTime);
    const eased = progress * progress * (3 - 2 * progress);
    moving.mesh.position.lerpVectors(moving.from, moving.to, eased);
    moving.mesh.position.y += .32 * Math.sin(eased * Math.PI);
    if (progress < 1) return;

    const landedTime = moving.elapsed - travelTime;
    const bottom = moving.to.y - (blockHeight - .023) / 2;
    if (!moving.landed) {
      moving.landed = true;
      if (moving.mark) moving.mark.visible = true;
      this.dust.start(moving.to.x, bottom, moving.to.z, moving.sorted ? 'spark' : 'dust', 5, moving.sorted ? 8 : 5);
    }
    const settle = Math.min(1, landedTime / settleTime);
    moving.mesh.scale.y = 1 - .08 * Math.sin(Math.PI * settle) * (1 - settle);
    moving.mesh.position.y = bottom + (blockHeight - .023) * moving.mesh.scale.y / 2;
    if (!this.dust.update(landedTime)) {
      this.moving = undefined;
      this.motion.stop();
    }
  };

  draw(game: Game, selected: number, move?: Move) {
    this.cancelInput();
    this.motion.stop();
    this.moving = undefined;
    this.dust.clear();
    this.mini.clear();
    const columns = Math.min(4, game.stacks.length);
    const rows = Math.ceil(game.stacks.length / columns);
    const point = (index: number) => stackPoint(game, index);
    const m = this.mini, width = columns * pitch, depth = rows * pitch + .05;
    // The icon tray: an ivory ceramic rim on a honey wood board.
    m.box(-.3, -.3, width + .3, depth + .3, -.5, -.18, '#cf9a62', undefined, 'wood', .14);
    m.box(-.12, -.12, width + .12, depth + .12, -.2, 0, '#f4e8d4', undefined, 'ceramic', .1);
    game.stacks.forEach((stack, index) => {
      const [x, y] = point(index);
      const owner = String(index);
      m.box(x - .49, y - .48, x + .49, y + .48, 0, .08,
        index === selected ? '#e0b562' : sorted(stack, game.level.capacity) ? '#a9bb8e' : '#e4cfae', owner,
        index === selected ? 'metal' : 'ceramic', .06);
      m.contact(x - .49, y - .48, x + .49, y + .48, 0, .1, .2);
      m.box(x - .22, y + .36, x + .22, y + .65, .08, .13, '#7d5433', owner, 'wood', .04);
      this.mini.label(stackName(index), x, y + .51, .136);
      stack.forEach((color, i) => {
        const low = .08 + blockHeight * i;
        const paint = palette[color].paint;
        if (move?.to === index && i === stack.length - 1) {
          const mesh = m.mesh(roundedBox(.79, blockHeight - .023, .79, .08),
            m.material(paint), x, y, low + (blockHeight - .023) / 2, owner);
          // The soft shadow rests on the block (or stand) it lands on.
          m.shadowUnder(mesh, low, .25);
          const [fromX, fromY] = point(move.from);
          const fromHeight = .08 + blockHeight * game.stacks[move.from].length + (blockHeight - .023) / 2;
          this.moving = {
            mesh, from: new THREE.Vector3(fromX, fromHeight, fromY), to: mesh.position.clone(),
            elapsed: 0, landed: false, sorted: sorted(stack, game.level.capacity),
          };
        } else {
          m.box(x - .395, y - .395, x + .395, y + .395, low, low + blockHeight - .023, paint, owner, 'ceramic', .08);
        }
      });
      const mark = stack.length ? this.mini.label(palette[stack.at(-1)!].mark, x, y, .067 + blockHeight * stack.length) : undefined;
      if (mark && this.moving && move?.to === index) { mark.visible = false; this.moving.mark = mark; }
    });
    this.mini.render();
    if (this.moving) this.motion.refresh();
  }
}
