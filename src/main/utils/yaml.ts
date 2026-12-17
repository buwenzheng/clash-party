import yaml from 'yaml'
import { parseYaml } from '../../shared/yaml'
import type { YamlParseOptions } from '../../shared/yaml'
import { DEFAULT_YAML_MAX_ALIAS_COUNT, normalizeYamlMaxAliasCount } from '../../shared/appConfig'

export type { YamlParseOptions }

export const parse = <T = unknown>(content: string, options?: YamlParseOptions): T => {
  const maxAliasCount = normalizeYamlMaxAliasCount(
    options?.maxAliasCount ?? DEFAULT_YAML_MAX_ALIAS_COUNT
  )
  return (
    (parseYaml(content, {
      ...options,
      maxAliasCount: maxAliasCount === -1 ? undefined : maxAliasCount
    }) as T) || ({} as T)
  )
}

export function stringify(content: unknown): string {
  return yaml.stringify(content)
}
