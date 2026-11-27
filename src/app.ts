import {
  MAX_HOLES,
  STATUS_LABEL,
  addReplacement,
  addTest,
  analyze,
  applyIntent,
  createState,
  migrateState,
  newGeneration,
  type Analysis,
  type AnyRecord,
  type Contradiction,
  type Intent,
  type MutationResult,
  type PadRef,
  type State,
  type StaleResult,
  type TestRecord,
  type TestResult,
} from './logic';

const STORAGE_KEY = 'woodwind-leak-state-v1';

interface TestDraft {
  holes: number[];
  result: TestResult;
}

interface EditDraft {
  holes: number[];
  result: TestResult;
}

interface Ui {
  state: State;
  analysis: Analysis;
  editingId: number | null;
  /** 打开更正表单时的试漏快照（前置条件） */
  editBase: { holes: number[]; result: TestResult } | null;
  conflict: Contradiction | null;
  /** 被退回的操作描述（矛盾面板顶部展示） */
  rejectedDesc: string | null;
  stale: StaleResult | null;
  message: string | null;
  confirming: 'reset' | 'clear' | 'demo' | null;
  /** 发起确认时看到的修订号；确认前存档变化则需重新确认 */
  confirmRev: number | null;
  /** 登记下拉框当前选中的孔数（重渲染不丢失用户选择） */
  holeCountChoice: number;
  /** 试漏表单草稿（重渲染 / 被退回 / 他页同步后保留输入） */
  testDraft: TestDraft;
  /** 更正表单草稿 */
  editDraft: EditDraft | null;
}

const fmtHoles = (holes: number[]): string => holes.join('、');
const fmtPads = (pads: PadRef[]): string => pads.map((p) => `${p.hole}#${p.version}`).join('、');
const resultLabel = (r: TestResult): string => (r === 'leak' ? '报漏' : '报不漏');

function loadState(): State | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return migrateState(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function createApp(root: HTMLElement): { getState: () => State } {
  const loaded = loadState();
  const initial = loaded ?? createState(MAX_HOLES);
  const ui: Ui = {
    state: initial,
    analysis: analyze(initial),
    editingId: null,
    editBase: null,
    conflict: null,
    rejectedDesc: null,
    stale: null,
    message: null,
    confirming: null,
    confirmRev: null,
    holeCountChoice: initial.holeCount,
    testDraft: { holes: [], result: 'leak' },
    editDraft: null,
  };
  // 启动时把内存中的状态原样落库：
  // - 无存档时写入默认新乐器；
  // - 旧版本存档迁移补齐 rev/generation 后回写，保证内存与浏览器存档完全一致，
  //   首次提交不会被误判为"整份存档已替换"。
  persist(initial);

  /** 写入存档：统一入口，修订号由领域逻辑在 state.rev 上维护 */
  function persist(state: State): void {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  /** 读取最新存档；若已被清空则按当前孔数新建一份 */
  function latestState(): State {
    return loadState() ?? createState(ui.state.holeCount);
  }

  /**
   * 所有改动统一走这里：
   * 重新读取最新存档 → 校验前置条件并按受理顺序合并 → 成功落库，
   * 矛盾或前置条件失效则退回，已存记录、结论与表单输入均保留。
   */
  function dispatch(intent: Intent, rejectedDesc: string): void {
    ui.confirming = null;
    try {
      const latest = latestState();
      const r = applyIntent(latest, intent);
      if (r.ok) {
        ui.state = r.state;
        ui.analysis = r.analysis;
        ui.conflict = null;
        ui.rejectedDesc = null;
        ui.stale = null;
        ui.editingId = null;
        ui.editBase = null;
        ui.editDraft = null;
        persist(r.state);
      } else if ('stale' in r) {
        ui.state = latest;
        ui.analysis = analyze(latest);
        ui.stale = r;
        ui.conflict = null;
        ui.rejectedDesc = null;
      } else {
        // 合并后才出现的矛盾：退回本次操作，已存记录与结论保持不变
        const conflict = r.conflict;
        ui.state = latest;
        ui.analysis = analyze(latest);
        ui.conflict = conflict;
        ui.rejectedDesc = rejectedDesc;
        ui.stale = null;
      }
    } catch (e) {
      ui.message = (e as Error).message;
    }
    render();
  }

  /** 采用其他标签页写入的存档（storage 事件），保留本页表单输入 */
  function adoptRemote(state: State): void {
    const prevGen = ui.state.generation;
    ui.state = state;
    ui.analysis = analyze(state);
    ui.conflict = null;
    ui.rejectedDesc = null;
    ui.stale = null;
    // 确认提示保持弹出：confirmGuard 会在再次点击时发现 rev 已变并要求重新确认
    // 正在更正的记录若已被替换/移除，关闭更正表单；仅被修改则保留草稿，
    // 提交时由前置条件校验退回并说明
    if (ui.editingId !== null) {
      const rec = state.records.find((x) => x.id === ui.editingId);
      if (!rec || rec.kind !== 'test') {
        ui.editingId = null;
        ui.editBase = null;
        ui.editDraft = null;
      }
    }
    ui.message =
      prevGen === state.generation
        ? '检测到其他标签页的新操作，存档已同步：请以本页最新显示的记录和垫状态为准。'
        : '检测到其他标签页重新登记、清空或载入了演示数据，存档已整体替换，本页已同步。';
    render();
  }

  function storageHandler(e: StorageEvent): void {
    if (e.key !== STORAGE_KEY || !e.newValue) return;
    try {
      const s = migrateState(JSON.parse(e.newValue));
      if (s && s.rev !== ui.state.rev) adoptRemote(s);
    } catch {
      /* 忽略无法解析的存档 */
    }
  }
  window.addEventListener('storage', storageHandler);

  function loadDemo(): void {
    let s = createState(MAX_HOLES);
    const steps: Array<() => MutationResult> = [
      () => addTest(s, [1, 2, 3, 4], 'leak'),
      () => addTest(s, [1, 2], 'noleak'),
      () => addTest(s, [3], 'noleak'),
      () => addReplacement(s, 4),
      () => addTest(s, [4, 5], 'noleak'),
    ];
    for (const step of steps) {
      const r = step();
      if (!r.ok) {
        ui.message = '演示数据内部矛盾（不应发生）';
        render();
        return;
      }
      s = r.state;
    }
    // 整份替换：新代际 + 在当前存档修订号上递增，确保其他页面的 rev 监听能感知
    s = { ...s, rev: ui.state.rev + 1, generation: newGeneration() };
    ui.state = s;
    ui.analysis = analyze(s);
    ui.editingId = null;
    ui.editBase = null;
    ui.editDraft = null;
    ui.conflict = null;
    ui.rejectedDesc = null;
    ui.stale = null;
    ui.message = '已载入演示数据：含报漏、报不漏、换垫，可继续试漏或更正。';
    ui.confirming = null;
    ui.confirmRev = null;
    ui.holeCountChoice = s.holeCount;
    persist(s);
    render();
  }

  /** 整份替换存档（重新登记 / 清空），生成新代际使其他页面的旧操作失效 */
  function replaceAll(state: State, message: string): void {
    const next: State = { ...state, rev: ui.state.rev + 1, generation: newGeneration() };
    ui.state = next;
    ui.analysis = analyze(next);
    ui.editingId = null;
    ui.editBase = null;
    ui.editDraft = null;
    ui.conflict = null;
    ui.rejectedDesc = null;
    ui.stale = null;
    ui.message = message;
    ui.confirming = null;
    ui.confirmRev = null;
    ui.holeCountChoice = next.holeCount;
    persist(next);
    render();
  }

  // ---------- 渲染 ----------

  function holePicker(name: string, checked: Set<number>): string {
    const boxes: string[] = [];
    for (let h = 1; h <= ui.state.holeCount; h++) {
      const c = checked.has(h) ? ' checked' : '';
      boxes.push(`<label class="hole-opt"><input type="checkbox" name="${name}" value="${h}"${c}/> 孔 ${h}</label>`);
    }
    return boxes.join('');
  }

  function renderBoard(): string {
    const cards: string[] = [];
    for (let h = 1; h <= ui.state.holeCount; h++) {
      const st = ui.analysis.status[h - 1];
      const basis = ui.analysis.statusBasis[h - 1];
      const basisText = basis.length > 0 ? `依据：记录 ${basis.map((i) => `#${i}`).join('、')}` : '暂无试漏约束';
      cards.push(`
        <div class="hole-card st-${st}">
          <div class="hole-name">孔 ${h}</div>
          <div class="pad-ver">第 ${ui.analysis.versions[h - 1]} 片垫</div>
          <div class="badge badge-${st}">${STATUS_LABEL[st]}</div>
          <div class="basis">${basisText}</div>
          <button type="button" class="replace-btn" data-hole="${h}" data-version="${ui.analysis.versions[h - 1]}">换垫</button>
        </div>`);
    }
    return cards.join('');
  }

  function renderTestRecord(rec: TestRecord): string {
    const pads = ui.analysis.testPads.get(rec.id) ?? [];
    if (ui.editingId === rec.id) {
      const draft = ui.editDraft ?? { holes: rec.holes, result: rec.result };
      const checked = new Set(draft.holes);
      return `
        <li class="rec editing" data-id="${rec.id}">
          <form class="edit-form" data-id="${rec.id}">
            <div class="rec-head">#${rec.id} 更正试漏</div>
            <div class="hole-picker">${holePicker('edit-hole', checked)}</div>
            <div class="result-picker">
              <label><input type="radio" name="edit-result" value="leak"${draft.result === 'leak' ? ' checked' : ''}/> 报漏</label>
              <label><input type="radio" name="edit-result" value="noleak"${draft.result === 'noleak' ? ' checked' : ''}/> 报不漏</label>
            </div>
            <button type="submit">保存更正</button>
            <button type="button" class="cancel-edit">取消</button>
          </form>
        </li>`;
    }
    return `
      <li class="rec rec-test" data-id="${rec.id}">
        <span class="rec-head">#${rec.id} 试漏</span>
        ｜受测孔：${fmtHoles(rec.holes)}
        ｜结果：<strong>${resultLabel(rec.result)}</strong>
        ｜当时垫：${fmtPads(pads)}
        <button type="button" class="edit-btn" data-id="${rec.id}">更正</button>
      </li>`;
  }

  function renderRecord(rec: AnyRecord): string {
    if (rec.kind === 'replace') {
      return `
        <li class="rec rec-replace" data-id="${rec.id}">
          <span class="rec-head">#${rec.id} 换垫</span>
          ｜孔 ${rec.hole} ｜第 ${rec.fromVersion} 片 → 第 ${rec.toVersion} 片（新垫状态未知）
        </li>`;
    }
    return renderTestRecord(rec);
  }

  function renderConflict(c: Contradiction): string {
    const rec = c.leakRecord;
    const rows = c.pads
      .map(
        (p) =>
          `<li>孔 ${p.pad.hole} 第 ${p.pad.version} 片垫 ← ${p.provenBy
            .map((id) => `试漏 #${id}（报不漏）`)
            .join('、')}</li>`,
      )
      .join('');
    // 报漏记录当时约束的垫版本：从矛盾证据本身取
    const padList = c.pads.map((p) => `${p.pad.hole}#${p.pad.version}`).join('、');
    return `
      <section class="panel conflict" id="conflict-panel">
        <h2>⚠ 改动未生效：与历史记录矛盾</h2>
        ${ui.rejectedDesc ? `<p class="conflict-leak">后受理被退回的操作：${ui.rejectedDesc}</p>` : ''}
        <p>已保留改动前的记录和结论（已存记录不变），表单输入也已保留。矛盾证据：</p>
        <p class="conflict-leak">报漏记录：#${rec.id} 试漏 ｜ 受测孔：${fmtHoles(rec.holes)} ｜ 结果：报漏 ｜ 当时垫：${padList}</p>
        <p>该组每片垫均被证明不漏：</p>
        <ul>${rows}</ul>
        <button type="button" id="dismiss-conflict">知道了</button>
      </section>`;
  }

  function renderStale(s: StaleResult): string {
    return `
      <section class="panel conflict" id="stale-panel">
        <h2>⚠ 操作已退回</h2>
        <p>${s.message}</p>
        <p>已存记录和你的表单输入均保留，可按最新页面调整后重新提交。</p>
        <button type="button" id="dismiss-stale">知道了</button>
      </section>`;
  }

  function render(): void {
    const s = ui.state;
    const holeOptions = Array.from({ length: MAX_HOLES }, (_, i) => i + 1)
      .map((n) => `<option value="${n}"${n === ui.holeCountChoice ? ' selected' : ''}>${n}</option>`)
      .join('');

    const registerLabel =
      ui.confirming === 'reset' ? '确认重置：清空全部记录' : s.records.length > 0 ? '重新登记（将清空记录）' : '登记乐器';
    const clearLabel = ui.confirming === 'clear' ? '确认清空全部记录' : '清空记录';
    const demoLabel = ui.confirming === 'demo' ? '确认覆盖：载入演示数据' : '载入演示数据';

    root.innerHTML = `
      <header>
        <h1>木管检漏记录台</h1>
        <p class="sub">夹具封住未测音孔后分组试漏：报漏＝组内至少一片键垫漏气，报不漏＝全组不漏。跟踪换垫与更正，推断在用垫状态。多标签页按受理顺序合并。</p>
      </header>

      <section class="panel">
        <h2>乐器登记</h2>
        <div class="row">
          <label>音孔数量（最多 ${MAX_HOLES} 个）
            <select id="hole-count">${holeOptions}</select>
          </label>
          <button type="button" id="register-btn">${registerLabel}</button>
          <button type="button" id="demo-btn">${demoLabel}</button>
          <button type="button" id="clear-btn">${clearLabel}</button>
        </div>
      </section>

      ${ui.message ? `<div class="message" id="message">${ui.message}</div>` : ''}
      ${ui.stale ? renderStale(ui.stale) : ''}
      ${ui.conflict ? renderConflict(ui.conflict) : ''}

      <section class="panel">
        <h2>在用垫状态</h2>
        <p class="legend">
          <span class="badge badge-mustLeak">必漏</span>
          <span class="badge badge-clean">必不漏</span>
          <span class="badge badge-unknown">待查</span>
        </p>
        <div class="board">${renderBoard()}</div>
      </section>

      <section class="panel">
        <h2>登记试漏</h2>
        <form id="test-form">
          <div class="hole-picker">${holePicker('hole', new Set(ui.testDraft.holes))}</div>
          <div class="result-picker">
            <label><input type="radio" name="result" value="leak"${ui.testDraft.result === 'leak' ? ' checked' : ''}/> 报漏（组内至少一片垫漏气）</label>
            <label><input type="radio" name="result" value="noleak"${ui.testDraft.result === 'noleak' ? ' checked' : ''}/> 报不漏（全组不漏）</label>
          </div>
          <button type="submit">追加试漏记录</button>
        </form>
      </section>

      <section class="panel">
        <h2>记录（按受理顺序，共 ${s.records.length} 条）</h2>
        ${s.records.length === 0 ? '<p class="empty">暂无记录。</p>' : `<ol class="records">${s.records.map(renderRecord).join('')}</ol>`}
      </section>

      <footer>每次提交都以浏览器存档中的最新记录为准按受理顺序合并；每条试漏只约束当时装着的垫，未换的垫状态不变，新换的垫状态未知。</footer>
    `;

    bind();
  }

  // ---------- 事件 ----------

  function selectedHoles(form: HTMLFormElement, name: string): number[] {
    return Array.from(form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]:checked`)).map((i) =>
      Number(i.value),
    );
  }

  function syncTestDraft(form: HTMLFormElement): void {
    ui.testDraft = {
      holes: selectedHoles(form, 'hole'),
      result: (form.querySelector<HTMLInputElement>('input[name="result"]:checked')?.value ?? 'leak') as TestResult,
    };
  }

  /** 二次确认守卫：确认提示出现后存档已变则要求重新确认 */
  function confirmGuard(kind: 'reset' | 'clear' | 'demo', prompt: string): boolean {
    const latest = latestState();
    if (latest.rev !== ui.state.rev) {
      adoptRemote(latest);
      return false;
    }
    if (ui.state.records.length > 0 && ui.confirming !== kind) {
      ui.confirming = kind;
      ui.confirmRev = ui.state.rev;
      ui.message = prompt;
      render();
      return false;
    }
    if (ui.confirming === kind && ui.confirmRev !== ui.state.rev) {
      ui.confirming = null;
      ui.confirmRev = null;
      ui.message = '此期间存档已被其他页面修改，原确认已作废，请重新确认（再次点击按钮）。';
      render();
      return false;
    }
    return true;
  }

  function bind(): void {
    root.querySelector<HTMLSelectElement>('#hole-count')!.addEventListener('change', (e) => {
      ui.holeCountChoice = Number((e.currentTarget as HTMLSelectElement).value);
    });

    root.querySelector<HTMLButtonElement>('#register-btn')!.addEventListener('click', () => {
      const count = ui.holeCountChoice;
      if (!confirmGuard('reset', '重新登记将清空全部试漏与换垫记录，再次点击确认。')) return;
      replaceAll(createState(count), `已登记 ${count} 孔乐器。`);
    });

    root.querySelector<HTMLButtonElement>('#clear-btn')!.addEventListener('click', () => {
      if (!confirmGuard('clear', '将清空全部试漏与换垫记录，再次点击确认。')) return;
      replaceAll(createState(ui.state.holeCount), '记录已清空。');
    });

    root.querySelector<HTMLButtonElement>('#demo-btn')!.addEventListener('click', () => {
      if (!confirmGuard('demo', '载入演示数据将覆盖当前记录，再次点击确认。')) return;
      loadDemo();
    });

    root.querySelectorAll<HTMLButtonElement>('.replace-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const hole = Number(btn.dataset.hole);
        const expectedVersion = Number(btn.dataset.version);
        dispatch(
          { kind: 'replace', hole, expectedVersion, baseGeneration: ui.state.generation },
          `换垫：孔 ${hole}（针对第 ${expectedVersion} 片垫）`,
        );
      });
    });

    root.querySelector<HTMLFormElement>('#test-form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      const form = e.currentTarget as HTMLFormElement;
      syncTestDraft(form);
      const holes = ui.testDraft.holes;
      const result = ui.testDraft.result;
      // 前置条件：操作页显示的各受测孔当前垫版本
      const expectedVersions = holes.map((h) => ui.analysis.versions[h - 1]);
      dispatch(
        { kind: 'test', holes, result, expectedVersions, baseGeneration: ui.state.generation },
        `试漏：孔 ${fmtHoles(holes)} → ${resultLabel(result)}`,
      );
    });

    root.querySelectorAll<HTMLButtonElement>('.edit-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.id);
        const rec = ui.state.records.find((r) => r.id === id);
        if (!rec || rec.kind !== 'test') return;
        ui.editingId = id;
        // 更正前置条件：打开表单时的试漏内容
        ui.editBase = { holes: rec.holes.slice(), result: rec.result };
        ui.editDraft = { holes: rec.holes.slice(), result: rec.result };
        ui.conflict = null;
        ui.rejectedDesc = null;
        ui.stale = null;
        ui.message = null;
        ui.confirming = null;
        render();
      });
    });

    root.querySelectorAll<HTMLFormElement>('.edit-form').forEach((form) => {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const id = Number(form.dataset.id);
        const holes = selectedHoles(form, 'edit-hole');
        const result = (form.querySelector<HTMLInputElement>('input[name="edit-result"]:checked')?.value ??
          'leak') as TestResult;
        ui.editDraft = { holes, result };
        if (!ui.editBase) return;
        dispatch(
          {
            kind: 'correct',
            id,
            baseHoles: ui.editBase.holes,
            baseResult: ui.editBase.result,
            holes,
            result,
            baseGeneration: ui.state.generation,
          },
          `更正试漏 #${id}：受测孔改为 {${fmtHoles(holes)}}、结果改为${resultLabel(result)}`,
        );
      });
    });

    root.querySelector<HTMLButtonElement>('.cancel-edit')?.addEventListener('click', () => {
      ui.editingId = null;
      ui.editBase = null;
      ui.editDraft = null;
      render();
    });

    root.querySelector<HTMLButtonElement>('#dismiss-conflict')?.addEventListener('click', () => {
      ui.conflict = null;
      ui.rejectedDesc = null;
      render();
    });

    root.querySelector<HTMLButtonElement>('#dismiss-stale')?.addEventListener('click', () => {
      ui.stale = null;
      render();
    });
  }

  render();
  return { getState: () => ui.state };
}
