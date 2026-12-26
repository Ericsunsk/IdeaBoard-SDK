# IdeaBoard SDK

`@ideaboard/sdk` defines the plugin bundle and local development interface for IdeaBoard Canvas. The host, Plugin API, SDK and each plugin have independent versions.

## Develop a node

Copy [the local-label example](examples/local-label) to a standalone project. It reads a local image reference and produces a text label. The manifest declares its stable plugin and port IDs, input counts, standard parameter defaults, state version and source entry. The SDK records its build version when packaging.

Use Node.js 22.15.0 or later. Run `npm ci` and `npm pack` in the SDK checkout to build the tarball, then run these commands in the standalone project with its path.

```sh
npm install --no-save --package-lock=false /path/to/ideaboard-sdk-0.1.0.tgz
npm run pack
npm run preview
npm test
```

To use a published SDK version, set that version in the example's `package.json` and run `npm install`.

An interactive preview displays fixture inputs, prompts for standard parameter values and runs the node after confirmation. Use Ctrl-C to cancel. In CI the same command takes parameter values from the fixture and emits JSON. Keep actual media and service credentials out of the package.

A standalone project can define its entry using JavaScript or TypeScript.

```ts
import { definePlugin } from '@ideaboard/sdk'

export default definePlugin(({ parameters }) => ({
  label: [String(parameters.title)],
}))
```

The packager bundles the entry as a single JavaScript program and prints its SHA-256. Packages declare compatible host and Plugin API ranges. Changing a published package requires a new plugin version. The optional UI entry bundles independently. This SDK release packages it without previewing or executing it.

`@ideaboard/sdk/package` validates metadata and admits bounded packages. `@ideaboard/sdk/sandbox` evaluates a local program in a bounded QuickJS context. Input and output cross the boundary as plain data. The first release provides no network, credentials, persistence, billing or other host calls.

## Verify a release candidate

Run `npm ci` and `npm test`, then build the candidate once with `npm pack`. Install that tarball into a clean copy of the example instead of resolving the package from the registry. The public Candidate workflow performs these steps and uploads the SDK tarball, bundled example and their SHA-256 values.

The private IdeaBoard host validates that same candidate before publication. Publish the exact verified tarball, then repeat the example instructions using the published version in a clean directory.
