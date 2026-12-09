import type { CSSProperties, ReactNode, RefObject } from 'react'
import type { AiSentenceView, AiViewState } from './ai/useAiReading'
import type { AiProfile } from './ai/prompt'

interface AiColumnProps {
  state: AiViewState
  bodyRef: RefObject<HTMLDivElement | null>
  profile: AiProfile
  page: number
  total: number
  percentage: number
  bookPage: number
  bookTotal: number
  fontSize: number
  lineHeight: number
  /** 书籍正文字体族，用于让译文与原文外观一致；外语翻译模式留空，译文用界面中文字体 */
  textFontFamily: string
  recipient: string
  model: string
  mode: 'local' | 'server'
  onConsent: () => void
  onDecline: () => void
  onOpenSettings: () => void
  onRetry: () => void
  onRegenerate: () => void
}

function statusLabel(state: AiViewState): string {
  if (state.status === 'waiting') return '等待中'
  if (state.status === 'streaming') return '生成中'
  if (state.status === 'done') {
    if (state.incomplete) return '可能不完整'
    return state.cached ? '已缓存' : '已完成'
  }
  if (state.status === 'error') return '失败'
  return ''
}

const MAX_CROSS_PAGE_SENTENCES = 3

/** 只显示离当前页最近的 3 句上一页/下一页内容，本页句子全部保留 */
function limitCrossPageSentences(sentences: AiSentenceView[]) {
  const prevIndexes = sentences.map((sentence, index) => sentence.origin === 'prev' ? index : -1).filter(index => index >= 0)
  const nextIndexes = sentences.map((sentence, index) => sentence.origin === 'next' ? index : -1).filter(index => index >= 0)
  const keep = new Set<number>()
  prevIndexes.slice(-MAX_CROSS_PAGE_SENTENCES).forEach(index => keep.add(index))
  nextIndexes.slice(0, MAX_CROSS_PAGE_SENTENCES).forEach(index => keep.add(index))
  const kept = sentences
    .map((sentence, index) => ({ sentence, index }))
    .filter(({ sentence, index }) => sentence.origin === 'current' || keep.has(index))
  return {
    kept,
    omittedPrev: prevIndexes.length > MAX_CROSS_PAGE_SENTENCES,
    omittedNext: nextIndexes.length > MAX_CROSS_PAGE_SENTENCES,
  }
}

export default function AiColumn({
  state, bodyRef, profile, page, total, percentage, bookPage, bookTotal, fontSize, lineHeight, textFontFamily, recipient, model, mode,
  onConsent, onDecline, onOpenSettings, onRetry, onRegenerate,
}: AiColumnProps) {
  const label = statusLabel(state)
  const hasText = state.units.some(unit => unit.translation) || Boolean(state.fallbackTranslation)
  const bookInfo = bookTotal > 0 ? `全书第 ${bookPage} / ${bookTotal} 页` : '全书页计算中…'
  const pageInfo = page > 0 ? `本章第 ${page}${total > 0 ? ` / ${total}` : ''} 页` : ''
  const percentInfo = `已读 ${(Math.min(1, Math.max(0, percentage)) * 100).toFixed(2)}%`
  const locationInfo = [pageInfo, percentInfo].filter(Boolean).join(' · ')
  const actionable = state.status === 'done' || state.status === 'error'
  const notes = state.units
    .map((unit, index) => ({ note: unit.note, index: index + 1 }))
    .filter(item => item.note)

  let body: ReactNode
  if (state.status === 'consent') {
    body = <div className="eb-ai-notice">
      <strong>开始前请确认</strong>
      <p>开启后只翻译当前页；页首/页尾被截断的段落会连同本页之外的少量文字一起翻译，以保持句子完整。每次发送书名和当前页单元给 <b>{recipient || '翻译服务'}</b>，可能消耗模型额度。不会上传 EPUB 文件、作者信息、笔记或书签。</p>
      <div className="eb-ai-notice-actions">
        <button type="button" className="primary-button" onClick={onConsent}>同意并开始</button>
        <button type="button" className="ghost-button" onClick={onDecline}>退出 AI</button>
      </div>
    </div>
  } else if (state.status === 'loading-config') {
    body = <p className="eb-ai-hint">正在读取 AI 配置…</p>
  } else if (state.status === 'unconfigured') {
    body = <div className="eb-ai-notice">
      <strong>{state.error || 'AI 阅读暂不可用'}</strong>
      {mode === 'local'
        ? <p>请先在设置中填写翻译服务的 API Key 和模型。</p>
        : <p>请确认服务端已配置 AI 服务后再试。</p>}
      {mode === 'local' && <div className="eb-ai-notice-actions">
        <button type="button" className="primary-button" onClick={onOpenSettings}>打开设置</button>
      </div>}
    </div>
  } else if (state.status === 'unsupported') {
    body = <p className="eb-ai-hint">本书排版暂不支持 AI 阅读。</p>
  } else if (state.status === 'empty') {
    body = <p className="eb-ai-hint">本页没有可翻译的文字。</p>
  } else {
    const pending = state.units.some(unit => unit.status === 'waiting' || unit.status === 'streaming')
    const visibleUnits = state.units.filter(unit => unit.translation)
    body = <>
      {state.truncated && <p className="eb-ai-warn">本页较长，仅翻译了前半部分。</p>}
      {state.notice && <p className="eb-ai-warn">{state.notice}</p>}
      {state.error && <div className="eb-ai-error" role="alert">
        <span>{state.error}</span>
        {state.requestId && <small>请求 {state.requestId}</small>}
        <button type="button" className="link-button" onClick={onRetry}>重试</button>
      </div>}
      {state.incomplete && !state.error && <p className="eb-ai-warn">译文可能不完整。</p>}
      {visibleUnits.map(unit => {
        const origin = unit.endsAfterPage ? 'next' : unit.startsBeforePage ? 'prev' : ''
        const title = origin === 'next' ? '原文延续到下一页' : origin === 'prev' ? '原文来自上一页' : undefined
        const { kept, omittedPrev, omittedNext } = limitCrossPageSentences(unit.sentences)
        const hasSentences = kept.some(({ sentence }) => sentence.translation)
        return <div key={unit.key} className={`eb-ai-unit${!hasSentences && origin ? ` is-from-${origin}` : ''}`}
          title={hasSentences ? undefined : title}>
          {hasSentences
            ? <div className="eb-ai-text eb-ai-sentences">
              {omittedPrev && <span className="eb-ai-omitted" title="更早的上一页内容可在上一页查看">…</span>}
              {kept.map(({ sentence, index }) => sentence.translation
                ? <span key={index}
                  className={`eb-ai-sentence${sentence.origin !== 'current' ? ` is-from-${sentence.origin}` : ''}`}
                  title={sentence.origin === 'next' ? '原文延续到下一页' : sentence.origin === 'prev' ? '原文来自上一页' : undefined}>
                  {sentence.translation}
                </span>
                : null)}
              {omittedNext && <span className="eb-ai-omitted" title="后续内容可在下一页查看">…</span>}
            </div>
            : <div className="eb-ai-text">{unit.translation}</div>}
        </div>
      })}
      {state.fallbackTranslation && <div className="eb-ai-fallback">
        <div className="eb-ai-text">{state.fallbackTranslation}</div>
      </div>}
      {(pending || (state.status === 'waiting' && !hasText) || (state.status === 'streaming' && !hasText)) &&
        <p className="eb-ai-hint">正在翻译…</p>}
      {(notes.length > 0 || state.fallbackNote) && <details className="eb-ai-notes">
        <summary>{profile === 'wenyan' ? '难点短注' : '译注'}</summary>
        {notes.map(item => <div key={item.index} className="eb-ai-note-text">
          {notes.length > 1 && <span className="eb-ai-note-label">第 {item.index} 段</span>}
          {item.note}
        </div>)}
        {state.fallbackNote && <div className="eb-ai-note-text">{state.fallbackNote}</div>}
      </details>}
    </>
  }

  return <aside className="eb-ai" aria-label={profile === 'wenyan' ? 'AI 译文' : 'AI 翻译'}
    style={{
      '--eb-ai-font-size': `${(16 * fontSize) / 100}px`,
      '--eb-ai-line-height': String(lineHeight),
      '--eb-ai-font-family': textFontFamily || 'inherit',
    } as CSSProperties}>
    <header className="eb-ai-head">
      <div className="eb-ai-title">
        <strong>AI 译文</strong>
        <span title="全书页码按文字位置划分，字体变化不影响总数">{bookInfo}</span>
        {locationInfo && <span>{locationInfo}</span>}
      </div>
      <div className="eb-ai-actions">
        {label && <span className={`eb-ai-status is-${state.status}`}>{label}</span>}
        <button type="button" className="eb-tool eb-ai-regen" disabled={!actionable}
          onClick={onRegenerate} title="重新翻译本页">重新生成</button>
      </div>
    </header>
    <div className="eb-ai-body" ref={bodyRef}>
      <div className="eb-ai-content">{body}</div>
    </div>
    {hasText && <footer className="eb-ai-foot">AI 生成，仅供理解参考 · {model || '未配置模型'}</footer>}
  </aside>
}
