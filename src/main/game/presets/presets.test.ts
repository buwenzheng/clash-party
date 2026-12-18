import { describe, expect, it } from 'vitest'
import { KNOWN_GEOSITE } from '../compiler'
import { listBuiltinPresets } from './index'

describe('builtin game platform presets', () => {
  it('exposes unique platform ids for the supported launchers', () => {
    const presets = listBuiltinPresets()
    const ids = presets.map((preset) => preset.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toEqual(
      expect.arrayContaining(['steam', 'epic', 'gog', 'ubisoft', 'ea', 'battlenet', 'riot', 'xbox'])
    )
  })

  it('only references GEOSITE categories the compiler can emit', () => {
    for (const preset of listBuiltinPresets()) {
      for (const category of [
        ...(preset.download.geosite ?? []),
        ...(preset.platform.geosite ?? [])
      ]) {
        expect(KNOWN_GEOSITE.has(category), `${preset.id}: ${category}`).toBe(true)
      }
    }
  })
})
