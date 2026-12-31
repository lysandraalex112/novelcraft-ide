type Replacement = { line: number; start: number; from: string; to: string }

// Apply offsets from right to left, validating against the same source. A
// changed or overlapping target aborts the whole batch instead of guessing.
export function applyReplacements(lines: string[], edits: Replacement[]) {
  const output = [...lines]
  let previousLine = -1,
    limit = 0
  for (const { line, start, from, to } of [...edits].sort((a, b) => a.line - b.line || b.start - a.start)) {
    const text = output[line]
    const end = start + from.length
    if (
      text === undefined ||
      start < 0 ||
      end > text.length ||
      !from ||
      (line === previousLine && end > limit) ||
      text.slice(start, end) !== from
    )
      return
    output[line] = text.slice(0, start) + to + text.slice(end)
    previousLine = line
    limit = start
  }
  return output
}
