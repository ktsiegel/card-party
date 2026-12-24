import { Box3, Light, Vector4 } from 'three/webgpu';
import { lights } from 'three/tsl';
import type { Avatar } from '../../messages';
import { BODIES } from '../animal-light';
import type { Layout } from '../layout';
import type { GameScene } from '../scene';
import type { Solid } from '../shared';
import type { TableView } from '../table-view';
import { ANIMALS } from './animals';
import { felt } from './material';
import { type Animal, makeAnimal, type Parts } from './rig';

/** In `BODIES`, for a place where nobody stands: far off, and flat. */
const NOBODY = new Vector4(0, 99, 0.1, 0);

interface Kept extends Animal {
  parts: Parts;
  /** How far it reaches at its own size, ears included: up, and out from its middle. */
  top: number;
  radius: number;
  /** How far what it sits in reaches. */
  room: number;
}

export interface Seats {
  /**
   * Seats an animal for each player, clockwise from you, or none. No two may be the same. They get their places
   * once the table is laid for as many players.
   */
  show(avatars: readonly Avatar[]): void;
  /** Where the animals stand and how big they are, for whatever must not pass through them. */
  solids(): Solid[];
}

/** Stands the animals round the table. Every light must be in the scene by the first frame, or it won't reach them. */
export function makeSeats({ animals: group, setting, onFrame }: GameScene, table: Pick<TableView, 'layout'>): Seats {
  /** Never freed, so that swapping back and forth costs nothing. */
  const kept = new Map<Avatar, Kept>();
  const keep = (avatar: Avatar): Kept => {
    let animal = kept.get(avatar);
    if (!animal) {
      const parts = ANIMALS[avatar]();
      animal = { ...makeAnimal(parts, Object.keys(ANIMALS).indexOf(avatar) * 7.3), parts, top: 0, radius: 0, room: 0 };
      animal.body.updateMatrixWorld(true); // Or its legs would be left out.
      const { min, max } = new Box3().setFromObject(animal.body);
      animal.top = max.y;
      animal.radius = Math.max(max.x, -min.x, max.z, -min.z);
      kept.set(avatar, animal);
    }
    return animal;
  };

  let seated: Kept[] = [];
  let layout: Layout | undefined;
  function arrange(): void {
    layout = table.layout;
    const laid = layout.players.length === seated.length;
    BODIES.forEach((shade, i) => {
      const animal = laid ? seated[i] : undefined;
      if (!animal) return void shade.copy(NOBODY);
      const { x, z, turn, size, below = Infinity, mirrored } = layout!.players[i]!;
      // Raised arms and jumps reach a little above the ears.
      const scale = Math.min(size, below / (animal.top * 1.09));
      animal.body.position.set(x, 0, z);
      animal.body.rotation.y = turn;
      animal.body.scale.set(mirrored ? -scale : scale, scale, scale);
      animal.room = setting.sit?.(i, animal.body, animal.parts) ?? 0;
      shade.set(x, z, scale * 0.56, scale * 2.1);
    });
    group.visible = laid;
  }

  let lit = false;
  onFrame((frame) => {
    if (!lit) {
      const found: Light[] = [];
      group.parent!.traverse((object) => void (object instanceof Light && !object.userData.standIn && found.push(object)));
      felt.lightsNode = lights(found);
      lit = true;
    }
    if (table.layout !== layout) arrange();
    for (const { update } of seated) update(frame);
  });

  return {
    show(avatars) {
      for (const { body } of seated) group.remove(body);
      seated = avatars.map(keep);
      for (const { body } of seated) group.add(body);
      layout = undefined; // The next frame puts them in their places.
    },
    solids: () =>
      seated.map(({ body: { position, scale }, top, radius, room }) => ({ x: position.x, z: position.z, radius: Math.max(radius, room) * scale.y, bottom: 0, top: top * scale.y })),
  };
}
