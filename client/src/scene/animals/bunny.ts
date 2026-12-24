import { ball, both, Clay, limb, lined, type Paint, sides, TOOTH } from './clay';
import { bent, foot, leg, type Parts } from './rig';

export function bunny(): Parts {
  const fur: Paint = { color: '#f7e3ea' };
  const pink = '#ffbccb';
  const white = '#ffffff';
  const body = new Clay(
    fur,
    [
      [[0, 0.4, 0], [0.43, 0.44, 0.39]],
      [[0, 0.86, 0], [0.31, 0.28, 0.28]],
      ...sides([0.27, 0.78, 0.05], [0.13, 0.14, 0.14]),
    ],
    [[white, [0, 0.42, 0.44], [0.27, 0.36, 0.3]]],
  );
  const head = new Clay(
    fur,
    [
      [[0, 1.42, 0], [0.53, 0.49, 0.47]],
      ...sides([0.22, 1.22, 0.12], [0.31, 0.26, 0.34]),
      ...sides([0.075, 1.24, 0.42], [0.11, 0.09, 0.1]),
    ],
    [[white, [0, 1.21, 0.56], [0.23, 0.13, 0.2]]],
  );
  const upright = limb(fur, [[-0.19, 1.72, -0.05], [-0.26, 2.15, -0.06], [-0.32, 2.62, -0.04]], [0.11, 0.17, 0.1], 0.5);
  const folded = limb(
    fur,
    [[0.19, 1.72, -0.05], [0.25, 2.07, -0.06], [0.44, 2.36, -0.02], [0.72, 2.32, 0.05], [0.84, 2.04, 0.1]],
    [0.11, 0.155, 0.155, 0.15, 0.1],
    0.5,
  );
  return {
    clay: { body, head },
    body: [
      body.mesh(32),
      ...both(leg(body, fur, 0.22, 0.15)),
      // The longest feet of them all.
      ...both(ball(fur, [0.24, foot(0.09), 0.17], [0.145, 0.09, 0.33], [0, 0.2, 0])),
    ],
    head: [
      head.mesh(42),
      head.dot({ color: '#ff8fa6', roughness: 0.4 }, 0, 1.325, [0.06, 0.042, 0.04]),
      ...both(head.line(TOOTH, [0.034, 0.032], [0.031, 1.215], [0.031, 1.17])),
      ...both(head.blush(0, 1.27, 0.68)),
    ],
    eye: [0.24, 1.46, 0.118],
    face: [...head.smile(1.265, 0.09, 0.04)],
    // Paws held together at the chest.
    arm: bent(body, fur, [0.28, 0.8, 0.06], [0.42, 0.62, 0.22], [0.15, 0.6, 0.45], [0.105, 0.115, 0.1], { paw: white }),
    loose: [
      { part: lined(upright, pink), on: 'head', pivot: [-0.2, 1.75, -0.05], tip: [-0.32, 2.62, -0.04], twitch: 0.14 },
      { part: lined(folded, pink), on: 'head', pivot: [0.2, 1.75, -0.05], tip: [0.5, 2.33, 0] },
      { part: ball({ color: white }, [0, 0.2, -0.44], [0.17, 0.17, 0.15]), on: 'hips', pivot: [0, 0.2, -0.33], tip: [0, 0.2, -0.58], twitch: 0.5 },
    ],
    // All springs.
    manner: { pace: 1.25, bounce: 1.5, hop: 1.05, weight: 0.9 },
  };
}
