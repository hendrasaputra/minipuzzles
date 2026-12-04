import * as THREE from 'three';
import { MiniScene } from '../../shared/mini-scene';
import { MaterialMotion } from '../../shared/material-motion';
import { bounceHeight, PixelBurst } from '../../shared/pixel-burst';
import { canPlace, colors, complete, footprint, vertices, type Game, type Placement, type Point, type Triangle } from './engine';

const dropTime = .13;
const bounceTime = .12;

function boundary(tiles: readonly Triangle[]): [Point, Point][] {
  const edges = new Map<string, [Point, Point]>();
  for (const tile of tiles) {
    const points = vertices(tile);
    for (let i = 0; i < 3; i++) {
      const a = points[i], b = points[(i + 1) % 3];
      const id = [a.join(','), b.join(',')].sort().join('|');
      if (edges.has(id)) edges.delete(id);
      else edges.set(id, [a, b]);
    }
  }
  return [...edges.values()];
}

export class TangramScene {
  private readonly mini: MiniScene;
  private readonly motion: MaterialMotion;
  private readonly burst = new PixelBurst();
  private drop?: { mesh: THREE.Mesh; x: number; y: number; piece: number };
  private elapsed = 0;
  private previous?: number;
  private press?: { id: number; x: number; y: number; cell?: string; timer: number };

  /** onTap gets the tapped square (if any) and the board point under the finger, at piece height. */
  constructor(host: HTMLElement,
    private readonly onTap: (cell: Point | undefined, point: Point) => void,
    private readonly onHold: (point: Point) => void) {
    this.mini = new MiniScene(host, this.cancelInput, { look: 'ceramic' });
    this.mini.effects.add(this.burst.object);
    this.motion = new MaterialMotion(this.animate, () => this.mini.repaint());
    const canvas = this.mini.canvas;
    canvas.setAttribute('aria-label', '3D fitting board. Tap a square to place the selected piece. Tap a placed piece to choose it, tap again to turn it, hold to lift it. Drag with two fingers to rotate the board.');
    canvas.addEventListener('pointerdown', this.down);
    canvas.addEventListener('pointermove', this.move);
    canvas.addEventListener('pointerup', this.up);
    canvas.addEventListener('pointercancel', this.cancelInput);
    canvas.addEventListener('contextmenu', event => event.preventDefault());
  }

  /** Points the tutorial finger at a board point just above the pieces, or hides it. */
  pointAt(point?: Point) {
    if (point) this.mini.showFinger(point[0], point[1], .18);
    else this.mini.hideFinger();
  }

  cancelInput = () => { clearTimeout(this.press?.timer); this.press = undefined; };

  private point(x: number, y: number): Point | undefined {
    const hit = this.mini.ground(x, y, .15);
    return hit ? [hit.x, hit.y] : undefined;
  }

  private down = (event: PointerEvent) => {
    if (this.mini.rotating || (event.button !== 0 && event.button !== 2)) return;
    const cell = this.mini.pick(event.clientX, event.clientY), point = this.point(event.clientX, event.clientY);
    if (!point) return;
    event.preventDefault();
    if (event.button === 2) { this.onHold(point); return; }
    this.cancelInput();
    this.mini.canvas.setPointerCapture(event.pointerId);
    const timer = window.setTimeout(() => {
      if (this.press?.timer !== timer || this.mini.rotating) return;
      this.press = undefined;
      this.onHold(point);
    }, 450);
    this.press = { id: event.pointerId, x: event.clientX, y: event.clientY, cell, timer };
  };

  private move = (event: PointerEvent) => {
    const press = this.press;
    if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) this.cancelInput();
  };

  private up = (event: PointerEvent) => {
    const press = this.press;
    if (press?.id !== event.pointerId) return;
    this.cancelInput();
    const point = this.point(event.clientX, event.clientY);
    if (this.mini.rotating || !point || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) return;
    // The marker and ghost piece sit above the squares and have no square of their own, so fall back to the board point.
    const floor = this.mini.ground(event.clientX, event.clientY);
    const cell: Point | undefined = press.cell && this.mini.pick(event.clientX, event.clientY) === press.cell
      ? press.cell.split(',').map(Number) as [number, number]
      : floor && floor.x >= 0 && floor.y >= 0 ? [Math.floor(floor.x), Math.floor(floor.y)] : undefined;
    this.onTap(cell, point);
  };

  private shape(tiles: Triangle[], low: number, high: number, color: string, opacity = 1, finish: 'wood' | 'ceramic' = 'wood') {
    const positions: number[] = [], uvs: number[] = [];
    // Texture coordinates follow board units, so wood grain runs evenly across each piece.
    const push = ([x, y]: Point, height: number, u = x, v = y) => { positions.push(x, height, y); uvs.push(u, v); };
    for (const tile of tiles) {
      const [a, b, c] = vertices(tile);
      push(a, high); push(c, high); push(b, high);
    }
    for (const [a, b] of boundary(tiles)) {
      const ua = a[0] + a[1], ub = b[0] + b[1];
      push(a, low, ua, low); push(a, high, ua, high); push(b, high, ub, high);
      push(a, low, ua, low); push(b, high, ub, high); push(b, low, ub, low);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.computeVertexNormals();
    // Solid pieces share the cached wood finish; the see-through preview needs its own material.
    const material = opacity < 1
      ? new THREE.MeshStandardMaterial({ color, opacity, transparent: true, depthWrite: false, roughness: .6 })
      : this.mini.material(color, finish);
    const mesh = this.mini.mesh(geometry, material, 0, 0, 0);
    if (opacity < 1) mesh.castShadow = false;
    return mesh;
  }

  private animate = (seconds: number) => {
    if (seconds === 0) {
      if (this.drop) this.drop.mesh.position.y = 0;
      this.burst.clear();
      this.motion.stop();
      return;
    }
    const wasAirborne = this.elapsed < dropTime;
    if (this.previous !== undefined) this.elapsed += Math.max(0, Math.min(.05, seconds - this.previous));
    this.previous = seconds;
    if (this.drop) {
      const { mesh, x, y, piece } = this.drop;
      const t = Math.min(1, this.elapsed / dropTime);
      mesh.position.y = t < 1 ? .23 * (1 - t * t) : bounceHeight(.48, this.elapsed - dropTime);
      if (t === 1 && wasAirborne) this.burst.start(x, .05, y, 'spark', piece, 4);
      if (this.elapsed >= dropTime + bounceTime) {
        mesh.position.y = 0;
        this.drop = undefined;
      }
    }
    if (!this.burst.update(Math.max(0, this.elapsed - dropTime)) && !this.drop) this.motion.stop();
  };

  draw(game: Game, selected: number, draft: Placement, placedPiece?: number) {
    this.cancelInput();
    this.motion.stop();
    this.burst.clear();
    this.drop = undefined;
    this.previous = undefined;
    this.elapsed = 0;
    this.mini.clear();
    const { width, height, target, pieces } = game.level;
    const m = this.mini;
    // The icon tray: an ivory ceramic board on honey wood.
    m.box(-.62, -.32, width + .32, height + .62, -.5, -.18, '#cf9a62', undefined, 'wood', .14);
    m.box(-.16, -.16, width + .16, height + .16, -.22, -.03, '#f4e8d4', undefined, 'ceramic', .1);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      m.box(x + .013, y + .013, x + .987, y + .987, -.04, 0, (x + y) % 2 ? '#ede0ca' : '#f2e6d2', `${x},${y}`, 'ceramic', .02);
    }
    this.shape(target, 0, .021, '#e6cfa6', 1, 'ceramic');
    for (const [[x, y], [nx, ny]] of boundary(target)) {
      const start = new THREE.Vector3(x, .035, y);
      const end = new THREE.Vector3(nx, .035, ny);
      const mesh = this.mini.mesh(new THREE.CylinderGeometry(.016, .016, start.distanceTo(end), 5),
        new THREE.MeshBasicMaterial({ color: '#9a7046' }), (x + nx) / 2, (y + ny) / 2, .035);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.sub(start).normalize());
      mesh.castShadow = false;
    }
    game.placements.forEach((placement, i) => {
      if (!placement) return;
      const tiles = footprint(pieces[i], placement);
      const mesh = this.shape(tiles, .023, .15, colors[i]);
      if (i === placedPiece) {
        const points = vertices(tiles[0]);
        const x = points.reduce((sum, point) => sum + point[0], 0) / 3;
        const y = points.reduce((sum, point) => sum + point[1], 0) / 3;
        this.drop = { mesh, x, y, piece: i };
      }
    });
    if (!complete(game)) {
      const placed = game.placements[selected];
      const unchanged = placed?.x === draft.x && placed.y === draft.y && placed.turn === draft.turn;
      if (!unchanged && canPlace(game, selected, draft)) {
        this.shape(footprint(pieces[selected], draft), .027, .174, colors[selected], .52);
      }
      const fits = canPlace(game, selected, draft);
      m.box(draft.x + .35, draft.y + .35, draft.x + .65, draft.y + .65, .18, .193,
        fits ? '#e0b562' : '#b9504c', undefined, fits ? 'metal' : 'ceramic', .02);
    }
    for (let x = 0; x < width; x++) {
      m.box(x + .18, height + .04, x + .82, height + .53, -.18, .015, '#8a5c38', undefined, 'wood', .05);
      this.mini.label(String.fromCharCode(65 + x), x + .5, height + .28, .025);
    }
    for (let y = 0; y < height; y++) {
      m.box(-.53, y + .18, -.04, y + .82, -.18, .015, '#8a5c38', undefined, 'wood', .05);
      this.mini.label(String(y + 1), -.28, y + .5, .025);
    }
    this.mini.render();
    if (this.drop) this.motion.refresh();
  }
}
