import type { BufferGeometry } from 'three/webgpu';
import { ball, both, Clay, express, LINE, limb, type Paint, sides, type Spot, TOOTH } from './clay';
import { SHORT_ARMED } from './moves';
import { bent, foot, leg, type Parts } from './rig';

export function tRex(): Parts {
  const skin: Paint = { color: '#6fc24c', roughness: 0.7 };
  const pale = '#f6f0a0';
  const dark = '#3f9140';
  const plate: Paint = { color: '#ff9d3e', roughness: 0.55 };
  const body = new Clay(
    skin,
    [
      [[0, 0.42, 0], [0.46, 0.47, 0.44]],
      [[0, 0.9, 0.02], [0.34, 0.28, 0.32]],
      ...sides([0.3, 0.14, 0.02], [0.25, 0.27, 0.3]),
      [[0.04, 0.2, -0.32], [0.25, 0.21, 0.26]],
    ],
    [[pale, [0, 0.46, 0.52], [0.27, 0.5, 0.36]], [dark, [0, 0.55, -0.46], [0.27, 0.6, 0.36]]],
  );
  const head = new Clay(
    skin,
    [
      [[0, 1.55, -0.02], [0.48, 0.45, 0.43]],
      [[0, 1.36, 0.36], [0.37, 0.22, 0.36]],
      [[0, 1.17, 0.24], [0.36, 0.17, 0.4]],
      ...sides([0.24, 1.71, 0.16], [0.14, 0.13, 0.16]),
      ...sides([0.13, 1.5, 0.56], [0.1, 0.08, 0.1]),
    ],
    [[pale, [0, 1.02, 0.36], [0.6, 0.215, 0.62]], [dark, [0, 1.62, -0.44], [0.25, 0.42, 0.4]]],
  );
  /** The mouth's height, `turn` radians round from the front. */
  const lips = {
    smile: (turn: number) => 1.235 + 0.14 * turn ** 2,
    flat: (turn: number) => 1.285 - 0.12 * turn ** 2,
    wail: (turn: number) => 1.3 - 0.09 * turn ** 2,
  };
  /** Something along the mouth, which moves with it. */
  const onLips = (make: (lip: (turn: number) => number) => BufferGeometry) =>
    express(make(lips.smile), { flat: make(lips.flat), wail: make(lips.wail) });
  /** Plates down the back: made flat to the front, then turned sideways. */
  const ridge = (...plates: [back: number, y: number, tipBack: number, tipY: number, width: number][]) =>
    plates.map(([back, y, tipBack, tipY, width]) =>
      limb(plate, [[back, y, 0], [tipBack, tipY, 0]], [width, width * 0.4], 0.45).rotateY(Math.PI / 2),
    );
  return {
    clay: { body, head },
    body: [
      body.mesh(36),
      ...both(leg(body, skin, 0.3, 0.19)),
      ...both(ball(skin, [0.32, foot(0.1), 0.14], [0.19, 0.1, 0.28], [0, 0.15, 0])),
      ...both(ball(TOOTH, [0.28, foot(0.05), 0.4], [0.04, 0.04, 0.05])),
      ...both(ball(TOOTH, [0.42, foot(0.05), 0.37], [0.04, 0.04, 0.05])),
      ...ridge([0.28, 0.86, 0.46, 0.94, 0.11], [0.38, 0.6, 0.6, 0.66, 0.12], [0.5, 0.32, 0.72, 0.42, 0.1]),
    ],
    head: [
      head.mesh(48),
      ...both(head.dot(LINE, 0.12, 1.53, [0.03, 0.022, 0.012])),
      ...ridge([0.34, 1.7, 0.5, 1.84, 0.13], [0.42, 1.44, 0.6, 1.5, 0.12]),
    ],
    // The first of its spikes.
    tuft: ridge([0.12, 1.92, 0.18, 2.09, 0.12]),
    eye: [0.245, 1.725, 0.116],
    face: [
      onLips((lip) => {
        const turns = [-0.85, -0.6, -0.3, 0, 0.3, 0.6, 0.85];
        return head.line(LINE, [0.008, 0.016, 0.016, 0.016, 0.008], ...turns.map((turn): Spot => [0, lip(turn), turn]));
      }),
      ...[-0.6, -0.2, 0.2, 0.6].map((turn) =>
        onLips((lip) => head.line(TOOTH, [0.036, 0.018], [0, lip(turn) + 0.005, turn], [0, lip(turn) - 0.05, turn])),
      ),
      head.open(1.205, 0.22, 0.1, 1.215),
    ],
    // Tiny, with two claws each. They reach for things, and get nowhere near.
    arm: bent(body, skin, [0.31, 0.82, 0.16], [0.42, 0.72, 0.34], [0.36, 0.75, 0.5], [0.085, 0.07, 0.06], {
      more: [0.33, 0.39].map((x) => ball(TOOTH, [x, 0.755, 0.505], [0.022, 0.022, 0.04])),
    }),
    stretch: 1.1,
    hat: { half: 0.33, up: 0.03, forward: -0.08, tip: -0.12, glasses: 0.03 },
    loose: [
      {
        part: body.join(limb(skin, [[0.04, 0.2, -0.35], [0.3, 0.02, -0.62], [0.68, -0.05, -0.62], [0.95, 0.12, -0.42]], [0.2, 0.17, 0.12, 0.04])),
        on: 'hips', pivot: [0.04, 0.2, -0.3], tip: [0.95, 0.12, -0.42], wag: 0.16,
      },
    ],
    // It stamps.
    manner: { pace: 1, bounce: 1.1, hop: 0.9, weight: 1.35, waddle: 0.03, step: 0.08 },
    moves: SHORT_ARMED,
  };
}
