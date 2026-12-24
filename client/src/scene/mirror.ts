import { Matrix4, type PerspectiveCamera, Vector3 } from 'three/webgpu';
import { reflector, uniform } from 'three/tsl';
import { type Quality, takeTurns } from './quality';

export interface Mirror {
  /** The reflection, to sample in a material. Its `target` marks the surface. */
  image: ReturnType<typeof reflector>;
  /** The camera that it is drawn with. Its layers choose what is reflected. */
  camera: PerspectiveCamera;
  setQuality(quality: Quality): void;
}

/** A level surface that reflects the scene. Outside its turn (see `takeTurns`), it shows its last
 * picture, unless someone is zooming or looking around: then that would trail behind. */
export function makeMirror(camera: PerspectiveCamera, height: number, turn: number, blurred = false): Mirror {
  const image = reflector({ bounces: false, generateMipmaps: blurred });
  image.target.rotation.x = -Math.PI / 2;
  image.target.position.y = height;
  const drawing = image.reflector;
  const draw = drawing.updateBefore.bind(drawing);
  const turns = takeTurns(turn);
  /** What the camera's projection was when it was last drawn. The camera's slow drift doesn't change it. */
  const drawn = new Matrix4();
  // Three.js calls this once a frame, just before the surface is drawn.
  drawing.updateBefore = (state) => {
    if (!turns.next() && drawn.equals(camera.projectionMatrix)) return;
    drawn.copy(camera.projectionMatrix);
    draw(state);
    // Three.js remembers which lights shine by the number of the render. Without a new one, what is drawn next
    // would seem to have the reflection's lights, and be compiled anew whenever the reflection skips a frame.
    (state.renderer!.info as { calls: number }).calls++;
  };
  return {
    image,
    camera: drawing.getVirtualCamera(camera) as PerspectiveCamera,
    setQuality(quality) {
      drawing.resolutionScale = quality.reflections;
      turns.setQuality(quality);
    },
  };
}

/** What water needs to know of the view, to look up its reflections. */
export function makeOutlook({ image }: Mirror) {
  /** Where the horizon falls on screen, from 0 at the top. Nothing is mirrored above it. */
  const horizon = uniform(0.4);
  /** Screen heights per radian. */
  const perRadian = uniform(1);
  const aspect = uniform(1);
  const point = new Vector3();
  return {
    horizon,
    perRadian,
    aspect,
    /** Call before rendering, after the camera moves. */
    follow(current: PerspectiveCamera): void {
      current.getWorldDirection(point).setY(0).normalize().multiplyScalar(5000).add(current.position);
      horizon.value = (1 - point.project(current).y) / 2 + 0.002;
      const zoom = current.view?.enabled ? current.view.fullHeight / current.view.height : 1;
      perRadian.value = zoom / ((current.fov * Math.PI) / 180);
      aspect.value = current.aspect;
      image.target.updateMatrixWorld();
    },
  };
}
