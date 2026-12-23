import { Box3, CapsuleGeometry, Group, type Intersection, Mesh, type Raycaster } from 'three/webgpu';
import { type ActionId, ACTIONS, type Avatar, type AvatarName, AVATARS, makeAvatar } from './avatars';
import { type Label, makeLabel } from './label';
import type { Layout } from './layout';

/** The animal after `current` that isn't already at the table. */
export function nextAnimal(current: AvatarName, seated: readonly AvatarName[]): AvatarName {
  const from = AVATARS.indexOf(current) + 1;
  return [...AVATARS.slice(from), ...AVATARS.slice(0, from)].find((name) => !seated.includes(name)) ?? current;
}

/** Some friends can't keep away from their clubs. */
export const isGolfer = (name: string): boolean => /^(varun|vkg)$/i.test(name.trim());

interface Player {
  place: Group;
  /** Holds the avatar at its size, and turned. */
  body: Group;
  label: Label;
  animal: AvatarName;
}

export interface Players {
  group: Group;
  /** `pixel` is the size of one pixel on screen, as a share of the distance. */
  arrange(layout: Layout, pixel: number): void;
  /** `resting` holds back what they do by themselves. */
  update(seconds: number, resting: boolean): void;
  /** Player 0 is you, and the rest follow clockwise. */
  rename(player: number, name: string): void;
  /** Lights the name of the player whose turn it is. */
  setTurn(player: number): void;
  play(action: ActionId): void;
  /** Swaps the animal that the ray meets for the next one. False if it meets none. */
  swap(ray: Raycaster): boolean;
}

export function makePlayers(names: string[]): Players {
  // Kept once built, so that swapping back and forth costs nothing. An animal is only ever in one place.
  const avatars = new Map<AvatarName, Avatar & { top: number }>();
  const avatarOf = (name: AvatarName): Avatar & { top: number } => {
    let found = avatars.get(name);
    if (!found) {
      const avatar = makeAvatar(name);
      // Standing still, ears and antlers included, so that its name doesn't move with it.
      avatar.group.updateMatrixWorld(true);
      found = { ...avatar, top: new Box3().setFromObject(avatar.group).max.y };
      avatars.set(name, found);
    }
    return found;
  };

  const group = new Group();
  // A simple shape to tap, as testing against every triangle of a moving animal is slow.
  const reach = new CapsuleGeometry(0.72, 0.9).translate(0, 1.15, 0);
  const start: AvatarName[] = ['dog', 'bunny', 'bear', 'penguin', 'hippo'];
  let current = 0;
  const players = names.map((_, i): Player => {
    const player = { place: new Group(), body: new Group(), label: makeLabel(12, true), animal: start[i]! };
    const target = new Mesh(reach);
    target.visible = false;
    target.name = String(i);
    player.body.add(target, avatarOf(player.animal).group);
    player.place.add(player.body, player.label.sprite);
    group.add(player.place);
    return player;
  });
  const write = (i: number): void => players[i]!.label.write(names[i]!, i === current);
  players.forEach((_, i) => write(i));
  /** Sizes an animal for where it stands, and puts its name in place. */
  const settle = ({ body, label, animal }: Player, { size, below = Infinity, name = { x: 0 } }: Layout['players'][number]): void => {
    const { top } = avatarOf(animal);
    // Raised arms and jumps reach a little above the ears.
    body.scale.setScalar(Math.min(size, below / (top * 1.09)));
    label.sprite.position.set(name.x, Math.min(name.y ?? Infinity, top * body.scale.y + 0.15), 0);
  };
  let spots: Layout['players'];

  let nextAct = 8;
  let now = 0;
  /** When each player may next swing a club, if they are one to. */
  const nextSwing = names.map(() => 3 + Math.random() * 5);
  return {
    group,
    arrange({ players: stands, letters }, pixel) {
      spots = stands;
      players.forEach((player, i) => {
        const { x, z, turn } = spots[i]!;
        player.place.position.set(x, 0, z);
        player.body.rotation.y = turn;
        player.label.resize(letters * pixel);
        settle(player, spots[i]!);
      });
    },
    update(seconds, resting) {
      now = seconds;
      // Now and then a teammate does something.
      if (seconds > nextAct) {
        const who = 1 + Math.floor(Math.random() * (players.length - 1));
        if (!resting && !isGolfer(names[who]!)) avatarOf(players[who]!.animal).play(ACTIONS[Math.floor(Math.random() * ACTIONS.length)]!.id);
        nextAct = seconds + 9 + Math.random() * 10;
      }
      players.forEach(({ animal }, i) => {
        if (seconds < nextSwing[i]!) return;
        if (!resting && isGolfer(names[i]!)) avatarOf(animal).play('golf');
        nextSwing[i] = seconds + 5 + Math.random() * 7;
      });
      for (const { animal } of players) avatarOf(animal).update(seconds);
    },
    rename(i, name) {
      names[i] = name;
      write(i);
    },
    setTurn(i) {
      const before = current;
      current = i;
      write(before);
      write(current);
    },
    play(action) {
      avatarOf(players[0]!.animal).play(action);
      // Long enough to finish.
      nextSwing[0] = now + 5 + Math.random() * 7;
    },
    swap(ray) {
      const hit: Intersection | undefined = ray.intersectObjects(players.map(({ body }) => body.children[0]!), false)[0];
      if (!hit) return false;
      const player = players[Number(hit.object.name)]!;
      player.body.remove(avatarOf(player.animal).group);
      player.animal = nextAnimal(player.animal, players.map(({ animal }) => animal));
      player.body.add(avatarOf(player.animal).group);
      settle(player, spots[players.indexOf(player)]!);
      return true;
    },
  };
}
