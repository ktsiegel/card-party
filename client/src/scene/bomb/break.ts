import {
  BufferGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Float32BufferAttribute,
  InstancedMesh,
  type Material,
  Matrix4,
  type Mesh,
  type MeshStandardNodeMaterial,
  type Node,
  Shape,
  Vector2,
  Vector3,
} from 'three/webgpu';
import { exp, mix, normalGeometry, normalWorldGeometry, overrideNodes, positionGeometry, positionWorld, smoothstep, vec2, vec3 } from 'three/tsl';
import { type Float, noise, type Vec3 } from '../shared';

/** The points of a shape, one for each corner of each triangle. */
const pointsOf = (geometry: BufferGeometry): Vector3[] => {
  const position = geometry.getAttribute('position');
  return Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i));
};

/** Snaps each plank of the tabletop across in a few jagged places. The pieces are where they were in the world. */
export function breakTop(top: Mesh, random: () => number): BufferGeometry[] {
  const whole = top.geometry.clone().applyMatrix4(top.matrixWorld);
  const looks = whole.getAttribute('aPlank');
  const planks = new Map<number, { look: number[]; points: Vector3[] }>();
  pointsOf(whole).forEach((point, i) => {
    // The second number is different for each plank.
    const look = [looks.getX(i), looks.getY(i), looks.getZ(i), looks.getW(i)];
    if (!planks.has(look[1]!)) planks.set(look[1]!, { look, points: [] });
    planks.get(look[1]!)!.points.push(point);
  });
  whole.computeBoundingBox();
  const { min, max } = whole.boundingBox!;
  const teeth = 6;
  return [...planks.values()].flatMap(({ look, points }, row) => {
    const [back, front] = [Math.min(...points.map(({ z }) => z)), Math.max(...points.map(({ z }) => z))];
    const depths = Array.from({ length: teeth + 1 }, (_, i) => back + ((front - back) * i) / teeth);
    // Its two ends, which may be round.
    const ends = depths.map((z) => {
      const near = points.filter((point) => Math.abs(point.z - z) < (front - back) / teeth).map(({ x }) => x);
      return [Math.min(...near), Math.max(...near)] as const;
    });
    const reach = Math.max(...ends.map(([, right]) => right));
    const count = reach < max.x * 0.8 ? 3 : 4 + (row % 2);
    const breaks = Array.from({ length: count + 1 }, (_, i) => {
      if (i === 0 || i === count) return ends.map(([left, right]) => (i ? right : left));
      const middle = (((i + (random() - 0.5) * 0.5) / count) * 2 - 1) * reach;
      return ends.map(([left, right], tooth) => Math.max(left, Math.min(right, middle + (random() + (tooth % 2)) * 0.05 * max.x)));
    });
    return breaks.slice(1).map((right, i) => {
      const left = breaks[i]!;
      const outline = [...depths.map((z, j) => new Vector2(left[j], z)), ...depths.map((z, j) => new Vector2(right[j], z)).reverse()];
      const piece = new ExtrudeGeometry(new Shape(outline.filter((point, j) => j === 0 || point.distanceTo(outline[j - 1]!) > 0.001)), { depth: max.y - min.y, bevelEnabled: false });
      piece.rotateX(Math.PI / 2).translate(0, max.y, 0);
      return piece.setAttribute('aPlank', new Float32BufferAttribute(pointsOf(piece).flatMap(() => look), 4));
    });
  });
}

/** Takes another part of the table to pieces, beam by beam, and breaks those that cross the middle in two. */
export function breakBase(part: Mesh): BufferGeometry[] {
  const copies = part instanceof InstancedMesh ? part.count : 1;
  return Array.from({ length: copies }, (_, copy) => {
    const place = new Matrix4();
    if (part instanceof InstancedMesh) part.getMatrixAt(copy, place);
    const flat = (part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone()).applyMatrix4(place.premultiply(part.matrixWorld));
    const points = pointsOf(flat);
    // Triangles that share a corner belong to the same beam.
    let beams: { corners: Set<string>; triangles: number[] }[] = [];
    for (let i = 0; i < points.length; i += 3) {
      const at = [0, 1, 2].map((j) => points[i + j]!.toArray().map((value) => value.toFixed(4)).join());
      const met = beams.filter(({ corners }) => at.some((corner) => corners.has(corner)));
      beams = beams.filter((beam) => !met.includes(beam));
      beams.push({ corners: new Set([...met.flatMap(({ corners }) => [...corners]), ...at]), triangles: [...met.flatMap(({ triangles }) => triangles), i] });
    }
    const rightOf = (i: number): boolean => points[i]!.x + points[i + 1]!.x + points[i + 2]!.x > 0;
    const pieces = beams.flatMap(({ triangles }) => (copies > 1 ? [triangles] : [triangles.filter(rightOf), triangles.filter((i) => !rightOf(i))]));
    return pieces.filter(({ length }) => length).map((triangles) => {
      const taken = triangles.flatMap((i) => [i, i + 1, i + 2]);
      const piece = new BufferGeometry();
      for (const [name, { itemSize, array }] of Object.entries(flat.attributes)) {
        piece.setAttribute(name, new Float32BufferAttribute(taken.flatMap((i) => [...array.slice(i * itemSize, (i + 1) * itemSize)]), itemSize));
      }
      return piece;
    });
  }).flat();
}

/** The same wood, for pieces that can be seen from inside where they broke. */
export function openWood(part: Mesh): Material {
  const wood = (part.material as Material).clone();
  wood.side = DoubleSide;
  return wood;
}

/** The tabletop's wood or metal, which keeps its grain as the pieces turn, burnt near the blast and raw where it snapped. */
export function brokenWood(top: Mesh, blast: Vec3, age: Float, isMetal = false): Material {
  const wood = (top.material as MeshStandardNodeMaterial).clone();
  // Its shader asks where in the world the wood is and which way it faces. Answer as before the blast.
  const asBefore = new Map<Node, () => Node>([[positionWorld, () => positionGeometry], [normalWorldGeometry, () => normalGeometry]]);
  for (const key of ['colorNode', 'roughnessNode', 'normalNode'] as const) {
    if (wood[key]) wood[key] = overrideNodes(asBefore, wood[key]) as never;
  }
  const at = positionGeometry;
  const grain = vec3((wood.colorNode ?? vec3(0.2)) as Vec3);
  const splinters = noise(at.xy.mul(vec2(0.35, 1.7)).add(at.z.mul(0.21))).r;
  const snapped = smoothstep(0.25, 0.4, normalGeometry.x.abs());
  const inside = isMetal ? mix(vec3(0.16, 0.17, 0.2), vec3(0.5, 0.52, 0.58), splinters) : mix(vec3(0.2, 0.085, 0.03), vec3(0.62, 0.36, 0.17), splinters);
  const raw = mix(grain, inside, snapped);
  // Burnt black near the bomb, in patches, with embers that die down along the edge of the burn.
  const fromBlast = at.xz.sub(blast.xz).length();
  const patches = noise(at.xz.mul(0.23).add(at.y.mul(0.4))).r.sub(0.5);
  const char = smoothstep(2.3, 0.7, fromBlast.add(patches.mul(4)));
  const smoulder = smoothstep(0.12, 0.3, char).mul(smoothstep(0.62, 0.36, char)).mul(smoothstep(0.54, 0.68, noise(at.xz.mul(2.1)).a)).mul(exp(age.mul(-0.42)));
  // Snapped ends nearer the bomb go on glowing.
  const tips = snapped.mul(smoothstep(4.5, 1.2, fromBlast)).mul(smoothstep(0.42, 0.7, splinters)).mul(exp(age.mul(-0.5)));
  const color = mix(raw, vec3(0.006, 0.005, 0.005), char.mul(0.93));
  wood.colorNode = color;
  // The polish reflected things from where the table stood, so it goes.
  wood.emissiveNode = color.mul(0.1).add(vec3(1.3, 0.2, 0.015).mul(smoulder)).add(vec3(1.7, 0.32, 0.03).mul(tips));
  return wood;
}
