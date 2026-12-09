// Stands in for react-native-fast-opencv in tests: the calls nativeDetect makes are mapped onto the WASM build of
// OpenCV, and every native object created or released is counted, so tests can check nothing is leaked.
export type Shim = { module: any; stats: { calls: number; made: number; released: number } }

export async function createOpenCvShim(): Promise<Shim> {
  let cv: any = require('@techstark/opencv-js')
  if (typeof cv.then === 'function') cv = await cv
  else if (!cv.Mat) await new Promise<void>((resolve) => (cv.onRuntimeInitialized = resolve))

  const stats = { calls: 0, made: 0, released: 0 }
  const count = () => {
    stats.calls++
  }

  class Handle {
    released = false
    constructor(readonly inner: any) {
      stats.made++
    }
    get length() {
      return this.inner.rows
    }
    release() {
      if (this.released) throw new Error('released twice')
      this.released = true
      stats.released++
      this.inner.delete()
    }
  }
  const mat = (inner: any) => new Handle(inner)

  class Contours extends Handle {
    constructor() {
      super(new cv.MatVector())
    }
    get length() {
      return this.inner.size()
    }
    get(i: number) {
      count()
      return mat(this.inner.get(i))
    }
  }
  class Points extends Handle {
    constructor() {
      super(new cv.Mat())
    }
    getAll() {
      count()
      const out: { x: number; y: number }[] = []
      for (let i = 0; i < this.inner.rows; i++) out.push({ x: this.inner.intAt(i, 0), y: this.inner.intAt(i, 1) })
      return out
    }
  }

  const OpenCV = {
    GaussianBlur: (s: Handle, d: Handle, size: unknown) => (count(), cv.GaussianBlur(s.inner, d.inner, size, 0, 0, cv.BORDER_DEFAULT)),
    getStructuringElement: (shape: number, size: unknown) => (count(), mat(cv.getStructuringElement(shape, size))),
    Canny: (s: Handle, d: Handle, lo: number, hi: number) => (count(), cv.Canny(s.inner, d.inner, lo, hi)),
    morphologyEx: (s: Handle, d: Handle, op: number, k: Handle) => (count(), cv.morphologyEx(s.inner, d.inner, op, k.inner, new cv.Point(-1, -1), 1)),
    threshold: (s: Handle, d: Handle, t: number, max: number, type: number) => (count(), cv.threshold(s.inner, d.inner, t, max, type)),
    findContours: (m: Handle, v: Contours, mode: number, method: number) => {
      count()
      const hierarchy = new cv.Mat()
      cv.findContours(m.inner, v.inner, hierarchy, mode, method)
      hierarchy.delete()
    },
    contourArea: (m: Handle) => (count(), { value: cv.contourArea(m.inner) as number }),
    convexHull: (m: Handle, hull: Handle) => (count(), cv.convexHull(m.inner, hull.inner, false, true)),
    arcLength: (m: Handle, closed: boolean) => (count(), { value: cv.arcLength(m.inner, closed) as number }),
    approxPolyDP: (m: Handle, out: Handle, eps: number, closed: boolean) => (count(), cv.approxPolyDP(m.inner, out.inner, eps, closed)),
  }

  const module = {
    OpenCV,
    Mat: {
      create: (rows: number, cols: number, type: number) => (count(), mat(new cv.Mat(rows, cols, type))),
      createFromBuffer: (_type: string, rows: number, cols: number, _channels: number, buffer: Uint8Array) => {
        count()
        const m = new cv.Mat(rows, cols, cv.CV_8UC1)
        m.data.set(buffer)
        return mat(m)
      },
    },
    MatVector: { create: () => new Contours() },
    PointVector: { create: () => new Points() },
    Size: { create: (width: number, height: number) => new cv.Size(width, height) },
    DataTypes: { CV_8UC1: cv.CV_8UC1, CV_32SC2: cv.CV_32SC2 },
    MorphShapes: { MORPH_RECT: cv.MORPH_RECT },
    MorphTypes: { MORPH_CLOSE: cv.MORPH_CLOSE, MORPH_OPEN: cv.MORPH_OPEN },
    ThresholdTypes: { THRESH_BINARY: cv.THRESH_BINARY, THRESH_BINARY_INV: cv.THRESH_BINARY_INV, THRESH_OTSU: cv.THRESH_OTSU },
    RetrievalModes: { RETR_LIST: cv.RETR_LIST },
    ContourApproximationModes: { CHAIN_APPROX_SIMPLE: cv.CHAIN_APPROX_SIMPLE },
  }
  return { module, stats }
}
