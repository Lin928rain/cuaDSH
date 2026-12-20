import { createMcpToolDefinition } from '@deepseek-ai/dsh-mcp-client'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import packageInfo from '../package.json' with { type: 'json' }

const socket = String.raw`\\.\pipe\cua-driver`

export function registerCuaTool(ctx, getExecutable) {
  const active = new WeakSet()
  const turns = new WeakMap()
  const connections = new Map()

  ctx.on('tools/result', (call, result) => {
    if (call.agent && call.name === 'skill' && !result.isError && result.value?.name === 'cua-driver') {
      active.add(call.agent)
    }
  })
  ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
    if (turns.get(agent) !== turn) {
      active.delete(agent)
      turns.set(agent, turn)
    }
    if (message.source.kind === 'user' && message.content.some(block => (
      block.type === 'text' && /(?:^|\s)\/cua-driver(?=\s|$)/.test(block.text)
    ))) {
      active.add(agent)
    }
  })
  ctx.on('agent/status', ({ agent, status }) => {
    if (status === 'idle') active.delete(agent)
  })
  ctx.on('agent/disposed', ({ agent }) => { void close(agent) })
  ctx.effect(() => async () => {
    await Promise.all([...connections.keys()].map(close))
  }, 'cuaDSH MCP connections')

  const tool = createMcpToolDefinition(ctx, {
    name: 'cua_driver',
    rawName: 'cua_driver',
    description: 'Use the loaded cua-driver Skill to operate local apps. List tool names, describe a tool, or call it with JSON arguments. For multi-step browser work, use the same explicit session in every browser call.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['operation'],
      properties: {
        operation: { type: 'string', enum: ['list', 'describe', 'call'] },
        tool: { type: 'string', description: 'Exact Cua tool name for describe or call.' },
        arguments: { type: 'object', description: 'Arguments defined by the chosen Cua tool.' },
      },
    },
    async call(args, { agent, signal }) {
      if (!agent || !active.has(agent)) throw new Error('Load the cua-driver Skill in this turn first.')
      if (args.operation !== 'list' && !args.tool) throw new Error('Specify a Cua tool name.')

      const client = await connection(agent, signal)
      if (args.operation === 'call') {
        const result = await client.callTool({ name: args.tool, arguments: args.arguments ?? {} }, { signal, timeout: 60_000 })
        return includeStructuredContent(result)
      }

      const { tools } = await client.listTools(undefined, { signal, timeout: 10_000 })
      if (args.operation === 'list') return textResult(tools.map(({ name }) => name).join('\n'))
      const definition = tools.find(({ name }) => name === args.tool)
      if (!definition) throw new Error(`Unknown Cua tool: ${args.tool}`)
      const { name, description, inputSchema } = definition
      return textResult(JSON.stringify({ name, description, inputSchema }))
    },
  })
  // Newer DSH queries a registry with the viewing agent as its scope.
  if (typeof ctx.tools.include === 'function') {
    ctx.tools.include({
      get: (name, scope) => name === tool.name && active.has(scope) ? tool : undefined,
      getAll: scope => active.has(scope) ? [tool] : [],
    })
  } else {
    ctx.tools.register(tool, { when: ({ agent }) => active.has(agent) })
  }

  async function connection(agent, signal) {
    let entry = connections.get(agent)
    if (!entry) {
      const client = new Client({ name: 'cuaDSH', version: packageInfo.version })
      const lifetime = new AbortController()
      const abort = AbortSignal.any([signal, lifetime.signal])

      const ready = (async () => {
        const command = await getExecutable()
        abort.throwIfAborted()
        const transport = new StdioClientTransport({ command, args: ['mcp', '--socket', socket], stderr: 'ignore' })
        await client.connect(transport, { signal: abort, timeout: 8_000 })
        return client
      })().catch(async error => {
        if (connections.get(agent)?.client === client) await close(agent)
        throw error
      })

      entry = { client, lifetime, ready }
      connections.set(agent, entry)
      client.onclose = () => {
        if (connections.get(agent) === entry) connections.delete(agent)
      }
    }
    return entry.ready
  }

  async function close(agent) {
    const entry = connections.get(agent)
    if (!entry) return
    connections.delete(agent)
    entry.lifetime.abort()
    await entry.client.close().catch(error => {
      ctx.logger.warn(`[cuaDSH] ${error.message}`)
    })
  }
}

function includeStructuredContent(result) {
  if (result.isError || result.structuredContent === undefined) return result

  // Native DSH renders MCP content blocks while retaining structuredContent in the tool value.
  const json = JSON.stringify(result.structuredContent)
  const formattedJson = JSON.stringify(result.structuredContent, null, 2)
  if (result.content.some(block => block.type === 'text' && [json, formattedJson].includes(block.text.trim()))) {
    return result
  }

  return { ...result, content: [...result.content, { type: 'text', text: json }] }
}

function textResult(text) {
  return { content: [{ type: 'text', text }] }
}
