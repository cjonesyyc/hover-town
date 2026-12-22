import * as THREE from 'three';
import { mixHeading, Surface, tileOrigin } from '../contracts/index.ts';
import type { BuildingKind, SurfaceType, World } from '../contracts/index.ts';
import type { CameraMode, CreateView } from '../contracts/view.ts';

/** Stand-in until src/render exists (tasks R1 to R3): plain shapes, no retro look. */
const SKY = 0x8fc1e3;
const GROUND: Record<SurfaceType, number> = {
  [Surface.ground]: 0xb9a26a, [Surface.water]: 0x2f8f9d, [Surface.grass]: 0x6f9a4a, [Surface.paved]: 0x55585c, [Surface.rail]: 0x7a4b35,
};
const WALLS: Record<BuildingKind, number> = {
  tower: 0x7fa7c4, office: 0xc9b48c, retail: 0xb5563c, house: 0xe6d3a8, garage: 0x9a9a92, industrial: 0x8794a0, institution: 0xd8c5b0, other: 0xaaa390,
};

const terrain = (world: World): THREE.Mesh => {
  const { minX, maxX, minZ, maxZ } = world.bounds;
  const cell = 5;
  const nx = (maxX - minX) / cell;
  const nz = (maxZ - minZ) / cell;
  const pos: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  const c = new THREE.Color();
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const x = minX + i * cell;
    const z = minZ + j * cell;
    pos.push(x, world.heightAt(x, z), z);
    c.set(GROUND[world.surfaceAt(x, z)]);
    color.push(c.r, c.g, c.b);
    if (i < nx && j < nz) {
      const a = j * (nx + 1) + i;
      index.push(a, a + nx + 1, a + 1, a + 1, a + nx + 1, a + nx + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true }));
};

/** Shapes are drawn on XY then laid flat, so y is -z here. */
const path = (ring: readonly number[]) => {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < ring.length; i += 2) pts.push(new THREE.Vector2(ring[i]! / 10, -ring[i + 1]! / 10));
  return pts;
};

const helicopter = (): THREE.Group => {
  const group = new THREE.Group();
  const add = (w: number, h: number, d: number, y: number, z: number, color: number) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color }));
    mesh.position.set(0, y, z);
    group.add(mesh);
    return mesh;
  };
  add(2, 2, 4, 0, 0, 0xc8102e);
  add(0.5, 0.5, 5, 0.4, 4, 0xf4e9c8);
  add(10, 0.1, 0.4, 1.4, 0, 0x222222).name = 'rotor';
  return group;
};

export const createPlaceholderView: CreateView = (canvas, hud, world, camera) => {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY);
  scene.fog = new THREE.Fog(SKY, 900, 2200);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a55, 1.6));
  const sun = new THREE.DirectionalLight(0xfff2d0, 2);
  sun.position.set(-1, 2, 1.5);
  scene.add(sun, terrain(world));
  const heli = helicopter();
  scene.add(heli);
  const rotor = heli.getObjectByName('rotor')!;
  const cam = new THREE.PerspectiveCamera(camera?.fov ?? 60, 1, 0.5, 4000);

  const loaded = Promise.all(world.tiles.map(async ({ ix, iz }) => {
    const tile = await world.loadTile(ix, iz);
    const { ox, oz } = tileOrigin(ix, iz);
    const treeSpots = tile.trees.length / 2;
    const trees = new THREE.InstancedMesh(new THREE.ConeGeometry(2.5, 8, 5), new THREE.MeshLambertMaterial({ color: 0x3f6b3a }), treeSpots);
    for (let i = 0; i < treeSpots; i++) {
      const x = ox + tile.trees[i * 2]! / 10;
      const z = oz + tile.trees[i * 2 + 1]! / 10;
      trees.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, world.heightAt(x, z) + 4, z));
    }
    scene.add(trees);
    for (const { pts, deck, width } of tile.roads) {
      for (let i = 0; deck && i + 1 < deck.length; i++) {
        const [x0, z0, x1, z1] = pts.slice(i * 2, i * 2 + 4).map((v) => v / 10) as [number, number, number, number];
        const y0 = deck[i]! / 10;
        const y1 = deck[i + 1]! / 10;
        const span = new THREE.Mesh(new THREE.BoxGeometry(width, 0.8, Math.hypot(x1 - x0, y1 - y0, z1 - z0)), new THREE.MeshLambertMaterial({ color: GROUND[Surface.paved] }));
        span.position.set(ox + (x0 + x1) / 2, (y0 + y1) / 2 - 0.35, oz + (z0 + z1) / 2);
        span.lookAt(ox + x1, y1 - 0.35, oz + z1);
        scene.add(span);
      }
    }
    for (const b of tile.buildings) for (const part of b.parts) {
      const shape = new THREE.Shape(path(part.ring));
      for (const hole of part.holes ?? []) shape.holes.push(new THREE.Path(path(hole)));
      const g = new THREE.ExtrudeGeometry(shape, { depth: (part.top - b.base) / 10, bevelEnabled: false });
      g.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: WALLS[b.kind] }));
      mesh.position.set(ox, b.base / 10, oz);
      scene.add(mesh);
    }
  }));

  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  let mode: CameraMode = 'chase';
  return {
    ready: () => loaded.then(() => undefined),
    render: ({ prev, curr, alpha }) => {
      const a = prev.heli;
      const b = curr.heli;
      heli.position.set(mix(a.pos.x, b.pos.x, alpha), mix(a.pos.y, b.pos.y, alpha), mix(a.pos.z, b.pos.z, alpha));
      const heading = mixHeading(a.heading, b.heading, alpha);
      heli.rotation.set(-mix(a.pitch, b.pitch, alpha), -heading, -mix(a.roll, b.roll, alpha), 'YXZ');
      rotor.rotation.y = (curr.tick + alpha) * 0.6;
      heli.visible = !!camera || mode === 'chase';
      if (camera) {
        cam.position.set(camera.pos.x, camera.pos.y, camera.pos.z);
        cam.lookAt(camera.lookAt.x, camera.lookAt.y, camera.lookAt.z);
      } else if (mode === 'cockpit') {
        cam.position.copy(heli.position);
        cam.rotation.copy(heli.rotation);
      } else {
        const back = 28;
        const x = heli.position.x - Math.sin(heading) * back;
        const z = heli.position.z + Math.cos(heading) * back;
        cam.position.set(x, Math.max(heli.position.y + back * 0.35, world.heightAt(x, z) + 2), z);
        cam.lookAt(heli.position);
      }
      const { x, y, z } = b.pos;
      const speed = Math.hypot(b.vel.x, b.vel.z) * 3.6;
      hud.textContent = `PLACEHOLDER  ${speed.toFixed(0)} km/h  ${(y - world.heightAt(x, z)).toFixed(0)} m up\nW/S fly  A/D turn  Q/E strafe  Space/Shift up/down  C camera`;
      renderer.render(scene, cam);
    },
    resize: (w, h) => {
      renderer.setSize(w, h, false);
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
    },
    setCamera: (m) => { mode = m; },
    toggleMap: () => {},
    stats: () => ({ drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles }),
    dispose: () => renderer.dispose(),
  };
};
