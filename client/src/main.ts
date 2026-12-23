import {
  Color,
  DirectionalLight,
  HemisphereLight,
  IcosahedronGeometry,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
} from 'three/webgpu';
import { createRenderer } from './renderer';
import { fitViewport, sameViewport, type Viewport } from './viewport';

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
const message = document.querySelector<HTMLElement>('#message')!;

function showMessage(text: string): void {
  canvas.hidden = true;
  message.textContent = text;
  message.hidden = false;
}

const renderer = await createRenderer(canvas);
if (renderer) {
  // Assigning replaces Three.js's own handler, which logs the cause and blocks further rendering.
  // Three.js doesn't report a loss for an intentional dispose().
  const defaultDeviceLost = renderer.onDeviceLost;
  renderer.onDeviceLost = (info) => {
    defaultDeviceLost.call(renderer, info);
    void renderer.setAnimationLoop(null);
    showMessage('The graphics were interrupted. Reload the page.');
  };

  const scene = new Scene();
  scene.background = new Color('#10131f');

  const camera = new PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.set(0, 2.5, 6);
  camera.lookAt(0, 0.8, 0);

  const table = new Mesh(new PlaneGeometry(8, 8), new MeshStandardMaterial({ color: '#6b4a32' }));
  table.rotation.x = -Math.PI / 2;
  const shape = new Mesh(
    new IcosahedronGeometry(1),
    new MeshStandardMaterial({ color: '#d9482b', roughness: 0.4, flatShading: true }),
  );
  shape.position.y = 1.2;

  const sun = new DirectionalLight('#ffd9a0', 3);
  sun.position.set(3, 5, 4);
  scene.add(table, shape, sun, new HemisphereLight('#8fa8ff', '#3a2a1c', 1));

  let current: Viewport | undefined;
  await renderer.setAnimationLoop((time) => {
    // Checked every frame because no single event covers resizing, zooming and changing monitors.
    const next = fitViewport(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio);
    if (!current || !sameViewport(current, next)) {
      current = next;
      renderer.setDrawingBufferSize(next.width, next.height, next.pixelRatio);
      camera.aspect = next.width / next.height;
      camera.updateProjectionMatrix();
    }
    shape.rotation.y = time / 2000;
    renderer.render(scene, camera);
  });
} else {
  showMessage(
    'Hanabi needs WebGPU or WebGL 2 to draw its table, and this browser could not start either. ' +
      'Try updating your browser, or turning on hardware acceleration in its settings.',
  );
}
