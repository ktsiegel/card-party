import type { Viewport } from '../viewport';
import type { GameScene } from './scene';

/**
 * The look test's tables and views for four players, until C20 brings the real camera. On a narrow screen, `sky`
 * moves the picture down, to make room for something above the lake.
 */
export function useFirstView({ camera, setting, onFrame }: GameScene, sky = 0): void {
  let shown: Viewport | undefined;
  onFrame(({ viewport }) => {
    if (viewport === shown) return;
    shown = viewport;
    const narrow = viewport.width < viewport.height * 1.1;
    setting.arrange({ table: narrow ? { x: 5.1, z: 2.83 } : { x: 6.1, z: 2.5 }, panels: [] });
    const [y, z, aim, up, across] = narrow ? [8.52, 8.8, 3.1 + sky, 0.72, 0.5] : [6.6, 10.46, 2.05, 0.46, 0.735];
    camera.position.set(0, y, z);
    camera.lookAt(0, aim, -4);
    camera.fov = (Math.atan(Math.max(up, across / camera.aspect)) * 360) / Math.PI;
  });
}
