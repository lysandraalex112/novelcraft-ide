import { describe, expect, test } from 'bun:test'
import { createBrowserBridge } from '../src/bridge/hostBridge'
import { connect, type Session } from '../src/bridge/ide'
import type { HostEvent, ViewEvent } from '../../shared/protocol'

describe('0.9.0 UI 墨枢书架浏览器模拟与 IDE 表面桥接', () => {
  test('浏览器模拟宿主提供两部作品、置顶与色标切换并触发作品切换', () => {
    const store = new Map<string, string>()
    const origLocalStorage = globalThis.localStorage
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    })
    try {
      let switchedTo: string | undefined
      const bridge = createBrowserBridge('novel', (preset) => {
        switchedTo = preset
      })
      const initial = bridge.buildBookshelfState!()
      expect(initial.books.length).toBe(2)
      expect(initial.books[0].title).toBe('青云问道')
      expect(initial.books[0].isActive).toBe(true)

      const firstAccent = initial.books[1].accent
      bridge.performBookshelfAction!('cycleAccent', { bookKey: 'preview:scholarly' })
      bridge.performBookshelfAction!('togglePin', { bookKey: 'preview:scholarly' })
      const updated = bridge.buildBookshelfState!()
      const scholar = updated.books.find((b) => b.bookKey === 'preview:scholarly')!
      expect(scholar.pinned).toBe(true)
      expect(scholar.accent).not.toBe(firstAccent)

      bridge.performBookshelfAction!('focus', { bookKey: 'preview:scholarly' })
      expect(switchedTo).toBe('scholarly')
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        writable: true,
        value: origLocalStorage,
      })
    }
  })

  test('IDE bookshelf 表面接收 bookshelfState 并发送 bookshelfAction', () => {
    const posted: ViewEvent[] = []
    let listener: ((ev: MessageEvent<unknown>) => void) | undefined
    const origDoc = globalThis.document
    const origWin = globalThis.window
    const origAcquire = (globalThis as Record<string, unknown>).acquireVsCodeApi

    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: {
        getElementById: () => ({ dataset: { surface: 'bookshelf' } }),
        querySelector: () => null,
      },
    })
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        addEventListener: (name: string, fn: (ev: MessageEvent<unknown>) => void) => {
          if (name === 'message') listener = fn
        },
        removeEventListener: () => {},
      },
    })
    ;(globalThis as Record<string, unknown>).acquireVsCodeApi = () => ({
      postMessage: (m: ViewEvent) => posted.push(m),
      getState: () => undefined,
      setState: () => {},
    })

    try {
      let latestSession: Session | undefined
      connect((session) => {
        latestSession = session
      })
      expect(posted).toEqual([{ type: 'ready' }])

      const ev: HostEvent = {
        type: 'bookshelfState',
        state: {
          books: [
            {
              bookKey: 'd:\\books\\a',
              rootPath: 'D:\\Books\\A',
              title: '沧海遗珠',
              kind: 'novel',
              monogram: '沧',
              accent: 'cobalt',
              pinned: true,
              isActive: true,
              isMounted: true,
              canDetach: false,
              exists: true,
              lastOpenedAt: 10,
            },
          ],
          mountedCount: 1,
          missingCount: 0,
        },
        notice: '已同步书架',
      }
      listener?.({ data: ev } as MessageEvent<unknown>)
      expect(latestSession?.surface).toBe('bookshelf')
      expect(latestSession?.bookshelfBridge?.state.books[0].title).toBe('沧海遗珠')
      expect(latestSession?.notice).toBe('已同步书架')

      latestSession?.bookshelfBridge?.perform('cycleAccent', {
        bookKey: 'd:\\books\\a',
        rootPath: 'D:\\Books\\A',
      })
      expect(posted[1]).toEqual({
        type: 'bookshelfAction',
        action: 'cycleAccent',
        bookKey: 'd:\\books\\a',
        rootPath: 'D:\\Books\\A',
      })
    } finally {
      Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: origDoc })
      Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: origWin })
      if (origAcquire === undefined) delete (globalThis as Record<string, unknown>).acquireVsCodeApi
      else (globalThis as Record<string, unknown>).acquireVsCodeApi = origAcquire
    }
  })
})
