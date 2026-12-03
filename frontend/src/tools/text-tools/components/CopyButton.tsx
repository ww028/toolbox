import { useEffect, useState } from 'react'
import { copyText } from '@/lib/clipboard'

interface Props {
  text: string
  label?: string
  disabled?: boolean
}

type State = 'idle' | 'done' | 'fail'

export default function CopyButton({ text, label = '复制', disabled = false }: Props) {
  const [state, setState] = useState<State>('idle')

  useEffect(() => {
    if (state === 'idle') return
    const timer = window.setTimeout(() => setState('idle'), 1500)
    return () => window.clearTimeout(timer)
  }, [state])

  return (
    <button
      type="button"
      className="ghost-button"
      disabled={disabled || !text}
      onClick={async () => {
        const ok = await copyText(text)
        setState(ok ? 'done' : 'fail')
      }}
    >
      {state === 'done' ? '已复制' : state === 'fail' ? '复制失败' : label}
    </button>
  )
}
