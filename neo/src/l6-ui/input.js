/**
 * l6-ui · 输入接线（Pointer / 键盘 → 工具）
 *
 * 只做归一化与转发，不改数据、不算选择：
 * - 左键 → 当前工具；中键 / 空格 + 左键 → 平移（§0.1、§0.5）；
 * - 键盘：`Space` 平移、`Alt` 拦菜单、`Tab` 拦焦点（Ctrl/Alt 按住时**不拦**，§6.2 坑②），
 *   其余转发给工具（Esc / Ctrl+A / Delete / Ctrl+Z/Y / Shift 边沿）。
 *
 * 滚轮缩放在 `main.js` 里（原有装配），这里不重复接。
 */

import { record } from '../debug-log.js'

function screensOf(canvas, event) {
  const rect = canvas.getBoundingClientRect()
  return { x: event.clientX - rect.left, y: event.clientY - rect.top }
}

function modifiersOf(event) {
  return { shift: !!event.shiftKey, alt: !!event.altKey, ctrl: !!event.ctrlKey }
}

/** 需要拦掉默认行为的组合（其余交给浏览器） */
function shouldPreventKey(event) {
  const key = event.key
  if (key === ' ' || event.code === 'Space') return true
  if (key === 'Alt') return true
  if (key === 'Tab') return !(event.ctrlKey || event.altKey)
  if (key === 'Backspace') return true
  if ((key === 'a' || key === 'z' || key === 'y') && event.ctrlKey) return true
  return false
}

/**
 * @param {{
 *   canvas: HTMLCanvasElement,
 *   getView: () => object,
 *   setView: (view: object) => void,
 *   tools: {pointerDown:Function, pointerMove:Function, pointerUp:Function,
 *           keyDown:Function, keyUp:Function, cancel:Function, status:Function},
 *   requestRedraw: () => void,
 * }} options
 */
export function attachInputs({ canvas, getView, setView, tools, requestRedraw }) {
  if (!canvas) throw new Error('[input] 需要 canvas')

  let spaceHeld = false
  let pan = null
  let activePointer = null
  /** 右键按住（A2：右键按住 + 左键 = 切点型；右键抬起才决定弹不弹菜单） */
  let rightHeld = false

  function setCursor(value) {
    canvas.style.cursor = value
  }

  function idleCursor() {
    if (pan) return 'grabbing'
    if (spaceHeld) return 'grab'
    return tools.status()?.cursor || 'default'
  }

  function onPointerDown(event) {
    if (event.button === 1 || (event.button === 0 && spaceHeld)) {
      event.preventDefault()
      pan = { pointerId: event.pointerId, last: screensOf(canvas, event) }
      activePointer = event.pointerId
      canvas.setPointerCapture?.(event.pointerId)
      setCursor('grabbing')
      return
    }
    if (event.button !== 0 && event.button !== 2) return
    record('pointerdown', {
      button: event.button,
      x: Math.round(event.offsetX),
      y: Math.round(event.offsetY),
      ctrl: event.ctrlKey,
      shift: event.shiftKey,
      alt: event.altKey,
      buttons: event.buttons,
    })
    if (event.button === 2) {
      // 右键 = 编辑面（钢笔退一步 / 节点插删点 / A2 的切点型 / A4 小菜单）
      const screen = screensOf(canvas, event)
      rightHeld = true
      canvas.setPointerCapture?.(event.pointerId)
      tools.pointerDown({ ...screen, modifiers: modifiersOf(event), button: 2 })
      setCursor(idleCursor())
      requestRedraw()
      return
    }
    activePointer = event.pointerId
    canvas.setPointerCapture?.(event.pointerId)
    const screen = screensOf(canvas, event)
    tools.pointerDown({ ...screen, modifiers: modifiersOf(event) })
    setCursor(idleCursor())
    requestRedraw()
  }

  // Pointer Events 不会为已按住右键时的第二个按键再发 pointerdown。
  function onMouseDown(event) {
    if (pan || spaceHeld || !rightHeld || event.button !== 0 || (event.buttons & 3) !== 3) return
    tools.pointerDown({ ...screensOf(canvas, event), modifiers: modifiersOf(event), rightChord: true })
    setCursor(idleCursor())
    requestRedraw()
  }

  function onPointerMove(event) {
    const screen = screensOf(canvas, event)
    if (pan) {
      const dx = screen.x - pan.last.x
      const dy = screen.y - pan.last.y
      pan.last = screen
      if (dx || dy) {
        const view = getView()
        setView({ ...view, offsetX: view.offsetX + dx, offsetY: view.offsetY + dy })
        requestRedraw()
      }
      return
    }
    if (activePointer !== null && event.pointerId !== activePointer) return
    const consumed = tools.pointerMove({ ...screen, modifiers: modifiersOf(event) })
    setCursor(idleCursor())
    // 悬停也要重画（B4：吸附标记 / 虚拟节点标记）；工具返回 true = 画面变了
    if (consumed || tools.status()?.gesture) requestRedraw()
  }

  function endPan() {
    if (!pan) return false
    pan = null
    if (activePointer !== null) canvas.releasePointerCapture?.(activePointer)
    activePointer = null
    setCursor(idleCursor())
    return true
  }

  function finishRight(event) {
    rightHeld = false
    tools.pointerUp({ ...screensOf(canvas, event), modifiers: modifiersOf(event), button: 2 })
    setCursor(idleCursor())
    requestRedraw()
  }

  function finishLeft(event) {
    activePointer = null
    tools.pointerUp({ ...screensOf(canvas, event), modifiers: modifiersOf(event) })
    setCursor(idleCursor())
    requestRedraw()
  }

  function onMouseUp(event) {
    if (pan || event.buttons === 0) return
    // 组合键先松其中一键时只有 mouseup；保留指针捕获到最后一键松开。
    if (event.button === 2 && rightHeld) finishRight(event)
    if (event.button === 0 && activePointer !== null) finishLeft(event)
  }

  function onPointerUp(event) {
    if (pan) {
      endPan()
      return
    }
    if (event.button === 2 && rightHeld) finishRight(event)
    if (event.button === 0 && event.pointerId === activePointer) finishLeft(event)
  }

  function onPointerCancel() {
    rightHeld = false
    if (pan) {
      endPan()
      return
    }
    tools.cancel()
    activePointer = null
    setCursor(idleCursor())
    requestRedraw()
  }

  function onKeyDown(event) {
    if (event.key === ' ' || event.code === 'Space') {
      spaceHeld = true
      event.preventDefault()
      setCursor(idleCursor())
      return
    }
    if (event.key === 'Alt') event.preventDefault()
    // Ctrl/Alt + Tab 留给浏览器切标签页（§6.2 坑②），不转发
    if (event.key === 'Tab' && (event.ctrlKey || event.altKey)) return
    if (shouldPreventKey(event)) event.preventDefault()
    record('keydown', { key: event.key, ctrl: event.ctrlKey, shift: event.shiftKey, alt: event.altKey, repeat: event.repeat })
    const handled = tools.keyDown({ key: event.key, modifiers: modifiersOf(event), repeat: event.repeat })
    if (handled) {
      setCursor(idleCursor())
      requestRedraw()
    }
  }

  function onKeyUp(event) {
    if (event.key === ' ' || event.code === 'Space') {
      spaceHeld = false
      setCursor(idleCursor())
      return
    }
    const handled = tools.keyUp({ key: event.key, modifiers: modifiersOf(event) })
    if (handled) {
      setCursor(idleCursor())
      requestRedraw()
    }
  }

  function onBlur() {
    if (rightHeld || (activePointer !== null && !pan)) tools.cancel()
    // B-2：按住 Tab 期间切走窗口 → 没有 keyup，这里补一次恢复（否则吸附会一直关着）
    tools.keyUp?.({ key: 'Tab', modifiers: {} })
    spaceHeld = false
    pan = null
    activePointer = null
    rightHeld = false
    setCursor(idleCursor())
  }

  function onContextMenu(event) {
    event.preventDefault()
  }

  canvas.addEventListener('mousedown', onMouseDown)
  canvas.addEventListener('mouseup', onMouseUp)
  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerup', onPointerUp)
  canvas.addEventListener('pointercancel', onPointerCancel)
  canvas.addEventListener('contextmenu', onContextMenu)
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)

  function destroy() {
    canvas.removeEventListener('mousedown', onMouseDown)
    canvas.removeEventListener('mouseup', onMouseUp)
    canvas.removeEventListener('pointerdown', onPointerDown)
    canvas.removeEventListener('pointermove', onPointerMove)
    canvas.removeEventListener('pointerup', onPointerUp)
    canvas.removeEventListener('pointercancel', onPointerCancel)
    canvas.removeEventListener('contextmenu', onContextMenu)
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
    window.removeEventListener('blur', onBlur)
  }

  return { destroy, isSpaceHeld: () => spaceHeld, isPanning: () => pan !== null, isRightHeld: () => rightHeld }
}
