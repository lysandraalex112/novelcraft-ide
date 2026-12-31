import { expect, test } from 'bun:test'
import { contributes } from '../extension/package.json'

test('章节标题栏的平行对照和快照可直接使用，图标与宿主分栏、版本变更有区别', () => {
  const actions = contributes.menus['editor/title'].filter(
    item => item.when === 'activeCustomEditorId == novelcraft.chapterEditor' && item.group.startsWith('navigation@'),
  )
  const icons = new Map(actions.map(({ command }) => [
    command, contributes.commands.find(item => item.command === command)?.icon,
  ]))
  expect(icons.get('novelcraft.parallel')).toBe('$(diff-multiple)')
  expect(icons.get('novelcraft.snapshot')).toBe('$(history)')
  const reserved = ['$(split-horizontal)', '$(split-vertical)', '$(compare-changes)']
  expect(new Set([...reserved, ...icons.values()]).size).toBe(reserved.length + actions.length)
})
