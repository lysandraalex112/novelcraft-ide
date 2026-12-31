import type { CSSProperties } from 'react'
import type { PaperTheme } from '../../../shared/authorPresets'
import type { IdeThemeOption } from '../../../shared/authorProfile'

const roles = ['shell', 'surface', 'c-low', 'c', 'c-high', 'c-top', 'on-surface', 'on-surface-2', 'primary', 'on-primary', 'p-cont', 'paper-bg'] as const
export const swatches = ['antigravity', 'tokyo', 'solarized', 'xuan', 'daylight', 'sakura'] as const
type Swatch = typeof swatches[number]
type Colors = readonly [string, string, string, string, string, string, string, string, string, string, string, string]
const builtins: Record<Exclude<PaperTheme, 'host'>, Colors> = {
  antigravity: ['#0e1013','#14171d','#181b22','#1d2129','#252a34','#2f3542','#e4e6eb','#a5acb8','#a8c7fa','#062e6f','#1b2d48','#181b21'],
  tokyo: ['#11121b','#171923','#1a1b26','#212331','#292d41','#343950','#cbd6ff','#a4aecb','#83adff','#142044','#23375a','#1a1b26'],
  solarized: ['#001b22','#002b36','#03313c','#073642','#10424d','#1b505a','#e1ecea','#a0babd','#5fd6cf','#003b39','#0d4a50','#002b36'],
  xuan: ['#eae1d2','#f7f1e5','#f1e9dc','#fcf8f0','#efe7d9','#e5dac8','#2b241e','#5e5347','#8f472b','#fff','#f2dfd3','#faf5eb'],
  daylight: ['#e9eef6','#f8fafd','#f0f4f9','#fff','#edf2f9','#e2e8f0','#1f1f1f','#444746','#0b57d0','#fff','#d3e3fd','#fff'],
  sakura: ['#e9e1ef','#faf6ff','#f4edf9','#fffbff','#efe8f5','#e3daed','#30273b','#61576e','#6b4da7','#fff','#eaddff','#fffbff'],
  ink: ['#101114','#191b20','#1e2025','#25272d','#2a2c32','#353840','#e4e5eb','#aeb2bb','#9dbbfa','#0b2b57','#23354e','#1e2025'],
  ivory: ['#e9eae9','#f6f6f4','#f1f2f1','#fff','#edeef0','#e1e3e7','#24262a','#545962','#365fa9','#fff','#dce7fa','#fff'],
  parchment: ['#dfd6c2','#f3ebd8','#ede4cf','#faf2df','#eee4d3','#e4d6bf','#33291e','#615441','#88511c','#fff','#f6dec3','#f3ebd8'],
}

function color(hex: string | undefined, fallback: string) {
  if (!hex || !/^#[0-9a-f]{3,4}$|^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(hex)) return fallback
  return hex.length <= 5 ? '#' + [...hex.slice(1, 4)].map(d => d + d).join('') : hex.slice(0, 7)
}
function luminance(hex: string) {
  const value = color(hex, '#14171d')
  return [1, 3, 5].reduce((s, i, j) => {
    const v = Number.parseInt(value.slice(i, i + 2), 16) / 255
    return s + [0.2126,0.7152,0.0722][j] * (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
  }, 0)
}
function contrast(a: string, b: string) {
  const x = luminance(a), y = luminance(b)
  return (Math.max(x, y) + .05) / (Math.min(x, y) + .05)
}
function readable(bg: string, preferred: string, ratio = 5) {
  return contrast(bg, preferred) >= ratio ? preferred : contrast(bg, '#fff') > contrast(bg, '#000') ? '#fff' : '#000'
}
function hostColors(host: IdeThemeOption): Colors {
  const base = host.kind === 'light' ? builtins.daylight : builtins.antigravity
  const bg = color(host.bg, base[1])
  const fg = readable(bg, color(host.fg, base[6]), 7)
  const fallback = luminance(bg) > .2 ? '#0b57d0' : '#a8c7fa'
  const accent = color(host.accent, fallback)
  const a = contrast(bg, accent) >= 4.5 ? accent : readable(bg, fallback, 4.5)
  const mix = (hue: string, pct: number) => 'color-mix(in srgb, ' + hue + ' ' + pct + '%, ' + bg + ')'
  const hc = host.kind === 'hc'
  return [color(host.side, bg), bg, mix(fg, 2), mix(fg, 4), mix(fg, 7), mix(fg, 12),
    fg, hc ? fg : mix(fg, 85), a, readable(a, '#fff', 4.5), mix(a, 12), bg]
}
export function paletteColors(name: PaperTheme, host?: IdeThemeOption): Colors {
  return name === 'host' ? (host ? hostColors(host) : builtins.antigravity) : builtins[name]
}
export function toneStyle(name: PaperTheme, host?: IdeThemeOption): CSSProperties {
  const tones = paletteColors(name, host)
  return {
    ...Object.fromEntries(roles.map((key, i) => ['--m3-' + key, tones[i]])),
    colorScheme: luminance(tones[1]) > .2 ? 'light' : 'dark',
  }
}
export function swatchStyle(name: Swatch | 'host', host?: IdeThemeOption) {
  const c = paletteColors(name, host)
  return { background: 'linear-gradient(' + c[11] + ' 50%, transparent 50%), linear-gradient(90deg, ' + c[0] + ' 50%, ' + c[8] + ' 50%)' }
}
