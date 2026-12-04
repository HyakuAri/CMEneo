/**
 * l6-ui · 右键小菜单（规范 §0.5 / A4）
 *
 * **临时验证壳**（2026-12-03 用户确认：布局 / 文案 / class 不是最终界面）。
 * 只做一件事：把工具算好的 `items` 摆到光标旁，点一下执行并关闭。
 * 菜单项的动作是工具闭包里给的 `run()` —— 本文件不 import 任何业务模块。
 */

/**
 * @param {{mount: HTMLElement}} options
 */
export function createMenu({ mount }) {
  if (!mount) throw new Error('[menu] 需要 mount')
  /** @type {HTMLElement|null} */
  let el = null

  function close() {
    if (!el) return
    el.remove()
    el = null
    window.removeEventListener('pointerdown', onOutside, true)
    window.removeEventListener('keydown', onKey, true)
  }

  function onOutside(event) {
    if (el && !el.contains(event.target)) close()
  }

  function onKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
    }
  }

  /**
   * 打开菜单。
   * @param {{clientX:number, clientY:number, items:Array<{id:string,label:string,run:Function}>}} payload
   */
  function open(payload) {
    close()
    const items = Array.isArray(payload?.items) ? payload.items : []
    if (!items.length) return null
    el = document.createElement('div')
    el.className = 'neo-menu'
    el.setAttribute('role', 'menu')
    el.style.cssText = [
      'position:fixed',
      'z-index:20',
      'min-width:150px',
      'padding:4px',
      'background:#fff',
      'border:1px solid #d0d4d8',
      'border-radius:6px',
      'box-shadow:0 6px 20px rgba(0,0,0,.16)',
      'font:13px/1.4 system-ui,sans-serif',
    ].join(';')
    for (const item of items) {
      const button = document.createElement('button')
      button.type = 'button'
      button.dataset.menuId = item.id
      button.textContent = item.label
      button.style.cssText = [
        'display:block',
        'width:100%',
        'padding:5px 8px',
        'text-align:left',
        'border:0',
        'background:transparent',
        'border-radius:4px',
        'cursor:pointer',
      ].join(';')
      button.addEventListener('click', () => {
        close()
        try {
          item.run?.()
        } catch (err) {
          console.error('[menu] 菜单项执行失败', item.id, err)
        }
      })
      button.addEventListener('pointerenter', () => {
        button.style.background = 'rgba(47,128,237,.12)'
      })
      button.addEventListener('pointerleave', () => {
        button.style.background = 'transparent'
      })
      el.appendChild(button)
    }
    mount.appendChild(el)
    // 贴边保护：超出视口就翻到光标左侧 / 上方
    const rect = el.getBoundingClientRect()
    let x = Number(payload.clientX) || 0
    let y = Number(payload.clientY) || 0
    if (x + rect.width + 8 > window.innerWidth) x = Math.max(8, x - rect.width)
    if (y + rect.height + 8 > window.innerHeight) y = Math.max(8, y - rect.height)
    el.style.left = `${x}px`
    el.style.top = `${y}px`
    window.addEventListener('pointerdown', onOutside, true)
    window.addEventListener('keydown', onKey, true)
    return el
  }

  function isOpen() {
    return el !== null
  }

  return { open, close, isOpen, get el() { return el } }
}
