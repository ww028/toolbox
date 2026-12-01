import { useEffect, useState } from 'react'
import type { TocItem } from '@/lib/md/toc'

interface Props {
  items: TocItem[]
}

// 判定「当前章节」的探针位置：距滚动容器顶部多少像素内的标题算已读
const PROBE_OFFSET = 140

export function TocPanel({ items }: Props) {
  const [activeId, setActiveId] = useState<string>('')

  useEffect(() => {
    if (items.length === 0) return

    // 页面滚动发生在 .app-main 上，不是 window，所以监听具体容器
    const container = document.querySelector('.app-main')

    const update = () => {
      let current = items[0].id
      for (const item of items) {
        const el = document.getElementById(item.id)
        if (!el) continue
        if (el.getBoundingClientRect().top <= PROBE_OFFSET) {
          current = item.id
        } else {
          break
        }
      }
      setActiveId(current)
    }

    update()
    const target: EventTarget = container ?? window
    target.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)

    return () => {
      target.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [items])

  if (items.length === 0) return null

  return (
    <nav className="toc">
      <div className="toc__title">目录</div>
      <ul className="toc__list">
        {items.map((item) => (
          <li key={item.id} className={`toc__item toc__item--d${item.depth}`}>
            <a
              href={`#${item.id}`}
              className={activeId === item.id ? 'is-active' : undefined}
              onClick={(event) => {
                event.preventDefault()
                document.getElementById(item.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }}
            >
              {item.text}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
