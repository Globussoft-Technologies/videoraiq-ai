import { beforeAll, afterAll, beforeEach, describe, it, expect, vi } from 'vitest';
import mongoose from 'mongoose';
import { connectMongo, disconnectMongo, clearCollections } from '../dbSetup.js';
vi.mock('../../../core/v2/channels/channels.service.js', () => ({ default: {} }));
vi.mock('../../../utils/database.js', () => ({ redis: {} }));
const { default: service } = await import('../../../core/v2/agentActions/agentActions.service.js');
const { default: Admin } = await import('../../../core/v2/admin/admin.model.js');
const { default: Channel } = await import('../../../core/v2/channels/channels.model.js');
const { AgentRuntimeObservation } = await import('../../../core/v2/agentData/agentData.model.js');
beforeAll(connectMongo);
afterAll(disconnectMongo);
beforeEach(clearCollections);
const oid = () => new mongoose.Types.ObjectId();
async function fixture() {
  const owner = await Admin.create({ user_id: '41', login: 'sync-owner', email: 'sync@example.test' });
  const other = await Admin.create({ user_id: '42', login: 'other-owner', email: 'other@example.test' });
  const rows = [
    { _id: oid(), userId: '41', name: 'Enabled', isAdded: true, nvrId: oid(), detections: { crowdDetectionSettings: { id: oid(), enabled: true } } },
    { _id: oid(), userId: '41', name: 'Disabled', isAdded: true, nvrId: oid(), detections: { crowdDetectionSettings: { id: oid(), enabled: false } } },
    { _id: oid(), userId: '41', name: 'No detections', isAdded: true, nvrId: oid(), detections: {} },
    { _id: oid(), userId: '41', name: 'Inactive', isAdded: false, nvrId: oid(), detections: {} },
    { _id: oid(), userId: '42', name: 'Other tenant', isAdded: true, nvrId: oid(), detections: {} },
  ];
  await Channel.collection.insertMany(rows);
  return { owner, other, rows };
}
async function request(principal, query = {}, authorized = [], permission = true) {
  const req = { query, verified: { userData: principal, authorizedChannel: { channels: authorized }, permissionConfig: [{ permissionConfig: { channels: { view: permission } } }] }, header: () => undefined };
  const res = { status: vi.fn(), json: vi.fn() }; res.status.mockReturnValue(res);
  await service.detectionStatus(req, res);
  return { status: res.status.mock.calls[0][0], body: res.json.mock.calls[0][0].body };
}
describe('camera detection synchronization', () => {
  it('returns every owner camera, including disabled, inactive and unconfigured, without another tenant', async () => {
    const { owner } = await fixture();
    const result = await request({ adminId: String(owner._id) }, { adminId: String(owner._id) });
    expect(result.status).toBe(200);
    expect(result.body.data.total).toBe(4);
    const { cameras, statuses, items } = result.body.data;
    expect(cameras).toHaveLength(4);
    expect(cameras.find(row => row.cameraName === 'No detections').detections).toEqual([]);
    expect(cameras.find(row => row.cameraName === 'Inactive').isAdded).toBe(false);
    expect(cameras.find(row => row.cameraName === 'Disabled').detections[0]).toMatchObject({ configuredEnabled: false, runtimeState: 'unknown' });
    expect(cameras.find(row => row.cameraName === 'Enabled').detections[0]).toMatchObject({ configuredEnabled: true, settingId: expect.any(String) });
    expect(items).toEqual(statuses);
  });
  it('preserves the added-camera default and detector filter without adminId', async () => {
    const { owner } = await fixture();
    const result = await request({ adminId: String(owner._id) }, { detectionType: 'crowdDetectionSettings', configuredEnabled: 'false' });
    expect(result.body.data.total).toBe(1);
    expect(result.body.data.statuses).toHaveLength(1);
    expect(result.body.data.statuses[0].configuredEnabled).toBe(false);
  });
  it('rejects cross-tenant admin selection and invalid filters', async () => {
    const { owner, other } = await fixture();
    expect((await request({ adminId: String(owner._id) }, { adminId: String(other._id) })).status).toBe(403);
    expect((await request({ adminId: String(owner._id) }, { adminId: 'bad' })).status).toBe(400);
    expect((await request({ adminId: String(owner._id) }, { includeInactive: 'bad' })).status).toBe(400);
  });
  it('requires an explicit admin for DS and scopes runtime observations to that admin', async () => {
    const { owner } = await fixture();
    const ds = { system: true, service: 'python-backend' };
    expect((await request(ds)).status).toBe(400);
    const lookup = vi.spyOn(AgentRuntimeObservation, 'findOne');
    const result = await request(ds, { adminId: String(owner._id) });
    expect(result.body.data.total).toBe(4);
    expect(lookup).toHaveBeenCalledWith(expect.objectContaining({ accountId: String(owner._id) }));
    lookup.mockRestore();
  });
  it('retains member camera assignments and channelIds intersection', async () => {
    const { owner, rows } = await fixture();
    const principal = { adminId: String(owner._id), memberId: String(oid()) };
    const result = await request(principal, { adminId: String(owner._id), channelIds: `${rows[0]._id},${rows[1]._id},${rows[4]._id}` }, [rows[1]._id]);
    expect(result.body.data.total).toBe(1);
    expect(result.body.data.cameras[0].cameraId).toBe(String(rows[1]._id));
    expect((await request(principal, {}, [], false)).status).toBe(403);
  });
  it('paginates cameras consistently including those without detection rows', async () => {
    const { owner } = await fixture();
    const principal = { adminId: String(owner._id) };
    const first = await request(principal, { adminId: String(owner._id), limit: '2' });
    const second = await request(principal, { adminId: String(owner._id), limit: '2', skip: '2' });
    expect(first.body.data.hasMore).toBe(true);
    expect(second.body.data.hasMore).toBe(false);
    expect(new Set([...first.body.data.cameras, ...second.body.data.cameras].map(row => row.cameraId)).size).toBe(4);
  });
});
