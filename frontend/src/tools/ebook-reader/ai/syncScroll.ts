import { useCallback, useEffect, useRef, type RefObject } from 'react'

/**
 * 上下布局时原文窗口与译文栏按比例同步滚动。
 * 首尾对应首尾，不承诺逐句对齐；程序写入的 scroll 不再反向传播。
 */
export function useSyncScroll(
  paneRef: RefObject<HTMLElement | null>,
  aiBodyRef: RefObject<HTMLElement | null>,
  enabled: boolean,
) {
  const progress = useRef(0)
  const writing = useRef<WeakSet<HTMLElement>>(new WeakSet())

  const reset = useCallback(() => {
    progress.current = 0
    const pane = paneRef.current
    const ai = aiBodyRef.current
    if (pane) pane.scrollTop = 0
    if (ai) ai.scrollTop = 0
  }, [paneRef, aiBodyRef])

  useEffect(() => {
    if (!enabled) return
    const pane = paneRef.current
    const ai = aiBodyRef.current
    if (!pane || !ai) return

    let raf = 0
    let source: HTMLElement | null = null
    const maxOf = (el: HTMLElement) => Math.max(0, el.scrollHeight - el.clientHeight)
    const progressOf = (el: HTMLElement) => {
      const max = maxOf(el)
      return max > 0 ? Math.min(1, Math.max(0, el.scrollTop / max)) : 0
    }
    const write = (el: HTMLElement, value: number) => {
      writing.current.add(el)
      el.scrollTop = value
      requestAnimationFrame(() => requestAnimationFrame(() => writing.current.delete(el)))
    }

    const apply = () => {
      raf = 0
      const from = source
      source = null
      if (!from) return
      const target = from === pane ? ai : pane
      const value = progressOf(from)
      progress.current = value
      const max = maxOf(target)
      if (max > 0) write(target, value * max)
    }

    const onScroll = (event: Event) => {
      const el = event.currentTarget as HTMLElement
      if (writing.current.has(el)) return
      progress.current = progressOf(el)
      source = el
      if (!raf) raf = requestAnimationFrame(apply)
    }

    const resize = () => {
      const max = maxOf(ai)
      if (max <= 0 || progress.current <= 0) return
      write(ai, progress.current * max)
    }

    pane.addEventListener('scroll', onScroll, { passive: true })
    ai.addEventListener('scroll', onScroll, { passive: true })
    const content = ai.querySelector('.eb-ai-content')
    const observer = new ResizeObserver(resize)
    if (content) observer.observe(content)

    return () => {
      cancelAnimationFrame(raf)
      pane.removeEventListener('scroll', onScroll)
      ai.removeEventListener('scroll', onScroll)
      observer.disconnect()
    }
  }, [enabled, paneRef, aiBodyRef])

  return { reset, progress }
}
