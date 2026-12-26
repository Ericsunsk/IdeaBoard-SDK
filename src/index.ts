export const sdkVersion = '0.1.0'
export const pluginApiVersion = '1.0.0'

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

export interface MediaInput {
  assetId: string
  label: string
}

export interface PluginInput {
  inputs: Record<string, (string | number | boolean | MediaInput)[]>
  parameters: Record<string, string | number | boolean>
}

export type PluginOutput = Record<string, (string | number | boolean | MediaInput)[]>

export function definePlugin(run: (input: PluginInput) => PluginOutput) {
  return run
}
