import {Command, flags as Flags} from '@heroku-cli/command'
import {BuildpackBody, BuildpackRegistry, Category} from '@heroku/buildpack-registry'
import {hux} from '@heroku/heroku-cli-util'
import {Args, ux} from '@oclif/core'

export default class Search extends Command {
  static args = {
    term: Args.string({
      description: 'search term that searches across name, namespace, and description',
    }),
  }
  static description = 'search for buildpacks'
  static flags = {
    description: Flags.string({description: 'buildpack description to filter on'}),
    name: Flags.string({description: 'buildpack names to filter on using a comma separated list '}),
    namespace: Flags.string({description: 'buildpack namespaces to filter on using a comma separated list'}),
  }

  async run() {
    const {args, flags} = await this.parse(Search)
    let searchResults: BuildpackBody[]
    const registry = new BuildpackRegistry()

    if (args.term) {
      const uniqueBuildpacks = new Map<string, BuildpackBody>()
      const array = [
        ...(await registry.search(args.term)).unwrapOr<BuildpackBody[]>([]),
        ...(await registry.search(undefined, args.term)).unwrapOr<BuildpackBody[]>([]),
        ...(await registry.search(undefined, undefined, args.term)).unwrapOr<BuildpackBody[]>([]),
      ]
      array
        .forEach((element: BuildpackBody) => {
          uniqueBuildpacks.set(`${element.namespace}/${element.name}`, element)
        })

      searchResults = [...uniqueBuildpacks.values()]
    } else {
      searchResults = (await registry.search(flags.namespace, flags.name, flags.description)).unwrapOr<BuildpackBody[]>([])
    }

    type TableRow = {
      buildpack: string;
      category: Category;
      description: string;
    }
    const buildpacks: TableRow[] = searchResults.map((buildpack: BuildpackBody) => ({
      buildpack: `${buildpack.namespace}/${buildpack.name}`,
      category: buildpack.category,
      description: buildpack.description,
    }))
    const displayTable = (buildpacks: TableRow[]) => {
      this.log(hux.table(buildpacks, {
        buildpack: {
          header: 'Buildpack',
        },
        category: {
          header: 'Category',
        },
        description: {
          header: 'Description',
        },
      }))
    }

    if (buildpacks.length === 0) {
      ux.stdout('No buildpacks found')
    } else if (buildpacks.length === 1) {
      displayTable(buildpacks)
      ux.stdout('\n1 buildpack found')
    } else {
      displayTable(buildpacks)
      ux.stdout(`\n${buildpacks.length} buildpacks found`)
    }
  }
}
