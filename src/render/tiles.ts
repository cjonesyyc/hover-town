import * as THREE from 'three';
import { TILE_SIZE, tileOrigin } from '../contracts/index.ts';
import type { RoadLine, TileData, World } from '../contracts/index.ts';
import { CLEAR_END, FOG_END, TREES_END } from './look.ts';
import { groundMaterial, solidMaterial, treeMaterial } from './materials.ts';
import type { GroundJob } from './mesh/paint.ts';
import { WorkerPool } from './mesh/pool.ts';
import { CELL, FULL_INDEX, GRID, terrainIndex } from './mesh/terrain.ts';
import { createUrbanMap } from './mesh/urban.ts';
import type { Job, Result } from './mesh/worker.ts';
import type { MeshData } from './mesh/writer.ts';
import { createPads, createSurroundings } from './surroundings.ts';
import { createFacades, createTreeSprites } from './textures.ts';

/** Metres beyond the fog's end within which tiles are built, and the further way they go before they are dropped. */
const AHEAD = 150;
const SLACK = 300;
/** Fastest change of the fog's end, metres a second: seen as weather, not as a jump. */
const CLEARING = 60;
/** Re-sort tiles after the camera has moved this far, metres. */
const RESORT = 20;
/** Beyond this, terrain is drawn with the coarse mesh. Metres. */
const FULL_TERRAIN = 700;
const DROPS_PER_FRAME = 2;
const SHARP_TILES = 9;
const FAR_SIZE = 256;
const NEAR_SIZE = 1024;

interface Slot {
  readonly ix: number;
  readonly iz: number;
  readonly ox: number;
  readonly oz: number;
  /** From the camera to the nearest point of the tile. */
  edge: number;
  /** The same from the camera or, while `update` names a next place, from there if that is nearer. */
  need: number;
  /** Nearest to the camera first, then nearest to the next place. */
  order: number;
  state: 'empty' | 'building' | 'ready';
  sharp: 'no' | 'painting' | 'yes';
  group: THREE.Group | null;
  trees: THREE.Mesh | null;
  land: THREE.BufferGeometry | null;
  material: THREE.ShaderMaterial | null;
  far: THREE.Texture | null;
  near: THREE.Texture | null;
}

const groundTexture = (data: Uint8Array<ArrayBuffer>, size: number): THREE.DataTexture => {
  const t = new THREE.DataTexture(data, size, size);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
};
const solidGeometry = ({ position, uv, tint, index, box }: MeshData): THREE.BufferGeometry => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('tint', new THREE.BufferAttribute(tint, 4, true));
  g.setIndex(new THREE.BufferAttribute(position.length / 3 < 65536 ? new Uint16Array(index) : index, 1));
  bound(g, box);
  return g;
};
/** Full terrain near the camera, coarse further off. */
const detail = (s: Slot) => {
  if (!s.land) return;
  if (s.edge < FULL_TERRAIN) s.land.setDrawRange(0, FULL_INDEX);
  else s.land.setDrawRange(FULL_INDEX, Infinity);
};
const bound = (g: THREE.BufferGeometry, box: readonly number[]) => {
  g.boundingBox = new THREE.Box3().setFromArray([...box]);
  g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
};

/** Two standing quads crossing at the root, one unit wide and high. */
const TREE_POSITION = new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0, 0, 0, -0.5, 0, 0, 0.5, 0, 1, 0.5, 0, 1, -0.5]);
const TREE_UV = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]);
const TREE_INDEX = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7];

/** Milliseconds, except `missing`: the most tiles that were ever inside the fog's end without being built. */
export interface BuildTimes { tiles: number; build: number; buildMax: number; paint: number; paints: number; prepareMax: number; installMax: number; sortMax: number; missing: number }

const edgeOf = (s: Slot, x: number, z: number) => Math.hypot(Math.max(s.ox - x, 0, x - s.ox - TILE_SIZE), Math.max(s.oz - z, 0, z - s.oz - TILE_SIZE));
const centreOf = (s: Slot, x: number, z: number) => Math.hypot(s.ox + TILE_SIZE / 2 - x, s.oz + TILE_SIZE / 2 - z);

/** Builds, shows and drops tiles around the camera. Geometry and painting happen in workers. */
export class Tiles {
  readonly group = new THREE.Group();
  readonly times: BuildTimes = { tiles: 0, build: 0, buildMax: 0, paint: 0, paints: 0, prepareMax: 0, installMax: 0, sortMax: 0, missing: 0 };
  private readonly world: World;
  private readonly pool = new WorkerPool();
  private readonly slots: Slot[];
  private readonly byKey = new Map<string, Slot>();
  private readonly solid: THREE.ShaderMaterial;
  private readonly pads: THREE.ShaderMaterial;
  private readonly tree: THREE.ShaderMaterial;
  private readonly facades = createFacades();
  private readonly sprites = createTreeSprites();
  private readonly time: THREE.IUniform<number>;
  private readonly index = terrainIndex();
  private readonly fixed: THREE.BufferGeometry[] = [];
  /** Finished work waiting for a frame to be shown in. */
  private readonly finished: (() => void)[] = [];
  /** Meshes drawn once wherever they are, so their buffers reach the graphics card one tile at a time. */
  private readonly fresh: THREE.Object3D[] = [];
  private waiters: { resolve: () => void; reject: (e: unknown) => void }[] = [];
  private next: { x: number; z: number } | null = null;
  /** Where the fog ends now, and within what distance tiles are built. */
  private fogEnd = FOG_END;
  private within = FOG_END + AHEAD;
  private atX = Infinity;
  private atZ = Infinity;
  /** Jobs being gathered or built; never more than there are workers. */
  private running = 0;
  private disposed = false;

  constructor(world: World, time: THREE.IUniform<number>) {
    this.world = world;
    this.time = time;
    this.solid = solidMaterial(this.facades);
    // Drawn on top of the ground they lie on, whatever its slope.
    this.pads = solidMaterial(this.facades);
    this.pads.polygonOffset = true;
    this.pads.polygonOffsetFactor = -2;
    this.pads.polygonOffsetUnits = -8;
    this.tree = treeMaterial(this.sprites);
    this.slots = world.tiles.map(({ ix, iz }) => ({
      ix, iz, ...tileOrigin(ix, iz), edge: 0, need: 0, order: 0, state: 'empty', sharp: 'no',
      group: null, trees: null, land: null, material: null, far: null, near: null,
    }));
    for (const s of this.slots) this.byKey.set(`${s.ix}_${s.iz}`, s);
    for (const side of createSurroundings(world)) this.addFixed(solidGeometry(side), this.solid);
    const pads = createPads(world);
    if (pads) this.addFixed(solidGeometry(pads), this.pads);
  }

  /** Call once per frame with the camera position, and with the place it is about to jump to if that is known. */
  update(x: number, z: number, next: { x: number; z: number } | null = null): void {
    for (const o of this.fresh) o.frustumCulled = true;
    this.fresh.length = 0;
    if (next !== this.next || Math.abs(x - this.atX) + Math.abs(z - this.atZ) > RESORT) {
      this.next = next;
      const t0 = performance.now();
      this.sort(x, z);
      this.times.sortMax = Math.max(this.times.sortMax, performance.now() - t0);
      let missing = 0;
      for (const s of this.slots) if (s.edge < this.fogEnd && s.state !== 'ready') missing++;
      this.times.missing = Math.max(this.times.missing, missing);
    }
    // A few at a time: after a jump the whole old neighbourhood goes at once.
    let drops = 0;
    for (const s of this.slots) if (s.state === 'ready' && s.need > this.within + SLACK && drops++ < DROPS_PER_FRAME) this.drop(s);
    const show = this.finished.shift();
    if (show) {
      const t0 = performance.now();
      show();
      this.times.installMax = Math.max(this.times.installMax, performance.now() - t0);
    }
    this.pump();
  }

  /** The fog's end for this much Chinook, 0…1. It moves out only as far as the city is built, so nothing appears out of nowhere. */
  clear(share: number, dt: number): number {
    const end = FOG_END + (CLEAR_END - FOG_END) * share;
    const within = Math.max(end, this.fogEnd) + AHEAD;
    if (Math.abs(within - this.within) > 25 || (within !== this.within && share === 0)) { this.within = within; this.atX = Infinity; }
    if (end < this.fogEnd) this.fogEnd = Math.max(end, this.fogEnd - CLEARING * dt);
    else if (end > this.fogEnd) {
      let built = Math.min(end, this.fogEnd + CLEARING * dt);
      for (const s of this.slots) if (s.state !== 'ready') built = Math.min(built, s.edge);
      this.fogEnd = Math.max(this.fogEnd, built);
    }
    return this.fogEnd;
  }

  /** Resolves when every tile around this point is built. Call `settle` after the frame that uploads them. */
  load(x: number, z: number): Promise<void> {
    this.sort(x, z);
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
      this.pump();
    });
  }
  settle(): void {
    for (const o of this.fresh) o.frustumCulled = true;
    this.fresh.length = 0;
  }

  dispose(): void {
    this.disposed = true;
    this.pool.dispose();
    for (const s of this.slots) this.drop(s);
    for (const g of this.fixed) g.dispose();
    for (const d of [this.solid, this.pads, this.tree, this.facades, this.sprites]) d.dispose();
  }

  private addFixed(g: THREE.BufferGeometry, material: THREE.Material): void {
    const mesh = new THREE.Mesh(g, material);
    mesh.frustumCulled = false;
    this.fresh.push(mesh);
    mesh.matrixAutoUpdate = false;
    this.fixed.push(g);
    this.group.add(mesh);
  }
  private sort(x: number, z: number): void {
    this.atX = x;
    this.atZ = z;
    for (const s of this.slots) {
      s.need = s.edge = edgeOf(s, x, z);
      s.order = centreOf(s, x, z);
      if (!this.next) continue;
      s.need = Math.min(s.edge, edgeOf(s, this.next.x, this.next.z));
      if (s.edge > this.within) s.order = 1e5 + centreOf(s, this.next.x, this.next.z);
    }
    this.slots.sort((a, b) => a.order - b.order || a.iz - b.iz || a.ix - b.ix);
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i]!;
      // Keep a sharp ground a little longer than needed so it does not flip back and forth.
      if (i >= SHARP_TILES + 7) this.blur(s);
      if (s.group) s.group.visible = s.edge < this.within + SLACK;
      if (s.trees) s.trees.visible = s.edge < TREES_END;
      detail(s);
    }
  }

  private wanted(s: Slot, i: number): 'tile' | 'sharp' | null {
    if (s.need > this.within) return null;
    if (s.state === 'empty') return 'tile';
    return i < SHARP_TILES && s.state === 'ready' && s.sharp === 'no' ? 'sharp' : null;
  }

  /** Hands the nearest missing work to idle workers. */
  private pump(): void {
    if (this.disposed) return;
    // While loading, show results at once; nothing is on screen yet.
    if (this.waiters.length) { for (const show of this.finished) show(); this.finished.length = 0; }
    for (let i = 0; i < this.slots.length && this.running < this.pool.size; i++) {
      const s = this.slots[i]!;
      const work = this.wanted(s, i);
      if (work === 'tile') this.build(s);
      else if (work === 'sharp') this.sharpen(s);
    }
    if (this.waiters.length && this.running === 0) {
      for (const w of this.waiters) w.resolve();
      this.waiters = [];
    }
  }

  private build(s: Slot): void {
    s.state = 'building';
    void this.prepare(s, (tile, ground) => {
      const grid = new Float32Array(GRID * GRID);
      for (let j = 0, n = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) grid[n++] = this.world.heightAt(s.ox + (i - 1) * CELL, s.oz + (j - 1) * CELL);
      this.start({ type: 'tile', tile, ground, grid, size: FAR_SIZE }, [grid.buffer], (r) => this.show(s, r));
    });
  }
  private sharpen(s: Slot): void {
    s.sharp = 'painting';
    void this.prepare(s, (_, ground) => this.start({ type: 'paint', ground, size: NEAR_SIZE }, [], (r) => {
      if (s.state !== 'ready' || !s.material) { s.sharp = 'no'; return; }
      s.near = groundTexture(r.ground!, NEAR_SIZE);
      s.material.uniforms.uMap!.value = s.near;
      s.sharp = 'yes';
    }));
  }

  /** Gathers a tile and the roads that reach over from its neighbours, then runs `next`. */
  private async prepare(s: Slot, next: (tile: TileData, ground: GroundJob) => void): Promise<void> {
    this.running++;
    try {
      const around: Promise<TileData>[] = [];
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if ((dx || dz) && this.byKey.has(`${s.ix + dx}_${s.iz + dz}`)) around.push(this.world.loadTile(s.ix + dx, s.iz + dz));
      }
      const [tile, ...others] = await Promise.all([this.world.loadTile(s.ix, s.iz), ...around]);
      if (this.disposed) return;
      const t0 = performance.now();
      const nearby = others.flatMap((o) => reachingRoads(o, (o.ix - s.ix) * TILE_SIZE * 10, (o.iz - s.iz) * TILE_SIZE * 10));
      next(tile, { ix: s.ix, iz: s.iz, areas: tile.areas, roads: tile.roads, nearby, low: lowDecks([...tile.roads, ...nearby], (x, z) => this.world.heightAt(s.ox + x, s.oz + z)), urban: createUrbanMap([tile, ...others])(s.ix, s.iz) });
      this.times.prepareMax = Math.max(this.times.prepareMax, performance.now() - t0);
    } catch (e) {
      this.fail(e);
    } finally {
      this.running--;
      this.pump();
    }
  }

  private start(job: Job, transfer: Transferable[], done: (r: Result) => void): void {
    this.running++;
    this.pool.run(job, transfer).then((r) => {
      this.running--;
      if (this.disposed) return;
      if (job.type === 'tile') { this.times.tiles++; this.times.build += r.build; this.times.buildMax = Math.max(this.times.buildMax, r.build); }
      if (r.ground) { this.times.paints++; this.times.paint += r.paint; }
      this.finished.push(() => done(r));
      this.pump();
    }).catch((e: unknown) => { this.running--; this.fail(e); });
  }

  private fail(e: unknown): void {
    if (this.disposed) return;
    if (this.waiters.length === 0) throw e;
    for (const w of this.waiters) w.reject(e);
    this.waiters = [];
  }

  private show(s: Slot, { mesh, ground }: Result): void {
    if (!mesh || !ground) return;
    // The camera may have left while this was being built.
    if (s.need > this.within + SLACK) { s.state = 'empty'; return; }
    const group = new THREE.Group();
    group.position.set(s.ox, 0, s.oz);
    const add = (g: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh => {
      const m = new THREE.Mesh(g, material);
      m.matrixAutoUpdate = false;
      m.frustumCulled = false;
      this.fresh.push(m);
      group.add(m);
      return m;
    };
    const land = new THREE.BufferGeometry();
    land.setAttribute('position', new THREE.BufferAttribute(mesh.terrain.position, 3));
    land.setAttribute('shade', new THREE.BufferAttribute(mesh.terrain.shade, 1, true));
    land.setIndex(new THREE.BufferAttribute(this.index.slice(), 1));
    bound(land, [0, mesh.terrain.minY, 0, TILE_SIZE, mesh.terrain.maxY, TILE_SIZE]);
    s.land = land;
    detail(s);
    s.far = groundTexture(ground, FAR_SIZE);
    s.material = groundMaterial(s.far, this.time);
    add(land, s.material);
    if (mesh.solid) add(solidGeometry(mesh.solid), this.solid);
    if (mesh.trees.length) {
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(TREE_POSITION, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(TREE_UV, 2));
      g.setAttribute('tree', new THREE.InstancedBufferAttribute(mesh.trees, 4));
      g.setIndex(TREE_INDEX);
      g.instanceCount = mesh.trees.length / 4;
      bound(g, [0, mesh.terrain.minY, 0, TILE_SIZE, mesh.terrain.maxY + 15, TILE_SIZE]);
      s.trees = add(g, this.tree);
      s.trees.visible = s.edge < TREES_END;
    }
    group.updateMatrix();
    group.matrixAutoUpdate = false;
    s.group = group;
    s.state = 'ready';
    this.group.add(group);
  }

  private blur(s: Slot): void {
    if (s.sharp !== 'yes') return;
    s.near?.dispose();
    s.near = null;
    s.sharp = 'no';
    if (s.material) s.material.uniforms.uMap!.value = s.far;
  }
  private drop(s: Slot): void {
    if (s.state !== 'ready') return;
    this.blur(s);
    if (s.group) {
      this.group.remove(s.group);
      for (const m of s.group.children) (m as THREE.Mesh).geometry.dispose();
    }
    s.material?.dispose();
    s.far?.dispose();
    s.group = s.trees = s.land = s.material = s.far = null;
    s.state = 'empty';
  }
}

/** The stretches of bridges that lie less than this above the ground, or in it, as plain roads. */
const LOW = 1.5;
export const lowDecks = (roads: readonly RoadLine[], heightAt: (x: number, z: number) => number): RoadLine[] => {
  const out: RoadLine[] = [];
  for (const { deck, pts, cls, width } of roads) {
    if (!deck) continue;
    let run: number[] = [];
    const end = () => { if (run.length >= 4) out.push({ pts: run, cls, width }); run = []; };
    for (let i = 0; i + 1 < deck.length; i++) {
      const x = pts[i * 2]!, z = pts[i * 2 + 1]!, dx = pts[i * 2 + 2]! - x, dz = pts[i * 2 + 3]! - z, steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 40));
      for (let k = i ? 1 : 0; k <= steps; k++) {
        const t = k / steps, px = x + dx * t, pz = z + dz * t;
        if ((deck[i]! + (deck[i + 1]! - deck[i]!) * t) / 10 - heightAt(px / 10, pz / 10) < LOW) run.push(px, pz);
        else end();
      }
    }
    end();
  }
  return out;
};

/** Roads of a neighbour that touch this tile once their width is counted, moved into its coordinates. */
export const reachingRoads = (from: TileData, dx: number, dz: number): RoadLine[] => {
  const full = TILE_SIZE * 10;
  const out: RoadLine[] = [];
  for (const road of from.roads) {
    const reach = road.width * 5 + 50;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < road.pts.length; i += 2) {
      const x = road.pts[i]! + dx, z = road.pts[i + 1]! + dz;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    }
    if (x1 < -reach || z1 < -reach || x0 > full + reach || z0 > full + reach) continue;
    out.push({ ...road, pts: road.pts.map((v, i) => v + (i % 2 ? dz : dx)) });
  }
  return out;
};
