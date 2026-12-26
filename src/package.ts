import { satisfies, valid, validRange } from 'semver'
import * as v from 'valibot'
import { pluginApiVersion } from './index.js'

export const maxPackageBytes = 4 * 1024 * 1024

const key = v.pipe(v.string(), v.regex(/^[a-z][a-z0-9-]{0,63}$/))
const title = v.pipe(v.string(), v.minLength(1), v.maxLength(128))
const sourceFile = v.pipe(v.string(), v.regex(/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.[cm]?[jt]sx?$/))
const version = v.pipe(v.string(), v.maxLength(128), v.check((value) => valid(value) === value, 'Expected an exact semantic version'))
const range = v.pipe(v.string(), v.maxLength(128), v.check((value) => Boolean(value.trim() && validRange(value)), 'Expected a semantic version range'))
const positiveInteger = v.pipe(v.number(), v.safeInteger(), v.minValue(1))
const quantity = v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(32))
const fieldType = v.picklist(['text', 'number', 'boolean', 'media'])
const finiteNumber = v.pipe(v.number(), v.finite())
const manifestSchema = v.strictObject({
  publisher: key,
  id: v.pipe(v.string(), v.regex(/^[a-z][a-z0-9-]{0,63}\/[a-z][a-z0-9-]{0,63}$/)),
  version,
  title,
  compatibility: v.strictObject({ sdk: range, host: range, pluginApi: range }),
  builtWithSdk: version,
  capabilities: v.pipe(v.array(key), v.maxLength(32)),
  ports: v.pipe(v.array(v.strictObject({
    id: key,
    direction: v.picklist(['input', 'output']),
    type: fieldType,
    min: quantity,
    max: positiveInteger,
  })), v.maxLength(32)),
  parameters: v.pipe(v.array(v.variant('type', [
    v.strictObject({ id: key, title, type: v.literal('text'), default: v.pipe(v.string(), v.maxLength(8192)) }),
    v.strictObject({ id: key, title, type: v.literal('number'), default: finiteNumber }),
    v.strictObject({ id: key, title, type: v.literal('boolean'), default: v.boolean() }),
  ])), v.maxLength(32)),
  stateVersion: positiveInteger,
  entry: sourceFile,
  uiEntry: v.optional(sourceFile),
})

const packageSchema = v.strictObject({
  formatVersion: v.literal(1),
  manifest: v.unknown(),
  source: v.pipe(v.string(), v.minLength(1)),
  uiSource: v.optional(v.pipe(v.string(), v.minLength(1))),
})

export type PluginManifest = v.InferOutput<typeof manifestSchema>
export interface PluginPackage {
  readonly manifest: PluginManifest
  readonly source: string
  readonly uiSource?: string
  readonly sha256: string
}

export function validatePluginManifest(input: unknown): PluginManifest {
  const parsed = v.safeParse(manifestSchema, input)
  if (!parsed.success) {
    throw new Error(parsed.issues.map((issue) => `${v.getDotPath(issue) ?? 'manifest'}: ${issue.message}`).join('\n'))
  }
  const manifest = parsed.output
  if (!manifest.id.startsWith(manifest.publisher + '/')) throw new Error('Plugin id must use its publisher namespace')
  for (const field of ['ports', 'parameters', 'capabilities'] as const) {
    const values = manifest[field].map((item) => typeof item === 'string' ? item : item.id)
    if (new Set(values).size !== values.length) throw new Error(`Duplicate id in ${field}`)
  }
  for (const port of manifest.ports) {
    if (port.min > port.max || port.max > 32) throw new Error(`Invalid quantity limits for port "${port.id}"`)
  }
  if (!satisfies(manifest.builtWithSdk, manifest.compatibility.sdk)) {
    throw new Error(`Built SDK ${manifest.builtWithSdk} does not satisfy SDK range ${manifest.compatibility.sdk}`)
  }
  return manifest
}

export async function packageDigest(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function admitPluginPackage(
  bytes: Uint8Array<ArrayBuffer>,
  host: { hostVersion: string; capabilities: readonly string[]; expectedSha256?: string },
): Promise<PluginPackage> {
  if (bytes.byteLength > maxPackageBytes) throw new Error('Plugin package exceeds 4 MiB')
  const packageBytes = bytes.slice()
  const sha256 = await packageDigest(packageBytes)
  if (host.expectedSha256 !== undefined && host.expectedSha256 !== sha256) throw new Error('Plugin package SHA-256 does not match')
  const parsed = v.safeParse(packageSchema, JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(packageBytes)))
  if (!parsed.success) throw new Error('Invalid plugin package. Expected format 1 and a compiled execution entry.')
  const { manifest: rawManifest, source, uiSource } = parsed.output
  const manifest = validatePluginManifest(rawManifest)
  if (!satisfies(pluginApiVersion, manifest.compatibility.pluginApi)) {
    throw new Error(`Plugin requires Plugin API ${manifest.compatibility.pluginApi}. Host implements ${pluginApiVersion}.`)
  }
  if (!satisfies(host.hostVersion, manifest.compatibility.host)) {
    throw new Error(`Plugin requires host ${manifest.compatibility.host}. Current host is ${host.hostVersion}.`)
  }
  for (const capability of manifest.capabilities) {
    if (!host.capabilities.includes(capability)) throw new Error(`Host does not grant capability "${capability}"`)
  }
  if (Boolean(manifest.uiEntry) !== Boolean(uiSource)) throw new Error('UI entry declaration and bundled UI source must agree')
  return { manifest, sha256, source, ...(uiSource ? { uiSource } : {}) }
}
