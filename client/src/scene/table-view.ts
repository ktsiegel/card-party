import { MathUtils, Vector3 } from 'three/webgpu';
import { viewingAngle } from '../viewing-angle';
import type { Viewport } from '../viewport';
import { CARD, RAISED } from './cards';
import { type Layout, layoutFor } from './layout';
import type { GameScene } from './scene';
import { type Panel, type Setting, TABLE_TOP } from './setting';

/** The most it zooms in. The smallest cards, with five players on a phone, are then at least 60 CSS pixels wide. */
const CLOSEST = 4;
/** The table and its cards take up at least this share of the screen. Any more, and cards at the edges would slip from under a pinch. */
const IN_VIEW = { across: 0.6, down: 0.4 };

/** Up to this height, in CSS pixels, a wide window gets the `low` layouts. Phones held sideways are lower still. */
const LOW = 600;
/** Whether a wide window of this height gets them, which is also up to the player. */
const isLow = (height: number): boolean => height <= LOW || viewingAngle() === 'low';

/** A point of the page, in CSS pixels. */
export interface Point {
  x: number;
  y: number;
}

export interface TableView {
  /** Where everything goes. Another object once it has changed, which not every new size of the picture does. */
  readonly layout: Layout;
  /**
   * Lays the table for 2 to 5 players. On a narrow screen, `sky` moves the picture down, to make room for something
   * above the lake. With `floating`, see `Arrangement`, the table's far edge comes right in front of the animals instead.
   * `watching` is the view of someone who doesn't play. Call it again when the panels have moved, as the moon keeps clear of them.
   */
  show(players: number, options?: { sky?: number; floating?: readonly Panel[] | undefined; panels?: readonly Panel[]; watching?: boolean }): void;
  /** How far it is zoomed in. At 1, the whole table shows. Another layout, as after turning a phone, starts at 1 again. */
  readonly zoom: number;
  /**
   * Zooms in by a factor, or out if that is below 1, and moves the picture so that what was at `from` is at `to`.
   * It goes no further than the whole picture or `CLOSEST`, and never leaves the table.
   */
  look(factor: number, from: Point, to: Point): void;
}

/** How wide your own cards are on the screen, in CSS pixels, in a window of this size with the whole table in view. */
export function yourCardWidth(width: number, height: number, players: number): number {
  const { camera: { y, z, aim, up, across }, card, lean, hands: [yours] } = layoutFor(width / height, players, isLow(height));
  const ahead = new Vector3(0, aim - y, -4 - z).normalize();
  // To their upper edges, which are the closest.
  const away = new Vector3(0, TABLE_TOP + (RAISED + CARD.height * Math.cos(lean)) * card - y, yours!.z - CARD.height * Math.sin(lean) * card - z).dot(ahead);
  return Math.ceil((CARD.width * card * height) / 2 / Math.max(up, (across * height) / width) / away);
}

/**
 * How wide to show discards, in CSS pixels. On a computer they look as big as your own cards, which seem shorter than
 * they are as you see them from above: they take up as much of the screen. On a phone they are as wide, to be readable.
 */
export function discardWidth(width: number, height: number, players: number): number {
  if (width <= 780 || height <= 500) return yourCardWidth(width, height, players);
  const { camera: { y, z, aim, up, across }, card, lean, hands: [yours] } = layoutFor(width / height, players, isLow(height));
  const ahead = new Vector3(0, aim - y, -4 - z).normalize();
  const upwards = new Vector3(0, -ahead.z, ahead.y);
  const pixels = height / 2 / Math.max(up, (across * height) / width);
  const from = (part: number) => new Vector3(0, TABLE_TOP + (RAISED + CARD.height * part * Math.cos(lean)) * card - y, yours!.z - CARD.height * part * Math.sin(lean) * card - z);
  const [bottom, top] = [0, 1].map((part) => (from(part).dot(upwards) / from(part).dot(ahead)) * pixels) as [number, number];
  const wide = (CARD.width * card * pixels) / from(0.5).dot(ahead);
  return Math.round(Math.sqrt((wide * (top - bottom) * CARD.width) / CARD.height));
}

/** Fits the table and the camera to the screen. Call this before adding steps that read the layout. */
export function makeTableView({ camera, setting, onFrame }: GameScene): TableView {
  let [players, sky, panels] = [4, 0, [] as readonly Panel[]];
  let floating: readonly Panel[] | undefined;
  let watching = false;
  let layout = layoutFor(1, players);
  /** The picture's height, once there is one. */
  let pictureHeight = Infinity;
  /** The lobby keeps the lower view, for its animals in front of the water. */
  const findLayout = (players: number, animals = floating, asWatcher = watching): Layout => layoutFor(camera.aspect, players, isLow(pictureHeight) || !!animals, asWatcher);
  /** The height that the camera looks at. */
  let aim = layout.camera.aim;
  /** The picture that the layout is for, unless something else has changed since. */
  let shown: Viewport | undefined;
  /** The surroundings that were arranged for it. */
  let around: Setting['group'] | undefined;
  /** The layout that `zoom` is for. */
  let zoomed = layout;
  let zoom = 1;
  // As shares of the whole picture: its corner that is at the top left of the screen, and the edges of the table with its cards.
  let [left, top] = [0, 0];
  let edges = { left: 0, right: 1, top: 0, bottom: 1 };

  function findEdges(): void {
    const { table: { x, z }, card } = layout;
    const seen = (x: number, up: number, z: number) => new Vector3(x, TABLE_TOP + up, z).project(camera);
    const [side, back, front] = [(seen(x, 0, 0).x + 1) / 2, seen(0, card * 1.2, -z), seen(0, 0, z)];
    edges = { left: 1 - side, right: side, top: (1 - back.y) / 2, bottom: (1 - front.y) / 2 };
  }
  function stayOnTable(): void {
    const size = 1 / zoom;
    const stay = (at: number, from: number, to: number, share: number) =>
      MathUtils.clamp(MathUtils.clamp(at, from - size * (1 - share), to - size * share), 0, 1 - size);
    left = stay(left, edges.left, edges.right, IN_VIEW.across);
    top = stay(top, edges.top, edges.bottom, IN_VIEW.down);
  }
  function findAim(height: number): number {
    const { camera: { y, z, aim }, table } = layout;
    const edge = floating?.[0]?.bottom;
    if (edge === undefined) return aim + (camera.aspect < 1.1 ? sky : 0);
    // How far below the horizon it is, and how far above the middle of the picture it has to be.
    const down = Math.atan((y - TABLE_TOP) / (z + table.z));
    const up = Math.atan((1 - (2 * edge) / height) * Math.tan((camera.fov * Math.PI) / 360));
    return y - Math.tan(down + up) * (z + 4);
  }
  /** From -1 to 1 each way. It rests at 0. */
  function placeCamera(sideways: number, upwards: number): void {
    const { y, z } = layout.camera;
    camera.position.set(sideways * 0.22, y + upwards * 0.07, z);
    camera.lookAt(sideways * 0.08, aim, -4);
  }
  onFrame(({ seconds, still, viewport }) => {
    const changed = viewport !== shown || setting.group !== around;
    if (changed) {
      shown = viewport;
      around = setting.group;
      pictureHeight = viewport.height;
      layout = findLayout(players);
      if (layout !== zoomed) zoom = 1;
      zoomed = layout;
      // The table is fitted, and the moon placed, for the whole picture.
      camera.clearViewOffset();
      const { up, across } = layout.camera;
      camera.fov = (Math.atan(Math.max(up, across / camera.aspect)) * 360) / Math.PI;
      aim = findAim(viewport.height);
      placeCamera(0, 0);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      const { card, pile, bomb } = layout;
      const lying = [
        { ...pile, across: (CARD.width * card) / 2, deep: (CARD.height * card) / 2 },
        { x: bomb.x, z: bomb.z, across: bomb.size, deep: bomb.size },
      ];
      setting.arrange({ table: layout.table, lying, viewport, panels, floating });
      findEdges();
      stayOnTable();
    }
    // Enlarges a part of the same picture, so whatever shows in the whole of it is never hidden from close by.
    const { width, height } = viewport;
    if (zoom > 1) camera.setViewOffset(width, height, left * width, top * height, width / zoom, height / zoom);
    else if (camera.view?.enabled) camera.clearViewOffset();
    // Drifts a little, like someone sitting still. It is as little on the screen from close by.
    if (still) placeCamera(0, 0);
    else placeCamera(Math.sin(seconds * 0.11) / zoom, Math.sin(seconds * 0.083) / zoom);
    return changed;
  });
  return {
    get layout() {
      return layout;
    },
    show(nextPlayers, { sky: nextSky = 0, floating: nextFloating, panels: nextPanels = [], watching: nextWatching = false } = {}) {
      const next = findLayout(nextPlayers, nextFloating, nextWatching); // First, as it refuses other numbers.
      [layout, players, sky, floating, panels, watching] = [next, nextPlayers, nextSky, nextFloating, nextPanels, nextWatching];
      shown = undefined; // The next frame fits the rest to it.
    },
    get zoom() {
      return zoom;
    },
    look(factor, from, to) {
      if (!shown) return;
      const { width, height } = shown;
      const [x, y] = [left + from.x / width / zoom, top + from.y / height / zoom];
      zoom = MathUtils.clamp(zoom * factor, 1, CLOSEST);
      [left, top] = [x - to.x / width / zoom, y - to.y / height / zoom];
      stayOnTable();
    },
  };
}
