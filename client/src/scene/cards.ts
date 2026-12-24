import type { KnownCardIdentity, Variant } from '@hanabi-live/game';
import { ExtrudeGeometry, Float32BufferAttribute, Mesh, MeshStandardNodeMaterial, Shape, SRGBColorSpace, Texture } from 'three/webgpu';
import { attribute, float, mix, texture, varying } from 'three/tsl';
import { drawBack, drawCard, HEIGHT, WIDTH } from '../card-face';
import { ON_TABLE, UNREFLECTED } from './shared';

/** A card's size in the scene, before any scaling. */
export const CARD = { width: 0.79, height: (0.79 * HEIGHT) / WIDTH, thickness: 0.02 };
const CORNER = 0.063;
/** Added to the level of detail of the pictures. */
const SHARPEN = -0.7;

/**
 * One set is enough for the whole table. Keep it for the next game of the same variant, or its pictures and shaders are
 * made again.
 *
 * A face must come from `game.shown`, never from `state.deck`, which can name your own cards.
 */
export interface Cards {
  /** A new card, centered on 0, with its front towards +z. Without a face, it shows its back on both sides. */
  make(face?: KnownCardIdentity): Mesh;
  /** Changes what is on a card's front, such as when your own card is played. */
  show(card: Mesh, face?: KnownCardIdentity): void;
  /** Frees the graphics memory of all these cards. Take them out of the scene first. */
  dispose(): void;
}

/**
 * A card with softened edges. Its sides are flat but lit as if they bulged a little, so light changes
 * gently across them as it does over real card stock, which is never quite flat.
 *
 * `aFront` is 1 on the front, and 0 on the back and the edge.
 */
function cardBody(): ExtrudeGeometry {
  const { width, height, thickness } = CARD;
  const [x, y] = [width / 2, height / 2];
  const outline = new Shape();
  outline.moveTo(-x + CORNER, -y);
  outline.lineTo(x - CORNER, -y).quadraticCurveTo(x, -y, x, -y + CORNER);
  outline.lineTo(x, y - CORNER).quadraticCurveTo(x, y, x - CORNER, y);
  outline.lineTo(-x + CORNER, y).quadraticCurveTo(-x, y, -x, y - CORNER);
  outline.lineTo(-x, -y + CORNER).quadraticCurveTo(-x, -y, -x + CORNER, -y);
  const soft = 0.005;
  const body = new ExtrudeGeometry(outline, {
    depth: thickness - soft * 2, bevelThickness: soft, bevelSize: soft, bevelOffset: -soft, bevelSegments: 2, curveSegments: 8,
  });
  body.translate(0, 0, soft - thickness / 2);

  // Three.js puts the back first, then the front, then the edge.
  const side = body.groups[0]!.count / 2;
  const isFront = (i: number): boolean => i >= side && i < side * 2;
  const { position, normal, uv } = body.attributes;
  for (let i = 0; i < position!.count; i++) {
    const [across, up] = [position!.getX(i) / width, position!.getY(i) / height];
    if (i < side * 2) {
      normal!.setXYZ(i, across * 0.3, up * 0.22, normal!.getZ(i));
      uv!.setXY(i, 0.5 + (isFront(i) ? across : -across), 0.5 + up);
    } else {
      // All of the edge is the color of the white border.
      uv!.setXY(i, 0.025, 0.5);
    }
  }
  body.setAttribute('aFront', new Float32BufferAttribute(Array.from({ length: position!.count }, (_, i) => Number(isFront(i))), 1));
  body.clearGroups();
  return body;
}

/**
 * The cards of one game. All have one shape, and equal cards share one picture. Pictures are drawn one per
 * frame, so that a whole table of them doesn't hold up the page. Until then, a card is dark.
 */
export function makeCards(variant: Variant): Cards {
  let drawing = Promise.resolve();
  let disposed = false;

  /**
   * `glow` is how brightly the picture shows whatever the light, and `shade` how strongly the light adds to
   * it. Both keep cards readable however dark the scene gets. `behind` is what shows on the back and the edge, if
   * not the same: with one material for the whole card, it is one draw call.
   */
  function print(draw: () => HTMLCanvasElement, glow: number, shade: number, behind?: MeshStandardNodeMaterial): MeshStandardNodeMaterial {
    const map = new Texture<HTMLCanvasElement>();
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = 8;
    drawing = drawing.then(() => new Promise(requestAnimationFrame)).then(() => {
      if (disposed) return;
      map.image = draw();
      map.needsUpdate = true;
    }).catch(console.error); // The next one is still drawn.
    const material = new MeshStandardNodeMaterial({ roughness: 0.6 });
    // Sharper than usual, so that symbols don't blur together on a phone.
    const picture = texture(map).bias(float(SHARPEN));
    const color = picture.rgb.mul(shade);
    const light = picture.rgb.mul(glow);
    // Not `select`, which can read a picture only on one side of it. WebGPU doesn't allow that.
    const front = varying(attribute<'float'>('aFront', 'float'));
    material.colorNode = behind ? mix(behind.colorNode as typeof color, color, front) : color;
    material.emissiveNode = behind ? mix(behind.emissiveNode as typeof light, light, front) : light;
    // Three.js doesn't free a material's textures with it.
    material.addEventListener('dispose', () => map.dispose());
    return material;
  }

  const body = cardBody();
  const back = print(() => drawBack(512), 0.25, 1);
  // These show mostly their own light, so the warm lanterns don't change which color a card reads as.
  const fronts = new Map<string, MeshStandardNodeMaterial>();
  function front(face: KnownCardIdentity): MeshStandardNodeMaterial {
    const key = `${face.suitIndex} ${face.rank}`;
    const known = fronts.get(key) ?? print(() => drawCard(variant, face, 384), 0.7, 0.3, back);
    fronts.set(key, known);
    return known;
  }

  const show: Cards['show'] = (card, face) => {
    const known = face && variant.suits[face.suitIndex] && variant.ranks.includes(face.rank);
    card.material = known ? front(face) : back;
  };
  return {
    show,
    dispose() {
      disposed = true;
      for (const part of [body, back, ...fronts.values()]) part.dispose();
    },
    make(face) {
      const card = new Mesh(body);
      card.castShadow = card.receiveShadow = true;
      card.layers.set(UNREFLECTED);
      card.layers.enable(ON_TABLE);
      show(card, face);
      return card;
    },
  };
}
