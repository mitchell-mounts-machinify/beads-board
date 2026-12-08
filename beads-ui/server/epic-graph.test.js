import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  foldDependencyFingerprint,
  mapSubscriptionToBdArgs
} from './list-adapters.js';
import { findDoltManifests } from './watcher.js';

describe('epic-children subscription', () => {
  test('maps to bd children', () => {
    expect(
      mapSubscriptionToBdArgs({ type: 'epic-children', params: { id: 'x-1' } })
    ).toEqual(['children', 'x-1', '--json']);
  });

  test('dependency changes change updated_at; parent-child does not', () => {
    const base = 1_700_000_000_000;
    /** @param {Array<{ type: string, depends_on_id: string }>} deps */
    const mk = (deps) => [{ id: 'a', updated_at: base, dependencies: deps }];
    const none = mk([{ type: 'parent-child', depends_on_id: 'e' }]);
    const one = mk([{ type: 'blocks', depends_on_id: 'b' }]);
    const two = mk([{ type: 'blocks', depends_on_id: 'c' }]);
    [none, one, two].forEach(foldDependencyFingerprint);
    expect(none[0].updated_at).toBe(base);
    expect(one[0].updated_at).not.toBe(base);
    expect(one[0].updated_at).not.toBe(two[0].updated_at);
    expect(one[0].updated_at - base).toBeLessThan(1000);
  });
});

describe('findDoltManifests', () => {
  test('finds noms/manifest under embeddeddolt only', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bdui-manifest-'));
    const noms = path.join(dir, 'embeddeddolt', 'db', '.dolt', 'noms');
    fs.mkdirSync(noms, { recursive: true });
    fs.writeFileSync(path.join(noms, 'manifest'), 'x');
    fs.writeFileSync(path.join(noms, 'nbs_manifest_1'), 'y');
    fs.writeFileSync(path.join(dir, 'manifest'), 'not dolt');
    expect(findDoltManifests(dir)).toEqual([path.join(noms, 'manifest')]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
