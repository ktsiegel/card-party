import { ball, both, Clay, limb, NOSE, type Paint, ring, sides } from './clay';
import { bent, ears, foot, leg, type Parts } from './rig';

export function dog(): Parts {
  const fur: Paint = { color: '#ffdca6' };
  const brown = '#94502c';
  const white = '#fffaf0';
  const body = new Clay(
    fur,
    [[[0, 0.42, 0], [0.46, 0.46, 0.41]], [[0, 0.86, 0.02], [0.36, 0.28, 0.32]], ...sides([0.31, 0.77, 0.05], [0.14, 0.15, 0.15])],
    [[white, [0, 0.55, 0.5], [0.27, 0.45, 0.34]], [brown, [0.16, 0.5, -0.46], [0.36, 0.3, 0.32]]],
  );
  const head = new Clay(
    fur,
    [
      [[0, 1.45, 0], [0.53, 0.5, 0.48]],
      [[0, 1.29, 0.4], [0.2, 0.16, 0.22]],
      ...sides([0.1, 1.23, 0.42], [0.14, 0.12, 0.18]),
    ],
    [[white, [0, 1.24, 0.6], [0.29, 0.2, 0.3]]],
  );
  const ear = head.join(
    limb({ color: brown }, [[0.28, 1.84, -0.03], [0.5, 1.82, 0.02], [0.63, 1.52, 0.08], [0.6, 1.18, 0.14]], [0.09, 0.14, 0.19, 0.14], 0.5),
  );
  return {
    clay: { body, head },
    body: [
      body.mesh(34),
      ring({ color: '#19a7b4', roughness: 0.4 }, 0.95, 0.35, 0.055),
      ball({ color: '#ffd04a', roughness: 0.25 }, [0, 0.84, 0.4], [0.075, 0.08, 0.03], [-0.15, 0, 0]),
      ...both(leg(body, fur, 0.24, 0.16)),
      ...both(ball({ color: white }, [0.26, foot(0.1), 0.1], [0.165, 0.1, 0.24], [0, 0.2, 0])),
    ],
    head: [
      head.mesh(48),
      head.patch(brown, 0.255, 1.56, 0.175, 0.21, { spin: -0.25 }),
      // One brow is on the patch, so only the other needs color.
      head.patch(brown, -0.2, 1.71, 0.06, 0.035, { spin: 0.25, fade: 0.5 }),
      head.dot(NOSE, 0, 1.4, [0.095, 0.07, 0.065]),
      ...head.blush(0, 1.27, 0.85),
    ],
    eye: [0.22, 1.54, 0.105],
    face: [...head.smile(1.29, 0.17, 0.07)],
    arm: bent(body, fur, [0.33, 0.8, 0.05], [0.52, 0.58, 0.1], [0.48, 0.34, 0.26], [0.12, 0.115, 0.12], {
      more: [ball({ color: white }, [0.475, 0.31, 0.28], [0.13, 0.12, 0.13])],
    }),
    loose: [
      ...ears(ear, [0.36, 1.84, 0], [0.6, 1.18, 0.14], 0.16),
      {
        part: body.join(limb({ color: brown }, [[0, 0.24, -0.36], [0.06, 0.38, -0.62], [0.2, 0.7, -0.6]], [0.1, 0.1, 0.06])),
        on: 'hips', pivot: [0, 0.24, -0.38], tip: [0.2, 0.7, -0.6], wag: 0.45,
      },
    ],
    itch: 1.02,
    // Eager, with a tail that says so.
    manner: { pace: 1.15, bounce: 1.2, hop: 1, weight: 1 },
  };
}
