import { MeshStandardNodeMaterial } from 'three/webgpu';
import { attribute, cameraPosition, float, mix, modelWorldMatrix, normalWorld, positionWorld, smoothstep, vec3, vec4 } from 'three/tsl';
import { LAMPS, pastBodies } from '../animal-light';
import { flash, type Float, type Vec2, type Vec3 } from '../shared';

/**
 * Felt, for all animals. The lanterns' and the fireworks' light is worked out here, not by the renderer's own
 * lights, so that it can stop at the animals' bodies, never bleach an arm close to a lantern, and wrap softly.
 * Its `lightsNode` has to leave out the lights marked by `standIn`, or they would light it twice.
 */
export function makeFelt(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial();
  const finish: Vec2 = attribute('finish', 'vec2');
  const base: Vec3 = attribute('color', 'vec3');
  const second = attribute('second', 'vec4');
  const color = mix(base, second.rgb, smoothstep(0, 1, second.a)).toVar();
  material.roughnessNode = finish.x;
  const facing = cameraPosition.sub(positionWorld).normalize().dot(normalWorld).clamp(0, 1);
  // Below the head, what faces inwards is where an arm meets the chest, and has no outline to light.
  const middle = modelWorldMatrix.mul(vec4(0, 0, 0, 1)).xyz;
  const inwards = normalWorld.xz.dot(middle.xz.sub(positionWorld.xz).normalize());
  const height = positionWorld.y.div(modelWorldMatrix.mul(vec4(0, 1, 0, 0)).length());
  const tucked = smoothstep(0.05, 0.5, inwards).mul(smoothstep(1.35, 1.1, height));
  const edge = smoothstep(0.6, 0.98, facing.oneMinus()).mul(tucked.oneMinus());
  /** Light from one side: broad on what faces it, and a rim on the outline of that side only. */
  const broad = (way: Vec3): Float => normalWorld.dot(way).mul(0.68).add(0.32).clamp(0, 1).pow(1.5);
  const rim = (way: Vec3): Float => edge.mul(smoothstep(-0.35, 0.3, normalWorld.dot(way)));
  const up = normalWorld.y.mul(0.5).add(0.5);
  const sky = mix(vec3(0.03, 0.036, 0.055), vec3(0.1, 0.145, 0.2), up);
  // The moon from over the viewer's shoulder gives form to the backs, which no lantern reaches.
  const moon = vec3(0.13, 0.165, 0.23).mul(broad(vec3(0.62, 0.52, 0.59)));
  // Warm light thrown up by the table.
  const toTable = vec3(0, 0.9, 0).sub(positionWorld);
  const bounce = normalWorld.dot(toTable.normalize()).mul(0.5).add(0.5).pow(2).div(toTable.dot(toTable).mul(0.012).add(1));
  let light: Vec3 = sky.add(moon).add(vec3(1, 0.64, 0.38).mul(bounce.mul(0.4)));
  // What glances off the tips of the fur keeps the color of the light, even on blue or brown.
  let glance: Vec3 = edge.mul(up).mul(vec3(0.02, 0.035, 0.065));
  for (const { position, color: tint } of LAMPS) {
    const way = position.sub(positionWorld);
    const toward = way.normalize();
    const reach = float(1).div(way.dot(way).mul(0.05).add(1));
    const past = pastBodies(positionWorld, position);
    const outline = rim(toward).mul(reach.sqrt()).mul(past);
    light = light.add(tint.mul(broad(toward).mul(reach).mul(past).mul(2.5).add(outline.mul(0.6))));
    glance = glance.add(tint.mul(outline.mul(0.28)));
  }
  const burst = flash.color.rgb.div(flash.color.r.max(flash.color.g).max(flash.color.b).mul(0.5).add(1));
  const toBurst = flash.position.sub(positionWorld).normalize();
  light = light.add(burst.mul(broad(toBurst).mul(0.5).add(rim(toBurst).mul(1.3))));
  glance = glance.add(burst.mul(rim(toBurst).mul(0.55)));
  // However close the lantern, fur keeps its color.
  light = light.div(light.r.max(light.g).max(light.b).mul(0.32).add(1));
  // It takes the place of the fur's own color there. Added on top, warm light on blue would turn white.
  const gleam = glance.mul(color.g.mul(0.6).oneMinus());
  const lit = color.mul(light.add(finish.y));
  material.emissiveNode = lit.mul(gleam.r.max(gleam.g).max(gleam.b).mul(0.7).oneMinus().clamp(0, 1)).add(gleam);
  // The lamp above and the bomb still light it as they do everything else, but more softly.
  material.colorNode = color.mul(0.5);
  // Looks up its shadow from just outside the surface, which would otherwise shade itself in stripes.
  material.receivedShadowPositionNode = positionWorld.add(normalWorld.mul(0.03));
  return material;
}
export const felt = makeFelt();
