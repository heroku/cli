import {BuildpackBody, BuildpackRegistry} from '@heroku/buildpack-registry'
import * as color from '@heroku/heroku-cli-util/color'
import {ux} from '@oclif/core/ux'
import _ from 'lodash'

import push from '../git/push.js'

export type BuildpackResponse = {
  buildpack: {
    name?: string;
    url?: string;
  };
  ordinal: number;
}

type BuildpackConfigVarWarning = 'BUILDPACK_URL' | 'LANGUAGE_PACK_URL'

const buildpackConfigVarWarningMessages: Record<BuildpackConfigVarWarning, string> = {
  BUILDPACK_URL: 'The BUILDPACK_URL config var is still set and will be used for the next release',
  LANGUAGE_PACK_URL: 'The LANGUAGE_PACK_URL config var is still set and will be used for the next release',
}

function normalizeBuildpack(buildpack: BuildpackResponse['buildpack']): BuildpackResponse['buildpack'] {
  return {
    ...buildpack,
    ...(typeof buildpack.url === 'string' && {url: buildpack.url.replace(/^urn:buildpack:/, '')}),
  }
}

export class BuildpackCommand {
  registry: BuildpackRegistry

  constructor() {
    this.registry = new BuildpackRegistry()
  }

  display(buildpacks: BuildpackResponse[], indent: string) {
    if (buildpacks.length === 1) {
      ux.stdout(this.registryUrlToName(buildpacks[0].buildpack.url ?? buildpacks[0].buildpack.name ?? '', true))
    } else {
      for (const [i, b] of buildpacks.entries()) {
        ux.stdout(`${indent}${i + 1}. ${this.registryUrlToName(b.buildpack.url ?? b.buildpack.name ?? '', true)}`)
      }
    }
  }

  displayClear(app: string, command: 'clear' | 'remove', action: 'cleared' | 'removed', warning?: BuildpackConfigVarWarning) {
    const message = `Buildpack${command === 'clear' ? 's' : ''} ${action}.`
    if (warning === 'BUILDPACK_URL') {
      ux.stdout(message)
      ux.warn(buildpackConfigVarWarningMessages[warning])
    } else if (warning === 'LANGUAGE_PACK_URL') {
      ux.stdout(message)
      ux.warn(buildpackConfigVarWarningMessages[warning])
    } else {
      ux.stdout(`${message} Next release on ${color.app(app)} will detect buildpacks normally.`)
    }
  }

  displayUpdate(app: string, remote: string, buildpacks: BuildpackResponse[], action: 'added' | 'removed' | 'set') {
    if (buildpacks.length === 1) {
      ux.stdout(`Buildpack ${action}. Next release on ${color.app(app)} will use ${this.registryUrlToName(buildpacks[0].buildpack.url ?? buildpacks[0].buildpack.name ?? '')}.`)
      ux.stdout(`Run ${color.code(push(remote))} to create a new release using this buildpack.`)
    } else {
      ux.stdout(`Buildpack ${action}. Next release on ${color.app(app)} will use:`)
      this.display(buildpacks, '  ')
      ux.stdout(`Run ${color.code(push(remote))} to create a new release using these buildpacks.`)
    }
  }

  findIndex(buildpacks: BuildpackResponse[], index?: number) {
    if (index !== undefined) {
      return _.findIndex(buildpacks, (b: BuildpackResponse) => b.ordinal + 1 === index)
    }

    return -1
  }

  async findUrl(buildpacks: BuildpackResponse[], buildpack: string): Promise<number> {
    const mappedUrl = await this.lookupRegistryUrl(buildpack)
    return _.findIndex(buildpacks, (b: BuildpackResponse) => {
      const installedUrl = b.buildpack.url?.replace(/^urn:buildpack:/, '')
      const installedName = b.buildpack.name?.replace(/^urn:buildpack:/, '')
      return installedUrl === buildpack
        || installedName === buildpack
        || (mappedUrl !== undefined && installedUrl === mappedUrl)
    })
  }

  normalizeForOutput(buildpacks: BuildpackResponse[]): BuildpackResponse[] {
    return buildpacks.map(installation => ({
      ...installation,
      buildpack: normalizeBuildpack(installation.buildpack),
    }))
  }

  async registryNameToUrl(buildpack: string): Promise<string> {
    const url = await this.lookupRegistryUrl(buildpack)
    if (url === undefined) {
      ux.error(`${buildpack} is not in the buildpack registry.`, {exit: 1})
    }

    return url
  }

  registryUrlToName(buildpack: string, registryOnly = false): string {
    // eslint-disable-next-line no-useless-escape
    let match = /^https:\/\/buildpack\-registry\.s3\.amazonaws\.com\/buildpacks\/([\w\-]+\/[\w\-]+).tgz$/.exec(buildpack)
    if (match) {
      return match[1]
    }

    if (!registryOnly) {
      // eslint-disable-next-line no-useless-escape
      match = /^https:\/\/codon\-buildpacks\.s3\.amazonaws\.com\/buildpacks\/heroku\/([\w\-]+).tgz$/.exec(buildpack)
      if (match) {
        return `heroku/${match[1]}`
      }
    }

    return buildpack
  }

  // The SDK rejects any retained record with no usable URL, and reports its 0-based index after the
  // splice. Report the first such record by its position in the list the user sees, before any change.
  // `replaced` is the array position the mutation overwrites or removes (those records are not retained).
  rethrowNoUsableUrl<T>(buildpacks: BuildpackResponse[], replaced: number | undefined, fn: () => Promise<T>): Promise<T> {
    return fn().catch((error: unknown) => {
      const match = error instanceof Error ? /^Buildpack at index (\d+) has no usable URL\.$/.exec(error.message) : null
      if (!match) throw error

      const position = buildpacks.findIndex((b, i) => i !== replaced && !(typeof b.buildpack.url === 'string' && b.buildpack.url.trim()))
      if (position === -1) throw error
      ux.error(`Buildpack at position ${position + 1} has no usable URL. Replace or remove it, then try again.`, {exit: 1})
    })
  }

  validateIndex(index: number) {
    if (Number.isNaN(index) || index <= 0) {
      ux.error('Invalid index. Must be greater than 0.', {exit: 1})
    }
  }

  validateIndexInRange(buildpacks: BuildpackResponse[], index: number) {
    if (index < 0 || index > buildpacks.length) {
      if (buildpacks.length === 1) {
        ux.error('Invalid index. Only valid value is 1.', {exit: 1})
      } else {
        ux.error(`Invalid index. Please choose a value between 1 and ${buildpacks.length}`, {exit: 1})
      }
    }
  }

  async validateUrlNotSet(buildpacks: BuildpackResponse[], buildpack: string) {
    if (await this.findUrl(buildpacks, buildpack) !== -1) {
      ux.error(`The buildpack ${buildpack} is already set on your app.`, {exit: 1})
    }
  }

  // Resolves a URL or registry name to the URL to install. Returns undefined
  // when the name is well-formed but not in the registry, so callers that only
  // match against installed buildpacks (remove) can fall back to the raw name.
  private async lookupRegistryUrl(buildpack: string): Promise<string | undefined> {
    if (isValidURL(buildpack)) {
      return buildpack
    }

    const validationResult = BuildpackRegistry.isValidBuildpackSlug(buildpack)
    if (validationResult.isErr) {
      ux.error(`Could not find the buildpack '${buildpack}'.\n${validationResult.error}`, {exit: 1})
    }

    let response: Awaited<ReturnType<BuildpackRegistry['buildpackExists']>>
    try {
      response = await this.registry.buildpackExists(buildpack)
    } catch (error: unknown) {
      ux.error(error instanceof Error ? error.message : String(error), {exit: 1})
    }

    if (response.status === 404) {
      return undefined
    }

    if (!response.ok) {
      ux.error(`${response.status}: ${response.statusText}`, {exit: 1})
    }

    const body: Pick<BuildpackBody, 'blob_url'> = await response.json()
    return body.blob_url
  }
}

// Simple URL validation function that returns boolean
function isValidURL(url: string): boolean {
  try {
    const urlObj = new URL(url)
    return Boolean(urlObj)
  } catch {
    return false
  }
}
