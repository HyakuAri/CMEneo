/**
 * 数据持久化（第 12 步先行实施，配合编辑功能）
 *
 *   - localStorage 草稿：每次变更后自动保存，启动时自动恢复
 *   - 导出/导入 JSON 存档文件
 */

const DRAFT_KEY = 'cities-map-editor:draft'

/** 校验存档结构，避免脏数据进入渲染层 */
export function validateMap(m) {
  return !!(
    m &&
    typeof m === 'object' &&
    m.version >= 1 &&
    Array.isArray(m.roads) &&
    Array.isArray(m.regions) &&
    Array.isArray(m.rails) &&
    Array.isArray(m.pois)
  )
}

export function saveDraft(map) {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(map))
  } catch {
    /* 存储不可用（隐私模式等）时静默失败 */
  }
}

export function loadDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY)
    if (!raw) return null
    const m = JSON.parse(raw)
    return validateMap(m) ? m : null
  } catch {
    return null
  }
}

export function clearDraft() {
  try {
    localStorage.removeItem(DRAFT_KEY)
  } catch {
    /* 忽略 */
  }
}

/** 下载 JSON 存档 */
export function downloadMap(map, name = 'cities-map.json') {
  const blob = new Blob([JSON.stringify(map, null, 2)], {
    type: 'application/json',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

/** 读取并校验存档文件，成功回调 map，失败回调 error */
export function openMapFile(file, onSuccess, onError) {
  file
    .text()
    .then((text) => {
      const m = JSON.parse(text)
      if (!validateMap(m)) throw new Error('存档格式无效')
      onSuccess(m)
    })
    .catch((err) => onError && onError(err))
}
