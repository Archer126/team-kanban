// 事项清单独立弹窗：归档后回看某周时用（看板归档弹窗已内嵌清单，不走这里）。

import { el, showModal, closeModal } from '../ui.js';
import { digestPreview } from './digestPreview.js';
import { weekLabel } from '../period.js';

/**
 * @param {object} opts { team, week, cards, asOf, subtitle }
 */
export function openDigestDialog({ team, week, cards, asOf, subtitle }) {
  const preview = digestPreview({ team, week, cards, asOf });

  const actions = [
    el('button', { class: 'btn btn-ghost', onClick: closeModal }, '关闭'),
    el('button', { class: 'btn', onClick: () => preview.download() }, '下载 .md'),
    el('button', {
      class: 'btn btn-primary',
      onClick: async () => { if (await preview.copy()) closeModal(); },
    }, '复制清单'),
  ];

  showModal({
    title: `${weekLabel(week)} · 事项清单`,
    subtitle: subtitle ?? '按 本周完成 / 进行中 / 下周计划 罗列',
    body: preview.node,
    actions,
    wide: true,
  });
}
