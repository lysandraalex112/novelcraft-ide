import { createEntryMatcher } from './matcher'
import type { Chapter, ChapterMention, Entry, LogicChainView, LogicNodeLink } from './types'

const RELATION_LABELS: Record<string, string> = {
  dependsOn: '依赖前提',
  supports: '支撑论据',
  contradicts: '冲突 / 商榷',
  refines: '修正 / 演化',
  cites: '引自原典 / 数据',
  resolves: '回收 / 证毕',
}

export function relationLabel(kind: string): string {
  return RELATION_LABELS[kind] ?? '关联'
}

/**
 * Zero-schema-tax knowledge graph & logic chain builder:
 * 1. Auto-discovers all chapter mentions, explicit citations, and paragraph co-occurrences;
 * 2. Integrates data-file provenance (`dataBindings` / `generatedBy`);
 * 3. Integrates optional explicit logical edges (`dependsOn`, `supports`, `contradicts`, `refines`, `cites`, `resolves`);
 * 4. Detects dependency cycles (`hasCycle`).
 */
export function buildLogicChainFromHits(
  entryIndex: number,
  entries: Entry[],
  mentions: ChapterMention[],
  cooccurCounts: Map<number, { count: number; chapterId: string; sourcePath?: string; line: number }>,
  providedMatcher?: ReturnType<typeof createEntryMatcher>,
): LogicChainView {
  const target = entries[entryIndex]
  if (!target) {
    return {
      entryIndex,
      upstream: [],
      downstream: [],
      conflicts: [],
      cooccurrences: [],
      mentions: [],
      hasCycle: false,
    }
  }

  const matcher = providedMatcher ?? createEntryMatcher(entries)
  const upstream: LogicNodeLink[] = []
  const downstream: LogicNodeLink[] = []
  const conflicts: LogicNodeLink[] = []
  const cooccurrences: LogicNodeLink[] = []

  // 1. Data bindings & script provenance automatically act as upstream evidence
  for (const b of target.dataBindings ?? []) {
    const valText =
      b.liveValue !== undefined
        ? `${b.liveValue}${b.unit ? ' ' + b.unit : ''}`
        : b.value !== undefined
          ? `${b.value}${b.unit ? ' ' + b.unit : ''}`
          : '待读取'
    upstream.push({
      kind: 'cites',
      entryIndex: null,
      label: `${b.label ?? b.key} = ${valText}`,
      detail: `${b.file}#${b.key}${b.generatedBy ? ` · 脚本 ${b.generatedBy}` : ''}`,
    })
  }

  // 2. Explicit outgoing relations on this entry
  for (const rel of target.relations ?? []) {
    const resolvedAll = matcher.resolveAllKeys(rel.target)
    const isAmbiguous = resolvedAll.length > 1
    const resolved = resolvedAll.length === 1 ? resolvedAll[0] : -1
    const other = resolved >= 0 ? entries[resolved] : undefined
    const baseDetail = rel.label ?? relationLabel(rel.kind)
    const node: LogicNodeLink = {
      kind: rel.kind,
      entryIndex: resolved >= 0 ? resolved : null,
      label: other ? `${other.name}（${other.kind}）` : rel.target,
      detail: isAmbiguous ? `${baseDetail}（存在同名歧义，请改用唯一编号）` : baseDetail,
    }
    if (rel.kind === 'contradicts') {
      conflicts.push(node)
    } else if (rel.kind === 'dependsOn' || rel.kind === 'cites' || rel.kind === 'refines') {
      upstream.push(node)
    } else {
      downstream.push(node)
    }
  }

  // 3. Explicit incoming relations from other entries + implicit mentions inside other entries' text
  entries.forEach((other, idx) => {
    if (idx === entryIndex) return
    let linkedExplicitly = false
    for (const rel of other.relations ?? []) {
      const resolvedAll = matcher.resolveAllKeys(rel.target)
      if (resolvedAll.length === 1 && resolvedAll[0] === entryIndex) {
        linkedExplicitly = true
        const node: LogicNodeLink = {
          kind: rel.kind,
          entryIndex: idx,
          label: `${other.name}（${other.kind}）`,
          detail: rel.label ?? `${relationLabel(rel.kind)}（指向本条）`,
        }
        if (rel.kind === 'contradicts') {
          conflicts.push(node)
        } else if (rel.kind === 'dependsOn' || rel.kind === 'cites' || rel.kind === 'refines') {
          downstream.push(node)
        } else {
          upstream.push(node)
        }
      }
    }
    if (!linkedExplicitly) {
      const textBlob = [other.detail, ...(other.variants?.map((v) => v.text) ?? [])].join('\n')
      const hits = matcher.scanLine(textBlob)
      if (hits.some((h) => !h.broken && (h.index === entryIndex || h.candidateIndices?.includes(entryIndex)))) {
        downstream.push({
          kind: 'backlink',
          entryIndex: idx,
          label: `${other.name}（${other.kind}）`,
          detail: '词条正文中引用了本概念',
        })
      }
    }
  })

  // 4. Separate paragraph co-occurrences as association clues (never mixed into explicit dependencies)
  const existingPeerIndices = new Set(
    [...upstream, ...downstream, ...conflicts]
      .map((n) => n.entryIndex)
      .filter((i): i is number => i !== null),
  )
  const topPeers = [...cooccurCounts.entries()]
    .filter(([idx]) => !existingPeerIndices.has(idx) && entries[idx])
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 6)

  for (const [peerIdx, info] of topPeers) {
    const peer = entries[peerIdx]
    cooccurrences.push({
      kind: 'cooccur',
      entryIndex: peerIdx,
      label: `${peer.name}（${peer.kind}）`,
      detail: `同段共现 ${info.count} 次`,
      sourcePath: info.sourcePath,
      chapterId: info.chapterId,
      line: info.line,
    })
  }

  // 5. Cycle detection over `dependsOn` / `refines` / `cites`
  const visited = new Set<number>()
  function dfs(cur: number): boolean {
    if (cur === entryIndex && visited.size > 0) return true
    if (visited.has(cur)) return false
    visited.add(cur)
    const e = entries[cur]
    if (!e?.relations) return false
    for (const r of e.relations) {
      if (r.kind !== 'dependsOn' && r.kind !== 'refines' && r.kind !== 'cites') continue
      const next = matcher.resolveKey(r.target)
      if (next >= 0 && dfs(next)) return true
    }
    return false
  }
  const hasCycle = dfs(entryIndex)

  return {
    entryIndex,
    upstream,
    downstream,
    conflicts,
    cooccurrences,
    mentions,
    hasCycle,
  }
}

export function buildLogicChain(
  entryIndex: number,
  entries: Entry[],
  chapters: Pick<Chapter, 'refLinks' | 'id' | 'title' | 'paragraphs' | 'sourcePath'>[],
): LogicChainView {
  const target = entries[entryIndex]
  if (!target) {
    return {
      entryIndex,
      upstream: [],
      downstream: [],
      conflicts: [],
      cooccurrences: [],
      mentions: [],
      hasCycle: false,
    }
  }

  const matcher = createEntryMatcher(entries)
  const mentions: ChapterMention[] = []
  const cooccurCounts = new Map<number, { count: number; chapterId: string; sourcePath?: string; line: number }>()

  for (const ch of chapters) {
    ch.paragraphs.forEach((para, line) => {
      if (!para.trim()) return
      const hits = matcher.scanLine(para, ch.refLinks).filter((h) => !h.broken && h.index >= 0)
      const selfHits = hits.filter(
        (h) => h.index === entryIndex || (h.candidateIndices?.includes(entryIndex) ?? false),
      )
      if (selfHits.length === 0) return

      const primary =
        selfHits.find((h) => h.explicit && !h.candidateIndices?.length) ??
        selfHits.find((h) => !h.candidateIndices?.length) ??
        selfHits.find((h) => h.explicit) ??
        selfHits[0]
      mentions.push({
        sourcePath: ch.sourcePath,
        chapterId: ch.id,
        chapterTitle: ch.title,
        line,
        start: primary.start,
        length: primary.length,
        excerpt: para.length > 78 ? para.slice(0, 78) + '…' : para,
        explicit: primary.explicit,
        ambiguous: Boolean(primary.candidateIndices && primary.candidateIndices.length > 1),
        variantId: primary.variantId,
        locator: primary.locator,
      })

      const uniquePeers = new Set<number>()
      for (const h of hits) {
        const list = h.candidateIndices ?? [h.index]
        for (const peer of list) {
          if (peer >= 0 && peer !== entryIndex) uniquePeers.add(peer)
        }
      }
      for (const peer of uniquePeers) {
        const cur = cooccurCounts.get(peer)
        if (cur) cur.count++
        else cooccurCounts.set(peer, { count: 1, chapterId: ch.id, sourcePath: ch.sourcePath, line })
      }
    })
  }

  return buildLogicChainFromHits(entryIndex, entries, mentions, cooccurCounts, matcher)
}
