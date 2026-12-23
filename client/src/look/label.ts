import { CanvasTexture, Sprite, SpriteNodeMaterial, SRGBColorSpace } from 'three/webgpu';
import { UNREFLECTED } from './shared';

export interface Label {
  sprite: Sprite;
  write(text: string): void;
}

/** Light lettering with a dark outline, always facing the camera and never hidden. `height` is of the lettering. */
export function makeLabel(height: number): Label {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 192;
  const context = canvas.getContext('2d')!;
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  const sprite = new Sprite(new SpriteNodeMaterial({ map, transparent: true, depthTest: false, depthWrite: false }));
  // Capitals and digits are about 0.72 of the font's size.
  const tall = (height * canvas.height) / (150 * 0.72);
  sprite.scale.set((tall * canvas.width) / canvas.height, tall, 1);
  sprite.renderOrder = 1;
  sprite.layers.set(UNREFLECTED);
  return {
    sprite,
    write(text) {
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.font = '800 150px system-ui, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.lineJoin = 'round';
      context.lineWidth = 26;
      context.strokeStyle = '#0a0d1c';
      context.fillStyle = '#fff3dc';
      context.strokeText(text, 128, 102);
      context.fillText(text, 128, 102);
      map.needsUpdate = true;
    },
  };
}
