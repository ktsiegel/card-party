import { ball, both, Clay, limb, lined, type Paint, ring, sides } from './clay';
import { bent, ears, foot, hoofed, leg, type Parts } from './rig';

export function reindeer(): Parts {
  const fur: Paint = { color: '#bd8c6c' };
  const cream = '#ffe6c4';
  const antler: Paint = { color: '#ecc896', roughness: 0.6 };
  const hoof: Paint = { color: '#573426', roughness: 0.5 };
  const scarf: Paint = { color: '#35a566' };
  const body = new Clay(
    fur,
    [
      [[0, 0.42, 0], [0.42, 0.45, 0.38]],
      [[0, 0.9, 0], [0.3, 0.3, 0.28]],
      ...sides([0.27, 0.78, 0.04], [0.14, 0.15, 0.14]),
    ],
    [[cream, [0, 0.5, 0.44], [0.25, 0.42, 0.3]], [cream, [0, 0.12, -0.42], [0.26, 0.24, 0.26]]],
  );
  // A longer face than the others.
  const head = new Clay(
    fur,
    [[[0, 1.52, -0.02], [0.47, 0.45, 0.44]], [[0, 1.29, 0.17], [0.35, 0.25, 0.34]], [[0, 1.21, 0.38], [0.24, 0.17, 0.2]]],
    [[cream, [0, 1.16, 0.6], [0.33, 0.2, 0.36]]],
  );
  const ear = head.join(lined(limb(fur, [[0.36, 1.64, -0.06], [0.62, 1.66, -0.03], [0.86, 1.55, 0.02]], [0.08, 0.135, 0.05], 0.5), cream));
  return {
    clay: { body, head },
    body: [
      body.mesh(32),
      ...both(leg(body, fur, 0.21, 0.13)),
      ...both(ball(hoof, [0.22, foot(0.11), 0.05], [0.15, 0.11, 0.18])),
      // A fawn's spots.
      ...[[0.14, 0.62], [0.24, 0.44], [0.03, 0.42]].map(([x, y]) => body.patch(cream, x!, y!, 0.05, 0.05, { turn: Math.PI, fade: 0.3 })),
    ],
    neck: [
      ring(scarf, 0.96, 0.33, 0.085),
      ball(scarf, [0.15, 0.92, 0.34], [0.1, 0.1, 0.08]),
      // One end of the scarf in front, and the other down its back.
      limb(scarf, [[0.15, 0.92, 0.36], [0.24, 0.74, 0.46], [0.25, 0.55, 0.48]], [0.06, 0.08, 0.09], 0.4),
      limb(scarf, [[-0.1, 0.96, -0.36], [-0.13, 0.76, -0.42], [-0.14, 0.52, -0.46]], [0.07, 0.09, 0.1], 0.4),
    ],
    head: [
      head.mesh(44),
      head.dot({ color: '#ff2a20', roughness: 0.16, glow: 0.35 }, 0, 1.36, [0.098, 0.092, 0.095]),
      ...both(limb(antler, [[0.16, 1.88, -0.06], [0.25, 2.12, -0.08], [0.48, 2.28, -0.06], [0.54, 2.56, 0]], [0.065, 0.06, 0.055, 0.045])),
      ...both(limb(antler, [[0.25, 2.1, -0.08], [0.17, 2.25, -0.04], [0.18, 2.41, 0]], [0.05, 0.05, 0.042])),
      ...both(limb(antler, [[0.43, 2.24, -0.07], [0.62, 2.28, -0.04], [0.75, 2.42, 0]], [0.05, 0.05, 0.042])),
      ...both(head.blush(0, 1.37, 0.8)),
    ],
    // Hair between the antlers.
    tuft: [-0.04, 0.08].map((x) =>
      head.join(limb({ color: '#8a5a40' }, [[x * 0.6, 1.92, -0.08], [x, 1.98, 0.1], [x * 1.6, 1.9, 0.26]], [0.08, 0.085 - x * 0.2, 0.035])),
    ),
    eye: [0.22, 1.57, 0.105],
    face: [...head.smile(1.21, 0.12, 0.055)],
    arm: bent(body, fur, [0.29, 0.8, 0.04], [0.47, 0.57, 0.08], [0.43, 0.34, 0.24], [0.11, 0.11, 0.09], { more: [hoofed(hoof, fur, [0.425, 0.31, 0.27])] }),
    loose: [
      ...ears(ear, [0.4, 1.64, -0.05], [0.86, 1.55, 0.02], 0.2),
      // A pale tail held up.
      { part: limb({ color: cream }, [[0, 0.22, -0.34], [0, 0.32, -0.48], [0, 0.42, -0.5]], [0.08, 0.09, 0.04]), on: 'hips', pivot: [0, 0.22, -0.34], tip: [0, 0.42, -0.5], twitch: 0.5 },
    ],
    itch: 1.2,
    // Light on its hooves, prancing.
    manner: { pace: 1.05, bounce: 1, hop: 0.8, weight: 0.7, step: 0.09 },
  };
}
