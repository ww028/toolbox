import { applyTheme, type Theme } from '../theme'
import { extractPage, normalizeText, stripFragment, type PageLocation, type PagePayload } from './extract'

export interface Viewport { width: number; height: number }
export interface LayoutStyle { fontSize: number; lineHeight: number; padding: number; theme: Theme }

export interface WindowPage {
  startCfi: string
  endCfi: string
  href: string
  index: number
  /** 空页（纯图片等）为 null，占一个页位但不发请求 */
  payload: PagePayload | null
}

interface AdvanceOptions {
  bookTitle: string
  /** 起始页在可见阅读器里的正文，用于校验离屏排版是否一致 */
  verifyText?: string
}

const MAX_PLANS_BEFORE_RECREATE = 40

/**
 * 用独立离屏 rendition 规划「后面的逻辑页」。
 * 不在用户正在看的 rendition 上翻页，也不绑定进度、书签或 UI。
 */
export class PageWindow {
  private book: any
  private host: HTMLDivElement | null = null
  private rendition: any = null
  private signature = ''
  private plans = 0
  /** 离屏 rendition 当前页的起始 CFI；顺序推进时据此避免重放边界 CFI */
  private currentStart = ''
  /** 同一离屏视图上的规划必须串行，避免翻页与旧窗口交错 display/next */
  private chain: Promise<void> = Promise.resolve()

  constructor(book: any) {
    this.book = book
  }

  private signatureOf(viewport: Viewport, style: LayoutStyle): string {
    return [
      Math.round(viewport.width), Math.round(viewport.height),
      style.fontSize, style.lineHeight, style.padding, style.theme,
    ].join('|')
  }

  private destroyRendition() {
    if (this.rendition) {
      try { this.rendition.destroy() } catch { /* 已销毁 */ }
      this.rendition = null
    }
    if (this.host) {
      this.host.remove()
      this.host = null
    }
    this.signature = ''
    this.currentStart = ''
  }

  destroy() {
    this.destroyRendition()
    this.plans = 0
  }

  private ensure(viewport: Viewport, style: LayoutStyle) {
    const width = Math.max(80, Math.round(viewport.width))
    const height = Math.max(80, Math.round(viewport.height))
    const signature = this.signatureOf({ width, height }, style)
    if (this.rendition && this.signature === signature) return
    this.destroyRendition()

    const host = document.createElement('div')
    host.setAttribute('aria-hidden', 'true')
    host.style.cssText = [
      'position:fixed', 'left:-20000px', 'top:0',
      `width:${width}px`, `height:${height}px`,
      'visibility:hidden', 'pointer-events:none', 'overflow:hidden', 'z-index:-1',
    ].join(';')
    document.body.appendChild(host)

    const rendition = this.book.renderTo(host, {
      width: '100%',
      height: '100%',
      flow: 'paginated',
      spread: 'none',
      minSpreadWidth: 99999,
    })
    rendition.themes.fontSize(`${style.fontSize}%`)
    applyTheme(rendition, style.theme, style.lineHeight, style.padding, 'paginated')
    this.host = host
    this.rendition = rendition
    this.signature = signature
    this.plans = 0
  }

  private waitForRelocated(
    action: () => any,
    accept?: (location: PageLocation) => boolean,
  ): Promise<PageLocation | null> {
    const rendition = this.rendition
    if (!rendition) return Promise.resolve(null)
    return new Promise(resolve => {
      let settled = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const cleanup = () => {
        try { rendition.off?.('relocated', onRelocated) } catch { /* 忽略 */ }
        clearTimeout(timer)
      }
      const finish = (location: any) => {
        if (settled) return
        settled = true
        cleanup()
        if (!location?.start?.cfi || !location?.end?.cfi) { resolve(null); return }
        resolve(location as PageLocation)
      }
      const onRelocated = (location: any) => {
        if (accept && location?.start?.cfi && !accept(location as PageLocation)) return
        finish(location)
      }
      rendition.on('relocated', onRelocated)
      timer = setTimeout(async () => {
        if (settled) return
        // 隐藏的离屏视图偶尔不触发 relocated，但视图本身已经到位；直接读当前位置兜底
        const current = await this.currentLocation()
        if (current && (!accept || accept(current))) finish(current)
        else finish(null)
      }, 2000)
      try {
        Promise.resolve(action()).catch(() => finish(null))
      } catch {
        finish(null)
      }
    })
  }

  /** 翻页时忽略仍指向旧页的 relocated；长段落内 CFI 可能不变，用章节页号兜底 */
  private async nextAndWait(before: PageLocation): Promise<PageLocation | null> {
    const beforeStart = before.start.cfi
    const beforePage = before.start.displayed?.page
    const changed = (location: PageLocation | null) => {
      if (!location) return false
      if (location.start.cfi !== beforeStart) return true
      return beforePage != null && location.start.displayed?.page !== beforePage
    }
    const next = await this.waitForRelocated(
      () => this.rendition.next(),
      location => changed(location),
    )
    if (next) return next
    const current = await this.currentLocation()
    return changed(current) ? current : null
  }

  private async currentLocation(): Promise<PageLocation | null> {
    try {
      const raw = this.rendition.currentLocation()
      const location = raw && typeof raw.then === 'function' ? await raw : raw
      if (!location?.start?.cfi || !location?.end?.cfi) return null
      return location as PageLocation
    } catch {
      return null
    }
  }

  /** 等字体与图片等影响分页的资源稳定，再取这一页的文字 */
  private async settle() {
    for (let i = 0; i < 2; i += 1) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    }
    const contentsList: any[] = this.rendition?.getContents?.() ?? []
    for (const contents of contentsList) {
      const fonts = contents?.document?.fonts?.ready
      if (fonts?.then) {
        await Promise.race([
          fonts.catch(() => undefined),
          new Promise<void>(resolve => setTimeout(resolve, 800)),
        ])
      }
    }
  }

  private async extract(location: PageLocation, bookTitle: string): Promise<PagePayload | null> {
    try {
      const result = await extractPage(this.book, this.rendition, location, bookTitle, {
        currentIndex: location.start.index,
      })
      return result.ok ? result.payload : null
    } catch {
      return null
    }
  }

  /**
   * 从 fromCfi 起向后规划 count 页（不含 fromCfi 自己）。
   * 返回 null 表示离屏边界与可见阅读器对不上，调用方应停止本次预译。
   */
  advance(
    fromCfi: string,
    count: number,
    viewport: Viewport,
    style: LayoutStyle,
    options: AdvanceOptions,
  ): Promise<WindowPage[] | null> {
    const run = () => this.doAdvance(fromCfi, count, viewport, style, options)
    const next = this.chain.then(run, run)
    this.chain = next.then(() => undefined, () => undefined)
    return next.catch(() => null)
  }

  private async doAdvance(
    fromCfi: string,
    count: number,
    viewport: Viewport,
    style: LayoutStyle,
    options: AdvanceOptions,
  ): Promise<WindowPage[] | null> {
    if (count <= 0) return []
    if (this.plans >= MAX_PLANS_BEFORE_RECREATE) this.destroy()
    this.ensure(viewport, style)

    let first: PageLocation | null = null
    if (this.currentStart && this.currentStart === fromCfi) {
      // 顺序推进：离屏视图已经停在这一页，重放边界 CFI 可能会退回上一页
      first = await this.currentLocation()
    }
    if (!first) {
      first = await this.waitForRelocated(() => this.rendition.display(fromCfi))
    }
    if (!first) {
      console.warn('[ebook-ai] 离屏视图定位超时', fromCfi)
      return null
    }
    await this.settle()
    this.currentStart = first.start.cfi

    if (options.verifyText) {
      let base = await this.extract(first, options.bookTitle)
      const matches = (candidate: PagePayload | null) => {
        if (!candidate) return false
        const got = normalizeText(candidate.text)
        const want = normalizeText(options.verifyText || '')
        if (got === want) return true
        // 隐藏视图与可见视图可能差一两个字符的分页边界；起始文字一致即可
        return got.slice(0, 200) === want.slice(0, 200) && Math.abs(got.length - want.length) <= 20
      }
      let attempts = 0
      // 页边界 CFI 可能落在上一页：向后校正一页再校验
      while (!matches(base) && attempts < 2) {
        const corrected = await this.nextAndWait(first)
        if (!corrected) break
        attempts += 1
        await this.settle()
        first = corrected
        this.currentStart = corrected.start.cfi
        base = await this.extract(corrected, options.bookTitle)
        if (corrected.atEnd) break
      }
      if (!matches(base)) {
        console.warn('[ebook-ai] 离屏页与可见页不一致', {
          got: base?.text.length ?? 0,
          want: options.verifyText.length,
        })
        return null
      }
    }

    const pages: WindowPage[] = []
    let location = first
    for (let i = 0; i < count; i += 1) {
      if (location.atEnd) break
      const beforeStart = location.start.cfi
      const beforePage = location.start.displayed?.page
      const next = await this.nextAndWait(location)
      if (!next || (next.start.cfi === beforeStart && next.start.displayed?.page === beforePage)) {
        if (!next) console.warn('[ebook-ai] 离屏翻页超时', beforeStart)
        break
      }
      location = next
      this.currentStart = location.start.cfi
      await this.settle()
      pages.push({
        startCfi: location.start.cfi,
        endCfi: location.end.cfi,
        href: stripFragment(location.start.href ?? ''),
        index: location.start.index,
        payload: await this.extract(location, options.bookTitle),
      })
    }
    this.plans += 1
    if (pages.length < count && !location.atEnd) {
      console.warn('[ebook-ai] 离屏只规划到部分未来页', { got: pages.length, want: count, last: location.start.cfi })
    }
    return pages
  }
}
