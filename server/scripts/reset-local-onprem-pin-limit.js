// Only the isolated dev:onprem Redis instance; never reads shared Redis config.
import fs from 'node:fs';
import dotenv from 'dotenv';
import Redis from 'ioredis';

const file = new URL('../.env.onprem.local', import.meta.url);
if (!fs.existsSync(file)) throw new Error('Start npm run dev:onprem first; local secrets file is missing.');
const local = dotenv.parse(fs.readFileSync(file));
if (!local.ONPREM_LOCAL_REDIS_PASSWORD) throw new Error('Missing isolated local Redis password.');
const redis = new Redis({ host: '127.0.0.1', port: 6389, username: 'default',
  password: local.ONPREM_LOCAL_REDIS_PASSWORD, lazyConnect: true,
  maxRetriesPerRequest: 0, enableOfflineQueue: false, connectTimeout: 3000,
  commandTimeout: 3000, retryStrategy: () => null });
redis.on('error', () => {});
try {
  await redis.connect();
  let cursor = '0', removed = 0;
  do {
    const [next, keys] = await redis.scan(cursor, 'MATCH', 'onprem-superadmin:attempts:*', 'COUNT', 100);
    cursor = next;
    if (keys.length) removed += await redis.del(...keys);
  } while (cursor !== '0');
  console.log(`Reset ${removed} PIN attempt counters on isolated local Redis (127.0.0.1:6389). Sessions and other data unchanged.`);
} catch {
  console.error('Could not reset isolated local Redis. Check npm run dev:onprem is running.');
  process.exitCode = 1;
} finally { redis.disconnect(); }
