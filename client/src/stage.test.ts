import { Group, RenderPipeline } from 'three/webgpu';
import { expect, test, vi } from 'vitest';
import { startScene } from './scene/scene';
import type { MakeSetting, Setting } from './scene/setting';
import { startStage } from './stage';

vi.mock('./renderer', () => ({
  createRenderer: async () => ({ shadowMap: {}, setDrawingBufferSize: vi.fn(), setAnimationLoop: async (loop: (now: number) => void) => loop(0) }),
}));

test('resize keeps one object until the canvas changes, and a second scene on the same stage draws too', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const render = vi.spyOn(RenderPipeline.prototype, 'render').mockImplementation(() => {});
  const canvas = { clientWidth: 800, clientHeight: 400 };
  const stage = (await startStage(canvas as HTMLCanvasElement, {} as HTMLElement))!;

  const setting: MakeSetting = () => ({ ...({} as Setting), group: new Group(), setQuality() {}, arrange() {}, update() {} });
  startScene(stage, setting);
  startScene(stage, setting);
  expect(render).toHaveBeenCalledTimes(2);

  const before = stage.resize();
  expect(stage.resize()).toBe(before);
  expect(stage.renderer.setDrawingBufferSize).toHaveBeenCalledTimes(1);

  // A window's edge is dragged: nothing changes until it rests.
  for (canvas.clientWidth = 700; canvas.clientWidth > 500; canvas.clientWidth -= 50) {
    expect(stage.resize()).toBe(before);
    vi.advanceTimersByTime(100);
  }
  expect(stage.resize()).toBe(before);
  vi.advanceTimersByTime(250);
  expect(stage.resize()).toMatchObject({ width: 500, height: 400 });
  expect(stage.renderer.setDrawingBufferSize).toHaveBeenCalledTimes(2);
});
