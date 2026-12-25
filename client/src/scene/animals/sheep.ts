import { MathUtils, Vector3 } from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ball, both, Clay, limb, lined, type Lump, type Paint, type Point, repaint } from './clay';
import { bent, ears, foot, hoofed, leg, type Parts } from './rig';

export function sheep(): Parts {
  const wool: Paint = { color: '#fffaf0', roughness: 0.95 };
  const shade = '#e8cdb8';
  const skin: Paint = { color: '#deb5a6' };
  const hoof: Paint = { color: '#4a3038', roughness: 0.5 };
  const pink = '#ffbcc0';
  /** Which ways the curls of wool lie: in a loose spiral, jostled so that they make no rows. */
  const curls = Array.from({ length: 38 }, (_, i) => {
    const [down, round] = [Math.sin(i * 7.1) * 0.08, Math.sin(i * 4.7) * 0.16];
    return new Vector3().setFromSphericalCoords(1, Math.acos(1 - (i + 0.5) / 19) + down, i * 2.4 + round);
  });
  /** Covers a shape in curls, with shade between them. */
  const woolly = (clay: Clay) => {
    const center = new Vector3(...clay.lumps[0]![0]);
    return repaint(clay.mesh(48), (point, normal) => {
      const out = point.clone().sub(center).normalize();
      const curl = curls.reduce((a, b) => (a.distanceTo(out) < b.distanceTo(out) ? a : b));
      const across = out.sub(curl).divideScalar(0.335);
      const rim = Math.min(across.length(), 1);
      point.addScaledVector(normal, 0.085 * (1 - rim * rim) - 0.025);
      normal.addScaledVector(across, 0.9 * (1 - MathUtils.smoothstep(rim, 0.65, 1.05))).normalize();
      return [shade, (rim - 0.6) / 0.6];
    });
  };
  const body = new Clay(wool, [[[0, 0.42, 0], [0.57, 0.52, 0.53]], [[0, 0.85, 0], [0.31, 0.25, 0.3]]]);
  const face = new Clay(skin, [[[0, 1.4, 0.08], [0.42, 0.42, 0.42]], [[0, 1.24, 0.34], [0.25, 0.2, 0.22]]]);
  const cap = new Clay(wool, [[[0, 1.5, -0.13], [0.56, 0.5, 0.47]]]);
  /** A shape with its curls. */
  const thick = ({ lumps }: Clay) => lumps.map(([at, [w, h, d]]): Lump => [at, [w + 0.03, h + 0.03, d + 0.03]]);
  /** The face and its wool, which the eyes sit on. */
  const head = new Clay(skin, [...face.lumps, ...thick(cap)]);
  // They point back a little, out of the way of a waving arm, and are darker, to tell them from it.
  const ear = lined(limb({ color: '#c48f80' }, [[0.42, 1.54, -0.1], [0.68, 1.55, -0.18], [0.9, 1.4, -0.25]], [0.08, 0.14, 0.06], 0.5), pink);
  const tufts: Point[] = [[0, 0.22, -0.52], [-0.08, 0.13, -0.52], [0.08, 0.13, -0.52], [0, 0.12, -0.59]];
  const tail = mergeGeometries(tufts.map((at) => ball(wool, at, [0.09, 0.09, 0.09])));
  return {
    clay: { body: new Clay(wool, thick(body)), head },
    body: [
      woolly(body),
      ...both(leg(body, skin, 0.24, 0.13)),
      ...both(ball(hoof, [0.25, foot(0.1), 0.06], [0.15, 0.1, 0.19])),
    ],
    head: [
      face.mesh(26),
      woolly(cap),
      face.dot({ color: '#f58f98', roughness: 0.4 }, 0, 1.33, [0.07, 0.045, 0.04]),
      ...both(face.blush(0, 1.28, 0.7)),
    ],
    // A forelock.
    tuft: [
      ...both(ball(wool, [0.15, 1.8, 0.24], [0.14, 0.13, 0.13])),
      ball(wool, [0, 1.76, 0.33], [0.13, 0.12, 0.12]),
    ],
    hat: { up: 0.03, wool: 0.015 },
    eye: [0.2, 1.47, 0.105],
    face: [...face.smile(1.26, 0.1, 0.045)],
    arm: bent(body, skin, [0.3, 0.78, 0.08], [0.575, 0.57, 0.21], [0.575, 0.35, 0.31], [0.09, 0.09, 0.08], { more: [hoofed(hoof, skin, [0.575, 0.33, 0.32])] }),
    loose: [
      ...ears(ear, [0.48, 1.54, -0.12], [0.9, 1.4, -0.25], -0.25),
      { part: tail, on: 'hips', pivot: [0, 0.16, -0.42], tip: [0, 0.14, -0.66], twitch: 0.5 },
    ],
    // Springy, and soft all through.
    manner: { pace: 1.05, bounce: 1.25, hop: 0.9, weight: 1.1, waddle: 0.04, jiggle: 0.8 },
  };
}
