// 事项清单的共享展示件：归档弹窗内嵌、以及周册里的独立弹窗都用它。
//
// 只做确定性分组排版，不生成叙述性总结 —— 提炼交给大模型。

import { el, copyText, toast } from '../ui.js';
import { buildDigest } from '../digest.js';

/**
 * 造一个清单预览区块。
 *
 * @param {object} opts { team, week, cards, asOf }
 * @returns {{ node: HTMLElement, text: string, copy: (=>Promise<boolean>), download: (name?) => void }}
 */
export function digestPreview({ team, week, cards, asOf }) {
  const text = buildDigest({ team, week, cards, asOf });

  const textarea = el('textarea', {
    class: 'digest-text',
    readonly: true,
    value: text,
    'aria-label': '事项清单全文',
  });

  const node = el('div', { class: 'digest-block' },
    el('div', { class: 'section-head digest-head' },
      el('span', { class: 'section-label' }, '事项清单'),
      el('button', { class: 'link-btn', onClick: () => textarea.select() }, '全选'),
    ),
    textarea,
    el('p', { class: 'muted mini digest-hint' },
      '复制后粘到大模型里，让它提炼成本周总结与下周计划。',
      el('br'),
      '清单只按状态分组罗列，不做措辞加工：避免看起来像总结、实际没有新内容。',
    ),
  );

  async function copy() {
    const ok = await copyText(text);
    if (ok) { toast('清单已复制'); return true; }
    // 复制失败时把选择方交给用户，别让人无从下手
    textarea.focus();
    textarea.select();
    toast('浏览器不允许自动复制，请按 Ctrl+C', true);
    return false;
  }

  function download(filename = `${week}-事项清单.md`) {
    const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    // 立刻 revoke 会让部分浏览器的下载中断，稍等一拍
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('已下载');
  }

  return { node, text, copy, download };
}
