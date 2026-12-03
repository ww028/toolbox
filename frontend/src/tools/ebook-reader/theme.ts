export type Theme = 'light' | 'sepia' | 'dark' | 'black'
export type Flow = 'paginated' | 'scrolled-doc'

export const THEMES: Theme[] = ['light', 'sepia', 'dark', 'black']
export const THEME_BG: Record<Theme, string> = { light: '#ffffff', sepia: '#f6efe1', dark: '#1f2023', black: '#000000' }
export const THEME_NAME: Record<Theme, string> = { light: '浅色', sepia: '米色', dark: '深色', black: '黑色' }

/** 阅读主题只挂在 epub.js 的 rendition 上，不改站点全局样式 */
export function applyTheme(view: any, theme: Theme, lineHeight: number, padding: number, flow: Flow) {
  const palette = {
    light: { fg: '#1f2328', bg: '#ffffff', link: '#2563eb', sel: '#d7e5ff' },
    sepia: { fg: '#4a3f30', bg: '#f6efe1', link: '#9a5b2b', sel: '#e8d9bd' },
    dark: { fg: '#e6e7e9', bg: '#1f2023', link: '#8bb4ff', sel: '#3a4a68' },
    black: { fg: '#d0d0d0', bg: '#000000', link: '#7ea6ff', sel: '#2a3550' },
  }[theme]
  view.themes.register('toolbox', {
    body: {
      color: palette.fg,
      background: palette.bg,
      'line-height': String(lineHeight),
      // 与站点界面保持一致的字形平滑，避免译文栏与原文一边偏粗一边偏细
      '-webkit-font-smoothing': 'antialiased',
      // 滚动模式是单列纵排，宽屏下把正文限制在 760px 行宽内并居中；
      // epub.js 会在 size() 里写入行内 padding，这里用 !important 覆盖
      padding: flow === 'scrolled-doc'
        ? `0 max(${padding}%, calc((100% - 760px) / 2)) !important`
        : `0 ${padding}%`,
      'box-sizing': 'border-box',
      'color-scheme': theme === 'dark' || theme === 'black' ? 'dark' : 'light',
    },
    a: { color: palette.link },
    '::selection': { background: palette.sel },
  })
  view.themes.select('toolbox')
}
