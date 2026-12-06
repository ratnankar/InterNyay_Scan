import { describe, expect, it } from 'vitest'
import { MAX_PHOTO_SCALE, MIN_PHOTO_SCALE, clampPhoto, isDefaultPhoto } from '../src/imaging/pageSizes'

describe('clampPhoto', () => {
  it('keeps values in range', () => {
    expect(clampPhoto(5, 0.9, -0.9)).toEqual({ scale: MAX_PHOTO_SCALE, x: 0.5, y: -0.5 })
    expect(clampPhoto(0, 0, 0).scale).toBe(MIN_PHOTO_SCALE)
  })
  it('passes through valid values and survives NaN', () => {
    expect(clampPhoto(0.8, 0.1, -0.2)).toEqual({ scale: 0.8, x: 0.1, y: -0.2 })
    expect(clampPhoto(Number.NaN, Number.NaN, 0).x).toBe(0)
  })
})

describe('isDefaultPhoto', () => {
  it('is true only for full size, centred', () => {
    expect(isDefaultPhoto(1, 0, 0)).toBe(true)
    expect(isDefaultPhoto(0.9, 0, 0)).toBe(false)
    expect(isDefaultPhoto(1, 0.1, 0)).toBe(false)
  })
})
