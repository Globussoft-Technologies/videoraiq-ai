export const localCommands = [
  { name: 'help', usage: '/help', summary: 'Show available commands' },
  { name: 'new', aliases: ['clear'], usage: '/new', summary: 'Start a new chat' },
  { name: 'delete', usage: '/delete', summary: 'Review deletion of the current chat' },
  { name: 'stop', usage: '/stop', summary: 'Stop the current run' },
  { name: 'add_nvr', aliases: ['add-nvr', 'addnvr'], usage: '/add_nvr', summary: 'Open the Add NVR form' },
];

export function commandName(text) {
  return text.match(/^\s*\/([A-Za-z][A-Za-z_-]{0,30})(?:\s|$)/)?.[1].toLowerCase() ?? null;
}
