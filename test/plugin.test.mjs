import assert from 'node:assert/strict'
import { test } from 'node:test'
import { admitPluginPackage } from '../dist/package.js'
import { executePluginProgram } from '../dist/sandbox.js'

test('an admitted node uses a local media fixture and a standard text parameter', async () => {
  const manifest = {
    publisher: 'sample',
    id: 'sample/local-label',
    version: '1.0.0',
    title: 'Local Label',
    compatibility: { sdk: '^0.1.0', host: '>=0.0.1', pluginApi: '^1.0.0' },
    builtWithSdk: '0.1.0',
    capabilities: [],
    ports: [
      { id: 'image', direction: 'input', type: 'media', min: 1, max: 1 },
      { id: 'label', direction: 'output', type: 'text', min: 1, max: 1 },
    ],
    parameters: [{ id: 'prefix', type: 'text', title: 'Prefix', default: 'Image' }],
    stateVersion: 1,
    entry: 'src/node.ts',
  }
  const source = 'var IdeaBoardPlugin = { default: ({ inputs, parameters }) => ({ label: [parameters.prefix + ": " + inputs.image[0].label] }) }'
  const artifact = new TextEncoder().encode(JSON.stringify({ formatVersion: 1, manifest, source }))
  const pkg = await admitPluginPackage(artifact, { hostVersion: '0.0.1', capabilities: [] })
  assert.deepEqual(await executePluginProgram(pkg, {
    inputs: { image: [{ assetId: 'fixture', label: 'product.png' }] },
    parameters: {},
  }), { label: ['Image: product.png'] })
})

test('admission reports duplicate ports and rejects an obsolete Plugin API before execution', async () => {
  const manifest = {
    publisher: 'sample', id: 'sample/example', title: 'Example', version: '1.0.0',
    compatibility: { sdk: '^0.1.0', host: '>=0.0.1', pluginApi: '^0.1.0' },
    builtWithSdk: '0.1.0', stateVersion: 1, entry: 'src/node.ts', capabilities: [], parameters: [],
    ports: [],
  }
  const source = 'var IdeaBoardPlugin = { default: () => ({}) }'
  const bytes = () => new TextEncoder().encode(JSON.stringify({ formatVersion: 1, manifest, source }))
  const host = { hostVersion: '0.0.1', capabilities: [] }
  await assert.rejects(admitPluginPackage(bytes(), host), /Host implements 1\.0\.0/)
  manifest.compatibility.pluginApi = '^1.0.0'
  const port = { id: 'duplicate', direction: 'input', type: 'media', min: 1, max: 1 }
  manifest.ports = [port, port]
  await assert.rejects(admitPluginPackage(bytes(), host), /Duplicate id in ports/)
})
