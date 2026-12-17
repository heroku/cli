// Preload (node --import) that appends the URL of every module the process
// resolves to the file MODULE_LOAD_LOG names, one per line.
// eslint-disable-next-line n/no-unsupported-features/node-builtins -- stable enough on every Node the tests run on (20.6+)
import {register} from 'node:module'

register('./hooks.mjs', import.meta.url, {data: {log: process.env.MODULE_LOAD_LOG}})
