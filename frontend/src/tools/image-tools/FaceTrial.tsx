import { useEffect, useRef, useState } from 'react'
import type { Source } from './formats'
import { exportFaces, facePreview } from './face-preview'

function Crop({ pixels, label }: { pixels: HTMLCanvasElement; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => { ref.current?.getContext('2d')?.drawImage(pixels, 0, 0) }, [pixels])
  return <figure><canvas ref={ref} width={pixels.width} height={pixels.height} aria-label={label} /><figcaption>{label}</figcaption></figure>
}

export default function FaceTrial({ source }: { source: Source }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<Awaited<ReturnType<typeof facePreview>> | null>(null)
  const [selected, setSelected] = useState<number[]>([])
  const job = useRef<AbortController | null>(null)
  useEffect(() => () => job.current?.abort(), [])
  async function run(download: boolean) {
    if (job.current) return
    const ctl = new AbortController()
    job.current = ctl
    setBusy(true); setError('')
    try {
      if (download && result) {
        const blob = await exportFaces(source, result.choices.filter(c => selected.includes(c.number)))
        ctl.signal.throwIfAborted()
        const a = document.createElement('a')
        a.href = URL.createObjectURL(blob); a.download = `${source.file.name.replace(/\.[^.]+$/, '')}-人脸增强-2x.png`
        document.body.appendChild(a); a.click(); a.remove()
        setTimeout(() => URL.revokeObjectURL(a.href), 30000)
      } else {
        const next = await facePreview(source, ctl.signal)
        ctl.signal.throwIfAborted()
        setResult(next); setSelected([])
      }
    } catch (e) { if (!ctl.signal.aborted) setError(e instanceof Error ? e.message : '增强未完成，原图未改动。') }
    finally { if (job.current === ctl) { job.current = null; if (!ctl.signal.aborted) setBusy(false) } }
  }
  return <details className="it-face"><summary>老照片人脸增强 · 试用</summary>
    <p>仅点击下方按钮才会发送当前原图到本站服务器。只微调五官附近的明暗细节，默认保留每张原脸。</p>
    {!result && <button className="ghost-button" disabled={busy} onClick={() => void run(false)}>{busy ? '正在准备逐脸对照…' : '发送原图并预览人脸'}</button>}
    {busy && !result && <button className="link-button" onClick={() => { job.current?.abort(); job.current=null; setBusy(false) }}>取消等待</button>}
    {result && <>
      <p role="status">检测到 {result.detected} 张脸，可对照 {result.choices.length} 张。{result.choices.length ? '请检查眼形、嘴角和表情，仅勾选仍像本人的结果。' : '没有足够可靠的增强结果，保留原图。'}</p>
      {result.choices.map(c => <div key={c.number}><div className="it-face-pair"><Crop pixels={c.before} label="原脸 · 普通放大" /><Crop pixels={c.after} label="保守增强" /></div>
        <label><input type="checkbox" disabled={busy} checked={selected.includes(c.number)} onChange={e => setSelected(e.target.checked ? [...selected,c.number] : selected.filter(n => n !== c.number))} />采用第 {c.number} 张脸的增强</label></div>)}
      {!!result.choices.length && <button className="primary-button" disabled={busy || !selected.length} onClick={() => void run(true)}>下载 2× PNG 副本（已选 {selected.length} 张脸）</button>}
    </>}
    {error && <p role="alert" className="it-error">{error}</p>}
  </details>
}
