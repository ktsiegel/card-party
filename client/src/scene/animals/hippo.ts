import { ball, both, Clay, express, LINE, limb, lined, type Paint, sides, type Spot, TOOTH } from './clay';
import { bent, ears, foot, leg, type Parts } from './rig';

export function hippo(): Parts {
  const skin: Paint = { color: '#948ee6', roughness: 0.7 };
  const pale = '#eec3e2';
  const dark = '#6d62c4';
  const body = new Clay(
    skin,
    [
      [[0, 0.42, 0], [0.63, 0.47, 0.52]],
      [[0, 0.86, 0], [0.45, 0.28, 0.37]],
      ...sides([0.4, 0.74, 0.06], [0.18, 0.18, 0.18]),
    ],
    [[pale, [0, 0.38, 0.54], [0.4, 0.36, 0.3]]],
  );
  const head = new Clay(
    skin,
    [
      [[0, 1.44, 0], [0.46, 0.43, 0.42]],
      [[0, 1.19, 0.32], [0.5, 0.25, 0.32]],
      ...sides([0.24, 1.3, 0.42], [0.21, 0.17, 0.21]),
    ],
    [[pale, [0, 1.14, 0.62], [0.72, 0.36, 0.5]]],
  );
  const ear = head.join(lined(ball(skin, [0.38, 1.83, -0.05], [0.105, 0.125, 0.07], [0, 0, -0.5]), '#ffb0c4'));
  /** The mouth, given its height at the corners, cheeks, sides and middle. */
  const lips = ([corner, cheek, side, middle]: [number, number, number, number]) => {
    const half: Spot[] = [[0, side, 0.2], [0, cheek, 0.42], [0, corner, 0.62]];
    const other = half.map(([x, y, turn]): Spot => [x, y, -turn!]).reverse();
    return head.line(LINE, [0.008, 0.017, 0.017, 0.008], ...other, [0, middle], ...half);
  };
  const tooth = (y: number) => head.dot(TOOTH, 0.12, y, [0.036, 0.036, 0.024]);
  return {
    clay: { body, head },
    body: [
      body.mesh(36),
      ...both(leg(body, skin, 0.33, 0.21)),
      ...both(body.patch(dark, 0.24, 0.62, 0.15, 0.12, { turn: Math.PI, spin: 0.4, fade: 0.4 })),
      ...both(ball({ color: dark }, [0.34, foot(0.12), 0.07], [0.22, 0.12, 0.25])),
    ],
    head: [
      head.mesh(46),
      ...both(head.dot({ color: '#9a6aa8' }, 0.15, 1.42, [0.032, 0.04, 0.016], { spin: -0.3 })),
      ...both(head.blush(0, 1.33, 0.62)),
    ],
    eye: [0.22, 1.63, 0.115],
    face: [
      express(lips([1.22, 1.16, 1.125, 1.115]), { flat: lips([1.15, 1.15, 1.15, 1.15]), wail: lips([1.06, 1.13, 1.17, 1.185]) }),
      ...both(express(tooth(1.106), { flat: tooth(1.127), wail: tooth(1.16) })),
      head.open(1.07, 0.2, 0.1, 1.08),
    ],
    // Paws resting on its belly.
    arm: bent(body, skin, [0.43, 0.8, 0.06], [0.68, 0.56, 0.18], [0.44, 0.42, 0.5], [0.14, 0.155, 0.135], { paw: dark }),
    loose: [
      ...ears(ear, [0.34, 1.75, -0.05], [0.43, 1.94, -0.05], -0.35),
      { part: body.join(limb(skin, [[0, 0.34, -0.48], [0.03, 0.26, -0.64], [0.1, 0.32, -0.74]], [0.05, 0.04, 0.05])), on: 'hips', pivot: [0, 0.34, -0.48], tip: [0.1, 0.32, -0.74], wag: 0.25 },
    ],
    hat: { half: 0.34, up: 0.04, forward: -0.08, tip: -0.12, glasses: 0.02 },
    cover: -0.03,
    // Heavy: slow to start, and it shakes the dock when it lands.
    manner: { pace: 0.78, bounce: 1, hop: 0.6, weight: 1.65, waddle: 0.05, jiggle: 1 },
  };
}
