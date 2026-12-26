import { parentPort, workerData } from 'node:worker_threads'
import { executePluginProgram } from './sandbox.js'

if (!parentPort) throw new Error('Preview worker requires a parent')
parentPort.postMessage(await executePluginProgram(workerData.pkg, workerData.input))
