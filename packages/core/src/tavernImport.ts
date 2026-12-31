// Pure browser+Node SillyTavern Character Card (V1/V2/V3 JSON & PNG) and Lorebook parser.
// Sanitizes RP macros and drops prompt-injection fields before emitting clean NovelCraft entity cards.
import { resemblesCredential } from './authorPrivacy'
import { isRecord } from './types'

export type TavernImportedCard = {
  kind: 'character' | 'concept'
  name: string
  aliases: string[]
  summary: string
  state: Record<string, string>
  body: string
}

export type TavernImportResult =
  | { ok: true; sourceKind: 'character' | 'lorebook'; cards: TavernImportedCard[]; droppedFields: string[] }
  | { ok: false; message: string }

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function decodeBase64ToUtf8(b64: string): string | undefined {
  try {
    const clean = b64.replace(/\s+/g, '')
    if (!clean || !/^[A-Za-z0-9+/=_-]+$/.test(clean)) return undefined
    const binary = atob(clean.replace(/-/g, '+').replace(/_/g, '/'))
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return undefined
  }
}

export function parseTavernPngBytes(bytes: Uint8Array): string | undefined {
  if (bytes.length < 24) return undefined
  for (let i = 0; i < PNG_MAGIC.length; i++) {
    if (bytes[i] !== PNG_MAGIC[i]) return undefined
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const latin1 = new TextDecoder('latin1')
  let offset = 8
  let fallback: string | undefined
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false)
    const type = latin1.decode(bytes.subarray(offset + 4, offset + 8))
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > bytes.length) break
    if (type === 'tEXt' || type === 'iTXt') {
      const chunk = bytes.subarray(dataStart, dataEnd)
      const nul = chunk.indexOf(0)
      if (nul > 0) {
        const keyword = latin1.decode(chunk.subarray(0, nul)).toLowerCase()
        if (keyword === 'ccv3' || keyword === 'chara') {
          let payloadBytes = chunk.subarray(nul + 1)
          if (type === 'iTXt') {
            // Skip compressionFlag(1), compressionMethod(1), languageTag\0, translatedKeyword\0
            if (payloadBytes.length < 4 || payloadBytes[0] !== 0) {
              offset = dataEnd + 4
              continue
            }
            const langEnd = payloadBytes.indexOf(0, 2)
            if (langEnd < 0) { offset = dataEnd + 4; continue }
            const transEnd = payloadBytes.indexOf(0, langEnd + 1)
            if (transEnd < 0) { offset = dataEnd + 4; continue }
            payloadBytes = payloadBytes.subarray(transEnd + 1)
          }
          const decoded = decodeBase64ToUtf8(latin1.decode(payloadBytes))
          if (decoded) {
            if (keyword === 'ccv3') return decoded
            fallback ??= decoded
          }
        }
      }
    }
    if (type === 'IEND') break
    offset = dataEnd + 4
  }
  return fallback
}

function cleanText(raw: unknown, charName: string): string {
  if (typeof raw !== 'string') return ''
  if (raw.length > 32000) throw new RangeError()
  const result = raw
    .replace(/\r\n?/g, '\n')
    .replace(/\{\{\s*char\s*\}\}/gi, () => charName || '角色')
    .replace(/\{\{\s*user\s*\}\}/gi, '对方')
    .replace(/\{\{\s*original\s*\}\}/gi, '')
    .trim()
  if (result.length > 32000) throw new RangeError()
  return result
}

function safeName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback
  const cleaned = raw
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
  return cleaned || fallback
}

function extractLoreEntries(rawBook: unknown, charName: string): TavernImportedCard[] {
  const cards: TavernImportedCard[] = []
  const rawEntries =
    isRecord(rawBook) && (Array.isArray(rawBook.entries) || isRecord(rawBook.entries))
      ? Array.isArray(rawBook.entries)
        ? rawBook.entries
        : Object.values(rawBook.entries)
      : undefined
  if (!rawEntries) return cards
  for (let i = 0; i < rawEntries.length; i++) {
    const entry = rawEntries[i]
    if (!isRecord(entry) || entry.disable === true || entry.enabled === false) continue
    const content = cleanText(entry.content, charName)
    if (!content) continue
    if (cards.length === 60) throw new RangeError()
    const keys = Array.isArray(entry.keys)
      ? entry.keys.filter((k): k is string => typeof k === 'string' && Boolean(k.trim())).map(k => k.trim())
      : Array.isArray(entry.key)
        ? entry.key.filter((k): k is string => typeof k === 'string' && Boolean(k.trim())).map(k => k.trim())
        : []
    const title = safeName(entry.comment || entry.name || keys[0], `世界书词条-${i + 1}`)
    const aliases = [...new Set(keys.map(k => safeName(k, '')).filter(k => k && k !== title))].slice(0, 8)
    cards.push({
      kind: 'concept',
      name: title,
      aliases,
      summary: content.split('\n')[0].slice(0, 80),
      state: {},
      body: content,
    })
  }
  return cards
}

export function parseTavernAsset(fileName: string, bytes: Uint8Array): TavernImportResult {
  try {
    return parseAsset(fileName, bytes)
  } catch (error) {
    return { ok: false, message: error instanceof RangeError
      ? '一次最多导入 60 条启用的世界书词条，单项正文最多 32000 字符。请拆分后重试。'
      : '无法读取角色卡，请检查文件是否为有效的 UTF-8 或带角色信息的 PNG。' }
  }
}

function parseAsset(fileName: string, bytes: Uint8Array): TavernImportResult {
  if (bytes.length === 0 || bytes.length > 8 * 1024 * 1024) {
    return { ok: false, message: '文件为空或超过 8 MB 限制。' }
  }
  const lower = fileName.toLowerCase()
  let jsonText: string | undefined
  if (lower.endsWith('.png')) {
    jsonText = parseTavernPngBytes(bytes)
    if (!jsonText) return { ok: false, message: '该 PNG 图片中未找到有效的酒馆角色卡（chara / ccv3）元数据。' }
  } else if (lower.endsWith('.json')) {
    jsonText = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } else {
    return { ok: false, message: '仅支持 .json 或 .png 格式的酒馆角色卡与世界书。' }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    return { ok: false, message: '无法解析 JSON 数据，请确认文件未损坏。' }
  }
  if (!isRecord(parsed)) return { ok: false, message: '不支持的文件结构。' }
  // Check the decoded values as well as the transport representation. A key
  // written using JSON escapes must not become ordinary card text.
  const normalized = JSON.stringify(parsed)
  if (resemblesCredential(jsonText) || resemblesCredential(normalized) ||
      /"(?:api[_-]?key|access[_-]?token|private[_-]?key|password|authorization|密钥|口令)"\s*:/i.test(normalized)) {
    return { ok: false, message: '检测到疑似密钥或凭据内容，已拒绝导入。' }
  }

  const droppedFields: string[] = []
  // Standalone World Info / Lorebook JSON
  if (isRecord(parsed.entries) || Array.isArray(parsed.entries)) {
    const cards = extractLoreEntries(parsed, '')
    if (!cards.length) return { ok: false, message: '世界书中没有可用的未禁用词条。' }
    return { ok: true, sourceKind: 'lorebook', cards, droppedFields }
  }

  // Character Card V2 / V3 (`data` envelope) or V1 flat structure
  const data = isRecord(parsed.data) ? parsed.data : parsed
  const name = safeName(data.name ?? parsed.name, '')
  if (!name) return { ok: false, message: '未找到角色名称，请确认是有效的角色卡或世界书。' }

  for (const unsafe of ['system_prompt', 'post_history_instructions', 'jailbreak', 'extensions']) {
    if (unsafe in data && data[unsafe]) droppedFields.push(unsafe)
  }

  const desc = cleanText(data.description, name)
  const personality = cleanText(data.personality, name)
  const scenario = cleanText(data.scenario, name)
  const firstMes = cleanText(data.first_mes, name)
  const creatorNotes = cleanText(data.creator_notes, name)
  const mesExample = cleanText(data.mes_example, name)
  const tags = Array.isArray(data.tags)
    ? data.tags.filter((t): t is string => typeof t === 'string' && Boolean(t.trim())).slice(0, 6).map(tag => safeName(tag, '')).filter(Boolean)
    : []

  const sections: string[] = []
  if (desc) sections.push(`## 人物档案\n\n${desc}`)
  if (personality) sections.push(`## 性格与处事\n\n${personality}`)
  if (scenario) sections.push(`## 背景处境\n\n${scenario}`)
  if (mesExample) sections.push(`## 台词口吻示例\n\n${mesExample}`)
  if (firstMes) sections.push(`## 开场白参考\n\n${firstMes}`)
  if (creatorNotes) sections.push(`## 作者备注\n\n${creatorNotes}`)

  const state: Record<string, string> = {}
  if (tags.length) state['标签'] = tags.join(' / ')
  if (personality) state['核心性情'] = personality.split(/[\n。；]/)[0].slice(0, 48)

  const mainCard: TavernImportedCard = {
    kind: 'character',
    name,
    aliases: [],
    summary: (personality || desc || scenario).split('\n')[0].slice(0, 80),
    state,
    body: sections.join('\n\n') || `${name} 的基础设定（自酒馆角色卡导入）。`,
  }

  const embedded = extractLoreEntries(data.character_book, name)
  return {
    ok: true,
    sourceKind: 'character',
    cards: [mainCard, ...embedded],
    droppedFields,
  }
}
