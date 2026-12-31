export {
  chapterFromText,
  entryFromText,
  foreshadowingFromText as foreshadowing,
  patch,
  renameChapterHeader,
  withParagraphs as withLines,
} from '../../core/src/codec'
export { parseYamlMap as yamlMap } from '../../core/src/yaml'

export type UriLike = {
  scheme: string
  path: string
  fsPath: string
}

export function isUriLike(value: unknown): value is UriLike {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const rec = value as Record<string, unknown>
  return (
    typeof rec.scheme === 'string' &&
    rec.scheme.length > 0 &&
    typeof rec.path === 'string' &&
    typeof rec.fsPath === 'string'
  )
}

/**
 * Safely extracts a Uri-like target from VS Code command arguments.
 * Sidebar `view/title` buttons may invoke commands with non-Uri payloads (e.g. TreeItems or plain objects).
 */
export function extractUriLike<T extends UriLike>(arg: unknown, isInstance?: (v: unknown) => v is T): T | undefined {
  if (isInstance ? isInstance(arg) : isUriLike(arg)) return arg as T
  if (typeof arg === 'object' && arg !== null && !Array.isArray(arg)) {
    const resourceUri = (arg as Record<string, unknown>).resourceUri
    if (isInstance ? isInstance(resourceUri) : isUriLike(resourceUri)) {
      return resourceUri as T
    }
  }
  return undefined
}
