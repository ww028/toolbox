import { useEffect, useMemo, useState } from 'react'
import CopyButton from './CopyButton'

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function toLocalInput(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function formatLocal(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

interface Parsed {
  ms: number
  date: Date
  seconds: number
}

function parseTimestamp(raw: string): Parsed | string {
  const value = raw.trim()
  if (!/^\d{10}$|^\d{13}$/.test(value)) return '请输入 10 位秒级或 13 位毫秒级时间戳'
  const ms = value.length === 10 ? Number(value) * 1000 : Number(value)
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return '时间戳超出可表示范围'
  return { ms, date, seconds: Math.floor(ms / 1000) }
}

function TimeRows({ parsed }: { parsed: Parsed }) {
  return (
    <div className="tt-time-grid">
      <div className="tt-time-item">
        <span className="tt-time-label">本地时间</span>
        <span className="tt-time-value">{formatLocal(parsed.date)}</span>
      </div>
      <div className="tt-time-item">
        <span className="tt-time-label">UTC</span>
        <span className="tt-time-value">{parsed.date.toUTCString()}</span>
      </div>
      <div className="tt-time-item">
        <span className="tt-time-label">ISO 8601</span>
        <span className="tt-time-value">{parsed.date.toISOString()}</span>
      </div>
      <div className="tt-time-item">
        <span className="tt-time-label">秒 / 毫秒</span>
        <span className="tt-time-value">
          {parsed.seconds} / {parsed.ms}
        </span>
      </div>
    </div>
  )
}

export default function TimestampTool() {
  const [now, setNow] = useState(Date.now())
  const [timestamp, setTimestamp] = useState('')
  const [dateInput, setDateInput] = useState(() => toLocalInput(new Date()))
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const fromTimestamp = useMemo(() => (timestamp ? parseTimestamp(timestamp) : null), [timestamp])

  const fromDate = useMemo(() => {
    if (!dateInput) return null
    const date = new Date(dateInput)
    if (Number.isNaN(date.getTime())) return '日期格式无效'
    return { date, ms: date.getTime(), seconds: Math.floor(date.getTime() / 1000) }
  }, [dateInput])

  const current: Parsed = { date: new Date(now), ms: now, seconds: Math.floor(now / 1000) }

  return (
    <section className="tt-panel">
      <header className="tt-head">
        <div>
          <h2 className="tt-title">时间戳转换</h2>
          <p className="tt-desc">当前时区：{timezone}。时间戳自动识别 10 位秒与 13 位毫秒。</p>
        </div>
      </header>

      <div className="tt-now">
        <div className="tt-now__item">
          <span className="tt-time-label">当前秒级</span>
          <code className="tt-now__value">{current.seconds}</code>
          <CopyButton text={String(current.seconds)} />
        </div>
        <div className="tt-now__item">
          <span className="tt-time-label">当前毫秒</span>
          <code className="tt-now__value">{current.ms}</code>
          <CopyButton text={String(current.ms)} />
        </div>
      </div>

      <div className="tt-time-section">
        <label className="tt-field">
          <span className="tt-label">时间戳 → 时间</span>
          <input
            className="tt-input"
            value={timestamp}
            onChange={(event) => setTimestamp(event.target.value)}
            placeholder="例如 1735689600 或 1735689600000"
            inputMode="numeric"
          />
        </label>
        {typeof fromTimestamp === 'string' ? (
          <p className="tt-notice is-error">{fromTimestamp}</p>
        ) : fromTimestamp ? (
          <TimeRows parsed={fromTimestamp} />
        ) : null}
      </div>

      <div className="tt-time-section">
        <label className="tt-field">
          <span className="tt-label">时间 → 时间戳</span>
          <input
            className="tt-input"
            type="datetime-local"
            step={1}
            value={dateInput}
            onChange={(event) => setDateInput(event.target.value)}
          />
        </label>
        {typeof fromDate === 'string' ? (
          <p className="tt-notice is-error">{fromDate}</p>
        ) : fromDate ? (
          <div className="tt-time-grid">
            <div className="tt-time-item">
              <span className="tt-time-label">本地时间</span>
              <span className="tt-time-value">{formatLocal(fromDate.date)}</span>
            </div>
            <div className="tt-time-item">
              <span className="tt-time-label">秒级</span>
              <span className="tt-time-value">
                {fromDate.seconds}
                <CopyButton text={String(fromDate.seconds)} />
              </span>
            </div>
            <div className="tt-time-item">
              <span className="tt-time-label">毫秒</span>
              <span className="tt-time-value">
                {fromDate.ms}
                <CopyButton text={String(fromDate.ms)} />
              </span>
            </div>
            <div className="tt-time-item">
              <span className="tt-time-label">ISO 8601</span>
              <span className="tt-time-value">{fromDate.date.toISOString()}</span>
            </div>
            <div className="tt-time-item">
              <span className="tt-time-label">UTC</span>
              <span className="tt-time-value">{fromDate.date.toUTCString()}</span>
            </div>
          </div>
        ) : null}
      </div>

      <div className="tt-actions">
        <button type="button" className="ghost-button" onClick={() => setDateInput(toLocalInput(new Date()))}>
          使用当前时间
        </button>
        <button type="button" className="ghost-button" onClick={() => setTimestamp(String(Math.floor(Date.now() / 1000)))}>
          填入当前时间戳
        </button>
      </div>
    </section>
  )
}
