import { InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, PlaneGeometry } from 'three/webgpu';
import { attribute, cameraPosition, normalize, positionGeometry, smoothstep, varying, vec3 } from 'three/tsl';
import type { Quality } from '../quality';
import { seededRandom, time, UNREFLECTED } from '../shared';
import { warmth } from './terrace';

const MOST = 520;
/** The box that they fall in. */
const BOX = { x: 34, y: 13, z: 26 };

/** Snow falling gently, all about. */
export function makeFlakes(): { mesh: Mesh; setQuality(quality: Quality): void } {
  const square = new PlaneGeometry(2, 2);
  const geometry = new InstancedBufferGeometry();
  geometry.index = square.index;
  geometry.instanceCount = MOST;
  geometry.setAttribute('position', square.getAttribute('position'));
  const random = seededRandom(9);
  geometry.setAttribute('aFlake', new InstancedBufferAttribute(new Float32Array(Array.from({ length: MOST * 4 }, () => random())), 4));
  const flake = attribute('aFlake', 'vec4');
  const fall = flake.y.sub(time.mul(flake.w.mul(0.035).add(0.045))).fract();
  const sway = time.mul(flake.w.mul(0.7).add(0.5)).add(flake.x.mul(40)).sin().mul(0.35);
  const at = vec3(flake.x.add(time.mul(0.006)).fract().sub(0.5).mul(BOX.x).add(sway), fall.mul(BOX.y), flake.z.sub(0.62).mul(BOX.z).add(sway.mul(0.6)));
  const toViewer = cameraPosition.sub(at);
  const far = toViewer.length();
  const toward = normalize(toViewer);
  const right = normalize(vec3(0, 1, 0).cross(toward));
  const size = flake.w.mul(0.022).add(0.018).max(far.mul(0.0011)).mul(smoothstep(2.5, 5, far)).mul(smoothstep(0, 0.06, fall)).mul(smoothstep(1, 0.94, fall));
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  material.positionNode = at.add(right.mul(positionGeometry.x.mul(size))).add(toward.cross(right).mul(positionGeometry.y.mul(size)));
  material.colorNode = varying(vec3(0.42, 0.5, 0.72).add(warmth(at, toward, false).mul(0.5)));
  material.opacityNode = smoothstep(1, 0.2, varying(positionGeometry.xy).length()).mul(0.85);
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.layers.set(UNREFLECTED);
  return { mesh, setQuality: ({ particles }) => void (geometry.instanceCount = Math.round(MOST * particles)) };
}
