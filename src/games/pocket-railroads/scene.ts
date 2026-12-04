import * as THREE from 'three';
import { MiniScene } from '../../shared/mini-scene';
import { roundedBox, type Finish } from '../../shared/ceramic-look';
import { MaterialMotion } from '../../shared/material-motion';
import { PixelBurst } from '../../shared/pixel-burst';
import { complete, trace, type Game, type Move, type Node, type Point } from './engine';
import { loadSwitchSignal, switchSignal } from './switch-signal';

export const stations = [
  { name: 'A', color: '#b65a52' },
  { name: 'B', color: '#4f7698' },
  { name: 'C', color: '#5f8052' },
  { name: 'D', color: '#86659e' },
];

function curve(points: Point[]): THREE.CurvePath<THREE.Vector3> {
  const path = new THREE.CurvePath<THREE.Vector3>();
  const knots = points.map(({ x, y }) => new THREE.Vector3(x, 0, y));
  let start = knots[0];
  for (let i = 1; i < knots.length - 1; i++) {
    const corner = knots[i];
    const before = corner.clone().lerp(knots[i - 1], Math.min(.35, .16 / corner.distanceTo(knots[i - 1])));
    const after = corner.clone().lerp(knots[i + 1], Math.min(.35, .16 / corner.distanceTo(knots[i + 1])));
    path.add(new THREE.LineCurve3(start, before));
    path.add(new THREE.QuadraticBezierCurve3(before, corner, after));
    start = after;
  }
  path.add(new THREE.LineCurve3(start, knots[knots.length - 1]));
  return path;
}

export class RailScene {
  private readonly mini: MiniScene;
  private readonly motion: MaterialMotion;
  private train: { mesh: THREE.Mesh; x: number; z: number }[] = [];
  private steam: THREE.Mesh[] = [];
  private readonly burst = new PixelBurst();
  private readonly signals = new THREE.Group();
  private signalTemplate?: THREE.Group;
  private game?: Game;
  private contactTime = 0;
  private contactPrevious?: number;
  private press?: { target: string; pointer: number; x: number; y: number };
  private ride?: {
    path: THREE.CurvePath<THREE.Vector3>;
    duration: number;
    elapsed: number;
    previous?: number;
    done: () => void;
    correct: boolean;
  };

  constructor(host: HTMLElement, activate: (owner: string) => void) {
    this.mini = new MiniScene(host, this.cancelInput, { look: 'ceramic' });
    this.mini.effects.add(this.burst.object, this.signals);
    void loadSwitchSignal().then(template => {
      this.signalTemplate = template;
      this.drawSignals();
      this.mini.repaint();
    }).catch(() => { /* The numbered switches and gold route still show the way. */ });
    this.motion = new MaterialMotion(this.animate, () => this.mini.repaint());
    const { canvas } = this.mini;
    canvas.setAttribute('aria-label', '3D railway. Tap a numbered switch to change the route or tap the train to send it.');
    canvas.addEventListener('pointerdown', event => {
      if (this.mini.rotating || this.ride || event.button !== 0) return;
      const target = this.mini.pick(event.clientX, event.clientY);
      if (!target) return;
      canvas.setPointerCapture(event.pointerId);
      this.press = { target, pointer: event.pointerId, x: event.clientX, y: event.clientY };
    });
    canvas.addEventListener('pointermove', event => {
      const press = this.press;
      if (press?.pointer === event.pointerId && Math.hypot(press.x - event.clientX, press.y - event.clientY) > 8) this.cancelInput();
    });
    canvas.addEventListener('pointerup', event => {
      const press = this.press;
      this.cancelInput();
      if (!press || press.pointer !== event.pointerId || this.mini.rotating || this.ride
        || Math.hypot(press.x - event.clientX, press.y - event.clientY) > 8) return;
      if (this.mini.pick(event.clientX, event.clientY) === press.target) activate(press.target);
    });
    canvas.addEventListener('pointercancel', this.cancelInput);
  }

  cancelInput = () => { this.press = undefined; };

  /** Points the tutorial finger at a switch or the waiting train, or hides it. */
  pointAt(game: Game, move?: Move) {
    if (move === 'send') { this.mini.showFinger(game.level.yard.x, game.level.yard.y, .6); return; }
    const find = (node: Node): Node | undefined => 'station' in node ? undefined
      : node.junction === move ? node : node.branches.map(find).find(Boolean);
    const node = move === undefined ? undefined : find(game.level.root);
    if (node) this.mini.showFinger(node.x, node.y, .16); else this.mini.hideFinger();
  }

  private segment(from: Point, to: Point, highlight = false) {
    const horizontal = from.y === to.y;
    const start = Math.min(horizontal ? from.x : from.y, horizontal ? to.x : to.y);
    const end = Math.max(horizontal ? from.x : from.y, horizontal ? to.x : to.y);
    const lane = horizontal ? from.y : from.x;
    const box = (along: number, across: number, length: number, width: number, low: number, high: number, color: string, finish: Finish, radius: number) => {
      if (horizontal) this.mini.box(along, across, along + length, across + width, low, high, color, undefined, finish, radius);
      else this.mini.box(across, along, across + width, along + length, low, high, color, undefined, finish, radius);
    };
    if (highlight) {
      box(start, lane - .07, end - start, .14, .051, .08, '#ec9a2c', 'ceramic', .015);
      return;
    }
    // Honey wood sleepers under brass rails, like the icon.
    for (let at = start + .1; at < end - .04; at += .24) box(at, lane - .22, .075, .44, .005, .047, '#a9784a', 'wood', .02);
    for (const offset of [-.13, .13]) box(start, lane + offset - .018, end - start, .036, .04, .091, '#d9b064', 'metal', .015);
  }

  draw(game: Game, selected: number) {
    this.game = game;
    this.cancelInput();
    this.motion.stop();
    this.ride = undefined;
    this.burst.clear();
    this.train = [];
    this.steam = [];
    this.mini.clear();
    let bottom = 0;
    const track = (node: Node) => {
      bottom = Math.max(bottom, node.y);
      if ('station' in node) return;
      for (const next of node.branches) {
        const corner = { x: node.x, y: next.y };
        this.segment(node, corner);
        this.segment(corner, next);
        track(next);
      }
    };
    track(game.level.root);
    // The icon tray: honey wood under an ivory ceramic ground.
    this.mini.box(-.32, -.37, 6.92, bottom + .97, -.5, -.2, '#cf9a62', undefined, 'wood', .14);
    this.mini.box(-.1, -.15, 6.7, bottom + .75, -.22, 0, '#f4e8d4', undefined, 'ceramic', .12);
    this.segment(game.level.yard, game.level.root);
    const route = trace(game);
    route.points.slice(1).forEach((point, index) => this.segment(route.points[index], point, true));

    const signs = (node: Node) => {
      const { x, y } = node;
      if ('station' in node) {
        const station = stations[node.station];
        // A wooden platform and an ivory station house under a roof in the station's colour.
        this.mini.box(x - .3, y - .34, x + .53, y + .34, -.01, .035, '#d9a86c', undefined, 'wood', .03);
        this.mini.box(x + .38, y - .3, x + .62, y + .3, .035, .4, '#f6ecdc', undefined, 'ceramic', .05);
        this.mini.box(x + .34, y - .37, x + .66, y + .37, .4, .56, station.color, undefined, 'ceramic', .07);
        this.mini.contact(x + .34, y - .37, x + .66, y + .37, .035, .1, .22);
        this.mini.label(station.name, x + .5, y, .57);
      } else {
        const owner = String(node.junction);
        const chosen = game.switches[node.junction] ? 1 : -1;
        // A sage switch plate (honey while selected) with a glowing bar on the chosen side.
        this.mini.box(x - .32, y - .31, x + .3, y + .31, .015, .114,
          selected === node.junction ? '#cf8f48' : '#7f9469', owner, 'ceramic', .05);
        this.mini.contact(x - .32, y - .31, x + .3, y + .31, .015, .1, .22);
        this.mini.box(x - .3, y + chosen * .23 - .035, x + .28, y + chosen * .23 + .035,
          .115, .135, '#ffd98a', owner, 'glow', .015);
        this.mini.label(String(node.junction + 1), x, y, .138);
        node.branches.forEach(signs);
      }
    };
    signs(game.level.root);
    this.drawSignals();
    const station = stations[game.level.trains[Math.min(game.delivered, game.level.trains.length - 1)]];
    // A toy engine in the station's colour: ivory roof and wheels, brass chimney and hubs, a glowing lamp.
    const part = (geometry: THREE.BufferGeometry, color: string, x: number, y: number, z: number, finish: Finish = 'ceramic') => {
      const mesh = this.mini.mesh(geometry, this.mini.material(color, finish), game.level.yard.x, game.level.yard.y, y, 'send');
      this.train.push({ mesh, x, z });
      return mesh;
    };
    this.mini.shadowUnder(part(roundedBox(.69, .16, .34, .05), '#55504a', 0, .19, 0), .05, .3);
    part(roundedBox(.28, .28, .32, .06), station.color, -.15, .37, 0);
    part(roundedBox(.34, .07, .38, .03), '#f6ecdc', -.15, .54, 0);
    part(new THREE.CylinderGeometry(.135, .135, .29, 18).rotateZ(Math.PI / 2), station.color, .15, .33, 0);
    part(new THREE.CylinderGeometry(.06, .045, .17, 14), '#e0b562', .18, .48, 0, 'metal');
    part(new THREE.CylinderGeometry(.055, .055, .03, 14).rotateZ(Math.PI / 2), '#ffe2a0', .3, .33, 0, 'glow');
    for (const x of [-.22, .21]) for (const z of [-.162, .162]) {
      part(new THREE.CylinderGeometry(.09, .09, .055, 16).rotateX(Math.PI / 2), '#f6ecdc', x, .12, z);
      part(new THREE.CylinderGeometry(.03, .03, .065, 10).rotateX(Math.PI / 2), '#e0b562', x, .12, z, 'metal');
    }
    for (let i = 0; i < 6; i++) {
      const puff = this.mini.mesh(new THREE.IcosahedronGeometry(.08, 0),
        new THREE.MeshLambertMaterial({ color: '#f9f4e7', transparent: true, depthWrite: false }),
        game.level.yard.x, game.level.yard.y, .59);
      puff.visible = false;
      puff.castShadow = false;
      this.steam.push(puff);
    }
    const resting = complete(game) ? route.points[route.points.length - 1] : game.level.yard;
    this.place(new THREE.Vector3(resting.x, 0, resting.y), new THREE.Vector3(1, 0, 0));
    this.mini.render();
  }

  private drawSignals() {
    this.signals.clear();
    const { game, signalTemplate } = this;
    if (!game || !signalTemplate) return;
    const place = (node: Node) => {
      if ('station' in node) return;
      this.signals.add(switchSignal(signalTemplate, node, game.switches[node.junction]));
      node.branches.forEach(place);
    };
    place(game.level.root);
  }

  private place(point: THREE.Vector3, direction: THREE.Vector3) {
    const angle = Math.atan2(-direction.z, direction.x);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    for (const { mesh, x, z } of this.train) {
      mesh.position.x = point.x + x * cos + z * sin;
      mesh.position.z = point.z - x * sin + z * cos;
      mesh.rotation.y = angle;
    }
  }

  send(points: Point[], correct: boolean, done: () => void) {
    this.cancelInput();
    const path = curve(points);
    this.ride = { path, duration: Math.max(.4, path.getLength() / 4.25), elapsed: 0, done, correct };
    this.burst.start(points[0].x - .2, .09, points[0].y, 'dust', 1, 5);
    this.motion.refresh();
  }

  private animate = (seconds: number) => {
    const ride = this.ride;
    if (!ride) {
      if (this.contactPrevious !== undefined) {
        this.contactTime += Math.min(.1, Math.max(0, seconds - this.contactPrevious));
      }
      this.contactPrevious = seconds;
      if (seconds === 0 || !this.burst.update(this.contactTime)) {
        this.burst.clear();
        this.motion.stop();
      }
      return;
    }
    if (seconds === 0) ride.elapsed = ride.duration;
    else if (ride.previous !== undefined) ride.elapsed += Math.min(.1, Math.max(0, seconds - ride.previous));
    ride.previous = seconds;
    const progress = Math.min(1, ride.elapsed / ride.duration);
    const eased = progress * progress * (3 - 2 * progress);
    this.place(ride.path.getPoint(eased), ride.path.getTangent(eased));
    if (seconds === 0) this.burst.clear();
    else this.burst.update(ride.elapsed);
    this.steam.forEach((puff, index) => {
      const delay = .055 + index * .068;
      puff.visible = seconds !== 0 && progress < 1 && ride.elapsed > delay;
      if (!puff.visible) return;
      const t = (ride.elapsed - delay) / ride.duration;
      const emittedAt = t * t * (3 - 2 * t);
      const point = ride.path.getPoint(emittedAt);
      const heading = ride.path.getTangent(emittedAt);
      puff.position.set(point.x + heading.x * .18 + delay * .13, .57 + delay * .67,
        point.z + heading.z * .18 + Math.sin(index * 2.1) * delay * .17);
      puff.scale.setScalar(.47 + delay * 2.65);
      const fade = Math.min(1, (ride.duration - ride.elapsed) / .15);
      (puff.material as THREE.MeshLambertMaterial).opacity = (.78 - delay * 1.65) * fade;
    });
    if (progress < 1) return;
    this.ride = undefined;
    this.motion.stop();
    ride.done();
    if (seconds !== 0 && ride.correct) {
      const end = ride.path.getPoint(1);
      this.burst.start(end.x, .18, end.z, 'spark', 2, 6);
      this.contactTime = 0;
      this.contactPrevious = seconds;
      this.motion.refresh();
    }
  };
}
