import {APIClient} from '@heroku-cli/command'
import * as Heroku from '@heroku-cli/schema'
import {expect} from 'chai'
import nock from 'nock'

import {addonResolver, appAddon, resolveAddon} from '../../../../src/lib/addons/resolve.js'
import {getHerokuAPI} from '../../../helpers/test-instances.js'

describe('resolve', function () {
  let herokuAPI: APIClient

  beforeEach(async function () {
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    resolveAddon.cache.clear()
    herokuAPI = await getHerokuAPI()
  })

  afterEach(function () {
    return nock.cleanAll()
  })

  describe('addon', function () {
    it('finds a single matching addon', function () {
      const api = nock('https://api.heroku.com:443')
        .post('/actions/addons/resolve', {addon: 'myaddon-1', app: null}).reply(200, [{name: 'myaddon-1'}])

      return resolveAddon(herokuAPI, undefined, 'myaddon-1')
        .then((addon: Heroku.AddOn) => expect(addon).to.deep.equal({name: 'myaddon-1'}))
        .then(() => api.done())
    })

    it('finds a single matching addon for an app', function () {
      const api = nock('https://api.heroku.com:443')
        .post('/actions/addons/resolve', {addon: 'myaddon-2', app: 'myapp'}).reply(200, [{name: 'myaddon-2'}])

      return resolveAddon(herokuAPI, 'myapp', 'myaddon-2')
        .then((addon: Heroku.AddOn) => expect(addon).to.deep.equal({name: 'myaddon-2'}))
        .then(() => api.done())
    })

    it('falls back to a global lookup when the add-on is not on the app', async function () {
      // The API's 404 has a message, so APIClient throws a HerokuAPIError, not an HTTPError.
      const api = nock('https://api.heroku.com:443')
        .post('/actions/addons/resolve', {addon: 'myaddon-4', app: 'myapp'})
        .reply(404, {id: 'not_found', message: "Couldn't find that add on.", resource: 'add_on'})
        .post('/actions/addons/resolve', {addon: 'myaddon-4', app: null})
        .reply(200, [{name: 'myaddon-4'}])

      const addon = await addonResolver(herokuAPI, 'myapp', 'myaddon-4')

      expect(addon).to.deep.equal({name: 'myaddon-4'})
      api.done()
    })

    it('does not fall back to a global lookup on other errors', async function () {
      const api = nock('https://api.heroku.com:443')
        .post('/actions/addons/resolve', {addon: 'myaddon-5', app: 'myapp'})
        .reply(403, {id: 'forbidden', message: 'You do not have access to the app myapp.'})

      const error = await addonResolver(herokuAPI, 'myapp', 'myaddon-5').catch(error_ => error_)

      expect(error.message).to.include('You do not have access to the app myapp.')
      api.done()
    })

    it('fails if no addon found', function () {
      nock('https://api.heroku.com:443')
        .post('/actions/addons/resolve', {addon: 'myaddon-3', app: 'myapp'}).reply(404, {resource: 'add_on'})
        .post('/actions/addons/resolve', {addon: 'myaddon-3', app: null}).reply(404, {resource: 'add_on'})

      return resolveAddon(herokuAPI, 'myapp', 'myaddon-3')
        .then(() => {
          throw new Error('unreachable')
        })
        .catch((error: any) => expect(error).to.have.nested.include({statusCode: 404}))
    })

    it('fails if no addon found with addon-service', function () {
      const api = nock('https://api.heroku.com:443')
        .post('/actions/addons/resolve', {addon: 'myaddon-3', addon_service: 'slowdb', app: 'myapp'}).reply(404, {resource: 'add_on'})
        .post('/actions/addons/resolve', {addon: 'myaddon-3', addon_service: 'slowdb', app: null}).reply(404, {resource: 'add_on'})

      return resolveAddon(herokuAPI, 'myapp', 'myaddon-3', {addon_service: 'slowdb'})
        .then(() => {
          throw new Error('unreachable')
        })
        .catch((error: any) => expect(error).to.have.nested.include({statusCode: 404}))
        .then(() => api.done())
    })

    it('fails if errored', function () {
      nock('https://api.heroku.com:443')
        .post('/actions/addons/resolve', {addon: 'myaddon-5', app: 'myapp'}).reply(503)

      return resolveAddon(herokuAPI, 'myapp', 'myaddon-5')
        .then(() => {
          throw new Error('unreachable')
        })
        .catch((error: any) => expect(error).to.have.nested.include({statusCode: 503}))
    })

    it('fails if ambiguous', function () {
      const api = nock('https://api.heroku.com:443')
        .post('/actions/addons/resolve', {addon: 'myaddon-5', app: 'myapp'})
        .reply(200, [{name: 'myaddon-5'}, {name: 'myaddon-6'}])

      return resolveAddon(herokuAPI, 'myapp', 'myaddon-5')
        .then(() => {
          throw new Error('unreachable')
        })
        .catch(function (error: any) {
          api.done()
          expect(error).to.have.nested.include({message: 'Ambiguous identifier; multiple matching add-ons found: myaddon-5, myaddon-6.', type: 'addon'})
        })
    })

    it('fails if no addon found with an addon service', function () {
      const api = nock('https://api.heroku.com:443')
        .post('/actions/addons/resolve', {addon: 'myaddon-3', addon_service: 'slowdb', app: 'myapp'}).reply(404, {resource: 'add_on'})
        .post('/actions/addons/resolve', {addon: 'myaddon-3', addon_service: 'slowdb', app: null}).reply(404, {resource: 'add_on'})

      return resolveAddon(herokuAPI, 'myapp', 'myaddon-3', {addon_service: 'slowdb'})
        .then(() => {
          throw new Error('unreachable')
        })
        .catch((error: any) => expect(error).to.have.nested.include({statusCode: 404}))
        .then(() => {
          api.done()
        })
    })

    it('fails if app not found', function () {
      const api = nock('https://api.heroku.com:443')
        .post('/actions/addons/resolve', {addon: 'myaddon-3', addon_service: 'slowdb', app: 'myapp'}).reply(404, {resource: 'app'})

      return resolveAddon(herokuAPI, 'myapp', 'myaddon-3', {addon_service: 'slowdb'})
        .then(() => {
          throw new Error('unreachable')
        })
        .catch((error: any) => {
          expect(error).to.have.nested.include({statusCode: 404})
          expect(error.body).to.have.nested.include({resource: 'app'})
        })
        .then(() => {
          api.done()
        })
    })

    it('finds the addon with null namespace for an app if no namespace is specified', function () {
      const api = nock('https://api.heroku.com:443')
        .post('/actions/addons/resolve', {addon: 'myaddon-1', app: 'myapp'})
        .reply(200, [{name: 'myaddon-1', namespace: null}, {name: 'myaddon-1b', namespace: 'definitely-not-null'}])

      return resolveAddon(herokuAPI, 'myapp', 'myaddon-1')
        .then((addon: Heroku.AddOn) => expect(addon).to.have.nested.include({name: 'myaddon-1'}))
        .then(() => api.done())
    })

    it('finds the addon with no namespace for an app if no namespace is specified', function () {
      const api = nock('https://api.heroku.com:443')
        .post('/actions/addons/resolve', {addon: 'myaddon-1', app: 'myapp'})
        .reply(200, [{name: 'myaddon-1'}, {name: 'myaddon-1b', namespace: 'definitely-not-null'}])

      return resolveAddon(herokuAPI, 'myapp', 'myaddon-1')
        .then((addon: Heroku.AddOn) => expect(addon).to.have.nested.include({name: 'myaddon-1'}))
        .then(() => api.done())
    })

    it('finds the addon with the specified namespace for an app if there are multiple addons', function () {
      const api = nock('https://api.heroku.com:443')
        .post('/actions/addons/resolve', {addon: 'myaddon-1', app: 'myapp'})
        .reply(200, [{name: 'myaddon-1'}, {name: 'myaddon-1b', namespace: 'great-namespace'}])

      return resolveAddon(herokuAPI, 'myapp', 'myaddon-1', {namespace: 'great-namespace'})
        .then((addon: Heroku.AddOn) => expect(addon).to.have.nested.include({name: 'myaddon-1b'}))
        .then(() => api.done())
    })

    it('finds the addon with the specified namespace for an app if there is only one addon', function () {
      const api = nock('https://api.heroku.com:443')
        .post('/actions/addons/resolve', {addon: 'myaddon-1', app: 'myapp'})
        .reply(200, [{name: 'myaddon-1b', namespace: 'great-namespace'}])

      return resolveAddon(herokuAPI, 'myapp', 'myaddon-1', {namespace: 'great-namespace'})
        .then((addon: Heroku.AddOn) => expect(addon).to.have.nested.include({name: 'myaddon-1b'}))
        .then(() => api.done())
    })

    it('fails if there is no addon with the specified namespace for an app', function () {
      const api = nock('https://api.heroku.com:443')
        .post('/actions/addons/resolve', {addon: 'myaddon-1', app: 'myapp'})
        .reply(200, [{name: 'myaddon-1'}])

      return resolveAddon(herokuAPI, 'myapp', 'myaddon-1', {namespace: 'amazing-namespace'})
        .then(() => {
          throw new Error('unreachable')
        })
        .catch((error: any) => expect(error).to.have.nested.include({statusCode: 404}))
        .then(() => {
          api.done()
        })
    })

    it('finds the addon with a namespace for an app if there is only match which happens to have a namespace', function () {
      const api = nock('https://api.heroku.com:443')
        .post('/actions/addons/resolve', {addon: 'myaddon-1', app: 'myapp'})
        .reply(200, [{name: 'myaddon-1', namespace: 'definitely-not-null'}])

      return resolveAddon(herokuAPI, 'myapp', 'myaddon-1')
        .then((addon: Heroku.AddOn) => expect(addon).to.have.nested.include({name: 'myaddon-1'}))
        .then(() => api.done())
    })

    describe('memoization', function () {
      it('memoizes an addon for an app', function () {
        const api = nock('https://api.heroku.com:443')
          .post('/actions/addons/resolve', {addon: 'myaddon-6', app: 'myapp'}).reply(200, [{name: 'myaddon-6'}])

        return resolveAddon(herokuAPI, 'myapp', 'myaddon-6')
          .then(function (addon: Heroku.AddOn) {
            expect(addon).to.have.nested.include({name: 'myaddon-6'})
            api.done()
          })
          .then(function () {
            nock.cleanAll()

            return resolveAddon(herokuAPI, 'myapp', 'myaddon-6')
              .then(function (memoizedAddon: Heroku.AddOn) {
                expect(memoizedAddon).to.have.nested.include({name: 'myaddon-6'})
              })
          })
          .then(function () {
            const diffId = nock('https://api.heroku.com:443')
              .post('/actions/addons/resolve', {addon: 'myaddon-7', app: 'myapp'}).reply(200, [{name: 'myaddon-7'}])

            return resolveAddon(herokuAPI, 'myapp', 'myaddon-7')
              .then(function (diffIdAddon: Heroku.AddOn) {
                expect(diffIdAddon).to.have.nested.include({name: 'myaddon-7'})
                diffId.done()
              })
          })
          .then(function () {
            const diffApp = nock('https://api.heroku.com:443')
              .post('/actions/addons/resolve', {addon: 'myaddon-6', app: 'fooapp'}).reply(200, [{name: 'myaddon-6'}])

            return resolveAddon(herokuAPI, 'fooapp', 'myaddon-6')
              .then(function (diffAppAddon: Heroku.AddOn) {
                expect(diffAppAddon).to.have.nested.include({name: 'myaddon-6'})
                diffApp.done()
              })
          })
          .then(function () {
            const diffAddonService = nock('https://api.heroku.com:443')
              .post('/actions/addons/resolve', {addon: 'myaddon-6', addon_service: 'slowdb', app: 'fooapp'}).reply(200, [{name: 'myaddon-6'}])

            return resolveAddon(herokuAPI, 'fooapp', 'myaddon-6', {addon_service: 'slowdb'})
              .then(function (diffAddonServiceAddon: Heroku.AddOn) {
                expect(diffAddonServiceAddon).to.have.nested.include({name: 'myaddon-6'})
                diffAddonService.done()
              })
          })
      })

      it('does not memoize errors', function () {
        const api = nock('https://api.heroku.com:443')
          .post('/actions/addons/resolve', {addon: 'myaddon-8', app: 'myapp'}).reply(500, {id: 'internal server error'})

        return resolveAddon(herokuAPI, 'myapp', 'myaddon-8')
          .then(() => {
            throw new Error('unreachable')
          })
          .catch((error: any) => {
            expect(error.body).to.have.nested.include({id: 'internal server error'})
          })
          .then(() => api.done())
          .then(function () {
            nock.cleanAll()

            const apiRetry = nock('https://api.heroku.com:443')
              .post('/actions/addons/resolve', {addon: 'myaddon-8', app: 'myapp'}).reply(200, [{name: 'myaddon-8'}])

            return resolveAddon(herokuAPI, 'myapp', 'myaddon-8')
              .then((addon: Heroku.AddOn) => expect(addon).to.have.nested.include({name: 'myaddon-8'}))
              .then(() => apiRetry.done())
          })
          .then(function () {
            nock.cleanAll()

            return resolveAddon(herokuAPI, 'myapp', 'myaddon-8')
              .then((addon: Heroku.AddOn) => expect(addon).to.have.nested.include({name: 'myaddon-8'}))
          })
      })
    })
  })

  describe('appAddon', function () {
    it('finds a single matching addon for an app', function () {
      const api = nock('https://api.heroku.com:443')
        .post('/actions/addons/resolve', {addon: 'myaddon-2', app: 'myapp'}).reply(200, [{name: 'myaddon-2'}])

      return appAddon(herokuAPI, 'myapp', 'myaddon-2')
        .then((addon: Heroku.AddOn) => expect(addon).to.have.nested.include({name: 'myaddon-2'}))
        .then(() => api.done())
    })

    it('fails if not found', function () {
      nock('https://api.heroku.com:443')
        .post('/actions/addons/resolve', {addon: 'myaddon-5', app: 'myapp'}).reply(404)

      return appAddon(herokuAPI, 'myapp', 'myaddon-5')
        .then(() => {
          throw new Error('unreachable')
        })
        .catch((error: any) => expect(error).to.have.nested.include({statusCode: 404}))
    })

    it('fails if ambiguous', function () {
      const api = nock('https://api.heroku.com:443')
        .post('/actions/addons/resolve', {addon: 'myaddon-5', app: 'myapp'})
        .reply(200, [{name: 'myaddon-5'}, {name: 'myaddon-6'}])

      return appAddon(herokuAPI, 'myapp', 'myaddon-5')
        .then(() => {
          throw new Error('unreachable')
        })
        .catch(function (error: any) {
          api.done()
          expect(error).to.have.nested.include({message: 'Ambiguous identifier; multiple matching add-ons found: myaddon-5, myaddon-6.', type: 'addon'})
        })
    })
  })
})
