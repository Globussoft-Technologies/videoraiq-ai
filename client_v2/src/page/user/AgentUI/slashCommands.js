export const localCommands = [
  { name: 'help', usage: '/help', summary: 'Show available commands' },
  { name: 'compact', usage: '/compact' },
  { name: 'export', usage: '/export', aliases: ['exports'] },
  { name: 'new', aliases: ['clear'], usage: '/new', summary: 'Start a new chat' },
  { name: 'delete', usage: '/delete', summary: 'Review deletion of the current chat' },
  { name: 'stop', usage: '/stop', summary: 'Stop the current run' },
  { name: 'add_nvr', aliases: ['add-nvr', 'addnvr'], usage: '/add_nvr', summary: 'Open the Add NVR form' },
];

const commandSummaries = {
  compact: 'Summarize earlier messages while keeping recent exchanges and the visible chat history.',
  export: 'Download this conversation as Markdown (.md) or PDF.',
};

export function visibleCommands(commands) {
  return commands.filter((entry) => entry.name !== 'status').map((entry) => ({
    ...entry, summary: commandSummaries[entry.name] || entry.summary,
  }));
}

export function commandName(text) {
  const name = text.match(/^\s*\/([A-Za-z][A-Za-z_-]{0,30})(?:\s|$)/)?.[1].toLowerCase() ?? null;
  return name === 'exports' ? 'export' : name;
}
