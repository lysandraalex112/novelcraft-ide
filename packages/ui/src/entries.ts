import { createContext, useContext } from 'react'
import { createEntryMatcher } from '../../core/src/browser'
import type { Entry } from './book'

export const Entries = createContext<Entry[]>([])
export const useEntries = () => useContext(Entries)

export function kindOf(entry: Entry): 'person' | 'thread' | 'canon' | 'data' {
  if (entry.category === 'data' || entry.kind === '实验数据' || entry.dataBindings?.length) return 'data'
  if (entry.kind === '人物' || entry.kind === '概念' || entry.category === 'character' || entry.category === 'concept') {
    return 'person'
  }
  if (entry.kind === '伏笔' || entry.kind === '命题' || entry.category === 'foreshadowing' || entry.category === 'proposition') {
    return 'thread'
  }
  return 'canon'
}

export function scanCitations(entries: Entry[]) {
  const matcher = createEntryMatcher(entries)
  return (line: string, refLinks?: Record<string, string>) => matcher.scanLine(line, refLinks)
}

export function dictionary(entries: Entry[]) {
  const matcher = createEntryMatcher(entries)
  return (line: string) =>
    matcher
      .scanLine(line)
      .filter((h) => h.index >= 0)
      .map(({ start, length, index }) => ({ start, length, index }))
}

export function findEntry(text: string, entries: Entry[]) {
  const hit = createEntryMatcher(entries).scanLine(text).find((h) => h.index >= 0)
  return hit ? hit.index : -1
}
