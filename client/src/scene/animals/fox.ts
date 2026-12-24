import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ball, both, Clay, limb, type Lump, NOSE, type Paint, repaint, sides } from './clay';
import { bent, ears, foot, leg, type Parts } from './rig';

export function fox(): Parts {
  const fur: Paint = { color: '#f5792a' };
  const white = '#fff6e8';
  const dark = '#4d2a24';
  const body = new Clay(
    fur,
    [
      [[0, 0.38, 0], [0.42, 0.43, 0.38]],
      [[0, 0.86, 0], [0.31, 0.3, 0.28]],
      ...sides([0.27, 0.77, 0.04], [0.13, 0.14, 0.14]),
    ],
    [[white, [0, 0.62, 0.44], [0.26, 0.46, 0.32]]],
  );
  // Wide at the cheeks, with a slim muzzle.
  const head = new Clay(
    fur,
    [
      [[0, 1.45, 0], [0.52, 0.45, 0.45]],
      ...sides([0.33, 1.3, 0.08], [0.24, 0.18, 0.26]),
      ...sides([0.5, 1.27, 0.02], [0.14, 0.11, 0.15]),
      [[0, 1.27, 0.44], [0.14, 0.115, 0.28]],
      ...sides([0.08, 1.2, 0.41], [0.11, 0.085, 0.18]),
    ],
    [[white, [0, 1.12, 0.6], [0.26, 0.17, 0.4]], ...sides([0.36, 1.17, 0.32], [0.3, 0.19, 0.32]).map((lump): [string, ...Lump] => [white, ...lump])],
  );
  // Each ear has a smaller white one set into its front.
  const ear = mergeGeometries([
    repaint(
      head.join(limb(fur, [[0.29, 1.66, -0.04], [0.35, 1.88, -0.05], [0.41, 2.09, -0.04], [0.47, 2.32, -0.02]], [0.24, 0.2, 0.125, 0.03], 0.42)),
      ({ x, y }) => [dark, (y + x * 0.27 - 2.12) / 0.05],
    ),
    limb({ color: white }, [[0.3, 1.7, 0.02], [0.35, 1.88, 0.005], [0.4, 2.07, 0]], [0.16, 0.14, 0.04], 0.42),
  ]);
  // It leaves low, so that flossing arms pass over it, then curls up behind.
  const tail = repaint(
    body.join(limb(fur, [[0, 0.14, -0.2], [0.08, 0, -0.6], [0.3, 0.1, -0.9], [0.48, 0.42, -0.98], [0.52, 0.72, -0.95], [0.46, 1.02, -0.85]], [0.12, 0.15, 0.24, 0.27, 0.19, 0.03])),
    ({ x, y }) => [white, (y + x * 0.35 - 0.68) / 0.04],
  );
  return {
    clay: { body, head },
    body: [
      body.mesh(34),
      ...both(leg(body, { color: dark }, 0.21, 0.135)),
      ...both(ball({ color: dark }, [0.22, foot(0.095), 0.09], [0.145, 0.095, 0.22], [0, 0.2, 0])),
    ],
    head: [
      head.mesh(48),
      head.dot(NOSE, 0, 1.33, [0.07, 0.055, 0.055]),
      ...head.blush(0, 1.27, 0.75),
    ],
    // Its mouth opens higher than most, to stay on the slim muzzle.
    eye: [0.22, 1.5, 0.1],
    face: [...head.smile(1.245, 0.1, 0.04).slice(0, 2), head.open(1.2, 0.065, 0.08, 1.19)],
    arm: bent(body, fur, [0.29, 0.8, 0.04], [0.47, 0.57, 0.08], [0.42, 0.34, 0.24], [0.11, 0.11, 0.11], { paw: dark }),
    loose: [
      ...ears(ear, [0.31, 1.72, -0.04], [0.47, 2.32, -0.02], -0.14),
      { part: tail, on: 'hips', pivot: [0.02, 0.1, -0.35], tip: [0.46, 1.02, -0.85], wag: 0.14 },
    ],
    // Quick and light, with a tail that takes its time.
    manner: { pace: 1.2, bounce: 0.9, hop: 1.05, weight: 0.75, step: 0.04 },
  };
}
