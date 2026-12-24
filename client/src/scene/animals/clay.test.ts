import { type BufferGeometry, Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import { ball, Clay, limb, mirror, ring, sides } from './clay';

const COAT = { color: '#4080c0' };
const clay = new Clay(COAT, [[[0, 1.4, 0], [0.55, 0.5, 0.48]], [[0, 1.3, 0.4], [0.2, 0.16, 0.2]], ...sides([0.4, 1.7, 0], [0.18, 0.18, 0.15])]);
const PARTS = {
  'lump of clay': clay.mesh(32),
  ball: ball(COAT, [0.3, 1, 0], [0.2, 0.1, 0.3], [0.2, 0.4, 0]),
  ring: ring(COAT, 1, 0.4, 0.06),
  arm: limb(COAT, [[0.4, 0.8, 0], [0.6, 0.6, 0.1], [0.6, 0.3, 0.3]], [0.14, 0.15, 0.1]),
  'flat ear': limb(COAT, [[0.2, 1.7, 0], [0.3, 2.1, 0], [0.3, 2.6, 0.1]], [0.1, 0.17, 0.05], 0.5),
  line: clay.line(COAT, [0.01, 0.02], [0, 1.2], [0.1, 1.15], [0.2, 1.2]),
};

/** Counts edges without a second triangle that runs the other way, and measures the space inside, below 0 if it is inside out. */
function check(geometry: BufferGeometry): { holes: number; inside: number } {
  const position = geometry.getAttribute('position');
  const points = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i));
  // Vertices in the same place are one, as where a sphere's ends meet.
  const corners = [...geometry.index!.array].map((i) => points.findIndex((point) => point.distanceTo(points[i]!) < 1e-5));
  const edges = new Map<string, number>();
  let inside = 0;
  for (let i = 0; i < corners.length; i += 3) {
    const [a, b, c] = corners.slice(i, i + 3) as [number, number, number];
    for (const [from, to] of [[a, b], [b, c], [c, a]] as const) {
      const edge = `${Math.min(from, to)} ${Math.max(from, to)}`;
      edges.set(edge, (edges.get(edge) ?? 0) + Math.sign(to - from));
    }
    inside += points[a]!.dot(points[b]!.clone().cross(points[c]!)) / 6;
  }
  return { holes: [...edges.values()].filter(Boolean).length, inside };
}

test.each(Object.entries(PARTS))('a %s has no holes and is not inside out, nor is its mirror image', (_, part) => {
  for (const shape of [part, mirror(part)]) {
    const { holes, inside } = check(shape);
    expect(holes).toBe(0);
    expect(inside).toBeGreaterThan(0);
  }
});
