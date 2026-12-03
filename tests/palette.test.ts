import { describe, expect, it } from 'vitest'
import { darkPalette, lightPalette, type Palette } from '../src/palette'

function channel(v: number): number {
  const c = v / 255
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16)
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const text: [keyof Palette, keyof Palette][] = [
  ['ink', 'paper'],
  ['ink', 'surface'],
  ['inkSoft', 'paper'],
  ['inkSoft', 'surface'],
  ['inkFaint', 'surface'],
  ['inkFaint', 'paper'],
  ['accent', 'surface'],
  ['accent', 'paper'],
  ['accent', 'barTint'],
  ['barDeep', 'barTint'],
  ['white', 'bar'],
  ['onSeal', 'seal'],
  ['seal', 'surface'],
  ['seal', 'sealTint'],
  ['ok', 'okTint'],
  ['ochre', 'ochreTint'],
  ['onOk', 'ok'],
  ['onOchre', 'ochre'],
  ['white', 'navy'],
]

describe('palettes', () => {
  it('define the same tokens', () => {
    expect(Object.keys(darkPalette).sort()).toEqual(Object.keys(lightPalette).sort())
  })

  for (const [name, palette] of [['light', lightPalette], ['dark', darkPalette]] as const) {
    for (const [fg, bg] of text) {
      it(`${name}: ${fg} on ${bg} is readable`, () => {
        expect(contrast(palette[fg] as string, palette[bg] as string)).toBeGreaterThanOrEqual(4.5)
      })
    }
  }

  it('keeps the page surfaces distinct in dark mode', () => {
    expect(contrast(darkPalette.surface, darkPalette.paper)).toBeGreaterThan(1.05)
    expect(contrast(darkPalette.line, darkPalette.surface)).toBeGreaterThan(1.1)
  })
})
