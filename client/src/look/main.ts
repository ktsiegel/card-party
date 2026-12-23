import {
  DirectionalLight,
  Light,
  type MeshStandardNodeMaterial,
  NeutralToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  Raycaster,
  RenderPipeline,
  Scene,
  SkinnedMesh,
  Vector2,
  Vector3,
} from 'three/webgpu';
import { interleavedGradientNoise, lights, pass, renderOutput, screenCoordinate, screenUV, smoothstep, vec3, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { startStage } from '../stage';
import { ACTIONS } from './avatars';
import { makeBomb, STRIKES } from './bomb';
import { makeCards } from './cards';
import { cardPicker, PLAYERS, showClues } from './clues';
import { makeDock } from './dock';
import { makeFireworks } from './fireworks';
import { summarise } from './frame-stats';
import { layoutFor } from './layout';
import { makePlayers } from './players';
import { makeRiver } from './river/river';
import { sampleGame } from './sample';
import { BODIES, flash, standIn, time, UNREFLECTED } from './shared';
import { type SuitName, SUIT_NAMES, SUITS } from './suits';
import { TABLE_TOP } from './table';
import { runSample } from './turns';

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
const message = document.querySelector<HTMLElement>('#message')!;
const controls = document.querySelector<HTMLElement>('#controls')!;
const readout = document.querySelector<HTMLButtonElement>('#fps')!;

// ?webgl checks the fallback renderer.
const query = new URLSearchParams(location.search);
/** From links such as #3-players. Only the hash of a page's address works where the look test is hosted. */
const count = [2, 3, 5].find((players) => location.hash.includes(`${players}-players`)) ?? 4;
addEventListener('hashchange', () => location.reload());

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

  const chosen = /dock|river/.exec(`${location.hash} ${query.get('setting')}`)?.[0] === 'river' ? 'river' : 'dock';
  const setting = { dock: makeDock, river: makeRiver }[chosen](renderer, camera);
  const sample = sampleGame(count);
  const cards = makeCards(setting.darkWood, sample.start.hands.map((hand) => hand.map((order) => sample.deck[order]!)));
  const players = makePlayers(PLAYERS.slice(0, count), setting.sit);
  const fireworks = makeFireworks();
  scene.add(setting.group, cards.group, players.group, fireworks.group);

  const bomb = makeBomb({ table: setting.table, square: setting.square, loose: [cards.group], animals: players.solids, landing: setting.landing, still: () => stillCamera.matches, onExplode: explode, onReset: showStrikes });
  scene.add(bomb.group);

  const burstLight = standIn(new DirectionalLight('#ffffff', 0));
  scene.add(burstLight);

  // The animals leave out the lights whose work their own material does.
  const forAnimals: Light[] = [];
  scene.traverse((object) => {
    if (object instanceof Light && !object.userData.standIn) forAnimals.push(object);
  });
  const animalLights = lights(forAnimals);
  players.group.traverse((object) => {
    if (object instanceof SkinnedMesh) (object.material as MeshStandardNodeMaterial).lightsNode = animalLights;
  });
  /** Tells the shadows where the animals stand, and how big they are. */
  function placeBodies(): void {
    layout.players.forEach(({ x, z }, i) => {
      const size = players.group.children[i]!.children[0]!.scale.y;
      BODIES[i]!.set(x, z, size * 0.56, size * 2.1);
    });
  }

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
  let layout = layoutFor(1, count);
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
  function launch(color = suit): void {
    // Successive fireworks take different places in the sky.
    const place = launches++ % 4;
    const spots = [0.4, -5.2, 5.6, -1.6];
    const { target, size } = setting.aim?.(place, camera, canvas.clientWidth, canvas.clientHeight) ?? {
      target: new Vector3(spots[place]! + (setting.aside ?? 0), 6.6 + (place % 2) * 0.9, -44 - (place % 3) * 2.5),
      size: 1,
    };
    fireworks.launch(color, target, size);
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
  function showStrikes(): void {
    document.querySelector('#strikes')!.textContent = `${bomb.strikes} of ${STRIKES} wrong cards${bomb.exploded ? '. The table blew up.' : ''}`;
  }
  addEventListener('restart', () => bomb.reset());

  if (setting.description) canvas.setAttribute('aria-label', setting.description);
  for (const link of document.querySelectorAll<HTMLAnchorElement>('#setting a')) {
    const name = link.dataset.setting!;
    link.href = `#${name}-${count}-players`;
    if (name === chosen) link.setAttribute('aria-current', 'true');
  }
  document.querySelector<HTMLElement>('#setting')!.hidden = false;

  controls.hidden = readout.hidden = false;
  const discards = document.querySelector<HTMLElement>('#discards')!;
  // Each number of players is a page of its own, so nothing is left over from the last.
  const counts = document.querySelector<HTMLElement>('#counts')!;
  for (const players of [2, 3, 4, 5]) {
    const link = document.createElement('a');
    link.href = `#${chosen}-${players}-players`;
    link.textContent = String(players);
    if (players === count) link.setAttribute('aria-current', 'page');
    counts.append(link);
  }
  counts.hidden = false;
  const pickCard = cardPicker(cards.group, camera, canvas);
  const history = showClues(document.querySelector<HTMLElement>('#clues')!, discards, cards.group, pickCard);
  function explode(): void {
    showStrikes();
    players.upset();
  }
  const strike = (): void => {
    bomb.strike();
    showStrikes();
  };
  runSample({ sample, history, cards, discards, camera, players, bomb, strike, pickCard, launch });
  const ray = new Raycaster();
  canvas.addEventListener('click', (event) => {
    if (pickCard(event)) return;
    ray.setFromCamera(new Vector2((event.clientX / canvas.clientWidth) * 2 - 1, 1 - (event.clientY / canvas.clientHeight) * 2), camera);
    if (players.swap(ray)) placeBodies();
    else launch();
  });
  const actions = document.querySelector<HTMLElement>('#actions')!;
  for (const { id, label } of ACTIONS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', () => players.play(id));
    actions.lastElementChild!.append(button);
  }
  document.querySelector('#moves')!.addEventListener('click', () => actions.classList.toggle('open'));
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
      layout = layoutFor(camera.aspect, count);
      setting.arrange(layout);
      cards.arrange(layout);
      bomb.place(layout.bomb.x, TABLE_TOP, layout.bomb.z, layout.bomb.size);
      const { up, across } = layout.view;
      camera.fov = (Math.atan(Math.max(up, across / camera.aspect)) * 360) / Math.PI;
      camera.updateProjectionMatrix();
      players.arrange(layout, (2 * Math.max(up, across / camera.aspect)) / resized.height);
      placeBodies();
    }
    const seconds = now / 1000;
    time.value = seconds;
    moveCamera(seconds);
    // After a pause, such as a hidden tab, carry on from where the fireworks were.
    fireworks.update(Math.min(elapsed, 100) / 1000, (2 * Math.tan((camera.fov * Math.PI) / 360)) / canvas.clientHeight);
    bomb.update(Math.min(elapsed, 100) / 1000);
    camera.position.add(bomb.shake);
    setting.update(seconds, camera);
    players.update(seconds, bomb.exploded || stillCamera.matches);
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
