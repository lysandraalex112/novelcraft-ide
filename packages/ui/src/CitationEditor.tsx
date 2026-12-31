import { useEffect, useRef, useState } from 'react'
import type { Entry } from '../../core/src/browser'
import { Check, Delete, PanelBottom, Source, X } from './symbols'
import { useTokenPosition, type TokenAnchor } from './useTokenPosition'

export type CitationEditorTarget = TokenAnchor & {
  raw: string
  entryIndex: number
  variantId?: string
  locator?: string
}

function extractCitationKey(raw: string, fallbackId?: string): string {
  const m = /^\[@([^#\]:\s]+)/.exec(raw.trim())
  return m?.[1] ?? fallbackId ?? ''
}

function buildPandocCitation(key: string, variantId: string, locator: string): string {
  const cleanVar = variantId.trim()
  const cleanLoc = locator.trim()
  if (cleanVar && cleanLoc) return `[@${key}#${cleanVar}:${cleanLoc}]`
  if (cleanVar) return `[@${key}#${cleanVar}]`
  if (cleanLoc) return `[@${key}:${cleanLoc}]`
  return `[@${key}]`
}

export function CitationEditor({
  target,
  entry,
  onApply,
  onDelete,
  onOpenTray,
  onCancel,
}: {
  target: CitationEditorTarget
  entry: Entry | undefined
  onApply(nextRaw: string): void
  onDelete(): void
  onOpenTray(variantId?: string): void
  onCancel(): void
}) {
  const [citeKey, setCiteKey] = useState(() => extractCitationKey(target.raw, entry?.id ?? entry?.name))
  const [variantId, setVariantId] = useState(target.variantId ?? '')
  const [locator, setLocator] = useState(target.locator ?? '')
  const [showSource, setShowSource] = useState(false)
  const [sourceDraft, setSourceDraft] = useState(target.raw)
  const [dirty, setDirty] = useState(false)

  const cardRef = useRef<HTMLDivElement>(null)
  const pos = useTokenPosition(cardRef, target, 8)

  function editSource(raw: string) {
    setSourceDraft(raw)
    setDirty(true)
    const fields = /^\[@([^\]#:\s]+)(?:#([^:\]]+))?(?::([^\]]+))?\]$/.exec(raw.trim())
    if (!fields) return
    setCiteKey(fields[1])
    setVariantId(fields[2]?.trim() ?? '')
    setLocator(fields[3]?.trim() ?? '')
  }

  const commitRef = useRef<() => void>(() => {})
  commitRef.current = () => {
    if (!dirty) {
      onCancel()
      return
    }
    const next = sourceDraft.trim()
    if (!next || next === target.raw) {
      onCancel()
      return
    }
    onApply(next)
  }

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (cardRef.current && e.target instanceof Node && cardRef.current.contains(e.target)) return
      commitRef.current()
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => window.removeEventListener('pointerdown', onPointerDown, true)
  }, [])

  return (
    <div
      ref={cardRef}
      className="citation-popover"
      role="dialog"
      aria-label="编辑引用角标"
      style={{ left: pos.left, top: pos.top }}
    >
      <header className="cite-pop-head">
        <div>
          <strong>{entry?.name ?? citeKey}</strong>
          {entry?.kind && <small>{entry.kind}</small>}
        </div>
        {entry && (
          <button
            type="button"
            className="quiet-link"
            onClick={() => {
              onCancel()
              onOpenTray(variantId || undefined)
            }}
          >
            <PanelBottom />
            展开考据
          </button>
        )}
      </header>

      {entry?.variants && entry.variants.length > 0 && (
        <div className="cite-pop-section">
          <span className="cite-pop-label">引用版本</span>
          <div className="cite-var-pills">
            {entry.variants.map((v) => {
              const active =
                variantId.toLowerCase() === v.id.toLowerCase() ||
                variantId.toLowerCase() === v.label.toLowerCase()
              return (
                <button
                  key={v.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    const variant = active ? '' : v.label
                    setVariantId(variant)
                    setSourceDraft(buildPandocCitation(citeKey, variant, locator))
                    setDirty(true)
                  }}
                >
                  {v.label}
                </button>
              )
            })}
          </div>
        </div>
      )}

      <label className="cite-pop-field">
        <span className="cite-pop-label">页码 / 节号定位</span>
        <input
          type="text"
          value={locator}
          placeholder="如 B131、第3节、表2"
          onChange={(e) => {
            setLocator(e.target.value)
            setSourceDraft(buildPandocCitation(citeKey, variantId, e.target.value))
            setDirty(true)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Enter') {
              e.preventDefault()
              commitRef.current()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              onCancel()
            }
          }}
        />
      </label>

      {showSource && (
        <label className="cite-pop-field">
          <span className="cite-pop-label">引用源码</span>
          <input
            type="text"
            className="cite-pop-source"
            value={sourceDraft}
            onChange={e => editSource(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'Enter') {
                e.preventDefault()
                commitRef.current()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                onCancel()
              }
            }}
          />
        </label>
      )}

      <div className="formula-footer">
        <button
          type="button"
          className="formula-source-toggle"
          aria-pressed={showSource}
          onClick={() => setShowSource(v => !v)}
        >
          <Source />
          <span>源码</span>
        </button>
        <div className="formula-footer-actions">
          <button type="button" className="formula-delete-btn" title="删除此引用" onClick={onDelete}>
            <Delete />
          </button>
          <button type="button" title="取消 (Esc)" onClick={onCancel}>
            <X />
          </button>
          <button type="button" className="primary formula-done-btn" onClick={() => commitRef.current()}>
            <Check />
            完成
          </button>
        </div>
      </div>
    </div>
  )
}
