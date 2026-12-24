// The progress bar, until the scene can be drawn. index.html has its elements, and style.css its style.

import type { GameScene } from './scene/scene';
import { shaders } from './shaders';

/** What the page's own code counts for, in percent. In style.css, the bar creeps up to this while that loads. */
const CODE = 30;
/** So many frames in a row with nothing left to compile. The second still finds something new. */
const QUIET = 3;
/** The scene shows after this long in any case, in milliseconds. */
const LONGEST = 20_000;

/** Fills the bar, and swaps it for the scene once all of that has its shaders. */
export function showLoading(scene: Pick<GameScene, 'onFrame'>, loading: HTMLElement): void {
  const bar = loading.querySelector<HTMLElement>('i')!;
  const start = performance.now();
  let done = CODE;
  let quiet = 0;
  scene.onFrame(() => {
    if (loading.hidden) return;
    const { started, finished } = shaders();
    quiet = started === finished ? quiet + 1 : 0;
    // It never goes back when more turns up.
    done = Math.max(done, CODE + (started && finished / started) * (100 - CODE));
    bar.style.animation = 'none';
    bar.style.width = `${done}%`;
    loading.setAttribute('aria-valuenow', `${Math.round(done)}`);
    // style.css then shows the canvas.
    loading.hidden = quiet >= QUIET || performance.now() - start > LONGEST;
  });
}
