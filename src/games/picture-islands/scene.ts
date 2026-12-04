import * as THREE from 'three';
import { MaterialMotion } from '../../shared/material-motion';
import { PixelBurst } from '../../shared/pixel-burst';
import { MiniScene } from '../../shared/mini-scene';
import { roundedBox } from '../../shared/ceramic-look';
import { clues, type Game } from './engine';

const dropDuration = .16;
const dropHeight = .13;
/** Filled tiles: blush ceramic, like the icon's picture. */
const filledColor = '#e2877f';

export class IslandScene {
  private readonly mini: MiniScene;
  private readonly motion: MaterialMotion;
  private readonly finish = new PixelBurst();
  private lift?: { mesh: THREE.Mesh; y: number; elapsed: number; previous?: number; contact?: { cell: number; won: boolean } };
  private press?: { id: number; cell: string; x: number; y: number };

  constructor(host: HTMLElement, onCell: (cell: number) => void) {
    this.mini = new MiniScene(host, () => { this.press = undefined; }, { look: 'ceramic' });
    this.motion = new MaterialMotion(this.animate, () => this.mini.repaint());
    this.mini.effects.add(this.finish.object);
    const { canvas } = this.mini;
    canvas.setAttribute('aria-label', '3D picture puzzle. Tap tiles in Play mode. Choose Flat board for a keyboard grid.');
    canvas.addEventListener('pointerdown', event => {
      if (event.button !== 0 || this.mini.rotating) return;
      const cell = this.mini.pick(event.clientX, event.clientY);
      if (!cell) return;
      canvas.setPointerCapture(event.pointerId);
      this.press = { id: event.pointerId, cell, x: event.clientX, y: event.clientY };
    });
    canvas.addEventListener('pointermove', event => {
      const press = this.press;
      if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) this.press = undefined;
    });
    canvas.addEventListener('pointerup', event => {
      const press = this.press;
      this.press = undefined;
      if (this.mini.rotating || press?.id !== event.pointerId
        || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) return;
      if (this.mini.pick(event.clientX, event.clientY) === press.cell) onCell(Number(press.cell));
    });
    canvas.addEventListener('pointercancel', () => { this.press = undefined; });
  }

  /** Points the tutorial finger at a tile, or hides it. */
  pointAt(game: Game, cell?: number) {
    if (cell === undefined) return this.mini.hideFinger();
    const { size } = game.puzzle;
    this.mini.showFinger(cell % size + .5, Math.floor(cell / size) + .5, game.marks[cell] === 1 ? .3 : .1);
  }

  clearFeedback() {
    if (this.lift) this.lift.mesh.position.y = this.lift.y;
    this.lift = undefined;
    this.finish.clear();
    this.motion.stop();
  }

  private animate = (time: number) => {
    const lift = this.lift;
    if (!lift) return;
    if (time === 0) { this.clearFeedback(); return; }
    if (lift.previous !== undefined) lift.elapsed += Math.min(.075, Math.max(0, time - lift.previous));
    lift.previous = time;
    const progress = Math.min(1, lift.elapsed / dropDuration);
    lift.mesh.position.y = lift.y + dropHeight * (1 - progress ** 2);
    if (progress < 1) return;
    if (lift.contact) {
      const { cell, won } = lift.contact;
      this.finish.start(lift.mesh.position.x, .25, lift.mesh.position.z, won ? 'spark' : 'dust', cell, won ? 5 : 3);
      lift.contact = undefined;
    }
    if (!this.finish.update(lift.elapsed - dropDuration)) this.clearFeedback();
  };

  draw(game: Game, guide: readonly number[], filled?: number, won = false) {
    this.clearFeedback();
    const { size } = game.puzzle;
    const { rows, columns } = clues(game.puzzle);
    const m = this.mini;
    m.clear();
    // The icon tray: honey wood reaching under the clue tabs, and an ivory ceramic rim under the tiles.
    const rowClues = Math.max(1, ...rows.map(line => line.length)), columnClues = Math.max(1, ...columns.map(line => line.length));
    m.box(-.56 * rowClues - .42, -.56 * columnClues - .42, size + .3, size + .3, -.5, -.2, '#cf9a62', undefined, 'wood', .14);
    m.box(-.2, -.2, size + .2, size + .2, -.22, -.1, '#f4e8d4', undefined, 'ceramic', .1);
    for (const [cell, mark] of game.marks.entries()) {
      const x = cell % size;
      const y = Math.floor(cell / size);
      if (filled === cell && mark === 1) {
        const height = .35;
        const center = -.11 + height / 2;
        const mesh = m.mesh(roundedBox(.91, height, .91, .08), m.material(filledColor), x + .5, y + .5, center + dropHeight, String(cell));
        mesh.castShadow = false;
        this.lift = { mesh, y: center, elapsed: 0, contact: { cell, won } };
      } else {
        m.box(x + .045, y + .045, x + .955, y + .955, -.11, mark === 1 ? .24 : .045,
          mark === 1 ? filledColor : guide.includes(cell) ? '#e9bc6e' : '#f6ecdc', String(cell), 'ceramic', mark === 1 ? .08 : .05);
      }
      if (mark === -1) {
        m.box(x + .17, y + .17, x + .83, y + .83, .03, .065, '#86996f', String(cell), 'ceramic', .03);
        m.label('×', x + .5, y + .5, .07);
      }
    }
    rows.forEach((line, y) => (line.length ? line : [0]).forEach((number, i, list) => {
      const x = -.56 - (list.length - 1 - i) * .56;
      m.box(x - .25, y + .17, x + .25, y + .83, -.2, .055, '#a9784a', undefined, 'wood', .08);
      m.label(String(number), x, y + .5, .07);
    }));
    columns.forEach((line, x) => (line.length ? line : [0]).forEach((number, i, list) => {
      const y = -.56 - (list.length - 1 - i) * .56;
      m.box(x + .17, y - .25, x + .83, y + .25, -.2, .055, '#a9784a', undefined, 'wood', .08);
      m.label(String(number), x + .5, y, .07);
    }));
    this.mini.render();
    if (this.lift) this.motion.refresh();
  }
}
