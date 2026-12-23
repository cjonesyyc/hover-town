import { expect, it } from 'vitest';
import { loadWorldFromDisk } from '../world/disk.ts';
import { active } from './testCalls.ts';
import { pilot } from './testPilot.ts';

const world = await loadWorldFromDisk();

// What the director promises, whatever the luck: the newer kinds come by the third and fifth call, and a kind left out
// for five calls is next. Playing such a career is in realCareer.test.ts.
it('a new career on the real map meets all five kinds of call within its first eight, and its save knows them', () => {
  for (const seed of [1, 2]) {
    let save: string | undefined;
    const came: string[] = [];
    for (let call = 1; call <= 8; call++) {
      const p = pilot(world, seed, save);
      for (let s = 0; s < 60 && !active(p); s++) p.fly(1);
      came.push(active(p)!.type);
      // The first call went well, so fires may come.
      save = JSON.stringify({ ...JSON.parse(p.save()) as object, reputation: 7 });
    }
    expect(came[0]).toBe('medevac');
    expect(new Set(came).size, `seed ${seed}: ${came.join(' ')}`).toBe(5);
    expect((JSON.parse(save!) as { met: string[] }).met.sort()).toEqual(['pursuit', 'rescue']);
  }
}, 60_000);
