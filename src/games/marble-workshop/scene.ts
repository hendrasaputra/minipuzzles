import * as THREE from 'three';
import { MiniScene } from '../../shared/mini-scene';
import type { Finish } from '../../shared/ceramic-look';
import { MaterialMotion } from '../../shared/material-motion';
import { trackPorts, type Cell, type Direction, type Game, type Track } from './engine';
import { CUP_HEIGHT, MARBLE_RADIUS, ROLL_HEIGHT, RollEffect, marbleParticles, steps, trackCurve } from './roll-effect';

type Press = { pointer: number; x: number; y: number; target: string; dragged: boolean };

const marbleTarget = 'roll:marble';

export class MarbleScene {
  private readonly mini: MiniScene;
  private readonly motion: MaterialMotion;
  private game?: Game;
  private press?: Press;
  private marble?: THREE.Mesh;
  private particles: THREE.Mesh[] = [];
  private activeRoll?: { effect: RollEffect; done: () => void };

  constructor(host: HTMLElement, private readonly onSelect: (id: string) => void,
    private readonly onRotate: (id: string) => void, private readonly onRoll: () => void) {
    this.mini = new MiniScene(host, this.clearPress, { look: 'ceramic' });
    this.motion = new MaterialMotion(this.animate, () => this.mini.repaint());
    const { canvas } = this.mini;
    canvas.setAttribute('aria-label', '3D marble workshop. Tap a track to turn it or tap the marble to roll. Drag with two fingers to rotate the board.');
    canvas.addEventListener('pointerdown', this.down);
    canvas.addEventListener('pointermove', this.move);
    canvas.addEventListener('pointerup', this.up);
    canvas.addEventListener('pointercancel', this.cancelInput);
  }

  update(game: Game, selectedId: string | null): void {
    this.cancelInput();
    this.activeRoll = undefined;
    this.motion.stop();
    this.game = game;
    this.draw(game, selectedId);
  }

  /** Points the tutorial finger at a track or the marble, or hides it. */
  pointAt(target?: Cell | 'marble'): void {
    const cell = target === 'marble' ? this.game?.level.source : target;
    if (cell) this.mini.showFinger(cell.x + .5, cell.y + .5, target === 'marble' ? ROLL_HEIGHT + MARBLE_RADIUS + .02 : .3);
    else this.mini.hideFinger();
  }

  cancelInput = (): void => this.mini.cancelInput();

  roll(points: Cell[], reached: boolean, onDone: () => void): void {
    if (this.activeRoll) return;
    if (!this.marble || !points.length) {
      onDone();
      return;
    }
    this.cancelInput();
    this.activeRoll = { effect: new RollEffect(this.marble, this.particles, points, reached), done: onDone };
    this.motion.refresh();
  }

  private animate = (seconds: number): void => {
    const roll = this.activeRoll;
    if (!roll?.effect.update(seconds)) return;
    this.activeRoll = undefined;
    this.motion.stop();
    roll.done();
  };

  private clearPress = (): void => { this.press = undefined; };

  private targetAt(x: number, y: number): string | undefined {
    const id = this.mini.pick(x, y);
    return id === marbleTarget || this.game?.tracks.some(track => track.id === id) ? id : undefined;
  }

  private down = (event: PointerEvent): void => {
    if (event.button !== 0 || this.mini.rotating || this.activeRoll || this.game?.status !== 'playing') return;
    if (this.press) {
      this.clearPress();
      return;
    }
    const target = this.targetAt(event.clientX, event.clientY);
    if (!target) return;
    event.preventDefault();
    this.mini.canvas.setPointerCapture(event.pointerId);
    this.press = { pointer: event.pointerId, x: event.clientX, y: event.clientY, target, dragged: false };
  };

  private move = (event: PointerEvent): void => {
    const press = this.press;
    if (press?.pointer !== event.pointerId) return;
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) press.dragged = true;
  };

  private up = (event: PointerEvent): void => {
    const press = this.press;
    if (press?.pointer !== event.pointerId) return;
    this.clearPress();
    if (press.dragged || this.mini.rotating || this.activeRoll
      || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) return;
    if (this.targetAt(event.clientX, event.clientY) !== press.target) return;
    if (press.target === marbleTarget) {
      this.onRoll();
      return;
    }
    this.onSelect(press.target);
    this.onRotate(press.target);
  };

  private rail(points: THREE.Vector3[], radius: number, color: string, owner?: string, finish: Finish = 'ceramic'): void {
    const curve = points.length === 2
      ? new THREE.LineCurve3(points[0], points[1])
      : new THREE.CatmullRomCurve3(points);
    this.mini.mesh(new THREE.TubeGeometry(curve, Math.max(1, points.length * 2), radius, 7, false),
      this.mini.material(color, finish), 0, 0, 0, owner);
  }

  private rails(track: Track, selected: boolean): void {
    const [entry, exit] = trackPorts(track);
    const curve = trackCurve(track, entry, exit, .204);
    const segments = track.kind === 'straight' ? 1 : 10;
    for (const side of [-1, 1]) {
      const rail: THREE.Vector3[] = [];
      for (let step = 0; step <= segments; step++) {
        const t = step / segments;
        const tangent = curve.getTangent(t);
        const point = curve.getPoint(t);
        point.x += tangent.z * .164 * side;
        point.z -= tangent.x * .164 * side;
        rail.push(point);
      }
      // Blush ceramic walls like the icon's slide; brass when the track is selected.
      this.rail(rail, .047, selected ? '#e0b562' : '#e39a90', track.id, selected ? 'metal' : 'ceramic');
    }
    const groove = trackCurve(track, entry, exit, 0);
    const liner = new THREE.TubeGeometry(groove, segments * 2, .143, 8, false);
    liner.scale(1, .13, 1);
    this.mini.mesh(liner, this.mini.material('#d97f76'), 0, 0, .156, track.id);
  }

  private terminalRails(cell: Cell, tracks: Track[], launch: boolean): void {
    const neighbor = tracks.find(track => Math.abs(track.x - cell.x) + Math.abs(track.y - cell.y) === 1);
    if (!neighbor) return;
    const dx = neighbor.x - cell.x;
    const dy = neighbor.y - cell.y;
    const x = cell.x + .5;
    const z = cell.y + .5;
    for (const side of [-1, 1]) {
      const offsetX = dy * .164 * side;
      const offsetZ = -dx * .164 * side;
      const start = launch ? -.25 : .29;
      this.rail([
        new THREE.Vector3(x + dx * start + offsetX, .204, z + dy * start + offsetZ),
        new THREE.Vector3(x + dx * .5 + offsetX, .204, z + dy * .5 + offsetZ),
      ], .047, '#d8ad5f', undefined, 'metal');
    }
  }

  private draw(game: Game, selectedId: string | null): void {
    const { width, height, source, goal } = game.level;
    const m = this.mini;
    m.clear();
    // The icon tray: honey wood under a raised ivory ceramic rim.
    m.box(-.3, -.3, width + .3, height + .3, -.46, -.12, '#cf9a62', undefined, 'wood', .14);
    m.box(-.22, -.22, width + .22, height + .22, -.14, .01, '#f4e8d4', undefined, 'ceramic', .12);

    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      m.box(x + .02, y + .02, x + .98, y + .98, -.06, .025,
        (x + y) % 2 ? '#efe3d1' : '#f8eee0', undefined, 'ceramic', .04);
    }

    for (const track of game.tracks) {
      const { x, y, id } = track;
      const selected = id === selectedId;
      m.box(x + .043, y + .043, x + .957, y + .957, .025, .113,
        selected ? '#c98d4c' : '#b9844f', id, 'wood', .05);
      m.box(x + .065, y + .065, x + .935, y + .935, .113, .158,
        selected ? '#f3cf86' : '#dcae74', id, selected ? 'ceramic' : 'wood', .04);
      m.contact(x + .043, y + .043, x + .957, y + .957, .025, .12, .22);
      this.rails(track, selected);
    }

    m.box(source.x + .08, source.y + .08, source.x + .92, source.y + .92,
      .025, .155, '#cf9a62', marbleTarget, 'wood', .08);
    m.contact(source.x + .08, source.y + .08, source.x + .92, source.y + .92, .025, .12, .22);
    this.terminalRails(source, game.tracks, true);

    const bowl = new THREE.LatheGeometry([
      new THREE.Vector2(0, .06), new THREE.Vector2(.23, .06),
      new THREE.Vector2(.315, .12), new THREE.Vector2(.325, .153),
      new THREE.Vector2(.267, .153), new THREE.Vector2(.205, .093),
      new THREE.Vector2(0, .093),
    ], 24);
    m.mesh(bowl, new THREE.MeshStandardMaterial({ color: '#f8eedd', roughness: .45, side: THREE.DoubleSide }),
      goal.x + .5, goal.y + .5, 0);
    m.contact(goal.x + .18, goal.y + .18, goal.x + .82, goal.y + .82, .025, .1, .24);
    this.terminalRails(goal, game.tracks, false);

    const resting = game.status === 'won' ? goal : source;
    const geometry = new THREE.SphereGeometry(MARBLE_RADIUS, 20, 14);
    const position = geometry.getAttribute('position');
    const coral = new THREE.Color('#e06a58');
    const stripe = new THREE.Color('#ffd9bf');
    const colors: number[] = [];
    for (let index = 0; index < position.count; index++) {
      const band = position.getY(index) + position.getX(index) * .65 + position.getZ(index) * .35;
      const color = Math.abs(band - .027) < .041 ? stripe : coral;
      colors.push(color.r, color.g, color.b);
    }
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    this.marble = this.mini.mesh(geometry, new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: .22,
    }), resting.x + .5, resting.y + .5, game.status === 'won' ? CUP_HEIGHT : ROLL_HEIGHT, marbleTarget);
    this.mini.shadowUnder(this.marble, .158, .3);
    this.particles = marbleParticles(this.mini, source);
    this.mini.render();
  }
}
