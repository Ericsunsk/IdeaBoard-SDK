import { getQuickJS } from 'quickjs-emscripten'
import type { MediaInput, PluginInput, PluginOutput } from './index.js'
import type { PluginManifest, PluginPackage } from './package.js'

const maxPayloadBytes = 64 * 1024
const maxInterruptChecks = 1_000
const encoder = new TextEncoder()

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function fieldMatches(type: 'text' | 'number' | 'boolean' | 'media', value: unknown): boolean {
  switch (type) {
    case 'text': return typeof value === 'string'
    case 'number': return typeof value === 'number' && Number.isFinite(value)
    case 'boolean': return typeof value === 'boolean'
    case 'media': return record(value)
      && typeof value.assetId === 'string' && value.assetId.length > 0
      && typeof value.label === 'string'
  }
}

function portValues(ports: PluginManifest['ports'], value: unknown): PluginOutput {
  if (!record(value)) throw new Error('Plugin port values must be an object')
  const known = new Set(ports.map((port) => port.id))
  if (Object.keys(value).some((key) => !known.has(key))) throw new Error('Payload includes an undeclared plugin port')
  const result: PluginOutput = {}
  for (const port of ports) {
    const items = Object.hasOwn(value, port.id) ? value[port.id] : []
    if (!Array.isArray(items) || items.length < port.min || items.length > port.max) {
      throw new Error(`Port "${port.id}" requires ${port.min} to ${port.max} values`)
    }
    if (!items.every((item) => fieldMatches(port.type, item))) throw new Error(`Invalid value for port "${port.id}"`)
    result[port.id] = items.map((item) => {
      if (port.type !== 'media') return item
      const { assetId, label } = item as MediaInput
      return { assetId, label }
    })
  }
  return result
}

function scriptInput(manifest: PluginManifest, input: PluginInput) {
  const parameters = manifest.parameters.map((parameter) => {
    const value = Object.hasOwn(input.parameters, parameter.id) ? input.parameters[parameter.id] : parameter.default
    if (!fieldMatches(parameter.type, value)) throw new Error(`Invalid parameter "${parameter.id}"`)
    return [parameter.id, value] as const
  })
  if (Object.keys(input.parameters).some((key) => !manifest.parameters.find((parameter) => parameter.id === key))) {
    throw new Error('Payload includes an undeclared plugin parameter')
  }
  const inputs = portValues(manifest.ports.filter((port) => port.direction === 'input'), input.inputs)
  const json = JSON.stringify({ inputs, parameters: Object.fromEntries(parameters) })
  if (encoder.encode(json).byteLength > maxPayloadBytes) throw new Error('Plugin input exceeds 64 KiB')
  const authorizedAssets = new Set(Object.values(inputs).flat().flatMap((value) =>
    typeof value === 'object' ? [value.assetId] : [],
  ))
  return { json, authorizedAssets }
}

/** Fully isolated JS evaluator. No I/O, host objects, credentials, or application APIs are installed. */
export async function executePluginProgram(
  pkg: PluginPackage,
  input: PluginInput,
  options: { signal?: AbortSignal } = {},
): Promise<PluginOutput> {
  const { signal } = options
  signal?.throwIfAborted()
  const { json, authorizedAssets } = scriptInput(pkg.manifest, input)
  const engine = await getQuickJS()
  signal?.throwIfAborted()
  const runtime = engine.newRuntime()
  try {
    runtime.setMemoryLimit(8 * 1024 * 1024)
    runtime.setMaxStackSize(128 * 1024)
    const context = runtime.newContext()
    try {
      // Count interpreter checks rather than wall time. The worker owner bounds total
      // elapsed time separately, including setup, compilation and native engine work.
      let interruptChecks = 0
      let executionBudgetExceeded = false
      runtime.setInterruptHandler(() => {
        interruptChecks += 1
        executionBudgetExceeded = interruptChecks >= maxInterruptChecks
        return executionBudgetExceeded || signal?.aborted === true
      })
      // One evaluation covers bundle initialization, execution and result serialization.
      // Keeping serialization inside the sandbox puts getters and toJSON under the same limits.
      const result = context.evalCode(
        `((serialize, parse) => {
          ${pkg.source}
          const output = serialize(IdeaBoardPlugin.default(parse(${JSON.stringify(json)})))
          if (typeof output !== 'string' || output.length > ${maxPayloadBytes}) throw new Error('Invalid or oversized plugin output')
          return output
        })(JSON.stringify, JSON.parse)`,
        pkg.manifest.entry,
        { type: 'global', strict: true },
      )
      if (result.error) {
        result.error.dispose()
        signal?.throwIfAborted()
        if (executionBudgetExceeded) throw new Error('Plugin execution exhausted its execution budget')
        throw new Error('Plugin failed to execute within the sandbox limits')
      }
      try {
        const output = context.getString(result.value)
        if (encoder.encode(output).byteLength > maxPayloadBytes) throw new Error('Plugin output exceeds 64 KiB')
        const ports = portValues(pkg.manifest.ports.filter((port) => port.direction === 'output'), JSON.parse(output))
        for (const value of Object.values(ports).flat()) {
          if (typeof value === 'object' && !authorizedAssets.has(value.assetId)) {
            throw new Error('Plugin output references a media asset that was not supplied as input')
          }
        }
        return ports
      } finally {
        result.value.dispose()
      }
    } finally {
      context.dispose()
    }
  } finally {
    runtime.dispose()
  }
}
