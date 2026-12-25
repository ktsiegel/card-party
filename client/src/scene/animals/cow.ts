import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ball, both, Clay, limb, lined, mirror, type Paint, ring, sides } from './clay';
import { bent, foot, hoofed, leg, type Parts } from './rig';

export function cow(): Parts {
  const fur: Paint = { color: '#fff4e6' };
  const brown = '#7a4b38';
  const pink = '#ffc2c0';
  const horn: Paint = { color: '#e8c793', roughness: 0.55 };
  const hoof: Paint = { color: '#5a4038', roughness: 0.5 };
  const body = new Clay(
    fur,
    [
      [[0, 0.42, 0], [0.52, 0.48, 0.45]],
      [[0, 0.87, 0], [0.37, 0.28, 0.32]],
      ...sides([0.32, 0.77, 0.04], [0.15, 0.16, 0.15]),
    ],
    // Patches all round, as only its back shows at its own player's seat.
    [[brown, [-0.36, 0.42, 0.34], [0.25, 0.24, 0.26]], [brown, [0.24, 0.56, -0.4], [0.3, 0.27, 0.27]], [brown, [-0.3, 0.2, -0.36], [0.2, 0.19, 0.22]]],
  );
  const head = new Clay(
    fur,
    [[[0, 1.47, 0], [0.55, 0.48, 0.47]], [[0, 1.24, 0.3], [0.35, 0.2, 0.26]]],
    [[pink, [0, 1.2, 0.5], [0.42, 0.21, 0.36]], [brown, [0.36, 1.62, 0.2], [0.3, 0.36, 0.42]], [brown, [-0.3, 1.66, -0.42], [0.28, 0.26, 0.24]]],
  );
  /** They hang a little, and only one is brown. */
  const ear = (coat: Paint) => head.join(lined(limb(coat, [[0.42, 1.64, -0.04], [0.66, 1.62, -0.01], [0.88, 1.47, 0.04]], [0.08, 0.14, 0.075], 0.5), pink));
  const tail = mergeGeometries([
    body.join(limb(fur, [[0, 0.34, -0.4], [0.05, 0.3, -0.62], [0.16, 0.12, -0.72]], [0.06, 0.045, 0.04])),
    limb({ color: brown }, [[0.15, 0.16, -0.71], [0.2, 0.04, -0.74], [0.24, -0.06, -0.74]], [0.05, 0.085, 0.035]),
  ]);
  return {
    clay: { body, head },
    body: [
      body.mesh(40),
      ...both(leg(body, fur, 0.26, 0.165)),
      ...both(ball(hoof, [0.27, foot(0.11), 0.06], [0.17, 0.11, 0.2])),
    ],
    neck: [
      ring({ color: '#e8503f', roughness: 0.5 }, 0.95, 0.36, 0.05),
      // A bell.
      ball({ color: '#ffd04a', roughness: 0.25 }, [0, 0.83, 0.4], [0.09, 0.095, 0.07]),
      ball({ color: '#8a5a20' }, [0, 0.79, 0.455], [0.022, 0.022, 0.022]),
    ],
    head: [
      head.mesh(48),
      ...both(limb(horn, [[0.23, 1.84, -0.04], [0.31, 1.98, -0.04], [0.29, 2.1, -0.02]], [0.085, 0.07, 0.045])),
      ...both(head.dot({ color: '#d98a90' }, 0.12, 1.32, [0.032, 0.036, 0.016], { spin: -0.3 })),
      // Only on the cheek without a patch.
      head.blush(0, 1.36, -0.85),
    ],
    // A soft forelock.
    tuft: [-0.04, 0.08].map((x) => head.join(limb({ color: brown }, [[x * 0.6, 1.9, 0.02], [x, 1.95, 0.14], [x * 1.7, 1.84, 0.29]], [0.07, 0.08 - x * 0.2, 0.035]))),
    eye: [0.24, 1.53, 0.112],
    face: [...head.smile(1.22, 0.13, 0.05)],
    arm: bent(body, fur, [0.34, 0.8, 0.04], [0.54, 0.57, 0.09], [0.49, 0.33, 0.26], [0.12, 0.12, 0.105], { more: [hoofed(hoof, fur, [0.485, 0.3, 0.29])] }),
    loose: [
      { part: ear({ color: brown }), on: 'head', pivot: [0.46, 1.63, -0.03], tip: [0.88, 1.47, 0.04], twitch: -0.2 },
      { part: mirror(ear(fur)), on: 'head', pivot: [-0.46, 1.63, -0.03], tip: [-0.88, 1.47, 0.04] },
      { part: tail, on: 'hips', pivot: [0, 0.34, -0.42], tip: [0.22, 0, -0.74], wag: 0.3 },
    ],
    itch: 1.2,
    // Placid, and heavier than it thinks.
    manner: { pace: 0.92, bounce: 1, hop: 0.75, weight: 1.35, waddle: 0.05, jiggle: 0.6 },
  };
}
