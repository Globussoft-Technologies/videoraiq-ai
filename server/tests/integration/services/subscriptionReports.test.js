import { beforeAll, afterAll, beforeEach, it, expect, vi } from 'vitest';
import mongoose from 'mongoose';
import { connectMongo, disconnectMongo, clearCollections } from '../dbSetup.js';

vi.mock('axios', () => ({ default: { post: vi.fn() } }));
vi.mock('../../../utils/adminEndpoints.js', () => ({ resolveAdminEndpoints: async () => ({ detectionUrl: 'http://ds', attendanceUrl: 'http://attendance' }) }));
vi.mock('../../../utils/logger.js', () => ({ default: { error: vi.fn() } }));
vi.mock('../../../utils/database.js', () => ({ redis: { get: vi.fn(), set: vi.fn(), publish: vi.fn() } }));
vi.mock('../../../socket.js', () => ({ sendPayloadToUser: vi.fn() }));
vi.mock('@sendgrid/mail', () => ({ default: { setApiKey: vi.fn(), send: vi.fn() } }));

import axios from 'axios';
import Admin from '../../../core/v1/admin/admin.model.js';
import Attendance from '../../../core/v2/attendanceAutoEmailReport/attendanceAutoEmailReport.model.js';
import Measurement from '../../../core/v2/measurementAutoEmailReport/measurementAutoEmailReport.model.js';
import Solder from '../../../core/v2/solderAutoEmailReport/solderAutoEmailReport.model.js';
import Legacy from '../../../core/v1/autoEmailReport/autoEmailReport.model.js';
import { pauseSubscriptionReports, resumeSubscriptionReports, assertSubscriptionReportCanSend } from '../../../services/subscriptionReports.js';
import { expireSubscription } from '../../../services/subscriptionExpiry.js';
import { recoverSubscription } from '../../../services/subscriptionRecovery.js';

beforeAll(connectMongo);
afterAll(disconnectMongo);
beforeEach(async () => {
  await clearCollections();
  axios.post.mockReset();
  axios.post.mockResolvedValue({ data: { status: 'ok', success: true, resumed: [], failed: [] } });
});

async function fixtures() {
  const owner = await Admin.create({ user_id: '42', login: 'owner', email: 'owner@example.test' });
  const common = { adminId: owner._id, title: 'daily', recipients: ['owner@example.test'], timezone: 'Asia/Kolkata',
    schedule: { frequency: 'daily', time: '07:00' }, formats: ['pdf'] };
  const attendance = await Attendance.create(common);
  const disabled = await Attendance.create({ ...common, title: 'manually disabled', enabled: false });
  const measurement = await Measurement.create(common);
  const solder = await Solder.create({ ...common, userId: '42', channelId: new mongoose.Types.ObjectId(), reportType: 'total' });
  const legacy = await Legacy.create({ adminId: owner._id, reportsTitle: 'legacy', frequency: [{ Daily: 1, Time: '09:30' }], sendTestMail: false });
  return { owner, attendance, disabled, measurement, solder, legacy };
}

it('pauses and resumes every report family without losing schedules or manually disabled state', async () => {
  const f = await fixtures();
  const original = (await Legacy.findById(f.legacy._id).lean()).frequency;
  await pauseSubscriptionReports(f.owner);
  await pauseSubscriptionReports(f.owner);
  for (const [model, row] of [[Attendance, f.attendance], [Measurement, f.measurement], [Solder, f.solder]]) {
    const paused = await model.findById(row._id).lean();
    expect(paused).toMatchObject({ enabled: true, subscriptionPaused: true, schedule: { frequency: 'daily', time: '07:00' } });
    expect(await model.find({ enabled: true, subscriptionPaused: { $ne: true } })).toHaveLength(0);
    await expect(assertSubscriptionReportCanSend(model, row)).rejects.toHaveProperty('code', 'SUBSCRIPTION_REPORT_PAUSED');
  }
  expect((await Legacy.findById(f.legacy._id).lean()).frequency).toEqual(original);
  await Attendance.updateOne({ _id: f.attendance._id }, { $set: { enabled: false } });
  await resumeSubscriptionReports(f.owner);
  await resumeSubscriptionReports(f.owner);
  expect((await Attendance.findById(f.disabled._id)).enabled).toBe(false);
  expect((await Attendance.findById(f.attendance._id)).enabled).toBe(false);
  expect((await Measurement.findById(f.measurement._id))).toMatchObject({ enabled: true, subscriptionPaused: false });
  expect((await Solder.findById(f.solder._id))).toMatchObject({ enabled: true, subscriptionPaused: false });
  expect((await Legacy.findById(f.legacy._id).lean()).frequency).toEqual(original);
  await expect(assertSubscriptionReportCanSend(Measurement, f.measurement)).resolves.toBeUndefined();
});

it('keeps pauses tenant-scoped and leaves unmarked manually disabled legacy-era reports off', async () => {
  const f = await fixtures();
  const other = await Attendance.create({ adminId: new mongoose.Types.ObjectId(), title: 'other', timezone: 'Asia/Kolkata', schedule: { frequency: 'daily' }, enabled: false });
  await pauseSubscriptionReports(f.owner);
  expect((await Attendance.findById(other._id)).subscriptionPaused).toBe(false);
  await resumeSubscriptionReports(f.owner);
  expect((await Attendance.findById(other._id)).enabled).toBe(false);
});

it('blocks final delivery when the owner expires before the report pause sweep runs', async () => {
  const f = await fixtures();
  await Admin.updateOne({ _id: f.owner._id }, { $set: { 'subscriptionSnapshot.expiresAt': new Date(0) } });
  await expect(assertSubscriptionReportCanSend(Attendance, f.attendance)).rejects.toHaveProperty('code', 'SUBSCRIPTION_REPORT_PAUSED');
});

it('restores auto-mails through verified renewal even after DS stop failures', async () => {
  const f = await fixtures();
  axios.post.mockRejectedValue(new Error('DS temporarily offline'));
  await expect(expireSubscription(f.owner._id)).rejects.toThrow('DS temporarily offline');
  expect((await Measurement.findById(f.measurement._id)).subscriptionPaused).toBe(true);
  expect((await Legacy.findById(f.legacy._id)).frequency).toHaveLength(1);
  axios.post.mockResolvedValue({ data: { success: true } });
  const expiry = new Date('2099-01-01');
  await recoverSubscription(f.owner._id, expiry);
  expect((await Measurement.findById(f.measurement._id))).toMatchObject({ enabled: true, subscriptionPaused: false });
  expect((await Attendance.findById(f.disabled._id)).enabled).toBe(false);
  await expect(assertSubscriptionReportCanSend(Measurement, f.measurement)).resolves.toBeUndefined();
});

it('does not resume reports without a verified renewal', async () => {
  const f = await fixtures();
  await expireSubscription(f.owner._id);
  await recoverSubscription(f.owner._id);
  expect((await Measurement.findById(f.measurement._id)).subscriptionPaused).toBe(true);
});

it('retries a partial report restore and keeps recovery until every collection succeeds', async () => {
  const f = await fixtures();
  await expireSubscription(f.owner._id);
  const update = vi.spyOn(Measurement, 'updateMany').mockRejectedValueOnce(new Error('temporary report storage failure'));
  try {
    await expect(recoverSubscription(f.owner._id, new Date('2099-01-01'))).rejects.toThrow('temporary report storage failure');
    expect((await Admin.findById(f.owner._id)).subscriptionRecovery).toBeDefined();
    expect((await Measurement.findById(f.measurement._id)).subscriptionPaused).toBe(true);
    await recoverSubscription(f.owner._id);
    expect((await Measurement.findById(f.measurement._id)).subscriptionPaused).toBe(false);
    expect((await Admin.findById(f.owner._id)).subscriptionRecovery).toBeUndefined();
  } finally { update.mockRestore(); }
});

it('scheduled report runners skip paused reports without contacting the email provider', async () => {
  const f = await fixtures();
  await pauseSubscriptionReports(f.owner);
  const { default: attendance } = await import('../../../core/v2/attendanceAutoEmailReport/attendanceAutoEmailReport.service.js');
  const { default: measurement } = await import('../../../core/v2/measurementAutoEmailReport/measurementAutoEmailReport.service.js');
  const { default: solder } = await import('../../../core/v2/solderAutoEmailReport/solderAutoEmailReport.service.js');
  const { default: mail } = await import('@sendgrid/mail');
  await attendance.runDueReports();
  await measurement.runDueReports();
  await solder.runDueReports();
  expect(mail.send).not.toHaveBeenCalled();
});
