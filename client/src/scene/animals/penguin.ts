import { ball, both, Clay, express, limb, type Paint } from './clay';
import { bent, foot, type Parts } from './rig';

export function penguin(): Parts {
  const blue: Paint = { color: '#4f82d6' };
  const navy = '#2d4fa3';
  const pale = '#cfe4ff';
  const white = '#fff7ea';
  const orange: Paint = { color: '#ff9a24', roughness: 0.45 };
  // Hardly any legs, so it is all belly down to its feet.
  const body = new Clay(
    blue,
    [[[0, 0.38, 0], [0.54, 0.6, 0.48]], [[0, 0.92, 0], [0.4, 0.32, 0.35]]],
    // A darker back, like a tailcoat.
    [[navy, [0, 0.36, -0.5], [0.42, 0.52, 0.42]]],
  );
  const head = new Clay(
    blue,
    [[[0, 1.42, 0], [0.57, 0.53, 0.51]]],
    [[navy, [0, 1.72, -0.2], [0.42, 0.34, 0.5]]],
  );
  // The face is painted white, which its blush fades into.
  const mask = new Clay({ color: white }, [[[0, 1.42, 0], [0.594, 0.554, 0.534]]]);
  const beak = (y: number, width: number, height: number, length: number) =>
    limb(orange, [[0, 0, 0.42], [0, 0, 0.56], [0, -0.03, 0.5 + length]], [0.11, 0.1, 0.03]).scale(width, height, 1).translate(0, y, 0);
  const jaw = beak(1.305, 0.8, 0.5, 0.15);
  const dropped = (turn: number) => jaw.clone().translate(0, -1.3, -0.45).rotateX(turn).translate(0, 1.27, 0.45);
  return {
    clay: { body, head },
    body: [
      body.mesh(32),
      body.patch(white, 0, 0.44, 0.4, 0.52),
      ...both(ball(orange, [0.23, foot(0.075), 0.2], [0.2, 0.075, 0.27], [0, 0.3, 0])),
    ],
    head: [
      head.mesh(32),
      // Two rounds and a chin make the heart-shaped face.
      ...both(head.patch(white, 0.2, 1.45, 0.235, 0.29, { spin: -0.1 })),
      head.patch(white, 0, 1.31, 0.385, 0.27),
      // Golden patches like a king penguin's, which show from behind.
      ...both(head.patch('#ffc04d', 0, 1.25, 0.14, 0.25, { turn: 2.15, spin: 0.45, fade: 0.35 })),
      beak(1.36, 1.08, 0.72, 0.22),
      ...both(mask.blush(0.28, 1.31, 0, 0.12)),
    ],
    // Two feathers.
    tuft: [
      head.join(limb(blue, [[0, 1.88, 0], [0.01, 2.04, 0], [0.13, 2.13, 0.02]], [0.08, 0.07, 0.04])),
      head.join(limb(blue, [[0, 1.88, 0], [-0.05, 1.99, 0], [-0.15, 2.03, 0.02]], [0.08, 0.06, 0.04])),
    ],
    hat: { glasses: 0.02 },
    eye: [0.21, 1.48, 0.108],
    face: [
      express(jaw, { wail: dropped(0.32), laugh: dropped(0.42) }),
      mask.open(1.27, 0.12, 0.08, 1.3),
    ],
    arm: bent(body, blue, [0.37, 0.92, 0], [0.62, 0.72, 0.03], [0.76, 0.42, 0.09], [0.12, 0.15, 0.07], { flat: 0.5, paw: pale }),
    loose: [
      {
        part: body.join(limb({ color: navy }, [[0, 0.12, -0.34], [0, 0.05, -0.56], [0, 0.2, -0.78]], [0.16, 0.15, 0.05])),
        on: 'hips', pivot: [0, 0.12, -0.36], tip: [0, 0.2, -0.78], twitch: 0.3,
      },
    ],
    // Stiff, rocking from foot to foot.
    manner: { pace: 1.1, bounce: 0.6, hop: 0.75, weight: 0.8, waddle: 0.13, step: 0.05 },
  };
}
