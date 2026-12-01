// Isolated local on-prem setup. Does not change server/.env or the shared dev DB.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import dotenv from 'dotenv';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const localFile = path.join(root, '.env.onprem.local');
const onprem = JSON.parse(fs.readFileSync(path.join(root, 'config/onprem.json'), 'utf8'));
if (!fs.existsSync(localFile)) {
  const pin = process.env.ONPREM_SUPERADMIN_PIN ?? String(onprem.ONPREM_SUPERADMIN_PIN || '');
  if (!/^\d{6}$/.test(pin)) throw new Error('Set a six-digit ONPREM_SUPERADMIN_PIN in the backend environment or config/onprem.json first.');
  fs.writeFileSync(localFile, [
    '# Local-only secrets. Never commit.',
    `ONPREM_SUPERADMIN_PIN=${pin}`,
    'ONPREM_LOCAL_MONGO_USER=onprem_local',
    `ONPREM_LOCAL_MONGO_PASSWORD=${randomBytes(24).toString('hex')}`,
    `ONPREM_LOCAL_REDIS_PASSWORD=${randomBytes(24).toString('hex')}`,
    '',
  ].join('\n'), { mode: 0o600 });
}
const local = dotenv.parse(fs.readFileSync(localFile));
const effectivePin = String(process.env.ONPREM_SUPERADMIN_PIN ?? onprem.ONPREM_SUPERADMIN_PIN ?? local.ONPREM_SUPERADMIN_PIN ?? '');
if (!/^\d{6}$/.test(effectivePin)) throw new Error('ONPREM_SUPERADMIN_PIN must be exactly six digits (terminal environment, then config/onprem.json, then .env.onprem.local).');
const pinSource = process.env.ONPREM_SUPERADMIN_PIN !== undefined ? 'terminal environment'
  : onprem.ONPREM_SUPERADMIN_PIN !== undefined ? 'server/config/onprem.json' : 'server/.env.onprem.local';
console.log(`On-prem PIN source: ${pinSource} (value hidden).`);
const docker = spawnSync('docker', ['compose', '--env-file', localFile, '-f', path.join(root, 'docker-compose.onprem-local.yml'), 'up', '-d', '--wait'], {
  cwd: root, env: { ...process.env, ...local }, stdio: 'inherit',
});
if (docker.error || docker.status !== 0) throw new Error('Local MongoDB/Redis could not start. Start Docker Desktop and rerun npm run dev:onprem.');
const port = Number(process.env.ONPREM_LOCAL_PORT || 5056);
const configuration = {
  ...onprem, port,
  mongodb_uri: `mongodb://${encodeURIComponent(local.ONPREM_LOCAL_MONGO_USER)}:${encodeURIComponent(local.ONPREM_LOCAL_MONGO_PASSWORD)}@127.0.0.1:27027/videora_onprem_local?authSource=admin`,
  Redis: { ...onprem.Redis, host: '127.0.0.1', port: 6389, username: 'default', password: local.ONPREM_LOCAL_REDIS_PASSWORD },
  PythonService: Object.fromEntries(Object.keys(onprem.PythonService || {}).map(key => [key, 'http://127.0.0.1:9'])),
  DataRetention: { ...onprem.DataRetention, enabled: false },
};
console.log(`Local on-prem core: http://127.0.0.1:${port}/api/v2 (isolated local MongoDB and Redis)`);
const child = spawn(process.execPath, ['server.js'], {
  cwd: root, stdio: 'inherit',
  env: { ...process.env, ...local, ONPREM_SUPERADMIN_PIN: effectivePin, NODE_ENV: 'onprem', NODE_CONFIG: JSON.stringify(configuration), PORT: String(port), T: 'local',
    API_FLOW_VISUALIZER: 'false', XRAY_LOCAL_TEST_MODE: 'false', XRAY_ENABLED: 'false' },
});
child.on('exit', code => process.exit(code ?? 1));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
