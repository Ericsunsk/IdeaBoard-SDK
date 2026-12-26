#!/usr/bin/env node
import { once } from 'node:events'
import { Worker } from 'node:worker_threads'
import { readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { build } from 'esbuild'
import { sdkVersion, type PluginInput } from './index.js'
import { admitPluginPackage, maxPackageBytes, packageDigest, validatePluginManifest, type PluginPackage } from './package.js'

const encoder = new TextEncoder()
const previewDeadlineMs = 5_000

async function bundle(directory: string, entry: string): Promise<string> {
  const output = await build({
    absWorkingDir: directory,
    entryPoints: [resolve(directory, entry)],
    platform: 'neutral',
    target: 'es2022',
    format: 'iife',
    globalName: 'IdeaBoardPlugin',
    bundle: true,
    write: false,
    logLevel: 'silent',
  })
  const source = output.outputFiles[0]?.text
  if (output.outputFiles.length !== 1 || !source) throw new Error(`Expected a single JS bundle from "${entry}"`)
  return source
}

async function pack(manifestPath: string, out: string) {
  const raw = JSON.parse(await readFile(manifestPath, 'utf8'))
  if (!raw || Array.isArray(raw) || typeof raw !== 'object') throw new Error('Expected a plugin manifest object')
  if (Object.hasOwn(raw, 'builtWithSdk')) throw new Error('builtWithSdk is supplied by the packager')
  const manifest = validatePluginManifest({ ...raw, builtWithSdk: sdkVersion })
  const directory = dirname(resolve(manifestPath))
  const source = await bundle(directory, manifest.entry)
  const uiSource = manifest.uiEntry ? await bundle(directory, manifest.uiEntry) : undefined
  const artifact = encoder.encode(JSON.stringify({ formatVersion: 1, manifest, source, uiSource }))
  if (artifact.byteLength > maxPackageBytes) throw new Error('Plugin package exceeds 4 MiB')
  await writeFile(out, artifact)
  process.stdout.write(`${await packageDigest(artifact)}  ${basename(out)}\n`)
}

async function readFixture(path: string): Promise<PluginInput> {
  const fixture: unknown = JSON.parse(await readFile(path, 'utf8'))
  if (!fixture || typeof fixture !== 'object' || Array.isArray(fixture) || !('inputs' in fixture) || !('parameters' in fixture)) {
    throw new Error('Expected fixture with inputs and parameters objects')
  }
  for (const field of [fixture.inputs, fixture.parameters]) {
    if (!field || typeof field !== 'object' || Array.isArray(field)) {
      throw new Error('Expected fixture with inputs and parameters objects')
    }
  }
  return fixture as PluginInput
}

async function executePreview(pkg: PluginPackage, input: PluginInput, signal: AbortSignal) {
  signal.throwIfAborted()
  const worker = new Worker(new URL('./previewWorker.js', import.meta.url), { workerData: { pkg, input } })
  const deadline = AbortSignal.timeout(previewDeadlineMs)
  try {
    const [result] = await once(worker, 'message', { signal: AbortSignal.any([signal, deadline]) })
    return result
  } catch (error) {
    signal.throwIfAborted()
    if (deadline.aborted) throw new Error('Plugin preview worker did not complete in time')
    throw error
  } finally {
    await worker.terminate()
  }
}

async function preview(packagePath: string, fixturePath: string, hostVersion: string) {
  const abort = new AbortController()
  const cancel = () => abort.abort()
  process.once('SIGINT', cancel)
  try {
    const bytes = new Uint8Array(await readFile(packagePath, { signal: abort.signal }))
    const pkg = await admitPluginPackage(bytes, { hostVersion, capabilities: [] })
    const fixture = await readFixture(fixturePath)
    if (process.stdin.isTTY && process.stdout.isTTY) {
      process.stderr.write(`Preview: ${pkg.manifest.title}\nInputs: ${JSON.stringify(fixture.inputs)}\n`)
      const prompts = createInterface({ input: process.stdin, output: process.stderr })
      prompts.once('SIGINT', cancel)
      try {
        for (const parameter of pkg.manifest.parameters) {
          const current = fixture.parameters[parameter.id] ?? parameter.default
          const entry = await prompts.question(`${parameter.title} [${String(current)}]: `, { signal: abort.signal })
          if (entry) fixture.parameters[parameter.id] = parameter.type === 'text' ? entry : JSON.parse(entry)
        }
        await prompts.question('Press Enter to run or Ctrl-C to cancel. ', { signal: abort.signal })
      } finally {
        prompts.close()
      }
    }
    const result = await executePreview(pkg, fixture, abort.signal)
    process.stdout.write(JSON.stringify(result, null, 2) + '\n')
  } finally {
    process.removeListener('SIGINT', cancel)
  }
}

const [command, first, second, third] = process.argv.slice(2)
try {
  if (command === 'pack' && first && second) {
    await pack(first, second)
  } else if (command === 'preview' && first && second && third) {
    await preview(first, second, third)
  } else {
    throw new Error('Usage: ideaboard-plugin pack <manifest.json> <package.json>\n       ideaboard-plugin preview <package.json> <fixture.json> <host-version>')
  }
} catch (error) {
  const cancelled = error instanceof Error && error.name === 'AbortError'
  const message = error instanceof Error ? error.message : 'Plugin command failed'
  process.stderr.write((cancelled ? 'Preview cancelled' : message) + '\n')
  process.exitCode = cancelled ? 130 : 1
}
