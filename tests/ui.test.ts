import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';

function setup() {
  document.body.innerHTML = '<div id="app"></div>';
  const root = document.getElementById('app')!;
  createApp(root);
  return root;
}

function registerInstrument(root: HTMLElement, holes: number) {
  const select = root.querySelector<HTMLSelectElement>('#hole-count')!;
  select.value = String(holes);
  select.dispatchEvent(new Event('change'));
  root.querySelector<HTMLButtonElement>('#register-btn')!.click();
}

function setRadio(form: HTMLFormElement, name: string, value: string) {
  form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`).forEach((r) => {
    r.checked = r.value === value;
  });
}

function setHoles(form: HTMLFormElement, name: string, holes: number[]) {
  form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`).forEach((c) => {
    c.checked = holes.includes(Number(c.value));
  });
}

function submitTest(root: HTMLElement, holes: number[], result: 'leak' | 'noleak') {
  const form = root.querySelector<HTMLFormElement>('#test-form')!;
  setHoles(form, 'hole', holes);
  setRadio(form, 'result', result);
  form.dispatchEvent(new Event('submit', { cancelable: true }));
}

function clickReplace(root: HTMLElement, hole: number) {
  root.querySelector<HTMLButtonElement>(`.replace-btn[data-hole="${hole}"]`)!.click();
}

function clickEdit(root: HTMLElement, id: number) {
  root.querySelector<HTMLButtonElement>(`.edit-btn[data-id="${id}"]`)!.click();
}

function submitEdit(root: HTMLElement, holes: number[], result: 'leak' | 'noleak') {
  const form = root.querySelector<HTMLFormElement>('.edit-form')!;
  setHoles(form, 'edit-hole', holes);
  setRadio(form, 'edit-result', result);
  form.dispatchEvent(new Event('submit', { cancelable: true }));
}

function badgeOf(root: HTMLElement, hole: number): string {
  const card = root.querySelectorAll<HTMLElement>('.hole-card')[hole - 1];
  return card.querySelector('.badge')!.textContent!.trim();
}

function padVersionOf(root: HTMLElement, hole: number): string {
  const card = root.querySelectorAll<HTMLElement>('.hole-card')[hole - 1];
  return card.querySelector('.pad-ver')!.textContent!.trim();
}

function recordTexts(root: HTMLElement): string[] {
  return Array.from(root.querySelectorAll<HTMLElement>('.records .rec')).map((li) => li.textContent!.trim());
}

/** 模拟浏览器：另一标签页写入后派发 storage 事件（本标签页不会收到自己的写入） */
function notifyStorageChange() {
  window.dispatchEvent(
    new StorageEvent('storage', {
      key: 'woodwind-leak-state-v1',
      newValue: localStorage.getItem('woodwind-leak-state-v1'),
    }),
  );
}

function setupTwoTabs(): [HTMLElement, HTMLElement] {
  document.body.innerHTML = '<div id="app1"></div><div id="app2"></div>';
  const root1 = document.getElementById('app1')!;
  const root2 = document.getElementById('app2')!;
  createApp(root1);
  createApp(root2);
  return [root1, root2];
}

beforeEach(() => {
  localStorage.clear();
});

describe('换垫操作（界面实测）', () => {
  it('换垫后在用垫变为新垫且待查，未换的垫状态不变', () => {
    const root = setup();
    registerInstrument(root, 8);
    submitTest(root, [1, 2], 'leak'); // #1
    expect(badgeOf(root, 1)).toBe('待查');
    expect(badgeOf(root, 2)).toBe('待查');
    submitTest(root, [1], 'noleak'); // #2 → 孔2 必漏
    expect(badgeOf(root, 1)).toBe('必不漏');
    expect(badgeOf(root, 2)).toBe('必漏');

    clickReplace(root, 2); // #3 换垫
    expect(padVersionOf(root, 2)).toBe('第 2 片垫');
    expect(badgeOf(root, 2)).toBe('待查'); // 新垫状态未知
    expect(badgeOf(root, 1)).toBe('必不漏'); // 未换的垫状态不变
    expect(recordTexts(root)).toHaveLength(3);
    expect(recordTexts(root)[2]).toContain('#3 换垫');
    expect(recordTexts(root)[2]).toContain('第 1 片 → 第 2 片');

    submitTest(root, [2], 'noleak'); // #4 约束新垫
    expect(badgeOf(root, 2)).toBe('必不漏');
  });
});

describe('更正试漏操作（界面实测）', () => {
  it('更正受测孔后重新推断在用垫状态', () => {
    const root = setup();
    registerInstrument(root, 8);
    submitTest(root, [1, 2, 3], 'leak'); // #1
    submitTest(root, [1], 'noleak'); // #2
    submitTest(root, [2], 'noleak'); // #3 → 孔3 必漏
    expect(badgeOf(root, 3)).toBe('必漏');

    clickEdit(root, 3);
    expect(root.querySelector('.edit-form')).not.toBeNull();
    submitEdit(root, [3], 'noleak'); // #3 受测孔 {2}→{3}

    expect(badgeOf(root, 3)).toBe('必不漏');
    expect(badgeOf(root, 2)).toBe('必漏');
    expect(recordTexts(root)).toHaveLength(3);
    expect(recordTexts(root)[2]).toContain('受测孔：3');
  });

  it('更正导致矛盾时拒绝改动，列出报漏记录与不漏证明，保留原记录和结论', () => {
    const root = setup();
    registerInstrument(root, 8);
    submitTest(root, [1, 2], 'leak'); // #1
    submitTest(root, [1], 'noleak'); // #2 → 孔2 必漏
    submitTest(root, [3, 4], 'noleak'); // #3
    expect(badgeOf(root, 2)).toBe('必漏');

    // 把 #3 的受测孔更正为 {2} → 孔2 也被证明不漏，与 #1 报漏矛盾
    clickEdit(root, 3);
    submitEdit(root, [2], 'noleak');

    const conflict = root.querySelector<HTMLElement>('#conflict-panel');
    expect(conflict).not.toBeNull();
    expect(conflict!.textContent).toContain('改动未生效');
    expect(conflict!.textContent).toContain('已保留改动前的记录和结论');
    expect(conflict!.textContent).toContain('报漏记录：#1 试漏');
    expect(conflict!.textContent).toContain('孔 1 第 1 片垫 ← 试漏 #2（报不漏）');
    expect(conflict!.textContent).toContain('孔 2 第 1 片垫 ← 试漏 #3（报不漏）');

    // 原记录与结论保持不变（更正表单按新流程保留输入；编辑中的 #3 渲染为表单）
    const savedRecs = Array.from(
      root.querySelectorAll<HTMLElement>('.records .rec-test:not(.editing)'),
    ).map((li) => li.textContent!.trim());
    expect(savedRecs).toHaveLength(2); // #1、#2 仍为普通记录
    expect(root.querySelectorAll('.records .rec').length).toBe(3); // 2 条普通记录 + #3 的编辑表单
    expect(badgeOf(root, 2)).toBe('必漏');
    expect(badgeOf(root, 1)).toBe('必不漏');

    // 表单输入保留：更正表单仍打开且保留用户选择
    const editForm = root.querySelector<HTMLFormElement>('.edit-form')!;
    const checkedHoles = Array.from(
      editForm.querySelectorAll<HTMLInputElement>('input[name="edit-hole"]:checked'),
    ).map((i) => Number(i.value));
    expect(checkedHoles).toEqual([2]);
    expect(editForm.querySelector<HTMLInputElement>('input[name="edit-result"][value="noleak"]')!.checked).toBe(
      true,
    );

    // 关闭提示后仍可继续操作；取消编辑后 #3 的原始内容未被改动
    root.querySelector<HTMLButtonElement>('#dismiss-conflict')!.click();
    expect(root.querySelector('#conflict-panel')).toBeNull();
    root.querySelector<HTMLButtonElement>('.cancel-edit')!.click();
    const rec3 = Array.from(root.querySelectorAll<HTMLElement>('.rec-test')).find((li) =>
      li.textContent!.includes('#3 试漏'),
    )!;
    expect(rec3.textContent).toContain('受测孔：3、4');
    expect(rec3.textContent).toContain('报不漏');
  });

  it('追加与历史矛盾的报漏同样被拒绝', () => {
    const root = setup();
    registerInstrument(root, 8);
    submitTest(root, [4], 'noleak'); // #1
    submitTest(root, [4], 'leak'); // 与 #1 矛盾，应被拒绝
    expect(root.querySelector('#conflict-panel')).not.toBeNull();
    expect(recordTexts(root)).toHaveLength(1);
    expect(badgeOf(root, 4)).toBe('必不漏');
  });
});

describe('乐器登记（界面）', () => {
  it('载入演示数据：含换垫记录，在用垫状态符合推断', () => {
    const root = setup();
    root.querySelector<HTMLButtonElement>('#demo-btn')!.click();
    expect(recordTexts(root)).toHaveLength(5);
    expect(recordTexts(root)[3]).toContain('#4 换垫');
    expect(padVersionOf(root, 4)).toBe('第 2 片垫');
    expect(badgeOf(root, 1)).toBe('必不漏');
    expect(badgeOf(root, 4)).toBe('必不漏'); // 新垫被 #5 证明不漏
    expect(badgeOf(root, 6)).toBe('待查');
  });

  it('音孔数量可选 1–12，重新登记需二次确认并清空记录', () => {
    const root = setup();
    registerInstrument(root, 12);
    expect(root.querySelectorAll('.hole-card').length).toBe(12);
    submitTest(root, [1], 'noleak');
    expect(recordTexts(root)).toHaveLength(1);

    registerInstrument(root, 6); // 第一次点击：仅提示确认
    expect(recordTexts(root)).toHaveLength(1);
    root.querySelector<HTMLButtonElement>('#register-btn')!.click(); // 第二次：确认重置
    expect(root.querySelectorAll('.hole-card').length).toBe(6);
    expect(recordTexts(root)).toHaveLength(0);
  });
});

describe('双标签页并存与同步（界面实测）', () => {
  it('两页先后提交的不矛盾记录都存下，刷新视角下两页显示同一份记录和结论', () => {
    const [root1, root2] = setupTwoTabs();
    registerInstrument(root1, 8);
    notifyStorageChange(); // 页2 同步登记
    expect(root2.querySelectorAll('.hole-card').length).toBe(8);

    // 页1：孔1 报不漏
    submitTest(root1, [1], 'noleak');
    notifyStorageChange();
    expect(recordTexts(root2)).toHaveLength(1);
    expect(badgeOf(root2, 1)).toBe('必不漏');

    // 页2：孔2、3 报漏（与页1 的记录可共存）
    submitTest(root2, [2, 3], 'leak');
    notifyStorageChange();

    for (const root of [root1, root2]) {
      expect(recordTexts(root)).toHaveLength(2);
      expect(recordTexts(root)[0]).toContain('#1 试漏');
      expect(recordTexts(root)[1]).toContain('#2 试漏');
      expect(badgeOf(root, 1)).toBe('必不漏');
      expect(badgeOf(root, 2)).toBe('待查');
      expect(badgeOf(root, 3)).toBe('待查');
    }
  });

  it('孔1 报不漏先存下，另一页提交孔1 报漏被退回：第一条不丢，表单输入保留', () => {
    const [root1, root2] = setupTwoTabs();
    registerInstrument(root1, 8);
    notifyStorageChange();

    submitTest(root1, [1], 'noleak'); // 页1 的报不漏先受理
    notifyStorageChange();

    // 页2 勾选孔1 + 报漏后提交（复现任务中的双页场景）
    submitTest(root2, [1], 'leak');

    const conflict = root2.querySelector<HTMLElement>('#conflict-panel');
    expect(conflict).not.toBeNull();
    expect(conflict!.textContent).toContain('报漏记录：#2 试漏');
    expect(conflict!.textContent).toContain('孔 1 第 1 片垫 ← 试漏 #1（报不漏）');

    // 已存的第一条记录仍在，两页视角一致
    expect(recordTexts(root2)).toHaveLength(1);
    expect(recordTexts(root2)[0]).toContain('报不漏');
    notifyStorageChange();
    expect(recordTexts(root1)).toHaveLength(1);
    expect(badgeOf(root1, 1)).toBe('必不漏');

    // 表单输入保留：复选框仍勾选孔1、单选项仍为报漏
    const form = root2.querySelector<HTMLFormElement>('#test-form')!;
    const checkedHoles = Array.from(form.querySelectorAll<HTMLInputElement>('input[name="hole"]:checked')).map((i) =>
      Number(i.value),
    );
    expect(checkedHoles).toEqual([1]);
    expect(form.querySelector<HTMLInputElement>('input[name="result"][value="leak"]')!.checked).toBe(true);
  });

  it('所指垫已被另一页更换时，旧换垫操作退回并说明原因', () => {
    const [root1, root2] = setupTwoTabs();
    registerInstrument(root1, 8);
    notifyStorageChange();
    submitTest(root1, [2], 'leak');
    notifyStorageChange();

    // 页2 操作页此刻显示孔2 为第 1 片垫，先抓住这个针对旧垫的按钮
    const staleBtn = root2.querySelector<HTMLButtonElement>('.replace-btn[data-hole="2"]')!;
    expect(staleBtn.dataset.version).toBe('1');

    clickReplace(root1, 2); // 页1 先换垫：孔2 → 第 2 片
    notifyStorageChange();
    expect(padVersionOf(root2, 2)).toBe('第 2 片垫');

    staleBtn.click(); // 页2 仍针对第 1 片垫提交（陈旧前置条件）
    const stale = root2.querySelector<HTMLElement>('#stale-panel');
    expect(stale).not.toBeNull();
    expect(stale!.textContent).toContain('孔 2 的垫已被其他页面更换');
    // 存档中只有一次换垫
    expect(recordTexts(root2).filter((t) => t.includes('换垫'))).toHaveLength(1);
  });

  it('打开更正表单后该试漏被另一页修改，提交更正被退回且草稿保留', () => {
    const [root1, root2] = setupTwoTabs();
    registerInstrument(root1, 8);
    notifyStorageChange();
    submitTest(root1, [1, 2, 3], 'leak'); // #1
    submitTest(root1, [1], 'noleak'); // #2
    notifyStorageChange();

    clickEdit(root2, 1); // 页2 打开 #1 的更正表单（快照：孔1、2、3 报漏）
    // 页1 先更正 #1
    clickEdit(root1, 1);
    submitEdit(root1, [1, 2], 'leak');
    notifyStorageChange();

    // 页2 仍按旧快照提交自己的更正
    submitEdit(root2, [2], 'noleak');
    const stale = root2.querySelector<HTMLElement>('#stale-panel');
    expect(stale).not.toBeNull();
    expect(stale!.textContent).toContain('试漏记录 #1 在你打开更正表单期间已被其他页面修改');
    // 表单与草稿保留
    expect(root2.querySelector('.edit-form')).not.toBeNull();
    const form = root2.querySelector<HTMLFormElement>('.edit-form')!;
    const checkedHoles = Array.from(form.querySelectorAll<HTMLInputElement>('input[name="edit-hole"]:checked')).map(
      (i) => Number(i.value),
    );
    expect(checkedHoles).toEqual([2]);
    // 页1 的更正保持生效
    expect(recordTexts(root1)[0]).toContain('受测孔：1、2');
  });

  it('确认提示出现后存档被另一页改动，须重新确认才会清空/覆盖', () => {
    const [root1, root2] = setupTwoTabs();
    registerInstrument(root1, 8);
    notifyStorageChange();
    submitTest(root1, [1], 'noleak');
    notifyStorageChange();

    // 页2 点清空：第一次仅出现确认
    root2.querySelector<HTMLButtonElement>('#clear-btn')!.click();
    expect(recordTexts(root2)).toHaveLength(1);

    // 页1 此时又写入一条
    submitTest(root1, [2], 'leak');
    notifyStorageChange();
    expect(recordTexts(root2)).toHaveLength(2);

    // 页2 再点确认：存档已变，确认作废、记录保留
    root2.querySelector<HTMLButtonElement>('#clear-btn')!.click();
    expect(recordTexts(root2)).toHaveLength(2);
    expect(root2.querySelector<HTMLElement>('#message')!.textContent).toContain('重新确认');

    // 第三次走完新的两步确认才真正清空
    root2.querySelector<HTMLButtonElement>('#clear-btn')!.click();
    root2.querySelector<HTMLButtonElement>('#clear-btn')!.click();
    expect(recordTexts(root2)).toHaveLength(0);
  });

  it('旧版本存档（无 rev/generation）打开后可继续操作并与他页合并', () => {
    localStorage.setItem(
      'woodwind-leak-state-v1',
      JSON.stringify({ holeCount: 5, records: [], nextId: 1 }),
    );
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById('app')!;
    createApp(root);
    submitTest(root, [1], 'noleak');
    expect(badgeOf(root, 1)).toBe('必不漏');
    const saved = JSON.parse(localStorage.getItem('woodwind-leak-state-v1')!);
    expect(saved.rev).toBe(1);
    expect(typeof saved.generation).toBe('string');
  });

  it('事故复现：孔1报不漏先存下，另一页孔1报漏后提交不覆盖第一条；刷新后两页同一份', () => {
    const [root1, root2] = setupTwoTabs();
    registerInstrument(root1, 6);
    notifyStorageChange();

    // 页1：孔1 报不漏，先受理落库
    submitTest(root1, [1], 'noleak');
    expect(recordTexts(root1)).toHaveLength(1);
    notifyStorageChange();

    // 页2（尚未刷新视图前）直接提交孔1 报漏
    submitTest(root2, [1], 'leak');
    // 网页不产生静默覆盖：明确报矛盾，第一条记录仍在
    expect(root2.querySelector('#conflict-panel')).not.toBeNull();
    expect(recordTexts(root2)).toHaveLength(1);
    expect(recordTexts(root2)[0]).toContain('#1 试漏');
    expect(recordTexts(root2)[0]).toContain('报不漏');
    expect(badgeOf(root2, 1)).toBe('必不漏');

    // 模拟刷新：丢弃两个页面实例，用同一份 localStorage 重建
    const persisted = localStorage.getItem('woodwind-leak-state-v1')!;
    document.body.innerHTML = '<div id="r1"></div><div id="r2"></div>';
    const fresh1 = document.getElementById('r1')!;
    const fresh2 = document.getElementById('r2')!;
    createApp(fresh1);
    createApp(fresh2);
    for (const root of [fresh1, fresh2]) {
      expect(recordTexts(root)).toHaveLength(1);
      expect(recordTexts(root)[0]).toContain('报不漏');
      expect(badgeOf(root, 1)).toBe('必不漏');
      expect(padVersionOf(root, 1)).toBe('第 1 片垫');
    }
    // 存档内容两页完全一致
    expect(localStorage.getItem('woodwind-leak-state-v1')).toBe(persisted);
  });

  it('跨页试漏与换垫合并后按合并记录重算垫状态', () => {
    const [root1, root2] = setupTwoTabs();
    registerInstrument(root1, 6);
    notifyStorageChange();

    submitTest(root1, [1, 2], 'leak'); // #1
    notifyStorageChange();
    submitTest(root2, [1], 'noleak'); // #2 → 孔2 必漏
    notifyStorageChange();
    expect(badgeOf(root1, 2)).toBe('必漏');

    clickReplace(root1, 2); // #3 换垫：孔2 新垫待查
    notifyStorageChange();
    expect(padVersionOf(root2, 2)).toBe('第 2 片垫');
    expect(badgeOf(root2, 2)).toBe('待查');

    submitTest(root2, [2], 'noleak'); // #4 新垫必不漏
    notifyStorageChange();
    for (const root of [root1, root2]) {
      expect(recordTexts(root)).toHaveLength(4);
      expect(badgeOf(root, 1)).toBe('必不漏');
      expect(badgeOf(root, 2)).toBe('必不漏');
      expect(padVersionOf(root, 2)).toBe('第 2 片垫');
    }
  });
});
