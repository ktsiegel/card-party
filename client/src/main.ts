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
import { startStage } from './stage';

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
const message = document.querySelector<HTMLElement>('#message')!;

const stage = await startStage(canvas, message);
if (stage) {
  const { renderer } = stage;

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

  await renderer.setAnimationLoop((time) => {
    const resized = stage.resize();
    if (resized) {
      camera.aspect = resized.width / resized.height;
      camera.updateProjectionMatrix();
    }
    shape.rotation.y = time / 2000;
    renderer.render(scene, camera);
  });
}
