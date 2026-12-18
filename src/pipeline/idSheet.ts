import { FilterMode, ImageFormat, MipmapMode, Skia, TileMode, type SkImage } from '@shopify/react-native-skia'
import { File } from 'expo-file-system'
import { WORKING_EDGE } from '@/constants'
import { sheetLayout } from '@/imaging/idSheet'
import { newId } from '@/utils/format'
import { draftDir } from './importPages'
import type { EditPage } from './types'

const SHEET_JPEG = 92

async function decode(uri: string): Promise<SkImage> {
  const base64 = await new File(uri).base64()
  const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBase64(base64))
  if (!image) throw new Error('This image could not be read.')
  return image
}

// Draws one or two ID card shots (already cut to the card, front first) on a white portrait sheet and returns that
// sheet as a page. The shots themselves stay as they are, so the sheet can be drawn again when the back arrives.
export async function idSheetPage(cards: EditPage[], sessionId: string): Promise<EditPage> {
  const layout = sheetLayout(
    cards.map((c) => ({ width: c.width, height: c.height })),
    WORKING_EDGE,
  )
  const images = await Promise.all(cards.map((c) => decode(c.sourceUri)))

  const surface = Skia.Surface.MakeOffscreen(layout.width, layout.height)
  if (!surface) throw new Error('Not enough memory to process this page.')
  const canvas = surface.getCanvas()
  canvas.clear(Skia.Color('#FFFFFF'))
  const paint = Skia.Paint()
  paint.setAntiAlias(true)
  images.forEach((image, i) => {
    const box = layout.boxes[i]
    const matrix = Skia.Matrix()
    matrix.translate(box.x, box.y)
    matrix.scale(box.w / image.width(), box.h / image.height())
    paint.setShader(image.makeShaderOptions(TileMode.Decal, TileMode.Decal, FilterMode.Linear, MipmapMode.Linear, matrix))
    canvas.drawRect(Skia.XYWHRect(box.x, box.y, box.w, box.h), paint)
  })
  surface.flush()
  const base64 = surface.makeImageSnapshot().encodeToBase64(ImageFormat.JPEG, SHEET_JPEG)

  const id = newId()
  const target = new File(draftDir(sessionId), `src-${id}.jpg`)
  if (target.exists) target.delete()
  target.create()
  await target.write(base64, { encoding: 'base64' })

  return {
    id,
    sourceUri: target.uri,
    width: layout.width,
    height: layout.height,
    // The sheet is the page, so there is nothing to crop.
    quad: null,
    rotation: 0,
    filter: 'auto',
    brightness: 0,
    contrast: 0,
    pageSize: 'auto',
    strokes: [],
    texts: [],
    rev: 0,
  }
}
