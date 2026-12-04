import * as THREE from 'three';
import { MaterialMotion } from '../../shared/material-motion';
import { PixelBurst } from '../../shared/pixel-burst';
import { MiniScene } from '../../shared/mini-scene';
import { roundedBox } from '../../shared/ceramic-look';
import type { Game } from './engine';

const blockHeight = .48;
export const columns = 'ABCD';

export class ShadowScene {
  private readonly mini: MiniScene;
  private readonly motion: MaterialMotion;
  private press?: { id: number; x: number; y: number; cell: string; timer: number };
  private drop?: { mesh: THREE.Mesh; height: number; elapsed: number; previous?: number; contact: boolean };
  private readonly burst = new PixelBurst('landing');

  constructor(host: HTMLElement, private readonly onTap: (cell: number) => void, private readonly onHold: (cell: number) => void) {
    this.mini = new MiniScene(host, this.cancelInput, { look: 'ceramic' });
    this.mini.effects.add(this.burst.object);
    this.motion = new MaterialMotion(this.animate, () => this.mini.repaint());
    const canvas = this.mini.canvas;
    canvas.setAttribute('aria-label', '3D stacks. Tap a square to add a block. Hold a square to remove one. Drag with two fingers to rotate the board.');
    canvas.addEventListener('pointerdown', this.down);
    canvas.addEventListener('pointermove', this.move);
    canvas.addEventListener('pointerup', this.up);
    canvas.addEventListener('pointercancel', this.cancelInput);
    canvas.addEventListener('contextmenu', event => event.preventDefault());
  }

  cancelInput = () => { clearTimeout(this.press?.timer); this.press = undefined; };

  private down = (event: PointerEvent) => {
    if (this.mini.rotating || (event.button !== 0 && event.button !== 2)) return;
    const cell = this.mini.pick(event.clientX, event.clientY);
    if (cell === undefined) return;
    event.preventDefault();
    if (event.button === 2) { this.onHold(Number(cell)); return; }
    this.cancelInput();
    this.mini.canvas.setPointerCapture(event.pointerId);
    // Holding the press removes a block, like flagging in Petals.
    const timer = window.setTimeout(() => {
      if (this.press?.timer !== timer || this.mini.rotating) return;
      this.press = undefined;
      this.onHold(Number(cell));
    }, 450);
    this.press = { id: event.pointerId, x: event.clientX, y: event.clientY, cell, timer };
  };

  private move = (event: PointerEvent) => {
    const press = this.press;
    if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) {
      this.cancelInput();
    }
  };

  private up = (event: PointerEvent) => {
    const press = this.press;
    if (press?.id !== event.pointerId) return;
    this.cancelInput();
    if (!this.mini.rotating && Math.hypot(event.clientX - press.x, event.clientY - press.y) <= 8
      && this.mini.pick(event.clientX, event.clientY) === press.cell) this.onTap(Number(press.cell));
  };

  private animate = (time: number) => {
    const drop = this.drop;
    if (!drop) return;
    if (drop.previous !== undefined) drop.elapsed += Math.min(.075, Math.max(0, time - drop.previous));
    drop.previous = time;
    const fall = .14;
    const progress = time === 0 ? 1 : Math.min(1, drop.elapsed / fall);
    drop.mesh.position.y = drop.height + .22 * (1 - progress ** 2);
    if (progress < 1) return;
    if (time !== 0) {
      if (!drop.contact) {
        drop.contact = true;
        drop.elapsed = fall;
        const { x, z } = drop.mesh.position;
        this.burst.start(x, drop.height - (blockHeight - .025) / 2, z, 'dust', Math.round(drop.height * 100), 6);
      }
      const since = drop.elapsed - fall;
      const bounce = Math.min(1, since / .1);
      drop.mesh.position.y = drop.height + .035 * 4 * bounce * (1 - bounce);
      if (this.burst.update(since)) return;
    }
    drop.mesh.position.y = drop.height;
    this.burst.clear();
    this.drop = undefined;
    this.motion.stop();
  };

  /** Points the tutorial finger at the top of a stack, or hides it. */
  pointAt(game: Game, cell?: number) {
    if (cell === undefined) { this.mini.hideFinger(); return; }
    const { size } = game.level;
    this.mini.showFinger(cell % size + .5, Math.floor(cell / size) + .5, .035 + game.stacks[cell] * blockHeight);
  }

  update(game: Game, selected: number, added?: number, guideCell?: number) {
    this.cancelInput();
    this.motion.stop();
    this.burst.clear();
    this.drop = undefined;
    this.mini.clear();
    const { size } = game.level;
    const m = this.mini;
    // The icon tray: honey wood (wide enough for the row and column tabs) under an ivory ceramic rim.
    m.box(-.64, -.3, size + .3, size + .64, -.5, -.2, '#cf9a62', undefined, 'wood', .14);
    m.box(-.2, -.2, size + .2, size + .2, -.22, -.035, '#f4e8d4', undefined, 'ceramic', .1);
    for (let i = 0; i < size; i++) {
      m.box(i + .15, size + .1, i + .85, size + .54, -.2, .02, '#a9784a', undefined, 'wood', .08);
      m.box(-.54, i + .15, -.1, i + .85, -.2, .02, '#a9784a', undefined, 'wood', .08);
      this.mini.label(columns[i], i + .5, size + .265, .024);
      this.mini.label(String(i + 1), -.265, i + .5, .024);
    }
    game.stacks.forEach((height, index) => {
      const x = index % size;
      const y = Math.floor(index / size);
      const owner = String(index);
      m.box(x + .025, y + .025, x + .975, y + .975, -.035, .035,
        index === guideCell ? '#e6b55f' : index === selected ? '#c3b0e0' : (x + y) % 2 ? '#efe3d1' : '#f8eee0', owner, 'ceramic', .05);
      if (height) m.contact(x + .12, y + .12, x + .88, y + .88, .035, .12, .26);
      for (let i = 0; i < height; i++) {
        const bottom = .035 + i * blockHeight;
        // Ivory and lavender ceramic blocks, alternating like the icon.
        const color = index === guideCell && i === height - 1 ? '#e6b55f' : i % 2 ? '#f6ead8' : '#b5a7d8';
        if (index === added && i === height - 1) {
          const center = bottom + (blockHeight - .025) / 2;
          const mesh = m.mesh(roundedBox(.76, blockHeight - .025, .76, .09), m.material(color), x + .5, y + .5, center, owner);
          this.drop = { mesh, height: center, elapsed: 0, contact: false };
        } else {
          m.box(x + .12, y + .12, x + .88, y + .88, bottom, bottom + blockHeight - .025, color, owner, 'ceramic', .09);
        }
      }
    });
    this.pointAt(game, guideCell);
    this.mini.render();
    if (this.drop) this.motion.refresh();
  }
}
