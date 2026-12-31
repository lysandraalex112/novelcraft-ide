import { randomBytes } from 'node:crypto'
import { TextDecoder } from 'node:util'
import fs from 'node:fs'
import path from 'node:path'
import { splitFrontmatter, withoutAuthorNotes } from './codec'

const CHAPTER_HEADING = /^(?:#{1,3}[ \t]+)?第[零〇一二三四五六七八九十百千万两\d]+[章回节卷](?:[ \t　：:、.·—\-]|$)/u

const RESERVED_WIN_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

function tryDecode(
  bytes: Buffer,
  encoding: string,
  ignoreBOM: boolean,
): string | undefined {
  try {
    const text = new TextDecoder(encoding, { fatal: true, ignoreBOM }).decode(bytes)
    if (!text.trim() || text.includes('\0')) return undefined
    return text
  } catch {
    return undefined
  }
}

export function splitChapters(text: string): string[] {
  // Keep an existing YAML document intact. Splitting could detach its metadata.
  if (splitFrontmatter(text).header) return [text]
  // Find headings in the source itself so every original separator survives a split.
  const cuts = [0]
  let fence = ''
  let comment = false
  for (const m of text.matchAll(/^[^\r\n]+/gm)) {
    const trimmed = m[0].replace(/^\uFEFF/, '').trimStart()
    if (fence) {
      if (trimmed.trimEnd().startsWith(fence) && !trimmed.slice(fence.length).replaceAll(fence[0], '').trim()) fence = ''
      continue
    }
    if (!comment) {
      const marker = trimmed.match(/^(\x60{3,}|~{3,}|\$\$)/)?.[1]
      if (marker) {
        if (marker !== '$$' || !trimmed.slice(2).trimEnd().endsWith('$$')) fence = marker
        continue
      }
      if (CHAPTER_HEADING.test(trimmed) && m.index > 0 &&
          (cuts.length > 1 || text.slice(0, m.index).trim())) cuts.push(m.index)
    }
    for (const mark of trimmed.matchAll(/<!--|-->/g)) comment = mark[0] === '<!--'
  }
  return cuts.map((offset, i) => text.slice(offset, cuts[i + 1]))
}

export function describeManuscriptPart(raw: string): string {
  const { meta, body } = splitFrontmatter(raw)
  const title = typeof meta.title === 'string' ? withoutAuthorNotes(meta.title).trim() : ''
  const bodyText = withoutAuthorNotes(body).trim().replace(/^#+\s*/, '').replace(/\s+/g, ' ')
  const plain = [title, bodyText].filter(Boolean).join(' · ') || '（本章暂无正文）'
  const excerpt = Array.from(plain.slice(0, 88))
  return excerpt.length > 40 ? excerpt.slice(0, 40).join('') + '…' : plain
}

const EXCLUDED_DOC_RE = /^(readme|agents|license|changelog|contributing|项目说明|说明|使用说明)(?:[._ -]|$)/i

export function isExcludedManuscriptName(name: string): boolean {
  return name.startsWith('.') || EXCLUDED_DOC_RE.test(name)
}

export function previewManuscript(file: string) {
  const name = path.basename(file)
  if (
    !/\.(txt|md|markdown)$/i.test(name) ||
    isExcludedManuscriptName(name) ||
    path
      .resolve(file)
      .split(path.sep)
      .some((part) => part.startsWith('.')) ||
    !fs.lstatSync(file).isFile()
  )
    throw new Error('请选择正文文件，跳过项目说明和隐藏文件。')
  return decodeManuscript(fs.readFileSync(file))
}

export function decodeManuscript(bytes: Buffer) {
  const previews: { encoding: string; text: string; chapters: string[] }[] = []
  const push = (encoding: string, text: string | undefined) => {
    if (!text || previews.some((p) => p.text === text)) return
    previews.push({ encoding, text, chapters: splitChapters(text) })
  }

  const hasUtf16LeBom = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe
  const hasUtf16BeBom = bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff
  const hasUtf8Bom =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf

  if (hasUtf16LeBom) {
    push('utf-16le', tryDecode(bytes, 'utf-16le', false))
    if (previews.length > 0) return previews
  } else if (hasUtf16BeBom) {
    push('utf-16be', tryDecode(bytes, 'utf-16be', false))
    if (previews.length > 0) return previews
  } else if (hasUtf8Bom) {
    push('utf-8', tryDecode(bytes, 'utf-8', true))
    if (previews.length > 0) return previews
  }

  for (const encoding of ['utf-8', 'gb18030']) {
    push(encoding, tryDecode(bytes, encoding, true))
  }
  return previews
}

export function previewManuscriptBatch(files: string[]): {
  files: { path: string; name: string; encoding: string }[]
  chapters: string[]
  skipped: string[]
} {
  const valid: { path: string; name: string; encoding: string; text: string }[] = []
  const skipped: string[] = []
  const sorted = [...files].sort((a, b) =>
    path.basename(a).localeCompare(path.basename(b), 'zh-CN', { numeric: true }),
  )
  for (const file of sorted) {
    try {
      const previews = previewManuscript(file)
      if (!previews.length) {
        skipped.push(path.basename(file))
        continue
      }
      valid.push({
        path: file,
        name: path.basename(file),
        encoding: previews[0].encoding,
        text: previews[0].text,
      })
    } catch {
      skipped.push(path.basename(file))
    }
  }
  if (!valid.length) {
    throw new Error('所选文件中未包含可读取的正文文件（已跳过说明文档与隐藏文件）。')
  }
  return {
    files: valid.map(({ path: p, name, encoding }) => ({ path: p, name, encoding })),
    chapters: valid.map((v) => v.text),
    skipped,
  }
}

export function isValidImportTitle(title: string): boolean {
  return !!title && title === title.trim() && !title.startsWith('.') &&
    !RESERVED_WIN_NAME.test(title) && !/[<>:"/\\|?*\u0000-\u001f]|\.$/.test(title)
}

export function chapterDocument(chapter: string, i: number) {
  const id = 'ch-' + String(i + 1).padStart(4, '0')
  const heading = withoutAuthorNotes(chapter).replace(/^\uFEFF/, '').trimStart().split(/\r?\n/, 1)[0].replace(/^#+\s*/, '').slice(0, 48)
  const eol = chapter.match(/\r?\n/)?.[0] ?? '\n'
  const header = ['---', 'id: ' + id, 'title: ' + JSON.stringify(heading || id), 'order: ' + (i + 1), '---', ''].join(eol)
  const raw = splitFrontmatter(chapter).header
    ? chapter
    : (chapter.startsWith('\uFEFF') ? '\uFEFF' : '') + header + chapter.replace(/^\uFEFF/, '')
  return { id, raw }
}

export function importManuscript(
  parent: string,
  title: string,
  chapters: string[],
  options?: { writeFile?: typeof fs.writeFileSync },
) {
  if (!chapters.length || !isValidImportTitle(title)) throw new Error('请填写可用的新书名。')
  const root = path.join(parent, title)
  if (fs.existsSync(root)) {
    throw new Error(`目标目录已存在同名文件夹「${title}」，请更换新书名或保存位置。原件未改动。`)
  }
  const writeFile = options?.writeFile ?? fs.writeFileSync
  const staging = path.join(parent, `.novelcraft-import-${randomBytes(6).toString('hex')}`)
  fs.mkdirSync(staging)
  try {
    writeFile(path.join(staging, '.gitignore'), '.novel/cache/\n.novel/tasks/\n.novel/branches.yaml\n', {
      flag: 'wx',
    })
    const dir = path.join(staging, 'chapters', 'vol-01')
    fs.mkdirSync(dir, { recursive: true })
    for (const [i, chapter] of chapters.entries()) {
      const { id, raw } = chapterDocument(chapter, i)
      writeFile(path.join(dir, id + '.md'), raw, { flag: 'wx' })
    }
    writeFile(path.join(staging, 'book.yaml'), 'title: ' + JSON.stringify(title) + '\nkind: novel\n', {
      flag: 'wx',
    })
    fs.renameSync(staging, root)
    return root
  } catch (err) {
    try {
      fs.rmSync(staging, { recursive: true, force: true })
    } catch {
      /* Best-effort cleanup of staging directory. */
    }
    throw err
  }
}
