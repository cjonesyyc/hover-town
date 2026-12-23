import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import type { Chaser, Mission } from '../contracts/index.ts';
import { createChasers, MAX_CHASERS } from './chasers.ts';
import { blendTarget, createMarkers } from './markers.ts';
import { createRafts } from './rafts.ts';

const eye = new THREE.Vector3();
const chaser = (id: number, x: number, kind: Chaser['kind'] = 'police'): Chaser => ({ id, kind, body: 'van', color: 'red', pos: { x, y: 0, z: 0 }, heading: 0 });

describe('cars in a pursuit', () => {
  const shown = (c: ReturnType<typeof createChasers>) => (c.meshes as THREE.Mesh<THREE.InstancedBufferGeometry>[]).filter((m) => m.visible).map((m) => m.geometry);
  it('are blended by id even when the list changes order, and only police cars flash', () => {
    const c = createChasers({ ...createFakeWorld(), heightAt: () => 0 }, { value: 0 });
    c.update([chaser(1, 0, 'getaway')], [chaser(1, 2, 'getaway')], 0.5, 0, eye, false);
    expect(shown(c)).toHaveLength(1);
    c.update([chaser(1, 2, 'getaway'), chaser(2, 20)], [chaser(2, 22), chaser(1, 4, 'getaway')], 0.5, 0, eye, false);
    expect(shown(c).map((g) => [g.instanceCount, g.getAttribute('place').getX(0)])).toEqual([[1, 3], [1, 21], [2, 21]]);
    c.update([], [], 1, 0, eye, false);
    expect(shown(c)).toHaveLength(0);
    const many = Array.from({ length: MAX_CHASERS + 3 }, (_, i) => chaser(i + 10, i));
    c.update(many, many, 1, 0, eye, false);
    expect(shown(c)[0]!.instanceCount).toBe(MAX_CHASERS);
    c.dispose();
  });
});
describe('rafts', () => {
  it('move people outwards as much as they are enlarged, and only their own', () => {
    const rafts = createRafts(), raft = { id: 1, pos: { x: 100, y: 5, z: 0 }, heading: 0 };
    rafts.update([], [raft], 1, 0, new THREE.Vector3(400, 5, 0));
    const on = { x: 101, y: 5, z: 0, heading: 0 }, off = { x: 120, y: 5, z: 0, heading: 0 };
    rafts.spread(on); rafts.spread(off);
    expect([on.x, off.x]).toEqual([expect.closeTo(102.2), 120]);
    rafts.dispose();
  });
});
describe('markers', () => {
  const m: Mission = { id: 1, type: 'pursuit', stage: 'work', target: { x: 4, y: 0, z: 0 }, radius: 200, place: '', timeLeft: 9, timeLimit: 9, reward: 0, status: 'active', progress: 0 };
  it('glide with a target that moves, but not across a jump or a new stage', () => {
    const was = { ...m, target: { x: 2, y: 0, z: 0 } }, out = { x: 0, y: 0, z: 0 };
    expect(blendTarget([was], m, 0.5, out).x).toBe(3);
    expect(blendTarget([{ ...was, stage: 'reach' }], m, 0.5, out).x).toBe(4);
    expect(blendTarget([{ ...was, target: { x: -90, y: 0, z: 0 } }], m, 0.5, out).x).toBe(4);
  });
  it('show only the edge of an area to search', () => {
    const markers = createMarkers(createFakeWorld()), search = { ...m, stage: 'reach' as const };
    const seen = () => { const list: number[] = []; markers.group.traverseVisible((o) => { if ((o as THREE.Mesh).isMesh) list.push(o.id); }); return list.length; };
    markers.update([], [search], 1, 0, 60, 60, new THREE.Vector3(60, 50, 80), 1, null, false);
    expect(seen()).toBe(1);
    // Lost: the edge, a beam and a ring where it was seen last.
    markers.update([], [search], 1, 0, 60, 60, new THREE.Vector3(60, 50, 160), 1, null, true);
    expect(seen()).toBe(3);
    markers.dispose();
  });
});
