import { describe, expect, it } from 'vitest'
import { buildJpegPdf, jpegComponents } from '../src/pdf/pdfWriter'

// A tiny but structurally valid JPEG header: SOI, SOF0 (3 components), EOI.
const jpeg = (components: number) =>
  new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x10, 0x00, 0x10, components, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9])

describe('pdfWriter', () => {
  it('reads the colour channels of a JPEG', () => {
    expect(jpegComponents(jpeg(3))).toBe(3)
    expect(jpegComponents(jpeg(1))).toBe(1)
  })

  it('stores each picture untouched, one per page', () => {
    const pdf = buildJpegPdf([
      { bytes: jpeg(3), width: 1000, height: 1400 },
      { bytes: jpeg(1), width: 1000, height: 1400 },
    ])
    const text = new TextDecoder('latin1').decode(pdf)
    expect(text.startsWith('%PDF-1.4')).toBe(true)
    expect(text).toContain('/Count 2')
    expect(text).toContain('/Filter /DCTDecode')
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true)
  })

  it('refuses an empty export', () => {
    expect(() => buildJpegPdf([])).toThrow()
  })
})
