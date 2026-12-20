export type SlashCommandInfo = {
  name: string
  description: string
  usage: string
  source: 'codeon' | 'engine'
}

const BUILTIN_COMMANDS: SlashCommandInfo[] = [
  {
    name: 'plan',
    description: 'Plan first without editing files',
    usage: '/plan [request]',
    source: 'codeon',
  },
  {
    name: 'build',
    description: 'Switch to build mode with approval',
    usage: '/build [request]',
    source: 'codeon',
  },
  {
    name: 'ask',
    description: 'Switch to Ask-first mode',
    usage: '/ask [request]',
    source: 'codeon',
  },
  {
    name: 'auto',
    description: 'Auto-approve edits and commands',
    usage: '/auto',
    source: 'codeon',
  },
  {
    name: 'model',
    description: 'Choose a model',
    usage: '/model [name]',
    source: 'codeon',
  },
  {
    name: 'compact',
    description: 'Compact this conversation',
    usage: '/compact',
    source: 'codeon',
  },
  {
    name: 'new',
    description: 'Start a new chat',
    usage: '/new',
    source: 'codeon',
  },
  {
    name: 'clear',
    description: 'Clear this chat',
    usage: '/clear',
    source: 'codeon',
  },
  {
    name: 'settings',
    description: 'Open settings',
    usage: '/settings',
    source: 'codeon',
  },
  {
    name: 'models',
    description: 'Connect models and providers',
    usage: '/models',
    source: 'codeon',
  },
  {
    name: 'providers',
    description: 'Connect models and providers',
    usage: '/providers',
    source: 'codeon',
  },
  {
    name: 'help',
    description: 'Show all commands',
    usage: '/help',
    source: 'codeon',
  },
]

export function buildSlashCommands(
  engineCommands: Array<{ name: string; description?: string }> | undefined,
): SlashCommandInfo[] {
  const commands = BUILTIN_COMMANDS.map((command) => ({ ...command }))
  const seen = new Set(commands.map((command) => command.name))
  for (const raw of engineCommands ?? []) {
    const name = String(raw?.name ?? '')
      .trim()
      .replace(/^\//, '')
    if (!name || seen.has(name)) continue
    seen.add(name)
    commands.push({
      name,
      description: String(raw.description ?? '').trim() || 'Run command',
      usage: `/${name}`,
      source: 'engine',
    })
  }
  return commands
}

export function parseSlashCommand(input: string): { name: string; args: string } | null {
  const trimmed = input.trim()
  if (!trimmed.startsWith('/')) return null
  const match = /^\/([A-Za-z0-9_:-]+)(?:\s+([\s\S]*))?$/.exec(trimmed)
  if (!match) return null
  return { name: match[1]!.toLowerCase(), args: (match[2] ?? '').trim() }
}
