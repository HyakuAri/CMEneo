/**
 * 测试 DOM 桩（第 17 步）：node 环境下实例化 fabric Canvas 所需的最小全局桩。
 * 模式与 tests/smoke.mjs 内联桩一致，供 vitest 单测复用。
 *
 * 第 22 步扩展：非 canvas 元素也补齐 fabric 会调用的最小 DOM 方法
 * （classList / style.setProperty / appendChild / insertBefore / replaceChild / parentNode …），
 * 使**真实 `new Renderer(container, camera)`（fabric.Canvas）** 能在 node 下跑起来 ——
 * 选中高亮这类"只有真实渲染路径才暴露"的缺陷才有可能被回归测试抓住
 * （假渲染器探针曾长期掩盖铁路/POI 高亮失效，见 tests/unit/selectionHighlight.test.js）。
 *
 * 可传入真实 canvas 工厂（如 @napi-rs/canvas 的 createCanvas + DOM 方法 shim）
 * 做像素级渲染回归（tests/unit/exportPixel.test.js）。
 */

/**
 * 造一个带假 2D 上下文的 canvas 元素桩。
 *
 * 导出给 `miniDom.mjs` 复用：需要**同时**具备"选择器/事件(in miniDom)"与
 * "2D 上下文(fabric)"的测试（如启动回归 `bootWiring.test.js`）必须让
 * `document.createElement('canvas')` 返回带 ctx 的元素，否则 fabric 建缓存画布时会崩。
 */
export function makeFakeCanvasElement() {
  const el = {
    tagName: 'CANVAS',
    children: [],
    parentNode: null,
    width: 800,
    height: 600,
    className: '',
    style: { cssText: '', setProperty() {}, getPropertyValue: () => '' },
    classList: {
      _s: new Set(),
      add(...c) {
        for (const x of c) this._s.add(x)
      },
      remove(...c) {
        for (const x of c) this._s.delete(x)
      },
      contains(c) {
        return this._s.has(c)
      },
    },
    setAttribute() {},
    getAttribute: () => null,
    hasAttribute: () => false,
    removeAttribute() {},
    appendChild(c) {
      if (c) c.parentNode = this
      this.children.push(c)
      return c
    },
    append(...cs) {
      for (const c of cs) this.appendChild(c)
    },
    remove() {},
    addEventListener() {},
    removeEventListener() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }),
    toDataURL: (type) => `data:${type || 'image/png'};base64:FAKE`,
    getContext: () => ctx,
  }
  const ctx = new Proxy(
    {},
    {
      get: (_, p) => {
        if (p === 'measureText') return () => ({ width: 10 })
        if (p === 'createLinearGradient') return () => ({ addColorStop() {} })
        if (p === 'createRadialGradient') return () => ({ addColorStop() {} })
        if (p === 'createPattern') return () => ({})
        if (p === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) })
        if (p === 'canvas') return el
        return () => {}
      },
      set: () => true,
    }
  )
  ctx.canvas = el
  // 取值时再读全局（不要用创建时的快照：miniDom 可能后于本函数安装 document）
  Object.defineProperty(el, 'ownerDocument', {
    get: () => global.document || null,
    configurable: true,
  })
  return el
}

export function installDomStubs(options) {
  const createCanvasElement = options && options.createCanvasElement
  global.window = global
  global.requestAnimationFrame = (fn) => setTimeout(fn, 0)
  global.cancelAnimationFrame = (id) => clearTimeout(id)
  // fabric 的 calcOffset/getElementOffset 会读 window.getComputedStyle(element, null)
  global.getComputedStyle = () => ({
    getPropertyValue: () => '',
    borderLeftWidth: '0px',
    borderTopWidth: '0px',
    paddingLeft: '0px',
    paddingTop: '0px',
  })
  global.devicePixelRatio = 1
  global.addEventListener = () => {}
  global.removeEventListener = () => {}

  /** 通用元素桩（canvas 也复用它，避免两套 DOM 语义不一致） */
  const makeElement = (tag) => {
    const el = {
      tagName: String(tag || '').toUpperCase(),
      children: [],
      parentNode: null,
      // 几何属性：fabric calcOffset / 事件注册会读（缺失会导致 TypeError）
      clientLeft: 0,
      clientTop: 0,
      clientWidth: 800,
      clientHeight: 600,
      offsetLeft: 0,
      offsetTop: 0,
      offsetWidth: 800,
      offsetHeight: 600,
      scrollLeft: 0,
      scrollTop: 0,
      style: { cssText: '', setProperty() {}, getPropertyValue: () => '' },
      className: '',
      classList: {
        _s: new Set(),
        add(...c) {
          for (const x of c) this._s.add(x)
        },
        remove(...c) {
          for (const x of c) this._s.delete(x)
        },
        contains(c) {
          return this._s.has(c)
        },
        toggle(c, on) {
          if (on) this._s.add(c)
          else this._s.delete(c)
        },
      },
      setAttribute() {},
      getAttribute: () => null,
      hasAttribute: () => false,
      removeAttribute() {},
      appendChild(c) {
        if (c && c.parentNode && c.parentNode !== this) {
          const i = c.parentNode.children.indexOf(c)
          if (i >= 0) c.parentNode.children.splice(i, 1)
        }
        if (c) c.parentNode = this
        this.children.push(c)
        return c
      },
      append(...cs) {
        for (const c of cs) this.appendChild(c)
      },
      insertBefore(c, ref) {
        const i = ref ? this.children.indexOf(ref) : -1
        if (i >= 0) this.children.splice(i, 0, c)
        else this.children.push(c)
        if (c) c.parentNode = this
        return c
      },
      removeChild(c) {
        const i = this.children.indexOf(c)
        if (i >= 0) this.children.splice(i, 1)
        return c
      },
      replaceChild(n, o) {
        const i = this.children.indexOf(o)
        if (i >= 0) this.children[i] = n
        if (n) n.parentNode = this
        return o
      },
      remove() {
        if (this.parentNode) this.parentNode.removeChild(this)
      },
      click() {},
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }),
      getClientRects: () => [{ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }],
      focus() {},
      getContext: () => null,
      toDataURL: (type) => `data:${type || 'image/png'};base64:FAKE`,
    }
    // fabric 用 ownerDocument.defaultView 取 window（getWindowFromElement），缺了会拿到 null
    el.ownerDocument = global.document || { defaultView: global.window, createElement: (t) => makeElement(t) }
    return el
  }

  const makeFakeCanvas = () => {
    const canvas = makeElement('canvas')
    canvas.width = 800
    canvas.height = 600
    const ctx = new Proxy(
      {},
      {
        get: (_, p) => {
          if (p === 'measureText') return () => ({ width: 10 })
          if (p === 'createLinearGradient') return () => ({ addColorStop() {} })
          if (p === 'createRadialGradient') return () => ({ addColorStop() {} })
          if (p === 'createPattern') return () => ({})
          if (p === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) })
          if (p === 'canvas') return canvas
          return (...args) => {}
        },
        set() {
          return true
        },
      }
    )
    canvas.getContext = () => ctx
    ctx.canvas = canvas
    return canvas
  }

  const makeCanvas = createCanvasElement || makeFakeCanvas

  global.document = {
    createElement: (tag) => (String(tag).toLowerCase() === 'canvas' ? makeCanvas() : makeElement(tag)),
    createElementNS: (ns, tag) => makeElement(tag),
    documentElement: null,
    getElementById: () => null,
    body: makeElement('body'),
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    defaultView: null,
  }
  global.document.documentElement = makeElement('html')
  global.document.documentElement.ownerDocument = global.document
  global.document.body.ownerDocument = global.document
  global.document.defaultView = global.window
  global.DOMParser = class {
    parseFromString() {
      return { querySelector: () => null, querySelectorAll: () => [] }
    }
  }
}

export function clearDomStubs() {
  delete global.window
  delete global.document
  delete global.DOMParser
  delete global.requestAnimationFrame
  delete global.cancelAnimationFrame
  delete global.getComputedStyle
  delete global.devicePixelRatio
}
