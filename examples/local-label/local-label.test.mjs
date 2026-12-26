import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { admitPluginPackage } from '@ideaboard/sdk/package'

test('an independent developer can pack and preview a node using the installed SDK', async () => {
  const exec = promisify(execFile)
  await exec('npm', ['run', 'pack'])
  const bytes = new Uint8Array(await readFile('local-label.plugin.json'))
  const pkg = await admitPluginPackage(bytes, { hostVersion: '0.0.1', capabilities: [] })
  assert.equal(pkg.manifest.id, 'example/local-label')

  const { stdout } = await exec('npm', ['run', '--silent', 'preview'])
  assert.deepEqual(JSON.parse(stdout), { label: ['Image: product.png'] })
})
