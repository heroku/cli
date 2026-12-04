import type {ConfigVar} from '@heroku/types/3.sdk'

/**
 * `config[key]`, or undefined when the key isn't set. Config vars are a plain object, so a bare
 * lookup of a key like `constructor` would return the Object.prototype member.
 */
export function configValue(config: ConfigVar, key: string): string | undefined {
  return Object.hasOwn(config, key) ? config[key] : undefined
}
