import type {HerokuSDK} from '@heroku/sdk'

export default function getGitHubToken(repositories: HerokuSDK['repositories']) {
  return repositories.account.infoWithToken().then(account => account.github.token, () => {
    throw new Error('Account not connected to GitHub.')
  })
}
