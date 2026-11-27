import { describe, expect, it } from 'vitest';
import {
  MAX_HOLES,
  addReplacement,
  addTest,
  analyze,
  correctTest,
  createState,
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
