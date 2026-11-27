import { describe, expect, it } from 'vitest';
import {
  MAX_HOLES,
  addReplacement,
  addTest,
  analyze,
  applyIntent,
  correctTest,
  createState,
  migrateState,
  type Intent,
  type MutationResult,
  type State,
} from '../src/logic';

function must(r: MutationResult): State {
  if (!r.ok) throw new Error('预期改动被接受，实际被拒绝');
  return r.state;
}

describe('乐器登记', () => {
  it('最多登记 12 个音孔', () => {
    expect(() => createState(0)).toThrow();
    expect(() => createState(MAX_HOLES + 1)).toThrow();
    expect(createState(MAX_HOLES).holeCount).toBe(MAX_HOLES);
  });

  it('试漏至少要选一个孔，且孔号不能超范围', () => {
    const s = createState(6);
    expect(() => addTest(s, [], 'leak')).toThrow();
    expect(() => addTest(s, [7], 'leak')).toThrow();
    expect(() => addReplacement(s, 7)).toThrow();
  });
});

describe('试漏推断', () => {
  it('报不漏：组内每片在用垫必不漏', () => {
    const s = must(addTest(createState(12), [1, 2], 'noleak'));
    const a = analyze(s);
    expect(a.status[0]).toBe('clean');
    expect(a.status[1]).toBe('clean');
    expect(a.status[2]).toBe('unknown');
  });

  it('报漏：仅当组内其余垫都已知不漏时，剩下那片必漏', () => {
    let s = createState(12);
    s = must(addTest(s, [1, 2], 'leak'));
    expect(analyze(s).status[1]).toBe('unknown'); // 仅此一条无法定位
    s = must(addTest(s, [1], 'noleak'));
    const a = analyze(s);
    expect(a.status[0]).toBe('clean');
    expect(a.status[1]).toBe('mustLeak');
  });

  it('单孔报漏直接定位该片垫必漏', () => {
    const s = must(addTest(createState(12), [5], 'leak'));
    expect(analyze(s).status[4]).toBe('mustLeak');
  });
});

describe('换垫', () => {
  it('新垫状态未知，未换的垫状态不变，旧结论留在旧垫上', () => {
    let s = createState(12);
    s = must(addTest(s, [1, 2], 'leak')); // #1
    s = must(addTest(s, [1], 'noleak')); // #2 → 孔2 必漏
    expect(analyze(s).status[1]).toBe('mustLeak');
    s = must(addReplacement(s, 2)); // #3 孔2 换上第 2 片垫
    const a = analyze(s);
    expect(a.versions[1]).toBe(2);
    expect(a.status[1]).toBe('unknown'); // 新垫待查
    expect(a.status[0]).toBe('clean'); // 未换的垫状态不变
    // 旧垫的必漏结论仍挂在历史记录上（#1 当时约束的是 2#1）
    const rec1 = s.records[0];
    expect(rec1.kind).toBe('test');
    expect(a.testPads.get(rec1.id)).toEqual([
      { hole: 1, version: 1 },
      { hole: 2, version: 1 },
    ]);
  });

  it('换垫后的新试漏只约束新垫', () => {
    let s = createState(12);
    s = must(addTest(s, [2], 'leak')); // 旧垫必漏
    s = must(addReplacement(s, 2));
    s = must(addTest(s, [2], 'noleak')); // 新垫不漏
    const a = analyze(s);
    expect(a.status[1]).toBe('clean');
    expect(a.versions[1]).toBe(2);
  });
});

describe('更正试漏', () => {
  it('更正受测孔与结果后重新推断，记录位置不变', () => {
    let s = createState(12);
    s = must(addTest(s, [1, 2, 3], 'leak')); // #1
    s = must(addTest(s, [1], 'noleak')); // #2
    s = must(addTest(s, [2], 'noleak')); // #3 → 孔3 必漏
    expect(analyze(s).status[2]).toBe('mustLeak');
    // 把 #3 的受测孔从 {2} 更正为 {3}
    s = must(correctTest(s, 3, [3], 'noleak'));
    const a = analyze(s);
    expect(s.records.map((r) => r.id)).toEqual([1, 2, 3]); // 位置不变
    expect(a.status[2]).toBe('clean'); // 孔3 改为必不漏
    expect(a.status[1]).toBe('mustLeak'); // 孔2 转而必漏
  });

  it('更正结果（报不漏↔报漏）同样生效', () => {
    let s = createState(12);
    s = must(addTest(s, [1, 2], 'leak')); // #1
    s = must(addTest(s, [1], 'noleak')); // #2
    expect(analyze(s).status[1]).toBe('mustLeak');
    s = must(correctTest(s, 1, [1, 2], 'noleak')); // #1 改为报不漏
    const a = analyze(s);
    expect(a.status[0]).toBe('clean');
    expect(a.status[1]).toBe('clean');
  });
});

describe('矛盾处理', () => {
  it('追加与历史矛盾的试漏被拒绝，并给出报漏记录与不漏证明', () => {
    let s = createState(12);
    s = must(addTest(s, [1, 2], 'leak')); // #1 报漏
    s = must(addTest(s, [1], 'noleak')); // #2 → 孔2 必漏
    const r = addTest(s, [2], 'noleak'); // 与 #1 矛盾
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.conflict.leakRecord.id).toBe(1);
    expect(r.conflict.pads).toHaveLength(2);
    // 孔1 由 #2 证明不漏；孔2 由这条被拒绝的新记录（id=3）证明不漏
    expect(r.conflict.pads[0]).toEqual({ pad: { hole: 1, version: 1 }, provenBy: [2] });
    expect(r.conflict.pads[1]).toEqual({ pad: { hole: 2, version: 1 }, provenBy: [3] });
    // 原记录与结论保持不变
    expect(s.records).toHaveLength(2);
    expect(analyze(s).status[1]).toBe('mustLeak');
  });

  it('更正导致矛盾时拒绝更正，保留改动前的记录和结论', () => {
    let s = createState(12);
    s = must(addTest(s, [1, 2], 'leak')); // #1
    s = must(addTest(s, [1], 'noleak')); // #2
    s = must(addTest(s, [3, 4], 'noleak')); // #3
    const before = analyze(s);
    expect(before.status[1]).toBe('mustLeak');
    // 把 #3 的受测孔更正为 {2}：会使孔2 也被证明不漏，与 #1 报漏矛盾
    const r = correctTest(s, 3, [2], 'noleak');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.conflict.leakRecord.id).toBe(1);
    expect(r.conflict.pads.map((p) => p.pad.hole)).toEqual([1, 2]);
    expect(r.conflict.pads[1].provenBy).toEqual([3]); // 更正后的 #3
    // 保留改动前的记录和结论
    expect(s.records[2]).toMatchObject({ kind: 'test', holes: [3, 4], result: 'noleak' });
    const after = analyze(s);
    expect(after.status).toEqual(before.status);
  });
});

describe('多标签页受理（applyIntent）', () => {
  function testIntent(base: State, holes: number[], result: 'leak' | 'noleak'): Intent {
    return {
      kind: 'test',
      holes,
      result,
      expectedVersions: holes.map((h) => analyze(base).versions[h - 1]),
      baseGeneration: base.generation,
    };
  }

  it('两页各自不矛盾的操作按受理顺序合并，能共存的都存下并重算状态', () => {
    // 页面 A 的旧副本：只有 #1（孔1 报不漏）
    let s = must(addTest(createState(12), [1], 'noleak'));
    // 页面 B 已在存档上追加 #2（孔2 报不漏）
    let merged = must(addTest(s, [2], 'noleak'));
    expect(merged.records).toHaveLength(2);
    expect(merged.rev).toBe(2);

    // A 页随后提交孔 3 报漏：在最新存档上受理，与 #1、#2 共存
    const r = applyIntent(merged, testIntent(s, [3], 'leak'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.records.map((x) => x.id)).toEqual([1, 2, 3]);
    const a = analyze(r.state);
    expect(a.status[0]).toBe('clean'); // #1
    expect(a.status[1]).toBe('clean'); // #2
    expect(a.status[2]).toBe('mustLeak'); // #3 单孔报漏
  });

  it('单页都不矛盾、合并后才矛盾：退回后受理的操作并给出报漏与不漏证据', () => {
    // 页面 A 先存下：孔1 报不漏（#1）
    const s = must(addTest(createState(12), [1], 'noleak'));
    // 页面 B 仍停在同代际的空存档（两页打开时存档相同），准备"孔1 报漏"：
    // 两页各自都不矛盾，B 后受理时合并才出现矛盾
    const tabBView: State = { holeCount: 12, records: [], nextId: 1, rev: 0, generation: s.generation };
    const r = applyIntent(s, testIntent(tabBView, [1], 'leak'));
    expect(r.ok).toBe(false);
    if (r.ok || 'stale' in r) throw new Error('预期矛盾退回');
    expect(r.conflict.leakRecord.id).toBe(2); // 后受理的报漏
    expect(r.conflict.pads).toEqual([{ pad: { hole: 1, version: 1 }, provenBy: [1] }]);
    // 已存记录保留
    expect(s.records).toHaveLength(1);
  });

  it('报漏 + 另一页的报不漏合并定位必漏后，第三条记录与该结论矛盾时只退第三条', () => {
    let s = createState(12);
    s = must(addTest(s, [1, 2], 'leak')); // #1 报漏
    s = must(addTest(s, [1], 'noleak')); // #2 → 孔2 必漏
    // 另一页提交孔2 报不漏：合并后与 #1 矛盾（#1 组内两垫均不漏）
    const r = applyIntent(s, testIntent(s, [2], 'noleak'));
    expect(r.ok).toBe(false);
    if (r.ok || 'stale' in r) throw new Error('预期矛盾退回');
    expect(r.conflict.leakRecord.id).toBe(1);
    expect(r.conflict.pads.map((p) => p.provenBy)).toEqual([[2], [3]]);
    expect(s.records).toHaveLength(2);
  });

  it('所指垫已被其他页面更换：试漏与换垫都退回并说明', () => {
    let s = createState(12);
    s = must(addTest(s, [1], 'noleak'));
    const afterReplace = must(addReplacement(s, 1)); // 另一页已把孔1 换到第 2 片垫

    // 旧页面仍按第 1 片垫提交试漏
    const r1 = applyIntent(afterReplace, {
      kind: 'test',
      holes: [1],
      result: 'leak',
      expectedVersions: [1],
      baseGeneration: s.generation,
    });
    expect(r1.ok).toBe(false);
    if (!('stale' in r1)) throw new Error('预期失效退回');
    expect(r1.reason).toBe('padReplaced');
    expect(r1.message).toContain('孔 1');

    // 旧页面仍按第 1 片垫点换垫
    const r2 = applyIntent(afterReplace, {
      kind: 'replace',
      hole: 1,
      expectedVersion: 1,
      baseGeneration: s.generation,
    });
    expect(r2.ok).toBe(false);
    if (!('stale' in r2)) throw new Error('预期失效退回');
    expect(r2.reason).toBe('padReplaced');
    // 存档未被改动
    expect(afterReplace.records).toHaveLength(2);
  });

  it('更正须对应打开表单时的试漏：已被其他页面修改则退回', () => {
    let s = createState(12);
    s = must(addTest(s, [1, 2], 'leak')); // #1
    // 另一页先更正了 #1
    const changed = must(correctTest(s, 1, [1, 2, 3], 'leak'));
    // 本页仍按打开表单时的旧内容（[1,2], leak）提交更正
    const r = applyIntent(changed, {
      kind: 'correct',
      id: 1,
      baseHoles: [1, 2],
      baseResult: 'leak',
      holes: [2],
      result: 'noleak',
      baseGeneration: s.generation,
    });
    expect(r.ok).toBe(false);
    if (!('stale' in r)) throw new Error('预期失效退回');
    expect(r.reason).toBe('testChanged');
    // 已存的更正保留
    expect(changed.records[0]).toMatchObject({ holes: [1, 2, 3] });
  });

  it('整份存档已被替换（重新登记/清空/演示）：旧页面任何操作都退回', () => {
    const old = must(addTest(createState(12), [1], 'noleak'));
    const fresh = createState(8); // 代际不同
    const r = applyIntent(fresh, {
      kind: 'test',
      holes: [1],
      result: 'leak',
      expectedVersions: [1],
      baseGeneration: old.generation,
    });
    expect(r.ok).toBe(false);
    if (!('stale' in r)) throw new Error('预期失效退回');
    expect(r.reason).toBe('archiveReplaced');
  });

  it('前置条件仍满足时，更正可在含他页新记录的最新存档上生效并保持记录位置', () => {
    let s = createState(12);
    s = must(addTest(s, [1, 2, 3], 'leak')); // #1
    s = must(addTest(s, [1], 'noleak')); // #2
    // 另一页插入 #3（孔2 报不漏 → 孔3 必漏）
    const merged = must(addTest(s, [2], 'noleak'));
    const r = applyIntent(merged, {
      kind: 'correct',
      id: 3,
      baseHoles: [2],
      baseResult: 'noleak',
      holes: [3],
      result: 'noleak',
      baseGeneration: merged.generation,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.records.map((x) => x.id)).toEqual([1, 2, 3]); // 位置不变
    expect(analyze(r.state).status[2]).toBe('clean');
  });
});

describe('旧存档迁移', () => {
  it('无 rev/generation 的旧存档可继续使用，补齐修订号与代际', () => {
    const legacy = { holeCount: 6, records: [], nextId: 1 };
    const s = migrateState(legacy)!;
    expect(s).not.toBeNull();
    expect(s.holeCount).toBe(6);
    expect(s.rev).toBe(0);
    expect(typeof s.generation).toBe('string');
    expect(s.generation.length).toBeGreaterThan(0);
  });

  it('损坏或非法的存档返回 null', () => {
    expect(migrateState(null)).toBeNull();
    expect(migrateState('x')).toBeNull();
    expect(migrateState({ holeCount: 0, records: [], nextId: 1 })).toBeNull();
    expect(migrateState({ holeCount: 3, records: 'x', nextId: 1 })).toBeNull();
  });
});
