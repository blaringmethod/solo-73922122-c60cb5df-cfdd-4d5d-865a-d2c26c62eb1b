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

    // 原记录与结论保持不变
    expect(recordTexts(root)).toHaveLength(3);
    expect(recordTexts(root)[2]).toContain('受测孔：3、4');
    expect(recordTexts(root)[2]).toContain('报不漏');
    expect(badgeOf(root, 2)).toBe('必漏');
    expect(badgeOf(root, 1)).toBe('必不漏');

    // 关闭提示后仍可继续操作
    root.querySelector<HTMLButtonElement>('#dismiss-conflict')!.click();
    expect(root.querySelector('#conflict-panel')).toBeNull();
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
