import { BackSide, Mesh, MeshBasicNodeMaterial, SphereGeometry } from 'three/webgpu';
import { cameraPosition, exp, mix, normalize, positionWorld, smoothstep, vec2, vec3 } from 'three/tsl';
import { flash, noise, time, tint } from '../shared';
import { haze, SUN } from './course';

/** The evening sky, with the sun low over the end of the river. */
export function makeSky(): Mesh {
  const material = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false });
  const direction = normalize(positionWorld.sub(cameraPosition));
  const height = direction.y.max(0);
  const low = haze(direction);
  const upper = mix(tint('#2b5674'), tint('#0b1a3a'), smoothstep(0.1, 0.5, height));
  const evening = mix(low, upper, smoothstep(-0.02, 0.145, height));

  // Long thin clouds, lit from below by the sun and by the fireworks.
  const sheet = vec2(direction.x.div(height.add(0.2)).mul(0.13).add(time.mul(0.0006)), height.mul(1.7));
  const cloud = noise(sheet).a.mul(0.6).add(noise(sheet.mul(vec2(2.4, 3.1))).r.mul(0.4));
  const wisps = smoothstep(0.48, 0.7, cloud).mul(smoothstep(0.03, 0.16, height));
  const near = direction.dot(vec3(SUN)).oneMinus();
  const lit = mix(vec3(0.3, 0.2, 0.2), vec3(0.9, 0.34, 0.12), exp(near.mul(-7)));
  const glow = vec3(1, 0.5, 0.14).mul(exp(near.mul(-75)).mul(0.42));
  const toFlash = normalize(flash.position.sub(cameraPosition));
  const flashed = exp(direction.dot(toFlash).oneMinus().mul(-24)).mul(0.05);
  material.colorNode = mix(evening, lit, wisps.mul(0.6)).add(glow).add(flash.color.rgb.mul(flashed).mul(wisps.add(0.5)));
  const sky = new Mesh(new SphereGeometry(300, 48, 32), material);
  sky.renderOrder = -10;
  return sky;
}
