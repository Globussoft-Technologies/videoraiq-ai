// Explicitly scoped to development.json and pavank (13). No notification pipeline.
// Inspect: node scripts/seed-machine-ops-demo.js
// Insert:  node scripts/seed-machine-ops-demo.js --execute
import fs from 'node:fs';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import moment from 'moment-timezone';

const configUrl = new URL('../config/development.json', import.meta.url);
const { mongodb_uri: uri } = JSON.parse(fs.readFileSync(configUrl, 'utf8'));
const batch = 'machine-ops-pavank-20261130';
const machineId = 'demo-runtime-pavank';
try {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  const db = mongoose.connection.db;
  const admins = await db.collection('admins').find({ login: /^pavank$/i }).toArray();
  if (admins.length !== 1 || String(admins[0].user_id) !== '13') throw new Error('Expected pavank user 13');
  const camera = await db.collection('channels').findOne({ _id: new mongoose.Types.ObjectId('6ad228e62c5fa13bde21c8f7'), userId: '13', isAdded: true });
  if (!camera?.nvrId) throw new Error('Expected pavank active development camera');
  const existing = await db.collection('incidents').countDocuments({ userId: '13', eventId: { $regex: `^${batch}:` } });
  console.log(JSON.stringify({ config: 'development.json', database: db.databaseName, login: 'pavank', userId: '13', camera: camera.name, existing }));
  if (existing) throw new Error('Demo batch already exists; refusing duplicate insertion');
  const timezone = admins[0].timezone || 'Asia/Kolkata';
  const events = [['2026-11-28', '23:45', 'OFF']];
  for (const date of ['2026-11-29', '2026-11-30']) {
    for (const [clock, state] of [['08:00', 'ON'], ['08:15', 'OFF'], ['08:30', 'ON'], ['09:00', 'OFF'], ['10:00', 'ON'], ['11:00', 'OFF'], ['13:00', 'ON'], ['14:00', 'OFF']]) events.push([date, clock, state]);
  }
  const rows = events.map(([date, clock, state], index) => ({
    _id: new mongoose.Types.ObjectId(), userId: '13', incidentType: 'machineOpsDetection',
    eventId: `${batch}:${index}`, machineId, machineName: 'DEMO Roller Machine',
    machineState: state, incidentName: `Machine ${state}`,
    description: `DEMO: Roller machine is ${state}. Synthetic test event.`,
    timeOfIncident: moment.tz(`${date} ${clock}`, 'YYYY-MM-DD HH:mm', timezone).toDate(),
    channelId: camera._id, cameraId: String(camera._id), nvrId: camera.nvrId,
    Image: `https://placehold.co/960x540/png?text=DEMO+Machine+${state}`,
    videoLink: '', severity: 'low', type: 'gauge', resolved: false,
    report: { status: false, description: '', resolvedAt: null, reportedAt: null },
    liveDemoData: false, triggerNotification: false, createdAt: new Date(), updatedAt: new Date(),
  }));
  if (rows.some(row => row.timeOfIncident > new Date())) throw new Error('Refusing future demo events');
  if (process.argv.includes('--execute')) {
    const manifestDir = new URL('../.demo-seeds/', import.meta.url);
    fs.mkdirSync(manifestDir, { recursive: true });
    const manifest = { batch, config: 'development.json', fingerprint: crypto.createHash('sha256').update(uri).digest('hex'), userId: '13', machineId, ids: rows.map(row => String(row._id)), createdAt: new Date().toISOString() };
    fs.writeFileSync(new URL(`${batch}.json`, manifestDir), JSON.stringify(manifest, null, 2), { flag: 'wx' });
    await db.collection('incidents').insertMany(rows, { ordered: true });
    const inserted = await db.collection('incidents').countDocuments({ userId: '13', eventId: { $regex: `^${batch}:` } });
    if (inserted !== rows.length) throw new Error('Inserted record count did not match');
    console.log(JSON.stringify({ inserted, batch, timezone, dates: ['2026-11-29', '2026-11-30'], expectedFullDay: { active: '2 hrs 45 mins', idle: '21 hrs 15 mins' } }));
  } else console.log(JSON.stringify({ planned: rows.length, execute: false }));
} catch (error) {
  console.error(error instanceof mongoose.Error ? error.name : error.message);
  process.exitCode = 1;
} finally { await mongoose.disconnect(); }
