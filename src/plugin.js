import { defineTool } from '@deepseek-ai/dsh-tools'
import { specs, executeTool } from './tools.js'

export const name = 'shareboard'
export const inject = ['tools']

export function apply(ctx) {
  for (const spec of specs) {
    ctx.tools.register(
      defineTool({
        name: spec.name,
        description: spec.description,
        parameters: spec.parameters,
        output: {
          schema: { type: 'string' },
          render: (_args, value) => [{ type: 'text', text: value }],
        },
        async execute(args) {
          return JSON.stringify(executeTool(spec, args))
        },
      }),
    )
  }
}
