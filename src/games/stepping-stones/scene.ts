import * as THREE from 'three';
import { MaterialMotion } from '../../shared/material-motion';
import { PixelBurst } from '../../shared/pixel-burst';
import { MiniScene } from '../../shared/mini-scene';
import { offsets, type Direction, type Game } from './engine';

/** The coral path line runs along the stone tops. */
const lineZ = .2125;

export class StoneScene {
  private readonly mini: MiniScene;
  private readonly motion: MaterialMotion;
  private press?: { id: number; x: number; y: number; tile: string; last: string; dragging: boolean };
  private readonly burst = new PixelBurst();
  private pulse?: { mesh: THREE.Mesh };
  private ripple?: { mesh: THREE.Mesh; material: THREE.MeshBasicMaterial };
  private retract?: { mesh: THREE.Mesh; x: number; z: number; dx: number; dz: number };
  private elapsed = 0;
  private previous?: number;

  constructor(host: HTMLElement, private readonly onStone: (cell: number, dragging: boolean) => void) {
    this.mini = new MiniScene(host, this.cancelInput, { look: 'ceramic' });
    this.mini.effects.add(this.burst.object);
    this.motion = new MaterialMotion(this.animate, () => this.mini.repaint());
    const { canvas } = this.mini;
    canvas.setAttribute('aria-label', 'Stepping stones. Follow the stones from Start to Finish. Tap a stone or drag across the path.');
    canvas.addEventListener('pointerdown', this.down);
    canvas.addEventListener('pointermove', this.move);
    canvas.addEventListener('pointerup', this.up);
    canvas.addEventListener('pointercancel', this.cancelInput);
  }

  cancelInput = () => { this.press = undefined; };

  /** Points the tutorial finger at a stone, or hides it. */
  pointAt(size: number, cell?: number) {
    if (cell === undefined) this.mini.hideFinger();
    else this.mini.showFinger(cell % size + .5, Math.floor(cell / size) + .5, .22);
  }

  arrow(direction: Direction) {
    return this.mini.direction(...offsets[direction]);
  }

  private down = (event: PointerEvent) => {
    if (event.button !== 0 || this.mini.rotating) return;
    const tile = this.mini.pick(event.clientX, event.clientY);
    if (tile === undefined) return;
    this.mini.canvas.setPointerCapture(event.pointerId);
    this.press = { id: event.pointerId, x: event.clientX, y: event.clientY, tile, last: tile, dragging: false };
  };

  private move = (event: PointerEvent) => {
    const press = this.press;
    if (press?.id !== event.pointerId) return;
    if (!press.dragging && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) {
      press.dragging = true;
      this.onStone(Number(press.tile), true);
    }
    if (!press.dragging) return;
    const tile = this.mini.pick(event.clientX, event.clientY);
    if (tile === undefined || tile === press.last) return;
    press.last = tile;
    this.onStone(Number(tile), true);
  };

  private up = (event: PointerEvent) => {
    const press = this.press;
    if (press?.id !== event.pointerId) return;
    this.cancelInput();
    const tile = this.mini.pick(event.clientX, event.clientY);
    if (tile === undefined) return;
    if (press.dragging ? tile !== press.last : tile === press.tile) {
      this.onStone(Number(tile), press.dragging);
    }
  };

  private animate = (seconds: number) => {
    if (seconds === 0) this.elapsed = .6;
    else if (this.previous !== undefined) this.elapsed += Math.min(.075, Math.max(0, seconds - this.previous));
    this.previous = seconds;
    const t = Math.min(1, this.elapsed / .18);
    if (this.pulse) this.pulse.mesh.position.y = .17 - .038 * Math.sin(t * Math.PI * 2) * (1 - t);
    const ripple = this.ripple;
    if (ripple) {
      const age = Math.min(1, this.elapsed / .36);
      ripple.mesh.scale.setScalar(.6 + (1 - (1 - age) ** 2) * 1.5);
      ripple.material.opacity = .7 * (1 - age);
      ripple.mesh.visible = age < 1;
    }
    if (this.retract) {
      const { mesh, x, z, dx, dz } = this.retract;
      mesh.scale.set(dx ? 1 - t : 1, 1, dz ? 1 - t : 1);
      mesh.position.set(x + dx * (1 - t) / 2, lineZ, z + dz * (1 - t) / 2);
      mesh.visible = t < 1;
    }
    if (!this.burst.update(this.elapsed) && t === 1) this.motion.stop();
  };

  draw(game: Game, animate = false, removed?: number) {
    this.motion.stop();
    this.burst.clear();
    this.pulse = undefined;
    this.ripple = undefined;
    this.retract = undefined;
    this.elapsed = 0;
    this.previous = undefined;
    this.mini.clear();
    const { size, route } = game.level;
    const head = game.path.at(-1)!;
    const start = route[0];
    const finish = route.at(-1)!;
    const m = this.mini;
    // The icon pond: a honey wood tray with a raised rim around calm sage water.
    m.box(-.2, -.2, size + .2, size + .2, -.42, -.1, '#cf9a62', undefined, 'wood', .06);
    m.box(-.14, -.14, size + .14, size + .14, -.14, 0, '#86a693', undefined, 'gloss', .04);
    // Long sides run the full length and short sides sit a hair lower, so the corners overlap without flicker.
    for (const [x0, y0, x1, y1, top] of [[-.36, -.36, size + .36, -.12, .12], [-.36, size + .12, size + .36, size + .36, .12],
      [-.36, -.36, -.12, size + .36, .116], [size + .12, -.36, size + .36, size + .36, .116]]) {
      m.box(x0, y0, x1, y1, -.42, top, '#d4a26c', undefined, 'wood', .1);
    }
    const pad = m.material('#a4bd72', 'moss');
    for (let cell = 0; cell < size * size; cell++) {
      if (route.includes(cell) || (cell * 7 + 3) % 5) continue;
      const leaf = m.mesh(new THREE.CircleGeometry(.2 + cell % 3 * .04, 24, .4, Math.PI * 2 - .55), pad,
        cell % size + .35 + cell % 2 * .3, Math.floor(cell / size) + .4 + cell % 3 * .1, .014);
      leaf.rotation.set(-Math.PI / 2, 0, cell);
      leaf.castShadow = false;
    }
    const disc = (radius: number, height: number) => new THREE.CylinderGeometry(radius - .02, radius, height, 40);
    for (const cell of route) {
      const x = cell % size;
      const y = Math.floor(cell / size);
      const visited = game.path.includes(cell);
      m.mesh(disc(.43, .14), m.material('#e8dcc5'), x + .5, y + .5, .07, String(cell));
      m.contact(x + .1, y + .1, x + .9, y + .9, 0, .1, .22);
      const color = cell === head ? '#e58e7c' : visited ? '#8ea86a' : cell === finish ? '#8fa6bf' : '#f6ecdc';
      const top = m.mesh(disc(.41, .06), m.material(color), x + .5, y + .5, .17, String(cell));
      if (animate && cell === head) this.pulse = { mesh: top };
      if (cell === start || cell === finish) m.label(cell === start ? 'S' : 'F', x + .5, y + .5, lineZ + .03);
      if (cell === finish) {
        // A small brass post marks the finish, like the icon.
        m.mesh(new THREE.CylinderGeometry(.045, .06, .32, 16), m.material('#e0b562', 'metal'), x + .78, y + .22, .36, String(cell));
        m.mesh(new THREE.SphereGeometry(.09, 20, 14), m.material('#e0b562', 'metal'), x + .78, y + .22, .55, String(cell));
      }
    }
    for (let i = 1; i < game.path.length; i++) {
      const a = game.path[i - 1];
      const b = game.path[i];
      const x = a % size + .5;
      const y = Math.floor(a / size) + .5;
      const dx = b % size + .5;
      const dy = Math.floor(b / size) + .5;
      m.box(Math.min(x, dx) - .055, Math.min(y, dy) - .055,
        Math.max(x, dx) + .055, Math.max(y, dy) + .055, lineZ - .0175, lineZ + .0175, '#d9705f', undefined, 'ceramic', .025);
    }
    const x = head % size + .5;
    const z = Math.floor(head / size) + .5;
    if (animate) {
      this.burst.start(x + .42, .025, z, 'water', head, 5);
      const material = new THREE.MeshBasicMaterial({ color: '#d9f4df', transparent: true, depthWrite: false });
      const mesh = this.mini.mesh(new THREE.RingGeometry(.31, .34, 16), material, x, z, .011);
      mesh.rotation.x = -Math.PI / 2;
      mesh.castShadow = mesh.receiveShadow = false;
      this.ripple = { mesh, material };
    }
    if (removed !== undefined) {
      const dx = removed % size + .5 - x;
      const dz = Math.floor(removed / size) + .5 - z;
      const mesh = this.mini.mesh(new THREE.BoxGeometry(Math.abs(dx) || .11, .035, Math.abs(dz) || .11),
        this.mini.material('#d9705f'), x + dx / 2, z + dz / 2, lineZ);
      this.retract = { mesh, x, z, dx, dz };
    }
    this.mini.render();
    if (this.pulse || this.retract) this.motion.refresh();
  }
}
