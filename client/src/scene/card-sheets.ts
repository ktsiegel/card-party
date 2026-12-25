// Draws many cards in one go, instead of each by itself for the picture, the shadows and the table's polish.

import { type BufferGeometry, DataArrayTexture, InstancedBufferAttribute, InstancedMesh, LinearFilter, LinearMipmapLinearFilter, type Mesh, type MeshStandardNodeMaterial, SRGBColorSpace, type TextureNode } from 'three/webgpu';
import { attribute, texture, uv, varying, vec2 } from 'three/tsl';
import { ON_TABLE, UNREFLECTED } from './shared';

/** No camera sees this layer. On it are cards that a sheet draws. What hangs on them is drawn as usual. */
export const ON_SHEET = 3;
/** The most cards that one draws: all that lie on a table, and as many copies for the bomb to blow up. */
const MOST = 96;

/** Pictures of the same size, stacked in one texture, and all the cards that show them. */
export interface Sheet {
  /** Draws the cards. It belongs in the scene, under nothing that is moved. */
  mesh: InstancedMesh;
  /** There is no room for another picture. */
  readonly full: boolean;
  /** Finds room for a picture, which is black at first, or undefined if there is none. */
  take(): number | undefined;
  free(layer: number): void;
  paint(layer: number, picture: HTMLCanvasElement): void;
  copy(from: number, to: number): void;
  /** Sends the new pictures to the graphics card. It costs as much for several at once as for one. */
  send(): void;
  dispose(): void;
}

/**
 * `find` gives the cards to draw in this frame, and the layer of each one's picture. `makeMaterial` gets the picture
 * to show, whose way up is that of `Texture`.
 */
export function makeSheet(
  [width, height, layers]: readonly [number, number, number],
  body: BufferGeometry,
  makeMaterial: (picture: TextureNode) => MeshStandardNodeMaterial,
  find: () => Iterable<readonly [card: Mesh, layer: number]>,
): Sheet {
  const size = width * height * 4;
  const data = new Uint8Array(size * layers);
  const pictures = new DataArrayTexture(data, width, height, layers);
  pictures.colorSpace = SRGBColorSpace;
  pictures.magFilter = LinearFilter;
  pictures.minFilter = LinearMipmapLinearFilter;
  pictures.generateMipmaps = true;
  pictures.anisotropy = 8;
  pictures.needsUpdate = true;
  const open = Array.from({ length: layers }, (_, i) => i);
  /** Layers that had a picture. */
  const used = new Set<number>();
  let unsent = false;
  const change = (layer: number): void => {
    used.add(layer);
    pictures.addLayerUpdate(layer);
    unsent = true;
  };

  const geometry = body.clone();
  const shown = new InstancedBufferAttribute(new Float32Array(MOST), 1);
  geometry.setAttribute('aLayer', shown);
  const layer = varying(attribute<'float'>('aLayer', 'float')).round().toInt();
  // Data starts at the top, and a canvas's texture at the bottom.
  const material = makeMaterial(texture(pictures, vec2(uv().x, uv().y.oneMinus())).depth(layer) as TextureNode);
  const mesh = new InstancedMesh(geometry, material, MOST);
  mesh.count = 0;
  mesh.visible = false;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.layers.set(UNREFLECTED);
  mesh.layers.enable(ON_TABLE);
  mesh.frustumCulled = false; // Its cards are all over the table.

  // Three.js calls this once a frame, before anything is drawn.
  const update = mesh.updateMatrixWorld.bind(mesh);
  mesh.updateMatrixWorld = (force) => {
    update(force);
    const places = mesh.instanceMatrix;
    let count = 0;
    let [moved, changed] = [false, false];
    for (const [card, layer] of find()) {
      if (count === MOST) break;
      card.updateWorldMatrix(true, false);
      const { elements } = card.matrixWorld;
      if (elements.some((value, i) => places.array[count * 16 + i] !== Math.fround(value))) {
        places.array.set(elements, count * 16);
        moved = true;
      }
      if (shown.array[count] !== layer) {
        shown.array[count] = layer;
        changed = true;
      }
      count++;
    }
    if (moved) places.needsUpdate = true;
    if (changed) shown.needsUpdate = true;
    mesh.count = count;
    mesh.visible = count > 0;
  };

  return {
    mesh,
    get full() {
      return !open.length;
    },
    take() {
      const layer = open.shift();
      if (layer !== undefined && used.delete(layer)) {
        data.fill(0, layer * size, (layer + 1) * size);
        change(layer);
        used.delete(layer);
      }
      return layer;
    },
    free: (layer) => void open.push(layer),
    paint(layer, picture) {
      data.set(picture.getContext('2d')!.getImageData(0, 0, width, height).data, layer * size);
      change(layer);
    },
    copy(from, to) {
      data.copyWithin(to * size, from * size, (from + 1) * size);
      change(to);
    },
    send() {
      if (unsent) pictures.needsUpdate = true;
      unsent = false;
    },
    dispose() {
      mesh.dispose();
      for (const part of [geometry, material, pictures]) part.dispose();
    },
  };
}
