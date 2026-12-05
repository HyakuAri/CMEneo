/**
 * l6-ui 图标
 *
 * 全部是内联 SVG 线稿，随 currentColor 变色，尺寸由 CSS 决定。
 * 新增图标只在这里加一条，命令表按名字引用。
 */

const PATHS = {
  select: '<path d="M5 3l10 6.4-4.3 1.3L9.4 16z"/>',
  pen: '<path d="M10 2.6l4.4 4.4-6.6 6.6-3.6 1 1-3.6z"/><path d="M12.4 4.6l3 3"/>',
  road: '<path d="M7.2 2.8v14.4M12.8 2.8v14.4"/><path d="M10 4.8v2.2M10 9.4v2.2M10 14v2"/>',
  region: '<path d="M10 2.8l6.6 4v6.4l-6.6 4-6.6-4V6.8z"/>',
  poi: '<path d="M10 17.2s4.8-4.6 4.8-8.2A4.8 4.8 0 005.2 9c0 3.6 4.8 8.2 4.8 8.2z"/><circle cx="10" cy="8.9" r="1.7"/>',
  'zoom-in': '<circle cx="8.8" cy="8.8" r="5.2"/><path d="M12.6 12.6L17 17M6.8 8.8h4M8.8 6.8v4"/>',
  'zoom-out': '<circle cx="8.8" cy="8.8" r="5.2"/><path d="M12.6 12.6L17 17M6.8 8.8h4"/>',
  pan: '<path d="M10 3v14M3 10h14"/><path d="M7.6 5.4L10 3l2.4 2.4M7.6 14.6L10 17l2.4-2.4M5.4 7.6L3 10l2.4 2.4M14.6 7.6L17 10l-2.4 2.4"/>',
  fit: '<path d="M3 7.5V3h4.5M17 7.5V3h-4.5M3 12.5V17h4.5M17 12.5V17h-4.5"/>',
  undo: '<path d="M7.6 6.2L4 9.8l3.6 3.6"/><path d="M4 9.8h7.1a3.9 3.9 0 010 7.8H8.8"/>',
  redo: '<path d="M12.4 6.2L16 9.8l-3.6 3.6"/><path d="M16 9.8H8.9a3.9 3.9 0 000 7.8h2.3"/>',
  debug: '<path d="M2.8 10h3.2l1.9-4.6 2.6 9.2 1.9-4.6H18"/>',
  chevron: '<path d="M5.5 8L10 12.5 14.5 8"/>',
}

const WRAP = 'fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"'

/**
 * @param {string} name PATHS 的键
 * @returns {SVGElement|null}
 */
export function icon(name) {
  const body = PATHS[name]
  if (!body) return null
  const template = document.createElement('template')
  template.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true" ${WRAP}>${body}</svg>`
  return template.content.firstElementChild
}

export function iconNames() {
  return Object.keys(PATHS)
}
