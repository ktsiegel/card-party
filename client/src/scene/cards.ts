import type { KnownCardIdentity, Variant } from '@hanabi-live/game';
import { ExtrudeGeometry, Float32BufferAttribute, Mesh, MeshStandardNodeMaterial, Shape, SRGBColorSpace, Texture } from 'three/webgpu';
import { attribute, float, max, mix, smoothstep, texture, uniform, uv, varying, vec2 } from 'three/tsl';
import { drawBack, drawCard, HEIGHT, WIDTH } from '../card-face';
import { drawKnown, type Known } from '../clue-marks';
import { ON_TABLE, tint, UNREFLECTED, type Vec3 } from './shared';

/** A card's size in the scene, before any scaling. */
export const CARD = { width: 0.79, height: (0.79 * HEIGHT) / WIDTH, thickness: 0.02 };
/** How high they stand in the rail of a hand, so that their bottom numbers show. */
export const RAISED = 0.1;
const CORNER = 0.063;
/** Added to the level of detail of the pictures. */
const SHARPEN = -0.7;
/** The edge of a card that clues have touched. It is bright enough to glow. */
const GOLD = tint('#ffa51e', 2.6);

/**
 * One set is enough for the whole table. Keep it for the next game of the same variant, or its pictures and shaders are
 * made again.
 *
 * A face must come from `game.shown`, never from `state.deck`, which can name your own cards.
 */
export interface Cards {
  /** A new card, centered on 0, with its front towards +z. Without a face, it shows its back on both sides. */
  make(face?: KnownCardIdentity): Mesh;
  /** Changes what is on a card's front, such as when your own card is played. It has no marks after this. */
  show(card: Mesh, face?: KnownCardIdentity): void;
  /**
   * Gives a card a gold edge once clues have touched it, which flares up when there is another. `known` is for your
   * own cards, and says what is on their back.
   */
  mark(card: Mesh, clues: number, known?: Known): void;
  /** Puts an exclamation point on the front of a card that is the last of its kind, or takes it off. */
  warn(card: Mesh, face: KnownCardIdentity, danger: boolean): void;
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
  let waiting: (() => void)[] = [];
  let disposed = false;

  /** How many clues have touched each card, and when it was last touched by another. */
  const clued = new WeakMap<object, { clues: number; at: number }>();
  /** 0 without clues and 1 with them, and more for a moment after a new one. All cards share the shaders. */
  const lit = uniform(0).onObjectUpdate(({ object }) => {
    const { clues = 0, at = 0 } = (object && clued.get(object)) ?? {};
    return clues && 1 + 1.6 * Math.exp((at - performance.now()) / 400);
  });
  // The white border and the sides.
  const across = uv().sub(0.5).abs().mul(vec2(WIDTH, HEIGHT));
  const edge = smoothstep(0, 1.5, max(across.x.sub(129), across.y.sub(189))).mul(lit.min(1));

  interface Print {
    paint: () => void;
    material: MeshStandardNodeMaterial;
    map: Texture<HTMLCanvasElement>;
    color: Vec3;
    light: Vec3;
  }
  /**
   * `glow` is how brightly the picture shows whatever the light, and `shade` how strongly the light adds to
   * it. Both keep cards readable however dark the scene gets. `behind` is what shows on the back and the edge, if
   * not the same: with one material for the whole card, it is one draw call. `until` shows until the picture is
   * drawn, which then comes before all others.
   */
  function print(draw: () => HTMLCanvasElement, glow: number, shade: number, behind?: Print, until?: Print): Print {
    const map = new Texture<HTMLCanvasElement>();
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = 8;
    if (until?.map.image) {
      map.image = until.map.image;
      map.needsUpdate = true;
    }
    const paint = () => {
      map.image = draw();
      map.needsUpdate = true;
    };
    waiting = until ? [paint, ...waiting] : [...waiting, paint];
    drawing = drawing.then(() => new Promise(requestAnimationFrame)).then(() => {
      if (!disposed) waiting.shift()?.();
    }).catch(console.error); // The next one is still drawn.
    const material = new MeshStandardNodeMaterial({ roughness: 0.6 });
    // Sharper than usual, so that symbols don't blur together on a phone.
    const picture = texture(map).bias(float(SHARPEN));
    // Not `select`, which can read a picture only on one side of it. WebGPU doesn't allow that.
    const front = varying(attribute<'float'>('aFront', 'float'));
    const color: Vec3 = behind ? mix(behind.color, picture.rgb.mul(shade), front) : picture.rgb.mul(shade);
    const light: Vec3 = behind ? mix(behind.light, picture.rgb.mul(glow), front) : picture.rgb.mul(glow);
    material.colorNode = color.mul(edge.oneMinus());
    material.emissiveNode = mix(light.mul(lit.max(1)), GOLD.mul(lit), edge);
    // Three.js doesn't free a material's textures with it.
    material.addEventListener('dispose', () => map.dispose());
    return { paint, material, map, color, light };
  }

  const body = cardBody();
  const back = print(() => drawBack(512), 0.25, 1);
  // These show mostly their own light, so the warm lanterns don't change which color a card reads as.
  const fronts = new Map<string, Print>();
  function front(face: KnownCardIdentity, danger = false): MeshStandardNodeMaterial {
    const key = `${face.suitIndex} ${face.rank} ${danger}`;
    // The usual picture shows until the one with the warning is drawn.
    const known = fronts.get(key) ?? print(() => drawCard(variant, face, 384, danger), 0.7, 0.3, back, fronts.get(`${face.suitIndex} ${face.rank} false`));
    fronts.set(key, known);
    return known.material;
  }

  /** What is on the backs of your cards. There can be hundreds in a game, so each is freed after its last card, a little later as in `retire`. */
  const backs = new Map<string, { print: Print; cards: Set<Mesh> }>();
  function leaveBack(card: Mesh): void {
    for (const [key, { print: { material, paint }, cards }] of backs) {
      if (!cards.delete(card) || cards.size) continue;
      setTimeout(() => material.dispose(), 1000);
      waiting = waiting.filter((each) => each !== paint);
      backs.delete(key);
    }
  }

  const exists = (face?: KnownCardIdentity): face is KnownCardIdentity =>
    !!face && !!variant.suits[face.suitIndex] && variant.ranks.includes(face.rank);
  const show: Cards['show'] = (card, face) => {
    card.material = exists(face) ? front(face) : back.material;
    clued.delete(card);
    leaveBack(card);
  };
  return {
    show,
    mark(card, clues, known) {
      const before = clued.get(card);
      if (clues !== before?.clues) clued.set(card, { clues, at: before ? performance.now() : -Infinity });
      if (!known) return;
      const key = JSON.stringify(known);
      const now = backs.get(key);
      if (now?.cards.has(card)) return;
      const old = [...backs.values()].find(({ cards }) => cards.has(card))?.print ?? back;
      const next = now ?? { print: print(() => drawKnown(variant, known, 512), 0.8, 0.2, undefined, old), cards: new Set() };
      backs.set(key, next);
      card.material = next.print.material;
      leaveBack(card);
      next.cards.add(card);
    },
    warn(card, face, danger) {
      if (exists(face)) card.material = front(face, danger);
    },
    dispose() {
      disposed = true;
      body.dispose();
      for (const { material } of [back, ...fronts.values(), ...[...backs.values()].map((each) => each.print)]) material.dispose();
    },
    make(face) {
      const card = new Mesh(body);
      card.castShadow = card.receiveShadow = true;
      card.layers.set(UNREFLECTED);
      card.layers.enable(ON_TABLE);
      show(card, face);
      // When it is retired.
      card.addEventListener('dispose' as never, () => leaveBack(card));
      return card;
    },
  };
}
