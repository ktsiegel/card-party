import { CanvasTexture, Sprite, SpriteNodeMaterial, SRGBColorSpace } from 'three/webgpu';
import { UNREFLECTED } from './shared';

export interface Label {
  sprite: Sprite;
  /** `lit` gives the letters a lantern's glow. */
  write(text: string, lit?: boolean): void;
  /** The height of capitals and digits: in the scene's units, or as a share of the distance if the label keeps its size. */
  resize(height: number): void;
}

const FONT = 100;
const CAPITALS = 0.72;

/** Light lettering with a dark edge, `width` letters wide, that faces the camera and is never hidden. */
export function makeLabel(width: number, keepsSize = false): Label {
  const canvas = document.createElement('canvas');
  canvas.width = (width + 1) * FONT * 0.64;
  canvas.height = FONT * 1.6;
  const context = canvas.getContext('2d')!;
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  const sprite = new Sprite(new SpriteNodeMaterial({ map, transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: !keepsSize }));
  sprite.renderOrder = 1;
  sprite.layers.set(UNREFLECTED);
  return {
    sprite,
    write(text, lit = false) {
      const [x, y] = [canvas.width / 2, canvas.height * 0.53];
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.font = `800 ${FONT}px system-ui, sans-serif`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.lineJoin = 'round';
      context.lineWidth = FONT * 0.17;
      context.shadowBlur = FONT * 0.2;
      context.shadowColor = context.strokeStyle = lit ? '#7a2c06' : '#0a0d1c';
      context.strokeText(text, x, y, canvas.width - FONT / 2);
      context.shadowColor = lit ? '#ff9d3c' : 'transparent';
      context.fillStyle = lit ? '#ffd48a' : '#fff3dc';
      context.fillText(text, x, y, canvas.width - FONT / 2);
      context.shadowColor = 'transparent';
      map.needsUpdate = true;
    },
    resize(height) {
      const tall = (height * canvas.height) / (FONT * CAPITALS);
      sprite.scale.set((tall * canvas.width) / canvas.height, tall, 1);
    },
  };
}
