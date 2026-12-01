export function formatDemoSeverity(value) {
  const label = String(value ?? '').trim();
  return /^(moderate|medium)$/i.test(label) ? 'Medium' : label;
}
