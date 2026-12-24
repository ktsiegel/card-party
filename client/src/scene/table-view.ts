import type { Viewport } from '../viewport';
import { type Layout, layoutFor } from './layout';
import type { GameScene } from './scene';
import type { Panel } from './setting';

export interface TableView {
  /** Where everything goes. Another object once it has changed, which not every new size of the picture does. */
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
  /** From -1 to 1 each way. It rests at 0. */
  function placeCamera(sideways: number, upwards: number): void {
    const { y, z, aim } = layout.camera;
    camera.position.set(sideways * 0.22, y + upwards * 0.07, z);
    camera.lookAt(sideways * 0.08, aim + (camera.aspect < 1.1 ? sky : 0), -4);
  }
  onFrame(({ seconds, still, viewport }) => {
    if (viewport !== shown) {
      shown = viewport;
      layout = layoutFor(camera.aspect, players);
      const { up, across } = layout.camera;
      camera.fov = (Math.atan(Math.max(up, across / camera.aspect)) * 360) / Math.PI;
      placeCamera(0, 0);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      setting.arrange({ table: layout.table, viewport, panels });
    }
    // Drifts a little, like someone sitting still.
    if (still) placeCamera(0, 0);
    else placeCamera(Math.sin(seconds * 0.11), Math.sin(seconds * 0.083));
  });
  return {
    get layout() {
      return layout;
    },
    show(nextPlayers, { sky: nextSky = 0, panels: nextPanels = [] } = {}) {
      layout = layoutFor(camera.aspect, nextPlayers); // First, as it refuses other numbers.
      [players, sky, panels] = [nextPlayers, nextSky, nextPanels];
      shown = undefined; // The next frame fits the rest to it.
    },
  };
}
