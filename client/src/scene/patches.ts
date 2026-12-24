import { AdditiveBlending, Color, InstancedMesh, MeshBasicNodeMaterial, PlaneGeometry } from 'three/webgpu';
import { smoothstep, uv } from 'three/tsl';
import { UNREFLECTED } from './shared';

/**
 * Soft-edged patches that lie on the wood and light or darken it, all in one draw call. Each is 1 by 1 before
 * its matrix, and light takes its color from `setColorAt`.
 */
export function makePatches(count: number, kind: 'light' | 'shadow'): InstancedMesh {
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  if (kind === 'light') material.blending = AdditiveBlending;
  else material.color.set('#000000');
  // How far in from the nearest edge, both ways.
  const inwards = uv().sub(0.5).abs().oneMinus().sub(0.5);
  material.opacityNode = smoothstep(0.03, 0.47, inwards.x).mul(smoothstep(0.09, 0.41, inwards.y)).mul(kind === 'light' ? 0.04 : 1);
  const patches = new InstancedMesh(new PlaneGeometry().rotateX(-Math.PI / 2), material, count);
  // Three.js decides for good when it first draws them whether they have colors.
  if (kind === 'light') patches.setColorAt(0, new Color());
  // Shadows go over the light.
  patches.renderOrder = kind === 'light' ? 0 : 1;
  patches.layers.set(UNREFLECTED);
  // Its bounds would have to follow the matrices.
  patches.frustumCulled = false;
  return patches;
}
