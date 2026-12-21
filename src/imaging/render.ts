import {
  AlphaType,
  BlendMode,
  BlurStyle,
  ColorType,
  FilterMode,
  ImageFormat,
  MipmapMode,
  PaintStyle,
  Skia,
  StrokeCap,
  StrokeJoin,
  TextAlign,
  TileMode,
  type SkCanvas,
  type SkImage,
  type SkShader,
  type SkSurface,
} from '@shopify/react-native-skia'
import { File } from 'expo-file-system'
import * as ImageManipulator from 'expo-image-manipulator'
import { detectDocument, judgeQuad, refineOn, rgbaToGray, rgbaToRgb } from './autoCrop'
import { flatToQuad } from './frames'
import { loadDocModel } from './mlDetect'
import { MIN_PAGE_SCORE, detectNative } from './nativeDetect'
import { adjustmentToParams, colorMatrix, filterColorParams, type FilterId } from './filters'
import { isFullQuad, quadSize, rectQuad, scaleQuad, solveHomography, toColumnMajor, type Quad } from './geometry'
import { curveOps, ERASE_GROW, fillSigmas, shortEdge, type Stroke, type TextBox } from './marks'
import { clampPhoto, fitCanvas, isDefaultPhoto, pageSizeRatio, type PageSizeId } from './pageSizes'
import type { PageParams, Rendered } from './types'
import { dropTemp } from '@/utils/files'

export type { PageParams, Rendered } from './types'

const WARP = Skia.RuntimeEffect.Make(`
uniform shader src;
uniform float3x3 H;
half4 main(float2 xy) {
  float3 p = H * float3(xy, 1.0);
  return src.eval(p.xy / p.z);
}
`)

const DOCUMENT = Skia.RuntimeEffect.Make(`
uniform shader src;
uniform shader bg;
uniform float scale;
uniform float gain;
uniform float bw;
half4 main(float2 xy) {
  half4 c = src.eval(xy);
  half4 b = bg.eval(xy / scale);
  half3 n = clamp(c.rgb / max(b.rgb, half3(0.04)), 0.0, 1.0);
  n = pow(n, half3(half(gain)));
  if (bw > 0.5) {
    half g = dot(n, half3(0.299, 0.587, 0.114));
    g = smoothstep(0.45, 0.72, g);
    n = half3(g);
  }
  return half4(n, 1.0);
}
`)

// Joins several blurs of the "paper around the painted area" picture (see inpaintShader). Each blur
// carries, in its alpha, how much real paper it saw; the finest blur that saw enough wins.
const NORMALIZE = Skia.RuntimeEffect.Make(`
uniform shader fine;
uniform shader mid;
uniform shader wide;
half3 paper(half4 c) { return c.rgb / max(c.a, 0.001); }
half4 main(float2 xy) {
  half4 a = fine.eval(xy);
  half4 b = mid.eval(xy);
  half4 c = wide.eval(xy);
  half3 rgb = mix(half3(1.0), paper(c), smoothstep(0.0, 0.02, c.a));
  rgb = mix(rgb, paper(b), smoothstep(0.05, 0.3, b.a));
  rgb = mix(rgb, paper(a), smoothstep(0.05, 0.3, a.a));
  return half4(clamp(rgb, 0.0, 1.0), 1.0);
}
`)

// Marks which pixels of the shrunk page are real paper: the ones that match the paper level around
// them (B). Ink, print and stains differ from it and get no say in what the paper should look like.
// The result is premultiplied (colour times weight, weight).
const PAPER_WEIGHT = Skia.RuntimeEffect.Make(`
uniform shader page;
uniform shader level;
half4 main(float2 xy) {
  half4 c = page.eval(xy);
  half4 b = level.eval(xy);
  half dev = max(max(abs(b.r - c.r), abs(b.g - c.g)), abs(b.b - c.b));
  half w = 1.0 - smoothstep(0.04, 0.12, dev);
  return half4(c.rgb * w, w);
}
`)

// Inside the painted area only the ink is replaced, with the rebuilt paper. A pixel counts as ink when
// it differs from that paper, and the ink is grown by about a pixel so its faint edge goes too. Clean
// paper keeps its grain and the repair does not show as a flat patch.
const SMART_ERASE = Skia.RuntimeEffect.Make(`
uniform shader src;
uniform shader fill;
uniform float reach;
half ink(float2 p) {
  half4 c = src.eval(p);
  half4 f = fill.eval(p);
  half d = max(max(abs(f.r - c.r), abs(f.g - c.g)), abs(f.b - c.b));
  return smoothstep(0.02, 0.09, d);
}
half4 main(float2 xy) {
  half t = ink(xy);
  t = max(t, 0.9 * ink(xy + float2(reach, 0.0)));
  t = max(t, 0.9 * ink(xy - float2(reach, 0.0)));
  t = max(t, 0.9 * ink(xy + float2(0.0, reach)));
  t = max(t, 0.9 * ink(xy - float2(0.0, reach)));
  t = max(t, 0.8 * ink(xy + float2(reach, reach)));
  t = max(t, 0.8 * ink(xy - float2(reach, reach)));
  t = max(t, 0.8 * ink(xy + float2(reach, -reach)));
  t = max(t, 0.8 * ink(xy - float2(reach, -reach)));
  half4 c = src.eval(xy);
  half4 f = fill.eval(xy);
  return half4(mix(c.rgb, f.rgb, t), 1.0);
}
`)

const cache = new Map<string, SkImage>()
const CACHE_LIMIT = 3

// keep = false decodes the image without remembering it (used for one-off analysis of small stills).
async function loadImage(uri: string, keep = true): Promise<SkImage> {
  const hit = cache.get(uri)
  if (hit) {
    cache.delete(uri)
    cache.set(uri, hit)
    return hit
  }
  const base64 = await new File(uri).base64()
  const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBase64(base64))
  if (!image) throw new Error('This image could not be read.')
  if (!keep) return image
  cache.set(uri, image)
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
  return image
}

export function forgetImage(uri: string) {
  cache.delete(uri)
  detections.delete(uri)
}

export function clearImageCache() {
  cache.clear()
  detections.clear()
}

function makeSurface(width: number, height: number): SkSurface {
  const surface = Skia.Surface.MakeOffscreen(Math.max(1, width), Math.max(1, height))
  if (!surface) throw new Error('Not enough memory to process this page.')
  return surface
}

function snapshot(surface: SkSurface): SkImage {
  surface.flush()
  return surface.makeImageSnapshot()
}

function geometryPass(image: SkImage, quad: Quad | null, outW: number, outH: number): SkImage {
  const surface = makeSurface(outW, outH)
  const canvas = surface.getCanvas()
  const paint = Skia.Paint()
  paint.setAntiAlias(true)
  const rect = Skia.XYWHRect(0, 0, outW, outH)

  if (quad && WARP) {
    const h = solveHomography(rectQuad(outW, outH), quad)
    const src = image.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.None)
    paint.setShader(WARP.makeShaderWithChildren(toColumnMajor(h), [src]))
    canvas.drawRect(rect, paint)
  } else {
    const matrix = Skia.Matrix()
    matrix.scale(outW / image.width(), outH / image.height())
    paint.setShader(image.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.Linear, matrix))
    canvas.drawRect(rect, paint)
  }
  return snapshot(surface)
}

function backgroundEstimate(image: SkImage, scale: number, dilate = 4): SkImage {
  const w = Math.max(1, Math.round(image.width() / scale))
  const h = Math.max(1, Math.round(image.height() / scale))
  const surface = makeSurface(w, h)
  const canvas = surface.getCanvas()
  const paint = Skia.Paint()
  const matrix = Skia.Matrix()
  matrix.scale(1 / scale, 1 / scale)
  paint.setShader(image.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.Linear, matrix))
  paint.setImageFilter(
    Skia.ImageFilter.MakeBlur(3, 3, TileMode.Clamp, Skia.ImageFilter.MakeDilate(dilate, dilate, null)),
  )
  canvas.drawRect(Skia.XYWHRect(0, 0, w, h), paint)
  return snapshot(surface)
}

function filterPass(image: SkImage, filter: FilterId): SkImage {
  const width = image.width()
  const height = image.height()

  if ((filter === 'document' || filter === 'bw') && DOCUMENT) {
    const scale = Math.max(2, Math.round(Math.max(width, height) / 300))
    const bg = backgroundEstimate(image, scale)
    const surface = makeSurface(width, height)
    const canvas = surface.getCanvas()
    const paint = Skia.Paint()
    const src = image.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.None)
    const bgShader = bg.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.None)
    const gain = filter === 'bw' ? 1.4 : 1.7
    paint.setShader(DOCUMENT.makeShaderWithChildren([scale, gain, filter === 'bw' ? 1 : 0], [src, bgShader]))
    canvas.drawRect(Skia.XYWHRect(0, 0, width, height), paint)
    return snapshot(surface)
  }

  const params = filterColorParams(filter)
  if (!params) return image
  const surface = makeSurface(width, height)
  const canvas = surface.getCanvas()
  const paint = Skia.Paint()
  paint.setColorFilter(Skia.ColorFilter.MakeMatrix(colorMatrix(params.brightness, params.contrast, params.saturation)))
  canvas.drawImage(image, 0, 0, paint)
  return snapshot(surface)
}

function finalPass(image: SkImage, rotation: 0 | 90 | 180 | 270, brightness: number, contrast: number): SkImage {
  const adjust = adjustmentToParams(brightness, contrast)
  const needsAdjust = brightness !== 0 || contrast !== 0
  if (rotation === 0 && !needsAdjust) return image

  const swap = rotation === 90 || rotation === 270
  const w = swap ? image.height() : image.width()
  const h = swap ? image.width() : image.height()
  const surface = makeSurface(w, h)
  const canvas = surface.getCanvas()
  const paint = Skia.Paint()
  if (needsAdjust) paint.setColorFilter(Skia.ColorFilter.MakeMatrix(colorMatrix(adjust.b, adjust.c, 1)))

  canvas.save()
  if (rotation === 90) {
    canvas.translate(w, 0)
    canvas.rotate(90, 0, 0)
  } else if (rotation === 180) {
    canvas.translate(w, h)
    canvas.rotate(180, 0, 0)
  } else if (rotation === 270) {
    canvas.translate(0, h)
    canvas.rotate(270, 0, 0)
  }
  canvas.drawImage(image, 0, 0, paint)
  canvas.restore()
  return snapshot(surface)
}

const FONT_FAMILIES = ['Roboto', 'Helvetica Neue', 'Helvetica', 'Arial', 'Noto Sans Devanagari', 'Kohinoor Devanagari', 'sans-serif']

function buildParagraph(box: TextBox, short: number) {
  const builder = Skia.ParagraphBuilder.Make({ textAlign: TextAlign.Left })
  builder.pushStyle({ color: Skia.Color(box.color), fontSize: Math.max(4, box.size * short), fontFamilies: FONT_FAMILIES })
  builder.addText(box.text.length > 0 ? box.text : ' ')
  builder.pop()
  const paragraph = builder.build()
  paragraph.layout(Math.max(8, box.w * short))
  return paragraph
}

// Laid-out size of a text box in content pixels (before rotation of the box itself).
export function measureText(box: TextBox, contentW: number, contentH: number): { width: number; height: number } {
  const short = shortEdge(contentW, contentH)
  const paragraph = buildParagraph(box, short)
  const pad = box.bg ? box.size * short * 0.25 : 0
  return { width: Math.max(box.w * short, paragraph.getLongestLine()) + pad * 2, height: paragraph.getHeight() + pad * 2 }
}

function applyOps(b: ReturnType<typeof Skia.PathBuilder.Make>, px: number[]) {
  for (const { op, v } of curveOps(px)) {
    if (op === 'M') b.moveTo(v[0], v[1])
    else if (op === 'L') b.lineTo(v[0], v[1])
    else b.quadTo(v[0], v[1], v[2], v[3])
  }
}

function strokePath(points: number[], w: number, h: number) {
  const b = Skia.PathBuilder.Make()
  applyOps(b, points.map((v, i) => (i % 2 === 0 ? v * w : v * h)))
  return b.build()
}

function blurred(image: SkImage, sigma: number): SkImage {
  const surface = makeSurface(image.width(), image.height())
  const paint = Skia.Paint()
  paint.setImageFilter(Skia.ImageFilter.MakeBlur(sigma, sigma, TileMode.Decal, null))
  surface.getCanvas().drawImage(image, 0, 0, paint)
  return snapshot(surface)
}

// Rebuilds what the paper looked like under the painted strokes. The page is shrunk, the painted
// areas are cut out of it, and what is left is blurred with the hole counted as "unknown" (the blur
// is divided by how much real paper it covered). The paper's colour and shading then flow into the
// hole from every side, however large the stain is.
function inpaintShader(image: SkImage, magic: Stroke[], w: number, h: number, short: number): SkShader | null {
  if (!NORMALIZE || !PAPER_WEIGHT) return null
  // About 800 pixels on the long side: fine enough to tell thin handwriting from paper.
  const scale = Math.max(1, Math.round(Math.max(w, h) / 800))
  const lw = Math.max(1, Math.round(w / scale))
  const lh = Math.max(1, Math.round(h / scale))

  // 1. The page, shrunk.
  const shrunk = makeSurface(lw, lh)
  const base = Skia.Paint()
  const m = Skia.Matrix()
  m.scale(lw / image.width(), lh / image.height())
  base.setShader(image.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.Linear, m))
  shrunk.getCanvas().drawRect(Skia.XYWHRect(0, 0, lw, lh), base)
  const page = snapshot(shrunk)

  // 2. The paper level around every pixel: dark marks thinner than the radius are closed up.
  const radius = 4
  const levelSurface = makeSurface(lw, lh)
  const levelPaint = Skia.Paint()
  levelPaint.setImageFilter(Skia.ImageFilter.MakeErode(radius, radius, Skia.ImageFilter.MakeDilate(radius, radius, null)))
  levelSurface.getCanvas().drawImage(page, 0, 0, levelPaint)
  const level = snapshot(levelSurface)

  // 3. Weight each pixel by how paper-like it is.
  const clamp = (img: SkImage) => img.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.None)
  const surface = makeSurface(lw, lh)
  const canvas = surface.getCanvas()
  const weigh = Skia.Paint()
  weigh.setShader(PAPER_WEIGHT.makeShaderWithChildren([], [clamp(page), clamp(level)]))
  canvas.drawRect(Skia.XYWHRect(0, 0, lw, lh), weigh)

  // 4. Cut out what was painted: it is unknown, whatever is under it.
  let widest = 1
  for (const stroke of magic) {
    if (stroke.points.length < 2) continue
    const size = (Math.max(1, stroke.width * short) * ERASE_GROW) / scale + 2
    widest = Math.max(widest, size)
    const cut = Skia.Paint()
    cut.setAntiAlias(true)
    cut.setBlendMode(BlendMode.Clear)
    if (stroke.points.length === 2) {
      canvas.drawCircle(stroke.points[0] * lw, stroke.points[1] * lh, size / 2, cut)
      continue
    }
    cut.setStyle(PaintStyle.Stroke)
    cut.setStrokeWidth(size)
    cut.setStrokeCap(StrokeCap.Round)
    cut.setStrokeJoin(StrokeJoin.Round)
    canvas.drawPath(strokePath(stroke.points, lw, lh), cut)
  }
  const holed = snapshot(surface)

  const sigmas = fillSigmas(widest, Math.max(lw, lh) / 2)
  const shaders = sigmas.map((sigma) =>
    blurred(holed, sigma).makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.None),
  )
  const outSurface = makeSurface(lw, lh)
  const paint = Skia.Paint()
  paint.setShader(NORMALIZE.makeShaderWithChildren([], shaders))
  outSurface.getCanvas().drawRect(Skia.XYWHRect(0, 0, lw, lh), paint)
  const fillImage = snapshot(outSurface)

  const up = Skia.Matrix()
  up.scale(w / lw, h / lh)
  return fillImage.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.None, up)
}

type Fills = { magic: SkShader | null }

function drawStroke(canvas: SkCanvas, stroke: Stroke, w: number, h: number, short: number, fills: Fills) {
  if (stroke.points.length < 2) return
  const paint = Skia.Paint()
  paint.setAntiAlias(true)
  const base = Math.max(1, stroke.width * short)
  const size = base * (stroke.kind === 'clean' ? 1.2 : stroke.kind === 'magic' ? ERASE_GROW : 1)
  if (stroke.kind === 'clean') {
    paint.setColor(Skia.Color('#FFFFFF'))
    paint.setMaskFilter(Skia.MaskFilter.MakeBlur(BlurStyle.Normal, size * 0.08, true))
  } else if (stroke.kind === 'magic') {
    if (fills.magic) paint.setShader(fills.magic)
    else paint.setColor(Skia.Color('#FFFFFF'))
    paint.setMaskFilter(Skia.MaskFilter.MakeBlur(BlurStyle.Normal, size * 0.06, true))
  } else {
    paint.setColor(Skia.Color(stroke.color))
    if (stroke.kind === 'highlight') {
      paint.setAlphaf(0.45)
      paint.setBlendMode(BlendMode.Multiply)
    } else if (stroke.kind === 'pencil') {
      paint.setAlphaf(0.78)
    }
  }
  if (stroke.points.length === 2) {
    paint.setStyle(PaintStyle.Fill)
    canvas.drawCircle(stroke.points[0] * w, stroke.points[1] * h, size / 2, paint)
    return
  }
  paint.setStyle(PaintStyle.Stroke)
  paint.setStrokeWidth(size)
  paint.setStrokeCap(StrokeCap.Round)
  paint.setStrokeJoin(StrokeJoin.Round)
  canvas.drawPath(strokePath(stroke.points, w, h), paint)
}

function drawText(canvas: SkCanvas, box: TextBox, w: number, h: number, short: number) {
  const paragraph = buildParagraph(box, short)
  const pad = box.bg ? box.size * short * 0.25 : 0
  const tw = Math.max(box.w * short, paragraph.getLongestLine())
  const th = paragraph.getHeight()
  canvas.save()
  canvas.translate(box.cx * w, box.cy * h)
  if (box.rot !== 0) canvas.rotate(box.rot, 0, 0)
  if (box.bg) {
    const fill = Skia.Paint()
    fill.setColor(Skia.Color('#FFFFFF'))
    canvas.drawRRect(Skia.RRectXY(Skia.XYWHRect(-tw / 2 - pad, -th / 2 - pad, tw + pad * 2, th + pad * 2), pad, pad), fill)
  }
  paragraph.paint(canvas, -tw / 2, -th / 2)
  canvas.restore()
}

function marksPass(image: SkImage, strokes: Stroke[], texts: TextBox[]): SkImage {
  if (strokes.length === 0 && texts.length === 0) return image
  const w = image.width()
  const h = image.height()
  const short = shortEdge(w, h)
  const surface = makeSurface(w, h)
  const canvas = surface.getCanvas()
  canvas.drawImage(image, 0, 0)

  const fills: Fills = { magic: null }
  const magic = strokes.filter((s) => s.kind === 'magic')
  if (magic.length > 0) {
    const paper = inpaintShader(image, magic, w, h, short)
    if (paper && SMART_ERASE) {
      const src = image.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.None)
      fills.magic = SMART_ERASE.makeShaderWithChildren([Math.max(1, Math.max(w, h) / 900)], [src, paper])
    } else fills.magic = paper
  }
  for (const stroke of strokes) drawStroke(canvas, stroke, w, h, short, fills)
  for (const box of texts) drawText(canvas, box, w, h, short)
  return snapshot(surface)
}

// Puts the page on a sheet of the chosen paper size (white margins). The photo can be made smaller
// or larger and moved on the sheet; anything pushed past the edge of the sheet is cut off.
function pagePass(image: SkImage, pageSize: PageSizeId, maxEdge: number, place: { scale: number; x: number; y: number }): SkImage {
  const ratio = pageSizeRatio(pageSize)
  if (ratio === null && isDefaultPhoto(place.scale, place.x, place.y)) return image
  const canvasSize = fitCanvas(image.width(), image.height(), ratio)
  const shrink = Math.min(1, maxEdge / Math.max(canvasSize.width, canvasSize.height))
  const w = Math.max(1, Math.round(canvasSize.width * shrink))
  const h = Math.max(1, Math.round(canvasSize.height * shrink))
  const dw = image.width() * shrink * place.scale
  const dh = image.height() * shrink * place.scale
  const left = (w - dw) / 2 + place.x * w
  const top = (h - dh) / 2 + place.y * h
  const surface = makeSurface(w, h)
  const canvas = surface.getCanvas()
  canvas.clear(Skia.Color('#FFFFFF'))
  const paint = Skia.Paint()
  paint.setAntiAlias(true)
  const matrix = Skia.Matrix()
  matrix.translate(left, top)
  matrix.scale(dw / image.width(), dh / image.height())
  paint.setShader(image.makeShaderOptions(TileMode.Decal, TileMode.Decal, FilterMode.Linear, MipmapMode.Linear, matrix))
  canvas.drawRect(Skia.XYWHRect(Math.max(0, left), Math.max(0, top), Math.min(w, left + dw) - Math.max(0, left), Math.min(h, top + dh) - Math.max(0, top)), paint)
  return snapshot(surface)
}

export async function renderPage(params: PageParams, maxEdge: number, jpegQuality: number): Promise<Rendered> {
  const source = await loadImage(params.sourceUri)
  const full = !params.quad || isFullQuad(params.quad, source.width(), source.height())
  const quad = full ? null : params.quad
  const size = quad ? quadSize(quad) : { width: source.width(), height: source.height() }
  const scale = Math.min(1, maxEdge / Math.max(size.width, size.height))
  const outW = Math.max(1, Math.round(size.width * scale))
  const outH = Math.max(1, Math.round(size.height * scale))

  const geometry = geometryPass(source, quad, outW, outH)
  const filtered = filterPass(geometry, params.filter)
  const oriented = finalPass(filtered, params.rotation, params.brightness, params.contrast)
  const marked = marksPass(oriented, params.strokes ?? [], params.texts ?? [])
  const place = clampPhoto(params.photoScale ?? 1, params.photoX ?? 0, params.photoY ?? 0)
  const result = pagePass(marked, params.pageSize ?? 'auto', maxEdge, place)

  return {
    base64: result.encodeToBase64(ImageFormat.JPEG, jpegQuality),
    width: result.width(),
    height: result.height(),
  }
}

export async function renderToFile(
  params: PageParams,
  maxEdge: number,
  jpegQuality: number,
  destination: File,
): Promise<{ uri: string; width: number; height: number }> {
  const rendered = await renderPage(params, maxEdge, jpegQuality)
  if (destination.exists) destination.delete()
  destination.create()
  await destination.write(rendered.base64, { encoding: 'base64' })
  return { uri: destination.uri, width: rendered.width, height: rendered.height }
}

// Page edges are looked for on a picture this many pixels wide. Small is much quicker and finds the same page.
const DETECT_EDGE = 300
// A native result at least this sure is not checked against the JavaScript detector (unless the model also answered).
const NATIVE_SURE = 0.7

const nextTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

// The picture drawn at `edge` pixels wide, as grey values (and the colour it came from).
function readSmall(image: SkImage, edge: number, blur: number): { rgba: ArrayLike<number>; gray: Uint8Array; sw: number; sh: number } | null {
  const sw = Math.min(edge, image.width())
  const sh = Math.max(1, Math.round((image.height() / image.width()) * sw))
  const surface = makeSurface(sw, sh)
  const canvas = surface.getCanvas()
  const paint = Skia.Paint()
  const matrix = Skia.Matrix()
  matrix.scale(sw / image.width(), sh / image.height())
  paint.setShader(image.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.Linear, matrix))
  if (blur > 0) paint.setImageFilter(Skia.ImageFilter.MakeBlur(blur, blur, TileMode.Clamp, null))
  canvas.drawRect(Skia.XYWHRect(0, 0, sw, sh), paint)
  const small = snapshot(surface)
  const pixels = small.readPixels(0, 0, {
    width: sw,
    height: sh,
    colorType: ColorType.RGBA_8888,
    alphaType: AlphaType.Unpremul,
  })
  if (!pixels) return null
  const rgba = pixels as ArrayLike<number>
  return { rgba, gray: rgbaToGray(rgba, sw, sh), sw, sh }
}

// The corners found on the small picture are only as exact as that picture (one pixel there is several on the
// photo), so each side is snapped to the real edge on a much larger copy.
const REFINE_EDGE = 1100

function snapToPhoto(image: SkImage, quad: Quad): Quad {
  try {
    if (image.width() < 500) return quad
    const big = readSmall(image, REFINE_EDGE, 0.6)
    if (!big) return quad
    const up = scaleQuad(quad, big.sw / image.width(), big.sh / image.height())
    const snapped = refineOn(up, big.gray, big.sw, big.sh)
    return scaleQuad(snapped, image.width() / big.sw, image.height() / big.sh)
  } catch {
    return quad
  }
}

// A model answer that the picture's own edges back up at least this well is taken without asking the other searches.
const MODEL_SURE = 0.6
// When the searches disagree the model's answer wins unless another is clearly better supported by the picture's edges.
const MODEL_BONUS = 1.12

// Every search is judged again in one way (`judgeQuad`: do the picture's edges sit on all four sides?), so a model that
// is wrong on an unusual photo cannot win just because it is the model, and a classic search cannot win on its own
// optimistic score.
async function quadFromImage(image: SkImage, edge: number): Promise<Quad | null> {
  const first = readSmall(image, edge, 1)
  if (!first) return null
  const { rgba, gray, sw, sh } = first
  let found: { quad: Quad; score: number } | null = null
  let modelScore = 0

  const model = await loadDocModel()
  if (model) {
    try {
      const look = await model.look(gray, sw, sh, rgbaToRgb(rgba, sw, sh))
      if (look.quad) {
        // Snapped to the picture's real edges first, so a corner that is a pixel or two off is not held against it.
        const q = refineOn(scaleQuad(flatToQuad(look.quad), sw, sh), gray, sw, sh)
        const judged = judgeQuad(gray, sw, sh, q)
        if (judged) {
          found = { quad: q, score: judged.score }
          modelScore = judged.score
        }
      }
    } catch {
      // Fall through to the OpenCV and JavaScript searches.
    }
  }

  if (!found || modelScore < MODEL_SURE) {
    const rivals: { quad: Quad; score: number }[] = []
    const native = detectNative(gray, sw, sh)
    if (native && native.score >= MIN_PAGE_SCORE) rivals.push(native)
    if (!native || native.score < NATIVE_SURE || found) {
      const js = detectDocument(gray, sw, sh, false, rgba)
      if (js && js.score >= MIN_PAGE_SCORE) rivals.push(js)
    }
    let best = found ? found.score * MODEL_BONUS : 0
    for (const r of rivals) {
      const judged = judgeQuad(gray, sw, sh, r.quad)
      if (judged && judged.score > best) {
        best = judged.score
        found = { quad: r.quad, score: judged.score }
      }
    }
  }
  if (!found) return null
  const onPhoto = scaleQuad(found.quad, image.width() / sw, image.height() / sh)
  return snapToPhoto(image, onPhoto)
}

// Finds the page edges. With the page's size given, a photo that is not already open in memory is
// first shrunk by the phone's own image code, which is far quicker than opening it at full size.
export async function detectQuad(uri: string, size?: { width: number; height: number }): Promise<Quad | null> {
  await nextTurn()
  if (!size || cache.has(uri)) return await quadFromImage(await loadImage(uri), DETECT_EDGE)
  const shrunk = await ImageManipulator.manipulateAsync(uri, [{ resize: { width: REFINE_EDGE } }], { compress: 0.85, format: ImageManipulator.SaveFormat.JPEG })
  try {
    const image = await loadImage(shrunk.uri, false)
    const found = await quadFromImage(image, DETECT_EDGE)
    return found ? scaleQuad(found, size.width / image.width(), size.height / image.height()) : null
  } finally {
    dropTemp(shrunk.uri)
  }
}

// Edge detection is remembered per photo, so the Crop screen's Auto button answers at once when the
// edges were already found (at capture, or while the screen was opening).
const detections = new Map<string, Promise<Quad | null>>()

export function detectQuadCached(uri: string, size: { width: number; height: number }): Promise<Quad | null> {
  let job = detections.get(uri)
  if (!job) {
    job = detectQuad(uri, size)
    detections.set(uri, job)
    job.catch(() => detections.delete(uri))
  }
  return job
}

export function rememberQuad(uri: string, quad: Quad | null) {
  detections.set(uri, Promise.resolve(quad))
}
