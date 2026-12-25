import { CanvasTexture, Sprite, SpriteNodeMaterial, SRGBColorSpace } from 'three/webgpu';
import { UNREFLECTED } from './shared';

export interface Label {
  sprite: Sprite;
  /** `lit` makes the letters gold, with a glow round them, and `picked` makes them blue. With both, they have a ring of each. */
  write(text: string, lit?: boolean, picked?: boolean): void;
  /** How wide the text is, with its edge, as a multiple of the height of its capitals. */
  readonly wide: number;
  /** The height of capitals and digits: in the scene's units, or as a share of the distance if the label keeps its size. */
  resize(height: number): void;
  dispose(): void;
}

/** For whoever's turn it is. */
export const GOLD = '#ffd52e';
const FONT = 100;
const CAPITALS = 0.72;
const BLUE = '#7cc4ff';
const [GOLD_GLOW, BLUE_GLOW] = ['#ffc21a', '#2f8dff'];

/**
 * Light lettering with a dark edge, that faces the camera and is never hidden. It has room for `letters` of them, and
 * squeezes in any more. If it `keepsSize`, it looks as large from far off as from close by.
 */
export function makeLabel(letters: number, keepsSize = false): Label {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [(letters + 1) * FONT * 0.64, FONT * 1.6];
  const { width, height } = canvas;
  const context = canvas.getContext('2d')!;
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  const sprite = new Sprite(new SpriteNodeMaterial({ map, transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: !keepsSize }));
  sprite.renderOrder = 1;
  sprite.layers.set(UNREFLECTED);
  let written = '';
  let wide = 0;
  return {
    sprite,
    write(text, lit = false, picked = false) {
      const now = `${lit} ${picked} ${text}`;
      if (now === written) return;
      written = now;
      const at = [width / 2, height * 0.53, width - FONT / 2] as const;
      context.clearRect(0, 0, width, height);
      context.font = `800 ${FONT}px system-ui, sans-serif`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.lineJoin = 'round';
      // The outer ring first. They end where the picture does.
      if (lit && picked) {
        for (const [color, wide] of [[BLUE_GLOW, 0.5], ['#0a0d1c', 0.36], [GOLD_GLOW, 0.32]] as const) {
          context.strokeStyle = color;
          context.lineWidth = FONT * wide;
          context.strokeText(text, ...at);
        }
      }
      const glowing = lit !== picked;
      context.lineWidth = FONT * 0.17;
      context.shadowBlur = glowing ? FONT * 0.24 : 0;
      context.shadowColor = lit ? GOLD_GLOW : BLUE_GLOW;
      context.strokeStyle = '#0a0d1c';
      // One glow over another, or it would be too faint to see over the lake.
      for (let i = 0; i < (glowing ? 4 : 1); i++) context.strokeText(text, ...at);
      wide = (Math.min(context.measureText(text).width, at[2]) + context.lineWidth) / (FONT * CAPITALS);
      context.shadowBlur = 0;
      context.fillStyle = lit ? GOLD : picked ? BLUE : '#fff3dc';
      context.fillText(text, ...at);
      map.needsUpdate = true;
    },
    get wide() {
      return wide;
    },
    resize(capitals) {
      const tall = (capitals * height) / (FONT * CAPITALS);
      sprite.scale.set((tall * width) / height, tall, 1);
    },
    dispose() {
      map.dispose();
      sprite.material.dispose();
    },
  };
}
