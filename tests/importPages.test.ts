import { WORKING_EDGE } from '../src/constants'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  log: [] as string[],
  deleted: [] as string[],
  copied: [] as { from: string; to: string }[],
  loadOptions: undefined as unknown,
  cropRect: undefined as unknown,
  rendered: { width: 3200, height: 2400 },
  saved: undefined as unknown,
  copyFails: false,
  detect: vi.fn(),
  remembered: [] as unknown[],
}))

vi.mock('expo-file-system', () => {
  class File {
    uri: string
    exists = true
    constructor(...parts: unknown[]) {
      this.uri = parts.map((p) => (typeof p === 'string' ? p : (p as { uri: string }).uri)).join('/')
    }
    async copy(target: { uri: string }) {
      if (state.copyFails) throw new Error('disk full')
      state.copied.push({ from: this.uri, to: target.uri })
    }
    delete() {
      state.deleted.push(this.uri)
    }
  }
  class Directory {
    uri: string
    exists = true
    constructor(...parts: unknown[]) {
      this.uri = parts.map((p) => (typeof p === 'string' ? p : (p as { uri: string }).uri)).join('/')
    }
    create() {}
    delete() {}
  }
  return { File, Directory, Paths: { cache: { uri: 'file:///cache' } } }
})
vi.mock('expo-crypto', () => ({ randomUUID: () => 'id-' + Math.random().toString(36).slice(2), getRandomBytes: (n: number) => new Uint8Array(n) }))
vi.mock('expo-document-picker', () => ({}))
vi.mock('expo-image-picker', () => ({}))
vi.mock('react-native-pdf-thumbnail', () => ({ default: {} }))
vi.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: {
    manipulate: (source: unknown, options: unknown) => {
      const fromImage = typeof source !== 'string'
      state.log.push(fromImage ? 'cut' : `decode ${source}`)
      if (!fromImage) state.loadOptions = options
      let size = fromImage ? (source as { width: number; height: number }) : state.rendered
      return {
        crop: (rect: { width: number; height: number }) => {
          state.cropRect = rect
          size = { width: rect.width, height: rect.height }
        },
        renderAsync: async () => ({
          width: size.width,
          height: size.height,
          saveAsync: async (save: unknown) => {
            state.saved = save
            state.log.push('save')
            return { uri: 'file:///cache/work.jpg', width: size.width, height: size.height }
          },
          release: () => state.log.push('release image'),
        }),
        release: () => state.log.push('release context'),
      }
    },
  },
}))
vi.mock('@/imaging/render', () => ({
  detectQuad: (...args: unknown[]) => state.detect(...args),
  forgetImage: vi.fn(),
  rememberQuad: (uri: string, quad: unknown) => state.remembered.push({ uri, quad }),
}))

import { pageFromPhoto } from '../src/pipeline/importPages'

const QUAD = [
  { x: 10, y: 10 },
  { x: 100, y: 10 },
  { x: 100, y: 200 },
  { x: 10, y: 200 },
]

beforeEach(() => {
  Object.assign(state, { log: [], deleted: [], copied: [], loadOptions: undefined, cropRect: undefined, saved: undefined, copyFails: false, remembered: [], rendered: { width: 3200, height: 2400 } })
  state.detect = vi.fn(async () => QUAD)
})

describe('importing a photo', () => {
  it('decodes once, already shrunk to the working size, and never re-saves the full picture', async () => {
    const page = await pageFromPhoto('file:///photos/big.jpg', 's1', null)
    expect(state.log.filter((l) => l.startsWith('decode'))).toEqual(['decode file:///photos/big.jpg'])
    expect(state.log.filter((l) => l === 'save')).toHaveLength(1)
    expect(state.loadOptions).toEqual({ maxWidth: WORKING_EDGE, maxHeight: WORKING_EDGE })
    expect(state.saved).toEqual({ compress: 0.92, format: 'jpeg' })
    expect(page.width).toBe(3200)
    expect(page.height).toBe(2400)
  })

  it('looks for the page on the working copy and keeps its corners as found', async () => {
    const page = await pageFromPhoto('file:///photos/big.jpg', 's1', null)
    expect(state.detect).toHaveBeenCalledWith('file:///cache/work.jpg', { width: 3200, height: 2400 })
    expect(page.quad).toEqual(QUAD)
    expect(state.remembered).toEqual([{ uri: page.sourceUri, quad: QUAD }])
  })

  it('copies the working copy into the draft, then removes the temporary file', async () => {
    const page = await pageFromPhoto('file:///photos/big.jpg', 's1', null)
    expect(state.copied).toEqual([{ from: 'file:///cache/work.jpg', to: page.sourceUri }])
    expect(state.deleted).toContain('file:///cache/work.jpg')
  })

  it('keeps a small photo at its size and saves it at full quality', async () => {
    state.rendered = { width: 1200, height: 900 }
    const page = await pageFromPhoto('file:///photos/small.jpg', 's1', null)
    expect(state.saved).toEqual({ compress: 1, format: 'jpeg' })
    expect([page.width, page.height]).toEqual([1200, 900])
  })

  it('releases the native image and context', async () => {
    await pageFromPhoto('file:///photos/big.jpg', 's1', null)
    expect(state.log).toContain('release image')
    expect(state.log).toContain('release context')
  })

  it('skips detection when it is switched off and keeps no corners', async () => {
    const page = await pageFromPhoto('file:///photos/big.jpg', 's1', null, false)
    expect(state.detect).not.toHaveBeenCalled()
    expect(page.quad).toBeNull()
    expect(state.remembered).toEqual([])
  })

  it('still gives a page, without corners, when detection fails', async () => {
    state.detect = vi.fn(async () => {
      throw new Error('boom')
    })
    const page = await pageFromPhoto('file:///photos/big.jpg', 's1', null)
    expect(page.quad).toBeNull()
  })

  it('removes the temporary file even when the copy fails', async () => {
    state.copyFails = true
    await expect(pageFromPhoto('file:///photos/big.jpg', 's1', null)).rejects.toThrow('disk full')
    expect(state.deleted).toContain('file:///cache/work.jpg')
  })

  it('crops an ID card in memory from the working-size decode, in one save, without looking for a page', async () => {
    const page = await pageFromPhoto('file:///photos/id.jpg', 's1', { x: 0.05, y: 0.3, w: 0.9, h: 0.4 }, true)
    expect(state.log.filter((l) => l.startsWith('decode'))).toHaveLength(1)
    expect(state.log.filter((l) => l === 'save')).toHaveLength(1)
    expect(state.cropRect).toEqual({ originX: 160, originY: 720, width: 2880, height: 960 })
    expect([page.width, page.height]).toEqual([2880, 960])
    expect(state.detect).not.toHaveBeenCalled()
    expect(page.quad).toBeNull()
  })

  it('keeps the original photo when the import fails, and removes it when it works', async () => {
    await pageFromPhoto('file:///photos/ok.jpg', 's1', null)
    expect(state.deleted).toContain('file:///photos/ok.jpg')
    state.deleted = []
    state.copyFails = true
    await expect(pageFromPhoto('file:///photos/bad.jpg', 's1', null)).rejects.toThrow()
    expect(state.deleted).not.toContain('file:///photos/bad.jpg')
  })
})
