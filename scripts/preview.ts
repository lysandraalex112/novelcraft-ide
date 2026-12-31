import path from 'node:path'

const root = path.resolve(import.meta.dir, '..')
const source = path.join(root, 'packages', 'ui', 'dist', 'webview', 'index.html')
const preview = path.join(root, 'design', '墨枢.html')
await Bun.write(preview, Bun.file(source))
const dist = path.join(root, 'packages', 'vscode-ext', 'extension', 'dist')
await Bun.write(path.join(dist, 'editor.html'), Bun.file(source))
await Bun.write(
  path.join(dist, 'Material-Symbols-LICENSE.txt'),
  Bun.file(path.join(root, 'packages', 'ui', 'node_modules', '@material-symbols', 'svg-400', 'LICENSE')),
)
console.log('可直接打开', preview)
