import type { KnownCardIdentity, Variant } from '@hanabi-live/game';
import { ExtrudeGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardNodeMaterial, type Object3D, Scene, Shape, SRGBColorSpace, Texture, type TextureNode } from 'three/webgpu';
import { attribute, float, mix, texture, varying } from 'three/tsl';
import { dim, drawBack, drawCard, HEIGHT, WIDTH } from '../card-face';
import { drawKnown, type Known } from '../clue-marks';
import { makeSheet, ON_SHEET, type Sheet } from './card-sheets';
import { ON_TABLE, UNREFLECTED, type Vec3 } from './shared';

/** A card's size in the scene, before any scaling. */
export const CARD = { width: 0.79, height: (0.79 * HEIGHT) / WIDTH, thickness: 0.02 };
/** How high they stand in the rail of a hand, so that their bottom numbers show. */
export const RAISED = 0.1;
const CORNER = 0.063;
/** Added to the level of detail of the pictures. */
const SHARPEN = -0.7;
/** How wide the pictures are, in pixels: of a card's front, and of a back. */
const [FRONT, BACK] = [384, 512];
/**
 * How many pictures the sheets have room for: of fronts, and of what holders know. Those that anyone sees at once fit: five
 * hands of four and six stacks, and a hand of five that changes all at once. A card without room is drawn by itself.
 */
const ROOM = { fronts: 32, backs: 12 };

/**
 * One set is enough for the whole table. Keep it for the next game of the same variant, or its pictures and shaders are
 * made again.
 *
 * A face must come from `game.shown`, never from `state.deck`, which can name your own cards.
 */
export interface Cards {
  /** Draws most of the cards, wherever they are in the scene. It belongs in the scene too, under nothing that is moved. */
  together: Group;
  /** A new card, centered on 0, with its front towards +z. Without a face, it shows its back on both sides. */
  make(face?: KnownCardIdentity): Mesh;
  /** Changes what is on a card's front, such as when your own card is played. It has no marks after this. */
  show(card: Mesh, face?: KnownCardIdentity): void;
  /**
   * Shows on both sides of a card what its holder knows about it: yours show you their backs. `show` and `warn` take it off.
   * A card that shows its front keeps it until this is drawn, and all such cards change at once.
   */
  mark(card: Mesh, known: Known): void;
  /**
   * Puts an exclamation point on the front of a card that is the last of its kind, or takes it off. With `played`, the
   * card is dimmed, as one like it is on its stack already.
   */
  warn(card: Mesh, face: KnownCardIdentity, danger: boolean, played?: boolean): void;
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
export function makeCards(variant: Variant, room = ROOM): Cards {
  let drawing = Promise.resolve();
  let waiting: (() => void)[] = [];
  let disposed = false;
  /** Pictures drawn since the sheets were last sent. */
  let unsent = 0;
  const sheets: Sheet[] = [];

  /** Every card that may be in the scene. */
  const all = new Set<Mesh>();
  /** Those that were taken out of the scene. Someone is about to free them, and nobody sees them any more. */
  const gone = new Set<Mesh>();
  /** Whose material each one is. */
  const prints = new Map<unknown, Print>();

  interface Print {
    /** The place of its picture in the sheet, if there was room. Its material is never drawn then, and only tells cards apart. */
    sheet?: Sheet | undefined;
    layer?: number | undefined;
    paint: () => void;
    /** Whether its picture is there, or never will be as drawing it failed. */
    readonly ready: boolean;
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
  function print(draw: () => HTMLCanvasElement, glow: number, shade: number, behind?: Print, until?: Print, sheet?: Sheet): Print {
    const layer = sheet?.take();
    const map = new Texture<HTMLCanvasElement>();
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = 8;
    if (layer !== undefined) {
      if (until?.layer !== undefined) sheet!.copy(until.layer, layer);
      else if (until?.map.image) sheet!.paint(layer, until.map.image);
      sheet!.send(); // At once, or what was there before would show.
    } else if (until?.map.image) {
      map.image = until.map.image;
      map.needsUpdate = true;
    }
    let ready = false;
    const paint = () => {
      ready = true;
      if (layer !== undefined) return sheet!.paint(layer, draw());
      map.image = draw();
      map.needsUpdate = true;
    };
    waiting = until ? [paint, ...waiting] : [...waiting, paint];
    drawing = drawing.then(() => new Promise(requestAnimationFrame)).then(() => {
      if (!disposed) waiting.shift()?.();
    }).catch(console.error).then(() => { // The next one is still drawn.
      if (waiting.length && ++unsent < 4) return;
      unsent = 0;
      for (const each of sheets) each.send();
    }).then(turnOver);
    const { material, color, light } = look(texture(map), glow, shade, behind);
    // Three.js doesn't free a material's textures with it.
    material.addEventListener('dispose', () => map.dispose());
    const made: Print = { sheet, layer, paint, get ready() { return ready; }, material, map, color, light };
    prints.set(material, made);
    return made;
  }

  /** The material for a picture, see `print`. */
  function look(map: TextureNode, glow: number, shade: number, behind?: Pick<Print, 'color' | 'light'>): Pick<Print, 'material' | 'color' | 'light'> {
    const material = new MeshStandardNodeMaterial({ roughness: 0.6 });
    // Sharper than usual, so that symbols don't blur together on a phone.
    const picture = map.bias(float(SHARPEN)) as unknown as typeof map & { rgb: Vec3 };
    // Not `select`, which can read a picture only on one side of it. WebGPU doesn't allow that.
    const front = varying(attribute<'float'>('aFront', 'float'));
    const color: Vec3 = behind ? mix(behind.color, picture.rgb.mul(shade), front) : picture.rgb.mul(shade);
    const light: Vec3 = behind ? mix(behind.light, picture.rgb.mul(glow), front) : picture.rgb.mul(glow);
    material.colorNode = color;
    material.emissiveNode = light;
    return { material, color, light };
  }

  const inScene = (object: Object3D | null): boolean => !!object?.visible && (object instanceof Scene || inScene(object.parent));
  /** The cards with a picture in this sheet that would show. */
  function* on(sheet: () => Sheet | undefined): Iterable<readonly [Mesh, number]> {
    for (const card of all) {
      const print = prints.get(card.material);
      if (print?.layer !== undefined && print.sheet === sheet() && inScene(card)) yield [card, print.layer];
    }
  }
  const together = new Group();
  function sheet(width: number, layers: number, glow: number, shade: number, behind?: Print): Sheet | undefined {
    if (!layers) return undefined;
    const made: Sheet = makeSheet([width, Math.round((width * HEIGHT) / WIDTH), layers], body, (map) => look(map, glow, shade, behind).material, () => on(() => made));
    sheets.push(made);
    together.add(made.mesh);
    return made;
  }

  const body = cardBody();
  const back = print(() => drawBack(BACK), 0.25, 1);
  // These show mostly their own light, so the warm lanterns don't change which color a card reads as.
  const [GLOW, SHADE] = [0.7, 0.3];
  const frontSheet = sheet(FRONT, room.fronts, GLOW, SHADE, back);
  const fronts = new Map<string, Print>();
  /** Makes room by forgetting a front that no card has. It is drawn again if one ever does. */
  function forgetFront(): void {
    const seen = new Set([...all].filter((card) => !gone.has(card)).map(({ material }) => material));
    const [key, print] = [...fronts].find(([, { layer, material }]) => layer !== undefined && !seen.has(material)) ?? [];
    if (!print) return;
    fronts.delete(key!);
    waiting = waiting.filter((each) => each !== print.paint);
    leave(print);
  }
  function leave({ sheet, layer, material }: Print): void {
    prints.delete(material);
    if (layer !== undefined) sheet!.free(layer);
  }
  function front(face: KnownCardIdentity, danger = false, played = false): Print {
    const keyOf = (...marks: boolean[]): string => [face.suitIndex, face.rank, ...marks].join(' ');
    const key = keyOf(danger, played);
    // The usual picture shows until the one with the warning, or the dimmed one, is drawn.
    const usual = fronts.get(keyOf(false, false));
    let known = fronts.get(key);
    if (!known && frontSheet?.full) forgetFront();
    known ??= print(() => {
      const picture = drawCard(variant, face, FRONT, danger);
      return played ? dim(picture) : picture;
    }, GLOW, SHADE, back, usual, frontSheet);
    fronts.set(key, known);
    return known;
  }

  /** What holders know about their cards. There can be hundreds in a game, so each is freed after its last card, a little later as in `retire`. */
  const backs = new Map<string, { print: Print; cards: Set<Mesh> }>();
  const [KNOWN_GLOW, KNOWN_SHADE] = [0.8, 0.2];
  const backSheet = sheet(BACK, room.backs, KNOWN_GLOW, KNOWN_SHADE);
  /** Cards that still show their front, and what they will show. */
  const turning = new Map<Mesh, Print>();
  /** Together, or a hand would change card by card. */
  function turnOver(): void {
    if (disposed || ![...turning.values()].every(({ ready }) => ready)) return;
    for (const each of turning.size ? sheets : []) each.send();
    for (const [card, print] of [...turning]) put(card, print);
  }
  function leaveBack(card: Mesh): void {
    for (const [key, { print, cards }] of backs) {
      if (!cards.delete(card) || cards.size) continue;
      const { material, paint } = print;
      leave(print);
      setTimeout(() => material.dispose(), 1000);
      waiting = waiting.filter((each) => each !== paint);
      backs.delete(key);
    }
  }

  const exists = (face?: KnownCardIdentity): face is KnownCardIdentity =>
    !!face && !!variant.suits[face.suitIndex] && variant.ranks.includes(face.rank);
  const show: Cards['show'] = (card, face) => {
    put(card, exists(face) ? front(face) : back);
    leaveBack(card);
  };
  /** Changes what a card shows, and who draws it. */
  function put(card: Mesh, { material, layer }: Print): void {
    turning.delete(card);
    card.material = material;
    card.layers.set(layer === undefined ? UNREFLECTED : ON_SHEET);
    if (layer === undefined) card.layers.enable(ON_TABLE);
  }
  /** Has the card drawn until it is retired, and its copies too. */
  function add(card: Mesh): Mesh {
    all.add(card);
    card.addEventListener('removed', () => gone.add(card));
    card.addEventListener('added', () => gone.delete(card));
    card.addEventListener('dispose' as never, () => {
      all.delete(card);
      gone.delete(card);
      turning.delete(card);
      leaveBack(card);
    });
    card.clone = (() => {
      const copy = add(new Mesh().copy(card, false));
      for (const { cards } of backs.values()) if (cards.has(card)) cards.add(copy);
      return copy;
    }) as never;
    return card;
  }
  return {
    together,
    show,
    mark(card, known) {
      const key = JSON.stringify(known);
      const now = backs.get(key);
      if (now?.cards.has(card)) return;
      // A plain back in between would flash.
      const fromFront = turning.has(card) || [...fronts.values()].some(({ material }) => material === card.material);
      const old = [...backs.values()].find(({ cards }) => cards.has(card))?.print ?? back;
      if (!now && backSheet?.full) gone.forEach(leaveBack);
      const next = now ?? { print: print(() => drawKnown(variant, known, BACK), KNOWN_GLOW, KNOWN_SHADE, undefined, old, backSheet), cards: new Set() };
      backs.set(key, next);
      if (fromFront) {
        turning.set(card, next.print);
        queueMicrotask(turnOver); // Once the whole hand is here, if all of it is drawn already.
      } else put(card, next.print);
      leaveBack(card);
      next.cards.add(card);
    },
    warn(card, face, danger, played) {
      if (!exists(face)) return;
      put(card, front(face, danger, played));
      leaveBack(card);
    },
    dispose() {
      disposed = true;
      body.dispose();
      for (const each of sheets) each.dispose();
      for (const { material } of [back, ...fronts.values(), ...[...backs.values()].map((each) => each.print)]) material.dispose();
    },
    make(face) {
      const card = add(new Mesh(body));
      card.castShadow = card.receiveShadow = true;
      show(card, face);
      return card;
    },
  };
}
