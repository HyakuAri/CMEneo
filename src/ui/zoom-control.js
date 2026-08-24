/**
 * 缩放控件：画布右下角（− / 百分比 / +），点击 100% 复位视图
 */

export function initZoomControl(container, { onZoomIn, onZoomOut, onReset }) {
  container.insertAdjacentHTML(
    'beforeend',
    `<div id="zoom-control">
      <button type="button" data-zoom="out" title="缩小">−</button>
      <button type="button" data-zoom="reset" title="重置视图（100%）">100%</button>
      <button type="button" data-zoom="in" title="放大">+</button>
    </div>`
  )

  const percentEl = container.querySelector('[data-zoom="reset"]')

  container.querySelector('#zoom-control').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-zoom]')
    if (!btn) return
    if (btn.dataset.zoom === 'in') onZoomIn()
    else if (btn.dataset.zoom === 'out') onZoomOut()
    else onReset()
  })

  return {
    setPercent(p) {
      percentEl.textContent = `${Math.round(p)}%`
    },
  }
}
