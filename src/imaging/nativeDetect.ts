import { type Detection, judgeQuad, orderQuad, refineOn } from './autoCrop'
import { type LumaLook, shrinkLuma } from './frames'
import type { Quad } from './geometry'
import type { Mat as CvMat } from 'react-native-fast-opencv'

// Page search with OpenCV (react-native-fast-opencv). Each way of cutting the picture into a page-shaped blob
// gives contours; every contour is reduced to four corners and judged by the same edge checks as the
// JavaScript detector (judgeQuad), so the two detectors score on one scale.

type Cv = typeof import('react-native-fast-opencv')
type Owned = { release(): void }

// A shape scoring below this is not a page. Shared by the still-photo and live paths.
export const MIN_PAGE_SCORE = 0.6

// A contour has to cover this share of the picture to be a page.
const MIN_FRAME_SHARE = 0.09
// Only the biggest contours of each cut are tried.
const CONTOURS_PER_CUT = 6
// Tolerances, as a share of the outline length, tried when reducing a contour to four corners.
const APPROX_STEPS = [0.015, 0.025, 0.04, 0.06]
// A shape this good ends the search; the remaining cuts could hardly improve on it.
const CONFIDENT_SCORE = 0.8
// Corners closer than this (pixels, on average) are the same shape found twice.
const SAME_SHAPE_PX = 1.5

// The live tracker was tuned on the JavaScript detector's scores, which run higher than OpenCV's. This maps one
// onto the other: a native 0.7 reads as "sure" (about 0.88) and a perfect 1 stays 1.
const LIVE_SCALE = 0.4545
const LIVE_OFFSET = 0.561

let loaded: Cv | null | undefined

function load(): Cv | null {
  if (loaded !== undefined) return loaded
  try {
    loaded = require('react-native-fast-opencv') as Cv
  } catch {
    loaded = null
  }
  return loaded
}

export function nativeAvailable(): boolean {
  return load() !== null
}

// Lets tests stand in for the native module (null: as if it were not in the build).
export function provideOpenCv(cv: Cv | null) {
  loaded = cv
}

function median(values: Uint8Array): number {
  const hist = new Uint32Array(256)
  for (let i = 0; i < values.length; i++) hist[values[i]]++
  let acc = 0
  for (let v = 0; v < 256; v++) {
    acc += hist[v]
    if (acc * 2 >= values.length) return v
  }
  return 255
}

function averageShift(a: Quad, b: Quad): number {
  let total = 0
  for (let i = 0; i < 4; i++) total += Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y)
  return total / 4
}

// The live look searches a half-size copy with a smaller clean-up kernel and fewer contours per cut.
type Effort = { kernel: number; contours: number }
const STILL: Effort = { kernel: 7, contours: CONTOURS_PER_CUT }
const LIVE: Effort = { kernel: 5, contours: 3 }

function search(cv: Cv, gray: Uint8Array, width: number, height: number, effort: Effort = STILL): Detection | null {
  const { OpenCV, Mat, MatVector, PointVector, Size, DataTypes, MorphShapes, MorphTypes, ThresholdTypes, RetrievalModes, ContourApproximationModes } = cv

  // Every native object is released at the end, whatever happens in between.
  const owned: Owned[] = []
  const own = <T extends Owned>(item: T): T => {
    owned.push(item)
    return item
  }
  const blank = () => own(Mat.create(height, width, DataTypes.CV_8UC1))

  const minArea = width * height * MIN_FRAME_SHARE
  const tried: Quad[] = []

  const fourCorners = (contour: CvMat): Quad | null => {
    const hull = own(Mat.create(1, 1, DataTypes.CV_32SC2))
    OpenCV.convexHull(contour, hull)
    const perimeter = OpenCV.arcLength(hull, true).value
    for (const step of APPROX_STEPS) {
      const approx = own(PointVector.create())
      OpenCV.approxPolyDP(hull, approx, step * perimeter, true)
      if (approx.length === 4) return orderQuad(approx.getAll().map((p) => ({ x: p.x, y: p.y })))
    }
    return null
  }

  // The best-judged page shape among the biggest contours of one cut.
  const judgeCut = (cut: CvMat): Detection | null => {
    const contours = own(MatVector.create())
    OpenCV.findContours(cut, contours, RetrievalModes.RETR_LIST, ContourApproximationModes.CHAIN_APPROX_SIMPLE)
    const ranked: { contour: CvMat; area: number }[] = []
    for (let i = 0; i < contours.length; i++) {
      const contour = own(contours.get(i))
      ranked.push({ contour, area: OpenCV.contourArea(contour).value })
    }
    ranked.sort((a, b) => b.area - a.area)

    let best: Detection | null = null
    for (const { contour, area } of ranked.slice(0, effort.contours)) {
      if (area < minArea) break
      const quad = fourCorners(contour)
      if (!quad || tried.some((t) => averageShift(t, quad) < SAME_SHAPE_PX)) continue
      tried.push(quad)
      const judged = judgeQuad(gray, width, height, quad)
      if (judged && (!best || judged.score > best.score)) best = judged
    }
    return best
  }

  try {
    const src = own(Mat.createFromBuffer('uint8', height, width, 1, gray))
    const blur = blank()
    OpenCV.GaussianBlur(src, blur, Size.create(5, 5), 0)
    const kernel = own(OpenCV.getStructuringElement(MorphShapes.MORPH_RECT, Size.create(effort.kernel, effort.kernel)))

    // A page is a blob once the picture is split at Otsu's brightness (dark side or bright side), or the area
    // closed in by its edges. Each cut is made only when the earlier ones did not already find a sure page.
    const brightness = (type: number) => () => {
      const mask = blank()
      OpenCV.threshold(blur, mask, 0, 255, type + ThresholdTypes.THRESH_OTSU)
      const opened = blank()
      OpenCV.morphologyEx(mask, opened, MorphTypes.MORPH_OPEN, kernel)
      return opened
    }
    const edges = () => {
      const mid = median(gray)
      const canny = blank()
      OpenCV.Canny(blur, canny, Math.max(10, mid * 0.33), Math.max(30, mid * 0.665))
      const closed = blank()
      OpenCV.morphologyEx(canny, closed, MorphTypes.MORPH_CLOSE, kernel)
      return closed
    }
    const cuts = [brightness(ThresholdTypes.THRESH_BINARY_INV), brightness(ThresholdTypes.THRESH_BINARY), edges]

    let best: Detection | null = null
    for (const cut of cuts) {
      const judged = judgeCut(cut())
      if (judged && (!best || judged.score > best.score)) best = judged
      if (best && best.score >= CONFIDENT_SCORE) break
    }
    return best
  } finally {
    for (const item of owned) {
      try {
        item.release()
      } catch {
        // Already released.
      }
    }
  }
}

// The page in an 8-bit grey picture, snapped to its edges, or null when there is none worth showing
// (or OpenCV is not in this build, or it failed).
export function detectNative(gray: Uint8Array, width: number, height: number): Detection | null {
  const cv = load()
  if (!cv) return null
  try {
    const best = search(cv, gray, width, height)
    if (!best || best.score < MIN_PAGE_SCORE) return null
    return { quad: refineOn(best.quad, gray, width, height), score: best.score }
  } catch {
    return null
  }
}

export function liveScore(score: number): number {
  return Math.min(1, LIVE_OFFSET + LIVE_SCALE * score)
}

export function lookNative(gray: Uint8Array, width: number, height: number): LumaLook {
  const none: LumaLook = { quad: null, score: 0, width, height }
  const cv = load()
  if (!cv) return none
  try {
    // Found on the half-size copy (about 4x cheaper to judge), then snapped to the real edges at full size.
    const half = shrinkLuma(gray, width, width, height, 2)
    const best = search(cv, half.data, half.width, half.height, LIVE)
    if (!best || best.score < MIN_PAGE_SCORE) return none
    const up = best.quad.map((p) => ({ x: p.x * 2, y: p.y * 2 })) as unknown as Quad
    const snapped = refineOn(up, gray, width, height)
    const quad: number[] = []
    for (const p of snapped) quad.push(p.x / width, p.y / height)
    return { quad, score: liveScore(best.score), width, height }
  } catch {
    return none
  }
}
