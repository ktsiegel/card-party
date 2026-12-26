import { Box3, type BufferAttribute, CircleGeometry, InstancedMesh, Light, MathUtils, Matrix4, Mesh, MeshBasicNodeMaterial, type Object3D, Raycaster, Sprite, SpriteNodeMaterial, Vector2, Vector3, Vector4 } from 'three/webgpu';
import { lights, smoothstep, uv } from 'three/tsl';
import type { Avatar, Hat } from '../../messages';
import { BODIES, ONLOOKERS } from '../animal-light';
import { CARD, RAISED } from '../cards';
import { GOLD, makeLabel } from '../label';
import type { Layout, Stand } from '../layout';
import { drawPointer } from '../pointer';
import type { GameScene } from '../scene';
import { type Frame, TABLE_TOP } from '../setting';
import { type Solid, UNREFLECTED } from '../shared';
import type { TableView } from '../table-view';
import { type Animal, type Gait, makeAnimal } from './act';
import { ANIMALS } from './animals';
import { SPACING } from '../hands';
import { felt } from './material';
import type { Act } from './moves';
import { LEGS, type Parts } from './rig';
import { makeWalk, type Place, type Walk } from './walk';

/** In `BODIES`, for a place where nobody stands: far off, and flat. */
const NOBODY = new Vector4(0, 99, 0.1, 0);
/** From the top of an animal to the middle of its name, as a share of the height of the letters. */
const ABOVE = 1.15;
/**
 * How far down the panels reach on a phone held sideways, in CSS pixels, with a little room: in the corners, and in the
 * middle, where giving a clue is this wide. From style.css.
 */
const PANELS = { corners: 130, middle: 109, wide: 412 };
/** `ABOVE` on a phone, for the others. Their names are smaller there, and would seem to touch the ears. */
const ABOVE_ON_PHONE = 1.8;
/**
 * The arrow at the name of whoever's turn it is. `size` is its height, or `large` where there is room, `gap` is between it
 * and the name, and `bob` is how far it moves up and down, all as shares of the height of the letters.
 */
const ARROW = { size: 1.9, large: 2.7, gap: 0.3, bob: 0.12 };
/** The time under a name: its height, and from the middle of the name down to its own, as shares of the height of the letters. */
const TIME = { size: 0.9, down: 1.5 };
/** Where the panels in the corners of a large window end, in CSS pixels. From style.css. */
const cornersEnd = (height: number): number => 16 + Math.max(160, 0.28 * height, Math.min(0.31 * height, 0.44 * height - 96));
/** On an upright phone, the panel that says whose turn it is ends right above the names, this far from the middle in CSS pixels. */
const NOTE = 100;

/** The height of the names of those who watch, as a share of the others'. */
const SMALLER = 0.8;

/** How far behind the others their dumbbells lie, in an animal's own size. */
const WEIGHTS_BEHIND = 1.3;

/** A soft round shadow for each of so many animals, 1 in size, on the ground. */
function makeShadows(count: number): InstancedMesh {
  const material = new MeshBasicNodeMaterial({ color: '#000000', transparent: true, depthWrite: false });
  material.opacityNode = smoothstep(0.5, 0.12, uv().sub(0.5).length()).mul(0.6);
  const shadows = new InstancedMesh(new CircleGeometry(0.95, 24).rotateX(-Math.PI / 2), material, count);
  shadows.layers.set(UNREFLECTED);
  // Its bounds would have to follow the matrices.
  shadows.frustumCulled = false;
  return shadows;
}

interface Kept extends Animal {
  parts: Parts;
  /** How far it reaches at its own size, ears included: up, and out from its middle. */
  top: number;
  radius: number;
  /** How far what it sits in reaches. */
  room: number;
  /** Which of those it has. */
  tube: number;
  /** How far it has walked, in its own size. */
  way: number;
}

/** At the start and at the end of a walk. */
interface Ends {
  from: number;
  to: number;
}

interface Player {
  hat?: Hat | undefined;
  avatar: Avatar;
  name: string;
}

export interface Seats {
  /**
   * Seats an animal for each player, clockwise from you, or none. No two may be the same. They get their places
   * once the table is laid for as many players. With `walk`, those who were seated already go there from their old ones,
   * which takes as many seconds as this answers.
   */
  show(players: readonly Player[], walk?: boolean): number;
  /**
   * Shows the animals of those who only watch, also when nobody new does. They stay where they are, and have the places after the
   * players' for `play`. Call it after `show`.
   */
  watch(watchers: readonly Player[]): void;
  /** Makes an animal with its hat before it is seated, and draws it in `stage` until then. */
  prepare(player: Omit<Player, 'name'>, stage: Object3D): void;
  /** Lights the name of the player whose turn it is, with an arrow that points down at them, clockwise from you. It is you at first. */
  setTurn(seat: number | undefined): void;
  /** Makes the name of one player blue, clockwise from you, or nobody's. */
  setPicked(seat: number | undefined): void;
  /** Shows a time under the name of one player, clockwise from you, or none. */
  setTime(shown: { seat: number; time: string } | undefined): void;
  /**
   * Whose animal or name is at a point of the page, in CSS pixels, clockwise from you. If none is, the nearest name no
   * further than `reach`.
   */
  at(x: number, y: number, reach?: number): number | undefined;
  /**
   * Where the middle of something as wide and high as `size` goes beside a name, in CSS pixels: clear of the other names, of the
   * arrow and of the edges. Undefined where the name isn't in the picture.
   */
  beside(seat: number, size: number): { x: number; y: number } | undefined;
  /** Dims the names of the players who have no connection now, clockwise from you. */
  setAway(seats: readonly number[]): void;
  /** Makes a player's animal act, clockwise from you, or a watcher's. `long` makes it last twice as long. */
  play(seat: number, action: Act, long?: boolean): void;
  /** Makes a player's animal throw a snowball at another one, both clockwise from you. */
  throwAt(seat: number, to: number): void;
  /** Whether a snowball will go over an animal's head in so many seconds, if it ducks now. */
  under(seat: number, soon: number): boolean | undefined;
  /** The snowball that an animal is throwing: its size and place in the scene, and whether it has left the hand. */
  snowball(seat: number): { size: number; at: Vector3; thrown: boolean } | undefined;
  /** How many radians to the left of where an animal looks a place is, from -π to π. */
  bearing(seat: number, from: Vector3): number;
  /** An animal is hit by a snowball, from this many radians to its left. */
  hit(seat: number, turn: number): void;
  /** Puts something on an animal's head, as large as the animal is, looking out of it: on its face, or `turn` radians to the left of that. Answers whether there is one. */
  onHead(seat: number, thing: Object3D, turn?: number): boolean;
  /** Ends whatever they are all doing, for the next game. */
  rest(): void;
  /** Whether every animal is crying at this moment. */
  allCry(): boolean;
  /** Where the animals stand and how big they are, players first, for whatever must not pass through them. */
  solids(): Solid[];
}

/**
 * Stands the animals round the table, with their names above them. Make it after the table's view, which sets the camera
 * that the names are sized for. Every light must be in the scene by the first frame, or it won't reach the animals.
 */
export function makeSeats({ animals: group, setting, camera, onFrame }: GameScene, table: Pick<TableView, 'layout'>): Seats {
  /** Never freed, so that swapping back and forth costs nothing. */
  const kept = new Map<Avatar, Kept>();
  const keep = ({ avatar, hat }: Omit<Player, 'name'>): Kept => {
    let animal = kept.get(avatar);
    if (!animal) {
      const parts = ANIMALS[avatar]();
      animal = { ...makeAnimal(parts, Object.keys(ANIMALS).indexOf(avatar) * 7.3), parts, top: 0, radius: 0, room: 0, tube: 0, way: 0 };
      kept.set(avatar, animal);
    }
    if (animal.wear(hat) || !animal.top) {
      // As it stands at rest, whatever it is doing now.
      const { min, max } = new Box3().setFromBufferAttribute(animal.body.geometry.getAttribute('position') as BufferAttribute);
      // A name needs a little more room above a hat, which is wider than a head and seen from above.
      animal.top = max.y + LEGS + (hat ? 0.08 : 0);
      animal.radius = Math.max(max.x, -min.x, max.z, -min.z);
    }
    return animal;
  };

  let seated: Kept[] = [];
  let watching: Kept[] = [];
  let players: readonly Player[] = [];
  let current: number | undefined;
  let picked: number | undefined;
  /** One for each place, above whoever stands there. Any wider, and on a phone they would run off the screen. */
  const labels = BODIES.map(() => makeLabel(9, true));
  group.add(...labels.map(({ sprite }) => sprite));
  const watcherLabels = ONLOOKERS.map(() => makeLabel(9, true));
  const shadows = makeShadows(ONLOOKERS.length);
  group.add(...watcherLabels.map(({ sprite }) => sprite), shadows);
  let timed: { seat: number; time: string } | undefined;
  const timeLabel = makeLabel(7, true);
  timeLabel.sprite.visible = false;
  group.add(timeLabel.sprite);
  const arrow = new Sprite(new SpriteNodeMaterial({ map: drawPointer(GOLD), transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: false }));
  arrow.renderOrder = 1;
  arrow.layers.set(UNREFLECTED);
  group.add(arrow);
  const write = (): void => players.forEach(({ name }, i) => labels[i]!.write(name, i === current, i === picked));

  let layout: Layout | undefined;
  /** How many cards your hand has room for. */
  let hand = 5;
  /** Where names have to stay below, so that they are clear of the panels. */
  const highest = labels.map(() => Infinity);
  /** The picture is as low as a phone held sideways. style.css has the same limit for the panels. */
  let low = false;
  /** How much of the way to the edge a name can go in a low picture, from 0 to 1. */
  let room = 1;
  /** Puts an animal in its place, and answers its size there. `beside` is how far behind it its dumbbells lie. */
  function put(animal: Kept, { x, z, turn, size, below = Infinity, mirrored }: Stand, beside: number): number {
    // Raised arms and jumps reach a little above the ears, and can pass behind the name for a moment.
    const scale = Math.min(size, below / (animal.top * 1.09));
    animal.body.position.set(x, 0, z);
    animal.body.rotation.set(0, turn, 0);
    animal.body.scale.set(mirrored ? -scale : scale, scale, scale);
    // It may still have a tube on from a game at the river.
    const root = animal.body.skeleton.bones[0]!;
    if (!setting.sit) root.remove(...root.children.filter((child) => child instanceof Mesh));
    animal.equip(!!setting.weights, setting.weights ? beside : 0);
    animal.room = setting.sit?.(animal.tube, animal.body, animal.parts) ?? 0;
    return scale;
  }

  function arrangeWatchers(): void {
    ONLOOKERS.forEach((shade, i) => {
      const animal = group.visible ? watching[i] : undefined;
      const { sprite } = watcherLabels[i]!;
      sprite.visible = !!animal;
      shadows.setMatrixAt(i, new Matrix4().makeScale(0, 0, 0));
      if (!animal) return void shade.copy(NOBODY);
      const stand = layout!.watchers[i]!;
      // Those on your side are seen from behind, as you are.
      const scale = put(animal, stand, stand.z > 0 ? -0.6 : WEIGHTS_BEHIND);
      shade.set(stand.x, stand.z, scale * 0.56, scale * 2.1);
      sprite.position.set(stand.x, 0, stand.z);
      if (!setting.sit) shadows.setMatrixAt(i, new Matrix4().makeScale(scale, 1, scale).setPosition(stand.x, 0.014, stand.z));
    });
    shadows.instanceMatrix.needsUpdate = true;
  }

  function arrange(): void {
    walk = undefined;
    layout = table.layout;
    const laid = layout.players.length === seated.length;
    hand = layout.players.length > 3 ? 4 : 5;
    BODIES.forEach((shade, i) => {
      const animal = laid ? seated[i] : undefined;
      const { sprite } = labels[i]!;
      sprite.visible = !!animal;
      if (!animal) return void shade.copy(NOBODY);
      const stand = layout!.players[i]!;
      const { x, z, name = { x: 0 } } = stand;
      // The others' cards hide what is beside their feet, and the edge of the picture what is behind yours.
      const scale = put(animal, stand, i ? WEIGHTS_BEHIND : -0.6);
      shade.set(x, z, scale * 0.56, scale * 2.1);
      const at = (low && name.low) || name;
      sprite.position.set(x + at.x * room, 0, z);
      // In a low picture the others only have to stay below the panels.
      highest[i] = (low ? name.low : name)?.y ?? Infinity;
    });
    group.visible = laid;
    arrangeWatchers();
  }

  /** Everyone's way to their places, since when by the clock, how far to the side their names are, and whether they are mirrored. */
  let walk: (Walk & { since: number; names: Ends[]; sides: Ends[] }) | undefined;

  /** Where someone stands now, or is on their way. */
  const placeOf = ({ body }: Kept): Place => ({ x: body.position.x, z: body.position.z, turn: body.rotation.y, size: body.scale.y });

  /** Puts everybody in their places, and then back to where they were, to set off from there. Answers how many seconds they walk. */
  function setOff(before: ReadonlyMap<Kept, { place: Place; side: number; name: number }>): number {
    arrange();
    if (!group.visible) return 0;
    const ends = seated.map((animal) => {
      const to = placeOf(animal);
      return { from: before.get(animal)?.place ?? to, to, radius: Math.max(0.56, animal.room) * to.size };
    });
    const names = seated.map((animal, i) => {
      const to = labels[i]!.sprite.position.x - animal.body.position.x;
      return { from: before.get(animal)?.name ?? to, to };
    });
    const sides = seated.map((animal) => ({ from: before.get(animal)?.side ?? animal.body.scale.x, to: animal.body.scale.x }));
    const made = makeWalk(ends, { table: layout!.table, back: setting.landing.deck?.back, room: setting.room });
    if (!made.seconds) return 0;
    walk = { ...made, since: performance.now(), names, sides };
    goOn(0);
    return made.seconds;
  }

  /** Moves everyone on, and answers how each of them walks. */
  function goOn(delta: number): Gait[] {
    if (!walk) return [];
    const { at, since, seconds, names } = walk;
    const time = (performance.now() - since) / 1000;
    const places = at(time);
    const gaits = seated.map((animal, i) => {
      const { body } = animal;
      const { x, z, turn, size } = places[i]!;
      const far = Math.hypot(x - body.position.x, z - body.position.z) / size;
      if (delta) animal.way += far;
      body.position.x = x;
      body.position.z = z;
      body.rotation.y = turn;
      const share = MathUtils.clamp(time / seconds, 0, 1);
      // Whoever is seen from behind is the other way round at some places. That changes on the way.
      const side = Math.sign(share < 0.5 ? walk!.sides[i]!.from : walk!.sides[i]!.to);
      body.scale.set(side * size, size, size);
      BODIES[i]!.set(x, z, size * 0.56, size * 2.1);
      labels[i]!.sprite.position.set(x + MathUtils.lerp(names[i]!.from, names[i]!.to, MathUtils.smoothstep(share, 0, 1)), 0, z);
      return { way: animal.way, much: setting.sit || !delta ? 0 : MathUtils.clamp(far / delta / 1.5, 0, 1) };
    });
    if (time >= seconds) walk = undefined;
    return gaits;
  }

  /** Yours has your cards on its right, and in a wide picture the draw pile's number on its left. It moves over or shrinks for them. */
  function fitYours(depth: number, letters: number, ahead: Vector3): void {
    const { sprite: { position }, wide, resize } = labels[0]!;
    const { hands: [yours], pile, card } = layout!;
    /** How far to the right something seems to be, at the name's distance. */
    const beside = (x: number, y: number, z: number): number =>
      camera.position.x + ((x - camera.position.x) * depth) / new Vector3(x, y, z).sub(camera.position).dot(ahead);
    const right = beside(yours!.x - (hand / 2) * SPACING * card, TABLE_TOP + (RAISED + CARD.height) * card, yours!.z);
    const left = camera.aspect >= 1.1
      ? beside(pile.x + 0.45 * card, TABLE_TOP + 0.4 * card, pile.z)
      : camera.position.x - depth * Math.tan((camera.fov * Math.PI) / 360) * camera.aspect;
    const gap = letters * depth * 0.3;
    const [room, width] = [right - left - gap * 2, wide * letters * depth];
    if (room < width) resize((letters * room) / width);
    const half = Math.min(room, width) / 2 + gap;
    position.x = MathUtils.clamp(layout!.players[0]!.x, left + half, right - half);
  }

  /** Names keep their size on the screen, so their distance from the ears has to as well, near or far. */
  function placeNames(letters: number, width: number, height: number): void {
    const ahead = camera.getWorldDirection(new Vector3());
    const up = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    /** How high a name's middle can be in a low picture, so that its capitals are below the panels. */
    const belowPanels = ({ x, z }: Vector3, depth: number, wide: number): number => {
      const from = new Vector3(x, 0, z).sub(camera.position);
      const across = ((Math.abs(x - camera.position.x) + (wide * letters * depth) / 2) / (depth * tan)) * height;
      const top = across < PANELS.wide && width > 600 ? PANELS.middle : PANELS.corners;
      const slope = (1 - (2 * top) / height) * tan - letters * 0.65;
      return (slope * from.dot(ahead) - from.dot(up)) / (up.y - slope * ahead.y);
    };
    seated.forEach(({ body, top }, i) => {
      const { position } = labels[i]!.sprite;
      position.y = top * body.scale.y;
      const depth = position.clone().sub(camera.position).dot(ahead);
      position.y = Math.min(highest[i]!, position.y + letters * depth * (i > 0 && (low || camera.aspect < 1.1) ? ABOVE_ON_PHONE : ABOVE));
      if (low && i > 0) position.y = Math.min(position.y, belowPanels(position, depth, labels[i]!.wide));
      if (i === 0 && !walk) fitYours(depth, letters, ahead);
    });
    watching.forEach(({ body, top }, i) => {
      const { position } = watcherLabels[i]!.sprite;
      position.y = top * body.scale.y;
      position.y += letters * SMALLER * ABOVE * position.clone().sub(camera.position).dot(ahead);
    });
  }

  const raycaster = new Raycaster();
  raycaster.layers.enable(UNREFLECTED);
  let picture = { width: 1, height: 1 };

  /** The middle of a sprite on the page, and its height, in CSS pixels. */
  function onPage({ position, scale }: Sprite): { x: number; y: number; tall: number } {
    const { width, height } = picture;
    const { x, y } = position.clone().project(camera);
    // The camera's own zoom is in its matrix.
    return { x: ((x + 1) / 2) * width, y: ((1 - y) / 2) * height, tall: (scale.y * height * camera.projectionMatrix.elements[5]!) / 2 };
  }
  /** The middle of a name on the page, and half its width and height, in CSS pixels. */
  function nameBox(seat: number): { x: number; y: number; across: number; down: number } {
    const { sprite, wide } = labels[seat]!;
    const { x, y, tall } = onPage(sprite);
    /** The height of its capitals. Its picture is 1.6 / 0.72 times as high. */
    const letters = tall * 0.45;
    return { x, y, across: (wide * letters) / 2, down: letters * 0.8 };
  }
  /** How far a point of the page is from a name, in CSS pixels. */
  function fromName(seat: number, x: number, y: number): number {
    const box = nameBox(seat);
    return Math.hypot(Math.max(0, Math.abs(box.x - x) - box.across), Math.max(0, Math.abs(box.y - y) - box.down));
  }

  function beside(seat: number, size: number): { x: number; y: number } | undefined {
    if (!group.visible || !labels[seat]?.sprite.visible) return undefined;
    const name = nameBox(seat);
    const { width, height } = picture;
    if (name.x < 0 || name.x > width || name.y < 0 || name.y > height) return undefined;
    const pointer = onPage(arrow);
    const half = size / 2;
    const taken = seated.flatMap((_, i) => (i === seat ? [] : nameBox(i)));
    if (arrow.visible) taken.push({ x: pointer.x, y: pointer.y, across: pointer.tall / 2, down: pointer.tall / 2 });
    const out = name.across + half + 4;
    // Towards the middle first, past the arrow where that is beside the name. A phone held sideways has a notch at its edge.
    const inwards = name.x > width * 0.6 ? -1 : 1;
    const places = [out, out + pointer.tall + 4, -out].map((away) => ({ x: name.x + away * inwards, y: name.y }));
    // Only the smallest pictures have no room at either side, with five players.
    places.push({ x: name.x, y: name.y + name.down + half + 4 });
    const fits = ({ x, y }: { x: number; y: number }) =>
      x - half >= 2 && x + half <= width - 2 && taken.every((box) => Math.abs(box.x - x) > box.across + half || Math.abs(box.y - y) > box.down + half);
    return places.find(fits) ?? { x: MathUtils.clamp(name.x + out, half + 2, width - half - 2), y: name.y };
  }

  function placeTime(letters: number): void {
    const { sprite, write, resize } = timeLabel;
    const name = timed && labels[timed.seat]?.sprite;
    sprite.visible = !!name?.visible;
    if (!sprite.visible) return;
    write(timed!.time);
    resize(letters * TIME.size);
    const depth = name!.position.clone().sub(camera.position).dot(camera.getWorldDirection(new Vector3()));
    const up = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    sprite.position.copy(name!.position).addScaledVector(up, -TIME.down * letters * depth);
  }

  /** Above the name, or beside it where a panel is in the way. */
  function placeArrow(letters: number, { seconds, viewport: { width, height } }: Frame): void {
    const label = current === undefined ? undefined : labels[current];
    arrow.visible = !!label?.sprite.visible;
    if (!arrow.visible) return;
    const { sprite: { position }, wide } = label!;
    const depth = position.clone().sub(camera.position).dot(camera.getWorldDirection(new Vector3()));
    const right = new Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const up = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    /** From the middle of the picture to its side, in heights of the letters, as is all that follows. */
    const edge = (Math.tan((camera.fov * Math.PI) / 360) * width) / height / letters;
    const x = position.clone().sub(camera.position).dot(right) / depth / letters;
    const fromMiddle = (Math.abs(x) * width) / 2 / edge;
    const upright = camera.aspect < 1.1;
    let clear = current === 0 || (low ? fromMiddle < (width > 600 ? PANELS.wide / 2 : NOTE) : !upright || fromMiddle > NOTE);
    let size = ARROW.size;
    if (!low && !upright) {
      const y = position.clone().sub(camera.position).dot(up) / depth / letters;
      const room = ((height / 2 - cornersEnd(height)) * edge * 2) / width - y - 0.5 - ARROW.gap - ARROW.bob;
      // Those across the table are between the corners.
      if (Math.abs(layout!.players[current!]!.turn) < 0.5 || room > ARROW.large) size = ARROW.large;
      else if (room > 1.2) size = room;
      else clear = !current;
    }
    let [across, above] = [0, 0.5 + ARROW.gap + size / 2];
    if (!clear) {
      // On the side where its animal is. If that is right below, towards the middle, but on an upright phone away from the name next to it.
      const toAnimal = seated[current!]!.body.position.x - position.x;
      const side = Math.abs(toAnimal) > 0.1 ? Math.sign(toAnimal) : Math.sign(x) * (upright ? 1 : -1) || 1;
      const out = wide / 2 + ARROW.gap + size / 2;
      across = side * out;
      if (Math.abs(x + across) + size / 2 > edge) across = -across;
      above = 0;
    }
    above += Math.sin(seconds * 5) * ARROW.bob;
    arrow.position.copy(position).addScaledVector(right, across * letters * depth).addScaledVector(up, above * letters * depth);
    arrow.scale.setScalar(size * letters);
  }

  let lit = false;
  onFrame((frame) => {
    picture = frame.viewport;
    if (!lit) {
      const found: Light[] = [];
      group.parent!.traverse((object) => void (object instanceof Light && !object.userData.standIn && found.push(object)));
      felt.lightsNode = lights(found);
      lit = true;
    }
    const { width, height } = frame.viewport;
    const nowLow = height <= 500;
    const nowRoom = nowLow ? MathUtils.clamp((width / height - 1.7) / 0.4, 0, 1) : 1;
    if (table.layout !== layout || low !== nowLow || room !== nowRoom) {
      [low, room] = [nowLow, nowRoom];
      arrange();
    }
    const gaits = goOn(frame.delta);
    /** A CSS pixel, as a share of the distance. */
    const pixel = (2 * Math.tan((camera.fov * Math.PI) / 360)) / height;
    // Smaller on the narrowest phones, where there is less room between them.
    // And in a low picture, where the panels are close above them.
    const letters = Math.max(Math.min(table.layout.letters, low ? 12.5 : Infinity) * Math.min(1, width / 375), 10.1) * pixel;
    for (const { resize } of labels) resize(letters);
    for (const { resize } of watcherLabels) resize(letters * SMALLER);
    if (group.visible) {
      placeNames(letters, width, height);
      placeArrow(letters, frame);
      placeTime(letters);
    }
    let acting = gaits.length > 0;
    const groove = setting.groove?.();
    seated.forEach(({ update }, i) => (acting = update(frame, groove, gaits[i]) || acting));
    for (const { update } of watching) acting = update(frame, groove) || acting;
    // Their shade goes along to their dumbbells.
    if (setting.weights && group.visible) {
      seated.forEach(({ body }, i) => {
        const { x, z } = body.skeleton.bones[0]!.position.clone().multiply(body.scale).applyEuler(body.rotation).add(body.position);
        Object.assign(BODIES[i]!, { x, y: z });
      });
    }
    return acting;
  });

  function bearing(seat: number, from: Vector3): number {
    const { position, rotation, scale } = seated[seat]!.body;
    const angle = MathUtils.euclideanModulo(Math.atan2(from.x - position.x, from.z - position.z) - rotation.y + Math.PI, Math.PI * 2) - Math.PI;
    return angle * Math.sign(scale.x);
  }

  return {
    show(next, walks) {
      const before = new Map(seated.map((animal, i) => [animal, { place: placeOf(animal), side: animal.body.scale.x, name: labels[i]!.sprite.position.x - animal.body.position.x }]));
      const ready = walks && group.visible && !!layout && next.length === table.layout.players.length;
      players = next;
      write();
      for (const { body } of seated) group.remove(body);
      seated = players.map(keep);
      for (const { body } of seated) group.add(body);
      // In a walk everyone keeps their tube.
      if (!ready || seated.some((animal) => !before.has(animal))) seated.forEach((animal, i) => (animal.tube = i));
      if (ready) return setOff(before);
      layout = undefined; // The next frame puts them in their places.
      return 0;
    },
    watch(next) {
      for (const { body } of watching) if (!seated.some((animal) => animal.body === body)) group.remove(body);
      // For a moment, someone can be in both.
      const shown = next.filter(({ avatar }) => !players.some((player) => player.avatar === avatar)).slice(0, ONLOOKERS.length);
      watching = shown.map(keep);
      watching.forEach((animal, i) => {
        group.add(animal.body);
        animal.tube = labels.length + i;
      });
      shown.forEach(({ name }, i) => watcherLabels[i]!.write(name));
      if (layout) arrangeWatchers();
    },
    prepare(player, stage) {
      const { body } = keep(player);
      if ([...seated, ...watching].some((animal) => animal.body === body)) return;
      // Some seats mirror their animal, which needs its own shaders.
      if (!stage.children.some(({ scale }) => scale.x < 0)) body.scale.x = -1;
      stage.add(body);
    },
    setTurn(seat) {
      current = seat;
      write();
    },
    setPicked(seat) {
      picked = seat;
      write();
    },
    setTime(shown) {
      timed = shown;
    },
    at(x, y, reach = 0) {
      if (!group.visible) return undefined;
      const names = seated.map((_, seat) => ({ seat, away: fromName(seat, x, y) })).sort((a, b) => a.away - b.away);
      if (names[0]?.away === 0) return names[0].seat;
      raycaster.setFromCamera(new Vector2((x / picture.width) * 2 - 1, 1 - (y / picture.height) * 2), camera);
      // With what they sit in.
      const hits = seated.map(({ body }, seat) => ({ seat, distance: raycaster.intersectObject(body)[0]?.distance ?? Infinity }));
      const hit = hits.sort((a, b) => a.distance - b.distance)[0];
      if (hit && hit.distance < Infinity) return hit.seat;
      return names.find(({ away }) => away <= reach)?.seat;
    },
    beside,
    setAway(seats) {
      labels.forEach(({ sprite }, i) => (sprite.material.opacity = seats.includes(i) ? 0.45 : 1));
    },
    play: (seat, action, long) => [...seated, ...watching][seat]?.play(action, long),
    throwAt(seat, to) {
      const [thrower, target] = [seated[seat]?.body, seated[to]?.body];
      if (!thrower || !target) return;
      seated[seat]!.throwAt(bearing(seat, target.position));
    },
    under: (seat, soon) => seated[seat]?.under(soon),
    snowball(seat) {
      const ball = seated[seat]?.snowball();
      if (!ball) return undefined;
      const { body } = seated[seat]!;
      body.updateMatrix();
      return { ...ball, size: ball.size * body.scale.y, at: ball.at.applyMatrix4(body.matrix) };
    },
    bearing,
    hit: (seat, turn) => seated[seat]?.hit(turn),
    onHead(seat, thing, turn = 0) {
      const animal = seated[seat];
      if (!animal) return false;
      const { body } = animal;
      animal.onHead(thing, turn);
      thing.scale.setScalar(1);
      thing.updateMatrix();
      body.updateMatrix();
      thing.matrix.premultiply(body.matrix).decompose(thing.position, thing.quaternion, thing.scale);
      return true;
    },
    rest: () => [...seated, ...watching].forEach((animal) => animal.rest()),
    allCry: () => seated.length > 0 && seated.every((animal) => animal.crying()),
    solids: () =>
      [...seated, ...watching].map(({ body: { position, scale }, top, radius, room }) => ({ x: position.x, z: position.z, radius: Math.max(radius, room) * scale.y, bottom: 0, top: top * scale.y })),
  };
}
