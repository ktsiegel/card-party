import { type BufferGeometry, CircleGeometry, CylinderGeometry, LatheGeometry, Vector2 } from 'three/webgpu';

/** What each part of a dumbbell is made of: black rubber, a disc at both ends, and a steel handle. */
export type Stuff = 'rubber' | 'color' | 'steel';

/** A dumbbell round the origin with its handle along x, and a flat side down. `size` is the radius of its heads, and `grip` half the length of its handle. Seen close up, its discs need more `sides`. */
export function dumbbell(size: number, grip: number, sides = 14): { part: BufferGeometry; stuff: Stuff }[] {
  const long = size * 1.15;
  const outline = [[0, -0.5], [0.8, -0.5], [1, -0.3], [1, 0.3], [0.8, 0.5], [0, 0.5]].map(([x, y]) => new Vector2(x! * size, y! * long));
  return [
    ...[-1, 1].flatMap((side) => {
      const hex = new LatheGeometry(outline, 6).toNonIndexed();
      hex.computeVertexNormals();
      const disc = new CircleGeometry(size * 0.55, sides).rotateX((-side * Math.PI) / 2).translate(0, side * (long / 2 + 0.006), 0).toNonIndexed();
      const place = (part: BufferGeometry): BufferGeometry => part.rotateZ(-Math.PI / 2).translate(side * (grip + long / 2), 0, 0);
      return [{ part: place(hex), stuff: 'rubber' as const }, { part: place(disc), stuff: 'color' as const }];
    }),
    { part: new CylinderGeometry(0.036, 0.036, grip * 2 + 0.02, 10, 1, true).rotateZ(Math.PI / 2).toNonIndexed(), stuff: 'steel' },
  ];
}
/** From the middle of its heads to their flat sides, as a share of `size`. */
export const FLAT = Math.cos(Math.PI / 6);
