import { Group, Mesh, MeshBasicNodeMaterial, PlaneGeometry } from 'three/webgpu';
import { float, positionWorld, smoothstep, uv, vec2 } from 'three/tsl';
import { noise, time, tint, UNREFLECTED } from '../shared';
import { lightInAir, nightLift, WATER_LEVEL } from './lake';

/** Distance from the table, height, thickness and drift speed of each bank of mist. */
const BANKS = [
  [-88, 15, 0.95, 0.0016],
  [-62, 9.5, 0.85, -0.0022],
  [-42, 6.5, 0.75, 0.003],
  [-26, 4.6, 0.68, -0.0042],
  [-15, 3.3, 0.55, 0.006],
  [-7.5, 2.1, 0.42, -0.008],
] as const;

/** Standing sheets of drifting mist, thin at the top and edges, lit by whatever is glowing nearby. */
export function makeMist(): Group {
  const group = new Group();
  BANKS.forEach(([z, height, thickness, speed], i) => {
    const width = 30 - z * 3;
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    const across = positionWorld.x.div(height);
    const up = uv().y;
    const large = noise(vec2(across.mul(0.045).add(time.mul(speed)).add(i * 0.37), up.mul(0.16).add(i * 0.21))).r;
    const small = noise(vec2(across.mul(0.13).sub(time.mul(speed * 1.7)), up.mul(0.42).sub(time.mul(0.003)))).a;
    const body = smoothstep(0.45, 0.62, large.mul(0.62).add(small.mul(0.38)));
    const profile = smoothstep(0, 0.42, up).mul(up.oneMinus().pow(1.3));
    const sides = smoothstep(0, 0.12, uv().x).mul(smoothstep(1, 0.88, uv().x));
    const pale = tint('#8fb0cf', 0.4);
    const lit = pale.add(lightInAir(positionWorld).mul(0.17));
    material.colorNode = lit.add(nightLift(lit).sub(nightLift(pale)));
    material.opacityNode = body.mul(profile).mul(sides).mul(float(thickness)).min(0.9);
    const bank = new Mesh(new PlaneGeometry(width, height), material);
    bank.position.set(0, WATER_LEVEL + height / 2, z);
    bank.layers.set(UNREFLECTED);
    group.add(bank);
  });
  return group;
}
