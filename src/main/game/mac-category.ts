export function isMacGameCategory(category: unknown): boolean {
  return typeof category === 'string' && /game/i.test(category)
}
