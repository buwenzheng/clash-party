import { describe, expect, it } from 'vitest'
import { isMacGameCategory } from './mac-category'

describe('isMacGameCategory', () => {
  it('accepts categories that include game', () => {
    expect(isMacGameCategory('public.app-category.games')).toBe(true)
    expect(isMacGameCategory('public.app-category.action-games')).toBe(true)
  })

  it('rejects other or missing categories', () => {
    expect(isMacGameCategory('public.app-category.productivity')).toBe(false)
    expect(isMacGameCategory(undefined)).toBe(false)
    expect(isMacGameCategory('')).toBe(false)
    expect(isMacGameCategory(1)).toBe(false)
  })
})
