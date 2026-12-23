import type { PerspectiveCamera } from 'three/webgpu';
import { reflector } from 'three/tsl';
import { type Quality, takeTurns } from './quality';

export interface Mirror {
  /** The reflection, to sample in a material. Its `target` marks the surface. */
  image: ReturnType<typeof reflector>;
  /** The camera that it is drawn with. Its layers choose what is reflected. */
  camera: PerspectiveCamera;
  setQuality(quality: Quality): void;
}

/** A level surface that reflects the scene. Outside its turn (see `takeTurns`), it shows its last picture. */
export function makeMirror(camera: PerspectiveCamera, height: number, turn: number, blurred = false): Mirror {
  const image = reflector({ bounces: false, generateMipmaps: blurred });
  image.target.rotation.x = -Math.PI / 2;
  image.target.position.y = height;
  const drawing = image.reflector;
  const draw = drawing.updateBefore.bind(drawing);
  const turns = takeTurns(turn);
  // Three.js calls this once a frame, just before the surface is drawn.
  drawing.updateBefore = (state) => (turns.next() ? draw(state) : undefined);
  return {
    image,
    camera: drawing.getVirtualCamera(camera) as PerspectiveCamera,
    setQuality(quality) {
      drawing.resolutionScale = quality.reflections;
      turns.setQuality(quality);
    },
  };
}
