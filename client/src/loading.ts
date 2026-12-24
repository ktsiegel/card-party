// The progress bar, until the scene can be drawn. index.html has its elements, and style.css its style.

import type { GameScene } from './scene/scene';
import { makeQuiet, shaders } from './shaders';

/** What the page's own code counts for, in percent. In style.css, the bar creeps up to this while that loads. */
const CODE = 30;
/** The scene shows after this long in any case, in milliseconds. */
const LONGEST = 20_000;

/**
 * Fills the bar, and swaps it for the scene once all of that has its shaders. Call the result when much of the scene
 * is new, to do so again.
 */
export function showLoading(scene: Pick<GameScene, 'onFrame'>, loading: HTMLElement): () => void {
  const bar = loading.querySelector<HTMLElement>('i')!;
  let start = performance.now();
  let before = { started: 0, finished: 0 };
  let done = CODE;
  let quiet = makeQuiet(3); // The second frame still finds something new to compile.

  function show(percent: number): void {
    done = percent;
    bar.style.animation = 'none';
    bar.style.width = `${done}%`;
    loading.setAttribute('aria-valuenow', `${Math.round(done)}`);
  }

  scene.onFrame(() => {
    if (loading.hidden) return;
    const now = shaders();
    const share = (now.finished - before.finished) / (now.started - before.started || Infinity);
    show(Math.max(done, CODE + share * (100 - CODE))); // It never goes back when more turns up.
    // style.css then shows the canvas.
    loading.hidden = quiet() || performance.now() - start > LONGEST;
  });

  return () => {
    start = performance.now();
    before = shaders();
    quiet = makeQuiet(3);
    show(0);
    loading.hidden = false;
  };
}
