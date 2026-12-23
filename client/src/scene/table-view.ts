import type { Viewport } from '../viewport';
import { type Layout, layoutFor } from './layout';
import type { GameScene } from './scene';
import type { Panel } from './setting';

export interface TableView {
  /** Where everything goes. Another object once it has changed. */
  readonly layout: Layout;
  /**
   * Lays the table for 2 to 5 players. On a narrow screen, `sky` moves the picture down, to make room for something
   * above the lake. Call it again when the panels have moved, as the moon keeps clear of them.
   */
  show(players: number, options?: { sky?: number; panels?: readonly Panel[] }): void;
}

/** Fits the table and the camera to the screen. Call this before adding steps that read the layout. */
export function makeTableView({ camera, setting, onFrame }: GameScene): TableView {
  let [players, sky, panels] = [4, 0, [] as readonly Panel[]];
  let layout = layoutFor(1, players);
  /** The picture that the layout is for, unless something else has changed since. */
  let shown: Viewport | undefined;
  onFrame(({ seconds, still, viewport }) => {
    if (viewport !== shown) {
      shown = viewport;
      layout = layoutFor(camera.aspect, players);
      setting.arrange({ table: layout.table, panels });
      const { up, across } = layout.camera;
      camera.fov = (Math.atan(Math.max(up, across / camera.aspect)) * 360) / Math.PI;
    }
    // Drifts a little, like someone sitting still.
    const [sideways, upwards] = still ? [0, 0] : [Math.sin(seconds * 0.11), Math.sin(seconds * 0.083)];
    const { y, z, aim } = layout.camera;
    camera.position.set(sideways * 0.22, y + upwards * 0.07, z);
    camera.lookAt(sideways * 0.08, aim + (camera.aspect < 1.1 ? sky : 0), -4);
  });
  return {
    get layout() {
      return layout;
    },
    show(nextPlayers, { sky: nextSky = 0, panels: nextPanels = [] } = {}) {
      [players, sky, panels] = [nextPlayers, nextSky, nextPanels];
      layout = layoutFor(camera.aspect, players);
      shown = undefined; // The next frame fits the rest to it.
    },
  };
}
