import {
  DirectionalLight,
  HemisphereLight,
  NeutralToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  Raycaster,
  RenderPipeline,
  Scene,
  SpotLight,
  Vector2,
  Vector3,
} from 'three/webgpu';
import { interleavedGradientNoise, pass, renderOutput, screenCoordinate, screenUV, smoothstep, vec3, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { startStage } from '../stage';
import { ACTIONS } from './avatars';
import { makeBomb, STRIKES } from './bomb';
import { makeCards } from './cards';
import { cardPicker, DECK, PLAYERS, showClues } from './clues';
import { showDiscards } from './discards';
import { makeFireworks } from './fireworks';
import { summarise } from './frame-stats';
import { runSample } from './giving';
import { makeLanterns } from './lanterns';
import { layoutFor } from './layout';
import { makeMist } from './mist';
import { makePlayers } from './players';
import { flash, time, UNREFLECTED } from './shared';
import { type SuitName, SUIT_NAMES, SUITS } from './suits';
import { makeSurroundings } from './surroundings';
import { makeFurniture, TABLE_TOP } from './table';
import { makeWater } from './water';

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
const message = document.querySelector<HTMLElement>('#message')!;
const controls = document.querySelector<HTMLElement>('#controls')!;
const readout = document.querySelector<HTMLButtonElement>('#fps')!;

// ?webgl checks the fallback renderer.
const query = new URLSearchParams(location.search);

const stage = await startStage(canvas, message, { forceWebGL: query.has('webgl') });
if (stage) {
  const { renderer } = stage;
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  const camera = new PerspectiveCamera(60, 1, 0.3, 700);
  camera.layers.enable(UNREFLECTED);

  const furniture = makeFurniture(renderer, camera);
  const cards = makeCards(furniture.darkWood);
  cards.setLeft(50 - DECK.length);
  const players = makePlayers([...PLAYERS]);
  const lanterns = makeLanterns(furniture.darkWood);
  const fireworks = makeFireworks();
  const water = makeWater(camera);
  scene.add(makeSurroundings(), water.mesh, makeMist(), furniture.group, cards.group, players.group, lanterns.group, fireworks.group);

  const bomb = makeBomb({ table: Object.values(furniture.table), loose: [cards.group], still: () => stillCamera.matches, onExplode: showStrikes, onReset: showStrikes });
  scene.add(bomb.group);

  // A lantern hanging over the table, just above the frame.
  const overhead = new SpotLight('#ffc48c', 135, 0, 0.8, 1, 2);
  overhead.position.set(-1.1, 7.2, 2.6);
  overhead.target.position.set(0, 0.8, -0.2);
  overhead.castShadow = true;
  overhead.shadow.mapSize.set(2048, 2048);
  overhead.shadow.radius = 5;
  overhead.shadow.bias = -0.0004;
  const moonlight = new DirectionalLight('#6fb0e8', 0.3);
  moonlight.position.set(8, 6, -16);
  const burstLight = new DirectionalLight('#ffffff', 0);
  scene.add(overhead, overhead.target, moonlight, burstLight, new HemisphereLight('#2f6284', '#120a08', 0.5));

  const scenePass = pass(scene, camera);
  const seen = scenePass.getTextureNode('output');
  const glow = bloom(seen, 0.36, 0.66, 0.9);
  const corner = screenUV.sub(0.5).length();
  const lit = seen.rgb.add(glow.rgb);
  // Bright red leans to orange and bright blue to cyan as they overexpose, as on film. Without this
  // the tone mapping fades them towards white, and red fireworks come out pink.
  const spill = lit.r.sub(lit.b.max(0.75)).max(0).mul(0.3).add(lit.b.sub(lit.r.max(0.75)).max(0).mul(0.28));
  const graded = lit.add(vec3(0, spill, 0)).mul(smoothstep(0.35, 0.95, corner).mul(0.55).oneMinus());
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  // Noise finer than one step of screen color, so the dark sky doesn't show bands.
  const dither = interleavedGradientNoise(screenCoordinate.xy).sub(0.5).div(255);
  pipeline.outputNode = vec4(renderOutput(vec4(graded, 1)).rgb.add(vec3(dither)), 1);

  const stillCamera = matchMedia('(prefers-reduced-motion: reduce)');
  let layout = layoutFor(1);
  const eye = new Vector3();
  const aim = new Vector3();
  function moveCamera(seconds: number): void {
    const drift = stillCamera.matches ? 0 : 1;
    const { y, z, aim: height } = layout.camera;
    eye.set(Math.sin(seconds * 0.11) * 0.22 * drift, y + Math.sin(seconds * 0.083) * 0.07 * drift, z);
    aim.set(Math.sin(seconds * 0.11) * 0.08 * drift, height, -4);
    camera.position.copy(eye);
    camera.lookAt(aim);
    camera.updateMatrixWorld();
  }

  let suit: SuitName = 'red';
  let launches = 0;
  function launch(): void {
    // Successive fireworks take different places in the sky.
    const place = launches++ % 4;
    const spots = [0.4, -5.2, 5.6, -1.6];
    fireworks.launch(suit, new Vector3(spots[place], 6.6 + (place % 2) * 0.9, -44 - (place % 3) * 2.5));
  }

  for (const name of SUIT_NAMES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'suit';
    button.setAttribute('aria-label', `${name} firework`);
    button.setAttribute('aria-pressed', String(name === suit));
    button.style.setProperty('--suit', SUITS[name].fill);
    button.innerHTML = `<svg viewBox="-70 -70 140 140" aria-hidden="true"><path d="${SUITS[name].symbol}"/></svg>`;
    button.addEventListener('click', () => {
      suit = name;
      for (const other of controls.querySelectorAll('.suit')) other.setAttribute('aria-pressed', String(other === button));
      launch();
    });
    controls.append(button);
  }
  const strike = document.querySelector<HTMLButtonElement>('#strike')!;
  function showStrikes(): void {
    strike.textContent = bomb.exploded ? 'Start again' : 'Wrong card';
    document.querySelector('#strikes')!.textContent = `${bomb.strikes} of ${STRIKES} wrong cards${bomb.exploded ? '. The table blew up.' : ''}`;
  }
  strike.addEventListener('click', () => {
    if (bomb.exploded) {
      dispatchEvent(new Event('restart'));
      return;
    }
    bomb.strike();
    showStrikes();
  });
  addEventListener('restart', () => bomb.reset());
  strike.hidden = false;

  controls.hidden = readout.hidden = false;
  const discards = document.querySelector<HTMLElement>('#discards')!;
  showDiscards(discards);
  const pickCard = cardPicker(cards.group, camera, canvas);
  runSample(showClues(document.querySelector<HTMLElement>('#clues')!, discards, cards.group, pickCard));
  const ray = new Raycaster();
  canvas.addEventListener('click', (event) => {
    if (pickCard(event)) return;
    ray.setFromCamera(new Vector2((event.clientX / canvas.clientWidth) * 2 - 1, 1 - (event.clientY / canvas.clientHeight) * 2), camera);
    if (!players.swap(ray)) launch();
  });
  const actions = document.querySelector<HTMLElement>('#actions')!;
  for (const { id, label } of ACTIONS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', () => players.play(id));
    actions.lastElementChild!.append(button);
  }
  actions.hidden = false;
  addEventListener('keydown', (event) => {
    if (event.repeat) return;
    // Space on a focused button already presses that button.
    if (event.code === 'Space' && !(event.target instanceof HTMLButtonElement)) {
      event.preventDefault();
      launch();
    }
    if (event.key === 'f') readout.hidden = !readout.hidden;
  });
  readout.addEventListener('click', () => (readout.hidden = true));

  let recent: number[] = [];
  function report(delta: number): void {
    recent.push(delta);
    if (recent.length < 60) return;
    readout.textContent = `${Math.round(summarise(recent).fps)} fps`;
    recent = [];
  }

  let previous: number | undefined;
  let frame = 0;
  await renderer.setAnimationLoop((now) => {
    const elapsed = previous === undefined ? 0 : now - previous;
    previous = now;
    const resized = stage.resize();
    if (resized) {
      camera.aspect = resized.width / resized.height;
      layout = layoutFor(camera.aspect);
      furniture.arrange(layout);
      cards.arrange(layout);
      bomb.place(layout.bomb.x, TABLE_TOP, layout.bomb.z, layout.bomb.size);
      const { up, across } = layout.view;
      camera.fov = (Math.atan(Math.max(up, across / camera.aspect)) * 360) / Math.PI;
      camera.updateProjectionMatrix();
      players.arrange(layout, (2 * Math.max(up, across / camera.aspect)) / resized.height);
    }
    const seconds = now / 1000;
    time.value = seconds;
    moveCamera(seconds);
    bomb.update(Math.min(elapsed, 100) / 1000);
    camera.position.add(bomb.shake);
    water.follow(camera);
    lanterns.update(seconds);
    players.update(seconds, bomb.exploded || stillCamera.matches);
    // After a pause, such as a hidden tab, carry on from where the fireworks were.
    fireworks.update(Math.min(elapsed, 100) / 1000, (2 * Math.tan((camera.fov * Math.PI) / 360)) / canvas.clientHeight);
    burstLight.position.copy(flash.position.value);
    burstLight.color.copy(flash.color.value);
    burstLight.intensity = 1.1;

    if (frame === 0) fireworks.warmUp(true);
    if (frame === 1) fireworks.warmUp(false);
    if (frame === 90) launch();
    frame++;
    pipeline.render();
    if (elapsed) report(elapsed);
  });
}
