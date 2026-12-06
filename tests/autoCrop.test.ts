import { describe, expect, it } from 'vitest'
import { findDocumentQuad, rgbaToGray } from '../src/imaging/autoCrop'

function scene(width: number, height: number, inside: (x: number, y: number) => boolean): Uint8Array {
  const gray = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) gray[y * width + x] = inside(x, y) ? 225 : 40
  }
  return gray
}

describe('findDocumentQuad', () => {
  it('finds a bright rectangle on a dark background', () => {
    const w = 200
    const h = 280
    const gray = scene(w, h, (x, y) => x >= 30 && x <= 170 && y >= 40 && y <= 240)
    const q = findDocumentQuad(gray, w, h)
    expect(q).not.toBeNull()
    expect(q![0].x).toBeCloseTo(30, -1)
    expect(q![0].y).toBeCloseTo(40, -1)
    expect(q![2].x).toBeCloseTo(170, -1)
    expect(q![2].y).toBeCloseTo(240, -1)
  })

  it('finds the corners of a skewed page', () => {
    const w = 200
    const h = 280
    const gray = scene(w, h, (x, y) => {
      const left = 30 + (y - 30) * 0.1
      const right = 180 - (y - 30) * 0.05
      return y >= 30 && y <= 250 && x >= left && x <= right
    })
    const q = findDocumentQuad(gray, w, h)
    expect(q).not.toBeNull()
    expect(q![0].x).toBeLessThan(q![3].x + 40)
    expect(q![1].x).toBeGreaterThan(q![0].x + 100)
  })

  it('returns null when nothing stands out', () => {
    const gray = new Uint8Array(200 * 280).fill(180)
    expect(findDocumentQuad(gray, 200, 280)).toBeNull()
  })

  it('returns null when the page fills the whole frame', () => {
    const gray = scene(200, 280, () => true)
    expect(findDocumentQuad(gray, 200, 280)).toBeNull()
  })

  it('locates a rotated page with text and a shadow gradient within two pixels', () => {
    const w = 320
    const h = 420
    const corners = [
      { x: 60, y: 70 },
      { x: 250, y: 50 },
      { x: 270, y: 340 },
      { x: 75, y: 365 },
    ]
    const inside = (x: number, y: number) => {
      let sign = 0
      for (let i = 0; i < 4; i++) {
        const a = corners[i]
        const b = corners[(i + 1) % 4]
        const cross = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)
        const s = cross > 0 ? 1 : -1
        if (sign === 0) sign = s
        else if (s !== sign) return false
      }
      return true
    }
    let seed = 7
    const noise = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296
      return (seed / 4294967296 - 0.5) * 14
    }
    const gray = new Uint8Array(w * h)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let v = 70 + (x / w) * 30
        if (inside(x, y)) {
          v = 215 - (y / h) * 35
          if (y % 18 < 3 && x % 40 < 28) v = 60
        }
        gray[y * w + x] = Math.max(0, Math.min(255, Math.round(v + noise())))
      }
    }
    const q = findDocumentQuad(gray, w, h)
    expect(q).not.toBeNull()
    q!.forEach((p, i) => {
      expect(Math.hypot(p.x - corners[i].x, p.y - corners[i].y)).toBeLessThan(2.5)
    })
  })

  it('prefers the page over a smaller bright object', () => {
    const w = 240
    const h = 320
    const gray = scene(w, h, (x, y) => (x >= 20 && x <= 200 && y >= 30 && y <= 280) || (x >= 210 && x <= 235 && y >= 5 && y <= 25))
    const q = findDocumentQuad(gray, w, h)
    expect(q).not.toBeNull()
    expect(q![1].x).toBeLessThan(215)
  })
})

type Rgb = [number, number, number]

function rgbScene(width: number, height: number, pixel: (x: number, y: number) => Rgb, seed = 11): { gray: Uint8Array; rgba: Uint8Array } {
  let state = seed
  const noise = () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return (state / 4294967296 - 0.5) * 8
  }
  const rgba = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y)
      const j = (y * width + x) * 4
      rgba[j] = Math.max(0, Math.min(255, Math.round(r + noise())))
      rgba[j + 1] = Math.max(0, Math.min(255, Math.round(g + noise())))
      rgba[j + 2] = Math.max(0, Math.min(255, Math.round(b + noise())))
      rgba[j + 3] = 255
    }
  }
  return { gray: rgbaToGray(rgba, width, height), rgba }
}

function expectCorners(q: ReturnType<typeof findDocumentQuad>, corners: { x: number; y: number }[], tolerance: number) {
  expect(q).not.toBeNull()
  q!.forEach((p, i) => expect(Math.hypot(p.x - corners[i].x, p.y - corners[i].y)).toBeLessThan(tolerance))
}

describe('findDocumentQuad on hard scenes', () => {
  const w = 300
  const h = 400
  const page = [
    { x: 50, y: 60 },
    { x: 250, y: 55 },
    { x: 255, y: 340 },
    { x: 45, y: 345 },
  ]
  const inPage = (x: number, y: number) => {
    let sign = 0
    for (let i = 0; i < 4; i++) {
      const a = page[i]
      const b = page[(i + 1) % 4]
      const cross = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)
      const s = cross > 0 ? 1 : -1
      if (sign === 0) sign = s
      else if (s !== sign) return false
    }
    return true
  }

  it('separates a page from a background of the same brightness by colour', () => {
    const paper: Rgb = [185, 185, 185]
    const table: Rgb = [232, 168, 148]
    const lum = (c: Rgb) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]
    expect(Math.abs(lum(paper) - lum(table))).toBeLessThan(2)
    const { gray, rgba } = rgbScene(w, h, (x, y) => (inPage(x, y) ? paper : table))
    expectCorners(findDocumentQuad(gray, w, h, false, rgba), page, 3)
    expectCorners(findDocumentQuad(gray, w, h, true, rgba), page, 3)
  })

  it('finds a page on a background that fades from dark to light', () => {
    const { gray, rgba } = rgbScene(w, h, (x, y) => {
      if (inPage(x, y)) return [218, 218, 218]
      const v = 55 + (x / w) * 125
      return [v, v, v]
    })
    expectCorners(findDocumentQuad(gray, w, h, false, rgba), page, 4)
  })

  it('ignores a thin strip joining the page to the frame', () => {
    const { gray, rgba } = rgbScene(w, h, (x, y) => {
      if (inPage(x, y)) return [225, 225, 225]
      if (y >= 200 && y <= 206 && x >= 250) return [225, 225, 225]
      return [45, 45, 45]
    })
    expectCorners(findDocumentQuad(gray, w, h, false, rgba), page, 4)
  })

  it('finds a white page lying on a white desk from its faint edges', () => {
    const { gray, rgba } = rgbScene(w, h, (x, y) => {
      if (inPage(x, y)) return x > 70 && x < 230 && y > 80 && y < 320 && y % 16 < 3 ? [70, 70, 70] : [236, 236, 234]
      return [214, 214, 213]
    })
    expectCorners(findDocumentQuad(gray, w, h, false, rgba), page, 4)
  })

  it('does not report a page when the picture is a plain textured surface', () => {
    const { gray, rgba } = rgbScene(w, h, (x, y) => {
      const v = 120 + 30 * Math.sin(x / 9) * Math.cos(y / 11)
      return [v, v * 0.9, v * 0.8]
    })
    expect(findDocumentQuad(gray, w, h, false, rgba)).toBeNull()
  })

  it('keeps the page with printed text inside a coloured border band', () => {
    const { gray, rgba } = rgbScene(w, h, (x, y) => {
      if (inPage(x, y)) return x > 70 && x < 230 && y > 80 && y < 320 && y % 16 < 3 ? [50, 50, 60] : [235, 232, 225]
      return [150, 110, 70]
    })
    expectCorners(findDocumentQuad(gray, w, h, false, rgba), page, 3)
  })
})
