import { describe, expect, it } from 'vitest'
import { combineRotation } from './rotation'

describe('combineRotation', () => {
  it('adds the user rotation to the page rotation and wraps around', () => {
    expect(combineRotation(0, 0)).toBe(0)
    expect(combineRotation(270, 180)).toBe(90)
    expect(combineRotation(-90, 0)).toBe(270)
  })
  it('ignores page rotations that are not multiples of 90', () => {
    expect(combineRotation(45, 0)).toBe(0)
    expect(combineRotation(45, 90)).toBe(90)
    expect(combineRotation(Number.NaN, 90)).toBe(90)
  })
})
