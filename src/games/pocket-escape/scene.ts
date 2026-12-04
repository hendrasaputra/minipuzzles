import * as THREE from 'three';
import { PixelBurst } from '../../shared/pixel-burst';
import { MiniScene } from '../../shared/mini-scene';
import { roundedBox } from '../../shared/ceramic-look';
import { MaterialMotion } from '../../shared/material-motion';
import type { Room } from './engine';

export const places = ['Desk', 'Shelf', 'Cabinet', 'Window'];
const positions = [[1.1, 1.1], [3.7, 1.1], [1.1, 2.85], [3.7, 2.85]];
const colors = ['#b87c45', '#a4b58e', '#b9a3cf', '#8fa6bf'];
const finishes = ['wood', 'ceramic', 'ceramic', 'ceramic'] as const;

export class EscapeScene {
  private readonly mini: MiniScene;
  private readonly motion: MaterialMotion;
  private press?: { owner: string; x: number; y: number; pointer: number };
  private door?: THREE.Mesh;
  private handle?: THREE.Mesh;
  private readonly burst = new PixelBurst();
  private opening?: { elapsed: number; previous?: number; unlocked: boolean };

  constructor(host: HTMLElement, inspect: (index: number) => void) {
    this.mini = new MiniScene(host, () => { this.press = undefined; }, { look: 'ceramic' });
    this.mini.effects.add(this.burst.object);
    this.motion = new MaterialMotion(this.animate, () => this.mini.repaint());
    const { canvas } = this.mini;
    canvas.setAttribute('aria-label', '3D room. Tap numbered furniture to read a clue.');
    canvas.addEventListener('pointerdown', event => {
      if (this.mini.rotating || event.button !== 0) return;
      const owner = this.mini.pick(event.clientX, event.clientY);
      if (!owner?.startsWith('clue-')) return;
      this.press = { owner, x: event.clientX, y: event.clientY, pointer: event.pointerId };
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', event => {
      const press = this.press;
      if (press?.pointer === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) {
        this.press = undefined;
      }
    });
    canvas.addEventListener('pointerup', event => {
      const press = this.press;
      this.press = undefined;
      if (this.mini.rotating || press?.pointer !== event.pointerId
        || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) return;
      if (this.mini.pick(event.clientX, event.clientY) === press.owner) inspect(Number(press.owner.slice(5)));
    });
    canvas.addEventListener('pointercancel', () => { this.press = undefined; });
  }

  /** Points the tutorial finger at a numbered clue, or hides it. */
  pointAt(clue?: number) {
    const at = clue === undefined ? undefined : positions[clue];
    if (at) this.mini.showFinger(at[0], at[1], .55); else this.mini.hideFinger();
  }

  draw(room: Room, inspected: number[], won: boolean) {
    this.motion.stop();
    this.opening = undefined;
    this.burst.clear();
    this.mini.clear();
    const m = this.mini;
    // The icon room: honey plank floor in a wood tray, ivory ceramic walls and a blush door with brass fittings.
    m.box(-.22, -.22, 5.22, 4.22, -.42, -.06, '#cf9a62', undefined, 'wood', .14);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 5; x++) {
      m.box(x + .015, y + .015, x + .985, y + .985, -.1, 0, (x + y) % 2 ? '#ebcfa5' : '#f1d9b3', undefined, 'wood', .03);
    }
    m.box(0, -.04, 2.06, .16, -.02, 1.12, '#f4e8d4', undefined, 'ceramic', .08);
    m.box(3.02, -.04, 5, .16, -.02, 1.12, '#f4e8d4', undefined, 'ceramic', .08);
    m.box(2, -.04, 3.08, .16, 1.3, 1.53, '#f4e8d4', undefined, 'ceramic', .08);
    m.contact(0, -.04, 5, .16, 0, .14, .24);
    m.box(2.05, -.13, 3.03, .18, -.01, .03, '#e0b562', undefined, 'metal', .02);
    m.box(2.08, .12, 3, .25, .02, 1.36, '#5d4b40', undefined, 'matte', .02);
    const door = roundedBox(.89, 1.27, .095, .035).clone().translate(.445, 0, 0);
    door.userData.shared = false;
    this.door = m.mesh(door, m.material('#e48e7e', 'wood'), 2.09, .31, .69);
    this.handle = m.mesh(new THREE.SphereGeometry(.068, 20, 14), m.material('#e0b562', 'metal'), 2.83, .38, .71);
    this.positionDoor(won ? -1.7 : 0);
    room.clues.forEach((clue, index) => {
      const [x, y] = positions[index];
      const owner = `clue-${index}`;
      const color = colors[index];
      m.box(x - .45, y - .32, x + .45, y + .32, 0, .38, color, owner, finishes[index], .06);
      m.box(x - .48, y - .35, x + .48, y + .35, .38, .47, color, owner, finishes[index], .045);
      m.contact(x - .48, y - .35, x + .48, y + .35, 0, .16, .28);
      m.box(x - .25, y + .37, x + .25, y + .76, 0, .08,
        inspected.includes(index) ? '#6f8f5c' : '#7d5c45', owner, 'ceramic', .035);
      m.label(String(index + 1), x, y + .56, .085);
      if (clue.kind === 'count' || clue.kind === 'order') {
        clue.symbols.forEach((symbol, i) => {
          const token = symbol === 'circle' ? new THREE.CylinderGeometry(.055, .055, .04, 20)
            : new THREE.OctahedronGeometry(.06);
          const color = { circle: '#c8735c', star: '#e0b562', diamond: '#5f93a0' }[symbol];
          m.mesh(token, m.material(color, symbol === 'star' ? 'metal' : 'gloss'),
            x + (i % 4 - 1.5) * .17, y + Math.floor(i / 4) * .17 - .08, .52, owner);
        });
      } else {
        m.box(x - .27, y - .19, x + .27, y + .19, .47, .49, '#fbf3e4', owner, 'matte', .01);
        m.box(x - .17, y - .09, x + .17, y - .065, .49, .5, '#a98c64', owner, 'matte', .005);
        m.box(x - .17, y + .015, x + .13, y + .04, .49, .5, '#a98c64', owner, 'matte', .005);
      }
    });
    this.mini.render();
  }

  private positionDoor(angle: number, latch = 0) {
    if (!this.door || !this.handle) return;
    this.door.rotation.y = angle;
    const x = .74;
    const z = .07;
    this.handle.position.x = 2.09 + x * Math.cos(angle) + z * Math.sin(angle);
    this.handle.position.z = .31 - x * Math.sin(angle) + z * Math.cos(angle);
    this.handle.position.y = .71 + latch;
  }

  open() {
    this.opening = { elapsed: 0, unlocked: true };
    this.burst.start(2.83, .71, .38, 'spark', 7, 6);
    this.motion.refresh();
  }

  reject() {
    this.opening = { elapsed: 0, unlocked: false };
    this.motion.refresh();
  }

  private animate = (seconds: number) => {
    const motion = this.opening;
    if (!motion) return;
    if (seconds === 0) motion.elapsed = 1;
    else if (motion.previous !== undefined) {
      motion.elapsed += Math.min(.075, Math.max(0, seconds - motion.previous));
    }
    motion.previous = seconds;
    if (motion.unlocked) {
      const latch = Math.min(1, motion.elapsed / .08);
      const swing = Math.min(1, Math.max(0, (motion.elapsed - .08) / .32));
      this.positionDoor(-1.7 * (1 - (1 - swing) ** 3), -.055 * latch * (1 - swing));
      if (this.burst.update(motion.elapsed) || swing < 1) return;
    } else {
      const t = Math.min(1, motion.elapsed / .17);
      this.positionDoor(0, .038 * Math.sin(t * Math.PI * 3) * (1 - t));
      if (t < 1) return;
    }
    this.opening = undefined;
    this.motion.stop();
  };
}
