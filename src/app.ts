import {
  MAX_HOLES,
  STATUS_LABEL,
  addReplacement,
  addTest,
  analyze,
  correctTest,
  createState,
  type Analysis,
  type AnyRecord,
  type Contradiction,
  type MutationResult,
  type PadRef,
  type State,
  type TestRecord,
  type TestResult,
} from './logic';

const STORAGE_KEY = 'woodwind-leak-state-v1';

interface Ui {
  state: State;
  analysis: Analysis;
  editingId: number | null;
  conflict: Contradiction | null;
  message: string | null;
  confirming: 'reset' | 'clear' | 'demo' | null;
  /** 登记下拉框当前选中的孔数（重渲染不丢失用户选择） */
  holeCountChoice: number;
}

const fmtHoles = (holes: number[]): string => holes.join('、');
const fmtPads = (pads: PadRef[]): string => pads.map((p) => `${p.hole}#${p.version}`).join('、');
const resultLabel = (r: TestResult): string => (r === 'leak' ? '报漏' : '报不漏');

function load(): State | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as State;
    if (!Number.isInteger(s.holeCount) || s.holeCount < 1 || s.holeCount > MAX_HOLES) return null;
    if (!Array.isArray(s.records) || !Number.isInteger(s.nextId)) return null;
    return s;
  } catch {
    return null;
  }
}

export function createApp(root: HTMLElement): { getState: () => State } {
  const initial = load() ?? createState(MAX_HOLES);
  const ui: Ui = {
    state: initial,
    analysis: analyze(initial),
    editingId: null,
    conflict: null,
    message: null,
    confirming: null,
    holeCountChoice: initial.holeCount,
  };

  function persist(): void {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ui.state));
  }

  /** 所有改动统一走这里：成功则落库重渲染，矛盾则保留原状并展示证据 */
  function dispatch(fn: () => MutationResult): void {
    ui.confirming = null;
    try {
      const r = fn();
      if (r.ok) {
        ui.state = r.state;
        ui.analysis = r.analysis;
        ui.conflict = null;
        ui.message = null;
        ui.editingId = null;
        persist();
      } else {
        ui.conflict = r.conflict;
        ui.message = null;
        ui.editingId = null;
      }
    } catch (e) {
      ui.message = (e as Error).message;
    }
    render();
  }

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
    ui.state = s;
    ui.analysis = analyze(s);
    ui.editingId = null;
    ui.conflict = null;
    ui.message = '已载入演示数据：含报漏、报不漏、换垫，可继续试漏或更正。';
    ui.confirming = null;
    ui.holeCountChoice = s.holeCount;
    persist();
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
          <button type="button" class="replace-btn" data-hole="${h}">换垫</button>
        </div>`);
    }
    return cards.join('');
  }

  function renderTestRecord(rec: TestRecord): string {
    const pads = ui.analysis.testPads.get(rec.id) ?? [];
    if (ui.editingId === rec.id) {
      const checked = new Set(rec.holes);
      return `
        <li class="rec editing" data-id="${rec.id}">
          <form class="edit-form" data-id="${rec.id}">
            <div class="rec-head">#${rec.id} 更正试漏</div>
            <div class="hole-picker">${holePicker('edit-hole', checked)}</div>
            <div class="result-picker">
              <label><input type="radio" name="edit-result" value="leak"${rec.result === 'leak' ? ' checked' : ''}/> 报漏</label>
              <label><input type="radio" name="edit-result" value="noleak"${rec.result === 'noleak' ? ' checked' : ''}/> 报不漏</label>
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
        <p>已保留改动前的记录和结论。矛盾证据：</p>
        <p class="conflict-leak">报漏记录：#${rec.id} 试漏 ｜ 受测孔：${fmtHoles(rec.holes)} ｜ 结果：报漏 ｜ 当时垫：${padList}</p>
        <p>该组每片垫均被证明不漏：</p>
        <ul>${rows}</ul>
        <button type="button" id="dismiss-conflict">知道了</button>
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
        <p class="sub">夹具封住未测音孔后分组试漏：报漏＝组内至少一片键垫漏气，报不漏＝全组不漏。跟踪换垫与更正，推断在用垫状态。</p>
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
          <div class="hole-picker">${holePicker('hole', new Set())}</div>
          <div class="result-picker">
            <label><input type="radio" name="result" value="leak" checked/> 报漏（组内至少一片垫漏气）</label>
            <label><input type="radio" name="result" value="noleak"/> 报不漏（全组不漏）</label>
          </div>
          <button type="submit">追加试漏记录</button>
        </form>
      </section>

      <section class="panel">
        <h2>记录（按时间顺序，共 ${s.records.length} 条）</h2>
        ${s.records.length === 0 ? '<p class="empty">暂无记录。</p>' : `<ol class="records">${s.records.map(renderRecord).join('')}</ol>`}
      </section>

      <footer>每条试漏只约束当时装着的垫；未换的垫状态不变，新换的垫状态未知。</footer>
    `;

    bind();
  }

  // ---------- 事件 ----------

  function selectedHoles(form: HTMLFormElement, name: string): number[] {
    return Array.from(form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]:checked`)).map((i) =>
      Number(i.value),
    );
  }

  function bind(): void {
    root.querySelector<HTMLSelectElement>('#hole-count')!.addEventListener('change', (e) => {
      ui.holeCountChoice = Number((e.currentTarget as HTMLSelectElement).value);
    });

    root.querySelector<HTMLButtonElement>('#register-btn')!.addEventListener('click', () => {
      const count = ui.holeCountChoice;
      if (ui.state.records.length > 0 && ui.confirming !== 'reset') {
        ui.confirming = 'reset';
        ui.message = '重新登记将清空全部试漏与换垫记录，再次点击确认。';
        render();
        return;
      }
      ui.state = createState(count);
      ui.analysis = analyze(ui.state);
      ui.editingId = null;
      ui.conflict = null;
      ui.message = `已登记 ${count} 孔乐器。`;
      ui.confirming = null;
      ui.holeCountChoice = count;
      persist();
      render();
    });

    root.querySelector<HTMLButtonElement>('#clear-btn')!.addEventListener('click', () => {
      if (ui.state.records.length > 0 && ui.confirming !== 'clear') {
        ui.confirming = 'clear';
        ui.message = '将清空全部试漏与换垫记录，再次点击确认。';
        render();
        return;
      }
      ui.state = createState(ui.state.holeCount);
      ui.analysis = analyze(ui.state);
      ui.editingId = null;
      ui.conflict = null;
      ui.message = '记录已清空。';
      ui.confirming = null;
      ui.holeCountChoice = ui.state.holeCount;
      persist();
      render();
    });

    root.querySelector<HTMLButtonElement>('#demo-btn')!.addEventListener('click', () => {
      if (ui.state.records.length > 0 && ui.confirming !== 'demo') {
        ui.confirming = 'demo';
        ui.message = '载入演示数据将覆盖当前记录，再次点击确认。';
        render();
        return;
      }
      loadDemo();
    });

    root.querySelectorAll<HTMLButtonElement>('.replace-btn').forEach((btn) => {
      btn.addEventListener('click', () => dispatch(() => addReplacement(ui.state, Number(btn.dataset.hole))));
    });

    root.querySelector<HTMLFormElement>('#test-form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      const form = e.currentTarget as HTMLFormElement;
      const holes = selectedHoles(form, 'hole');
      const result = (form.querySelector<HTMLInputElement>('input[name="result"]:checked')?.value ??
        'leak') as TestResult;
      dispatch(() => addTest(ui.state, holes, result));
    });

    root.querySelectorAll<HTMLButtonElement>('.edit-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.editingId = Number(btn.dataset.id);
        ui.conflict = null;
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
        dispatch(() => correctTest(ui.state, id, holes, result));
      });
    });

    root.querySelectorAll<HTMLButtonElement>('.cancel-edit').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.editingId = null;
        render();
      });
    });

    root.querySelector<HTMLButtonElement>('#dismiss-conflict')?.addEventListener('click', () => {
      ui.conflict = null;
      render();
    });
  }

  render();
  return { getState: () => ui.state };
}
