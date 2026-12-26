import { definePlugin } from '@ideaboard/sdk'

export default definePlugin(({ inputs, parameters }) => {
  const image = inputs.image?.[0]
  if (!image || typeof image !== 'object') throw new Error('Select an image')
  return { label: [`${parameters.prefix}: ${image.label}`] }
})
