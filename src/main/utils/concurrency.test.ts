import { describe, expect, it } from 'vitest'
import { mapWithConcurrency } from './concurrency'

describe('mapWithConcurrency', () => {
  it('preserves order and respects the concurrency limit', async () => {
    let running = 0
    let peak = 0
    const items = [1, 2, 3, 4, 5]

    const results = await mapWithConcurrency(items, 2, async (item) => {
      running++
      peak = Math.max(peak, running)
      await new Promise((resolve) => setTimeout(resolve, 20))
      running--
      return item * 10
    })

    expect(results).toEqual([10, 20, 30, 40, 50])
    expect(peak).toBeLessThanOrEqual(2)
  })

  it('returns an empty list for empty input', async () => {
    await expect(mapWithConcurrency([], 4, async (item) => item)).resolves.toEqual([])
  })
})
