/**
 * 木管检漏领域逻辑（纯函数，无 DOM 依赖）。
 *
 * 模型：
 * - 一把乐器登记 1–MAX_HOLES 个音孔，每个音孔当前装着一片垫。
 * - 换垫会为该孔产生新的"垫版本"（version 递增），新垫状态未知；
 *   未换的垫版本不变，其已知状态保持不变。
 * - 试漏记录只约束"当时"装着的垫版本：
 *   - 报不漏：组内每片（当时的）垫都必不漏；
 *   - 报漏：组内至少一片（当时的）垫漏气；若组内其余垫都已知不漏，
 *     则剩下那片必漏。
 * - 若某条报漏记录的组内每片垫都被证明不漏，则记录间矛盾。
 */

export const MAX_HOLES = 12;

export type TestResult = 'leak' | 'noleak';

export interface TestRecord {
  kind: 'test';
  id: number;
  /** 受测孔，1 起始，升序去重 */
  holes: number[];
  result: TestResult;
}

export interface ReplaceRecord {
  kind: 'replace';
  id: number;
  hole: number;
  /** 换下的垫版本 / 换上的垫版本（追加时确定，之后不变） */
  fromVersion: number;
  toVersion: number;
}

export type AnyRecord = TestRecord | ReplaceRecord;

export interface State {
  holeCount: number;
  /** 按时间顺序排列，只允许追加试漏/换垫、更正试漏 */
  records: AnyRecord[];
  nextId: number;
}

export interface PadRef {
  hole: number;
  version: number;
}

export const padKey = (p: PadRef): string => `${p.hole}#${p.version}`;

export type PadStatus = 'mustLeak' | 'clean' | 'unknown';

export const STATUS_LABEL: Record<PadStatus, string> = {
  mustLeak: '必漏',
  clean: '必不漏',
  unknown: '待查',
};

export interface ContradictionPad {
  pad: PadRef;
  /** 证明该片垫不漏的试漏记录 id（均为报不漏记录） */
  provenBy: number[];
}

export interface Contradiction {
  /** 一条与其余记录矛盾的报漏记录 */
  leakRecord: TestRecord;
  /** 该组每片（当时的）垫及其"不漏"证明 */
  pads: ContradictionPad[];
}

export interface Analysis {
  /** 当前每孔在用的垫版本，下标 = 孔号 - 1 */
  versions: number[];
  /** 试漏记录 id -> 该次试漏约束的垫（当时的版本） */
  testPads: Map<number, PadRef[]>;
  /** 已知不漏的垫 */
  clean: Set<string>;
  /** 已知必漏的垫 */
  mustLeak: Set<string>;
  /** 垫 -> 证明其不漏的试漏记录 id 列表 */
  cleanBasis: Map<string, number[]>;
  /** 垫 -> 推出其必漏的报漏记录 id */
  leakBasis: Map<string, number>;
  /** 当前在用垫状态，下标 = 孔号 - 1 */
  status: PadStatus[];
  /** 当前在用垫状态的依据记录 id，下标 = 孔号 - 1 */
  statusBasis: number[][];
  contradiction: Contradiction | null;
}

export function createState(holeCount: number): State {
  if (!Number.isInteger(holeCount) || holeCount < 1 || holeCount > MAX_HOLES) {
    throw new Error(`音孔数量须为 1–${MAX_HOLES} 的整数`);
  }
  return { holeCount, records: [], nextId: 1 };
}

/** 规范化受测孔：去重、升序、校验范围与非空 */
export function normalizeHoles(state: State, holes: number[]): number[] {
  const uniq = [...new Set(holes)].sort((a, b) => a - b);
  if (uniq.length === 0) throw new Error('请至少选择一个受测音孔');
  for (const h of uniq) {
    if (!Number.isInteger(h) || h < 1 || h > state.holeCount) {
      throw new Error(`音孔号须在 1–${state.holeCount} 之间`);
    }
  }
  return uniq;
}

export function analyze(state: State): Analysis {
  const versions: number[] = Array(state.holeCount).fill(1);
  const testPads = new Map<number, PadRef[]>();
  const clean = new Set<string>();
  const cleanBasis = new Map<string, number[]>();

  // 第一遍：沿时间线推算每条试漏约束的垫版本，并收集"报不漏"事实
  for (const rec of state.records) {
    if (rec.kind === 'replace') {
      versions[rec.hole - 1] += 1;
      continue;
    }
    const pads = rec.holes.map((hole) => ({ hole, version: versions[hole - 1] }));
    testPads.set(rec.id, pads);
    if (rec.result === 'noleak') {
      for (const p of pads) {
        const k = padKey(p);
        clean.add(k);
        const arr = cleanBasis.get(k) ?? [];
        arr.push(rec.id);
        cleanBasis.set(k, arr);
      }
    }
  }

  // 第二遍：报漏约束做单元传播（组内仅剩一片未知垫时该片必漏），并检测矛盾
  const mustLeak = new Set<string>();
  const leakBasis = new Map<string, number>();
  let contradiction: Contradiction | null = null;
  let changed = true;
  while (changed) {
    changed = false;
    for (const rec of state.records) {
      if (rec.kind !== 'test' || rec.result !== 'leak') continue;
      const pads = testPads.get(rec.id)!;
      const candidates = pads.filter((p) => !clean.has(padKey(p)));
      if (candidates.length === 0) {
        if (!contradiction) {
          contradiction = {
            leakRecord: rec,
            pads: pads.map((p) => ({ pad: p, provenBy: cleanBasis.get(padKey(p)) ?? [] })),
          };
        }
        continue;
      }
      if (candidates.length === 1) {
        const k = padKey(candidates[0]);
        if (!mustLeak.has(k)) {
          mustLeak.add(k);
          leakBasis.set(k, rec.id);
          changed = true;
        }
      }
    }
  }

  const status: PadStatus[] = [];
  const statusBasis: number[][] = [];
  for (let h = 1; h <= state.holeCount; h++) {
    const k = `${h}#${versions[h - 1]}`;
    if (mustLeak.has(k)) {
      status.push('mustLeak');
      statusBasis.push([leakBasis.get(k)!]);
    } else if (clean.has(k)) {
      status.push('clean');
      statusBasis.push(cleanBasis.get(k) ?? []);
    } else {
      status.push('unknown');
      statusBasis.push([]);
    }
  }

  return { versions, testPads, clean, mustLeak, cleanBasis, leakBasis, status, statusBasis, contradiction };
}

export type MutationResult =
  | { ok: true; state: State; analysis: Analysis }
  | { ok: false; conflict: Contradiction };

/** 试算一组新记录：无矛盾才接受，否则返回矛盾证据，调用方保留原状态 */
function commit(state: State, records: AnyRecord[], nextId: number): MutationResult {
  const newState: State = { ...state, records, nextId };
  const analysis = analyze(newState);
  if (analysis.contradiction) return { ok: false, conflict: analysis.contradiction };
  return { ok: true, state: newState, analysis };
}

/** 追加一条试漏记录 */
export function addTest(state: State, holes: number[], result: TestResult): MutationResult {
  const rec: TestRecord = { kind: 'test', id: state.nextId, holes: normalizeHoles(state, holes), result };
  return commit(state, [...state.records, rec], state.nextId + 1);
}

/** 追加一条换垫记录：该孔换上新垫，新垫状态未知 */
export function addReplacement(state: State, hole: number): MutationResult {
  if (!Number.isInteger(hole) || hole < 1 || hole > state.holeCount) {
    throw new Error(`音孔号须在 1–${state.holeCount} 之间`);
  }
  const fromVersion = analyze(state).versions[hole - 1];
  const rec: ReplaceRecord = { kind: 'replace', id: state.nextId, hole, fromVersion, toVersion: fromVersion + 1 };
  return commit(state, [...state.records, rec], state.nextId + 1);
}

/** 更正任一条试漏记录的受测孔与结果，记录位置不变 */
export function correctTest(state: State, id: number, holes: number[], result: TestResult): MutationResult {
  const idx = state.records.findIndex((r) => r.id === id);
  if (idx < 0 || state.records[idx].kind !== 'test') {
    throw new Error(`找不到试漏记录 #${id}`);
  }
  const rec: TestRecord = { kind: 'test', id, holes: normalizeHoles(state, holes), result };
  const records = state.records.slice();
  records[idx] = rec;
  return commit(state, records, state.nextId);
}
