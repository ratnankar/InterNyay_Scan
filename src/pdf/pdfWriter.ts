// Minimal PDF writer: every page is one JPEG stored byte-for-byte (DCTDecode), so nothing is
// re-sampled or re-compressed on the way into the PDF, unlike printing HTML through a web view.

export type JpegPage = { bytes: Uint8Array; width: number; height: number }

// Page width in points (A4 width). The height follows each picture's own proportions.
export const PDF_PAGE_WIDTH = 595

// Number of colour channels of a JPEG (1 = grey, 3 = RGB, 4 = CMYK), read from its frame header.
export function jpegComponents(bytes: Uint8Array): number {
  let i = 2
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i++
      continue
    }
    const marker = bytes[i + 1]
    if (marker === 0xff) {
      i++
      continue
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2
      continue
    }
    const length = (bytes[i + 2] << 8) | bytes[i + 3]
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    if (isFrame) return bytes[i + 9]
    i += 2 + length
  }
  return 3
}

const colorSpace = (n: number) => (n === 1 ? '/DeviceGray' : n === 4 ? '/DeviceCMYK' : '/DeviceRGB')

export function buildJpegPdf(pages: JpegPage[]): Uint8Array {
  if (pages.length === 0) throw new Error('There are no pages to export.')
  const encoder = new TextEncoder()
  const chunks: Uint8Array[] = []
  const offsets: number[] = []
  let length = 0
  const push = (chunk: Uint8Array | string) => {
    const data = typeof chunk === 'string' ? encoder.encode(chunk) : chunk
    chunks.push(data)
    length += data.length
  }

  // Object numbers: 1 = catalog, 2 = page tree, then three objects per page (page, content, image).
  const pageObj = (i: number) => 3 + i * 3
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
  const begin = (n: number) => {
    offsets[n] = length
    push(`${n} 0 obj\n`)
  }

  begin(1)
  push('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')
  begin(2)
  push(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] >>\nendobj\n`)

  pages.forEach((page, i) => {
    const w = PDF_PAGE_WIDTH
    const h = Math.max(1, Math.round((PDF_PAGE_WIDTH * page.height) / page.width))
    const n = pageObj(i)
    begin(n)
    push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>\nendobj\n`)
    const content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`
    begin(n + 1)
    push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`)
    begin(n + 2)
    push(`<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace ${colorSpace(jpegComponents(page.bytes))} /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.bytes.length} >>\nstream\n`)
    push(page.bytes)
    push('\nendstream\nendobj\n')
  })

  const count = pageObj(pages.length - 1) + 3
  const xref = length
  let table = `xref\n0 ${count}\n0000000000 65535 f \n`
  for (let n = 1; n < count; n++) table += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`
  push(table)
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)

  const out = new Uint8Array(length)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }
  return out
}
