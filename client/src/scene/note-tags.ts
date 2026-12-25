// A small sheet of paper on each of your cards that you wrote a note about.

import { CanvasTexture, Sprite, SpriteNodeMaterial, SRGBColorSpace } from 'three/webgpu';
import type { Game } from '../connection';
import type { Notes } from '../notes';
import { CARD } from './cards';
import type { Hands } from './hands';
import { retire, UNREFLECTED } from './shared';

export interface NoteTags {
  /** Marks your cards that have a note. Call it after `show` of the hands, and when a note changes. */
  show(game?: Game): void;
}

const SIZE = 0.3;
const INK = '#2a1608';

function makeMaterial(): SpriteNodeMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d')!;
  const sheet = new Path2D();
  sheet.roundRect(5, 5, 118, 118, 14);
  context.fillStyle = '#fff3c4';
  context.fill(sheet);
  context.strokeStyle = INK;
  context.lineWidth = 6;
  context.stroke(sheet);
  context.lineWidth = 11;
  context.lineCap = 'round';
  context.stroke(new Path2D('M 32,40 H 96 M 32,64 H 96 M 32,88 H 70'));
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  return new SpriteNodeMaterial({ map, transparent: true, depthTest: false, depthWrite: false });
}

export function makeNoteTags(hands: Pick<Hands, 'find'>, notes: Pick<Notes, 'of'>): NoteTags {
  let material: SpriteNodeMaterial | undefined;
  let tags: Sprite[] = [];
  return {
    show(game) {
      for (const tag of tags) retire(tag);
      if (!game || game.watching) return void (tags = []);
      const { state, seat } = game;
      tags = (state.hands[seat] as readonly number[]).flatMap((order) => {
        const card = notes.of(order) ? hands.find(order) : undefined;
        if (!card) return [];
        const tag = new Sprite((material ??= makeMaterial()));
        tag.scale.setScalar(SIZE);
        tag.layers.set(UNREFLECTED);
        // At the upper right, where the card has the least. It faces away.
        tag.position.set(0.12 - CARD.width / 2, CARD.height / 2, 0);
        card.add(tag);
        return tag;
      });
    },
  };
}
