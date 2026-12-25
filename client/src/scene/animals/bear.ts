import { ball, both, Clay, limb, lined, NOSE, type Paint, repaint, ring, sides } from './clay';
import { bent, ears, foot, leg, type Parts } from './rig';

export function bear(): Parts {
  const fur: Paint = { color: '#8a5632' };
  const honey = '#ffdca6';
  const red: Paint = { color: '#e8503f' };
  const body = new Clay(
    fur,
    [[[0, 0.46, 0], [0.57, 0.5, 0.48]], [[0, 0.88, 0], [0.42, 0.28, 0.35]], ...sides([0.37, 0.78, 0.03], [0.17, 0.17, 0.17])],
    [[honey, [0, 0.42, 0.5], [0.36, 0.38, 0.3]]],
  );
  const head = new Clay(
    fur,
    [[[0, 1.42, 0], [0.61, 0.52, 0.5]], [[0, 1.26, 0.1], [0.54, 0.33, 0.4]], [[0, 1.27, 0.46], [0.23, 0.17, 0.17]]],
    [[honey, [0, 1.25, 0.62], [0.33, 0.24, 0.27]]],
  );
  const ear = head.join(lined(ball(fur, [0.44, 1.83, -0.02], [0.2, 0.2, 0.12], [0, 0.2, 0]), honey));
  return {
    clay: { body, head },
    body: [
      body.mesh(33),
      ...both(leg(body, fur, 0.29, 0.19)),
      ...both(repaint(ball(fur, [0.31, foot(0.11), 0.1], [0.2, 0.11, 0.27], [0, 0.25, 0]), ({ z }) => [honey, (z - 0.14) / 0.08])),
    ],
    // A neckerchief, knotted at the back.
    neck: [
      ring(red, 0.95, 0.42, 0.055),
      ball(red, [0, 0.93, -0.42], [0.08, 0.075, 0.06]),
      limb(red, [[0, 0.93, -0.43], [0.13, 0.8, -0.5], [0.2, 0.66, -0.5]], [0.04, 0.08, 0.07], 0.4),
      limb(red, [[0, 0.93, -0.43], [-0.11, 0.78, -0.5], [-0.13, 0.62, -0.51]], [0.04, 0.08, 0.07], 0.4),
    ],
    head: [
      head.mesh(43),
      head.dot(NOSE, 0, 1.36, [0.095, 0.068, 0.06]),
      ...both(head.blush(0, 1.27, 0.75)),
    ],
    // A soft cowlick.
    tuft: [
      ...[-0.05, 0.07].map((x) => head.join(limb(fur, [[x * 0.5, 1.86, 0.06], [x, 1.98, 0.08], [x * 2 + 0.03, 2.02, 0.14]], [0.09, 0.075, 0.045]))),
    ],
    eye: [0.25, 1.48, 0.106],
    face: [...head.smile(1.27, 0.12, 0.06)],
    arm: bent(body, fur, [0.42, 0.82, 0.03], [0.64, 0.58, 0.08], [0.6, 0.32, 0.24], [0.14, 0.15, 0.155], { paw: honey }),
    loose: [
      ...ears(ear, [0.38, 1.7, -0.02], [0.5, 1.98, -0.02], -0.16),
      { part: ball(fur, [0, 0.24, -0.5], [0.15, 0.15, 0.13]), on: 'hips', pivot: [0, 0.24, -0.38], tip: [0, 0.24, -0.62], twitch: 0.3 },
    ],
    // Big, soft and in no hurry.
    manner: { pace: 0.88, bounce: 0.95, hop: 0.85, weight: 1.3, waddle: 0.07, jiggle: 0.6 },
  };
}
