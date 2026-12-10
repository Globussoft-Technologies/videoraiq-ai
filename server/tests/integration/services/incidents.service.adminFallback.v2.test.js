// DS posted adminId "" for a camera (prod, 2026-12-08/10): findById threw a
// CastError, the API answered 500 and the incident was lost. The camera's
// owner must be used instead.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { clearCollections, connectMongo, disconnectMongo } from '../dbSetup.js';
import { serviceCtx } from '../../helpers/service.js';
vi.mock('../../../socket.js', () => ({ sendPayloadToUser: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../../core/v2/alerts/alert.events.js', () => ({ triggerAlertOnIncident: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../../services/push.service.js', () => ({ sendIncidentPush: vi.fn() }));
const { default: service } = await import('../../../core/v2/incidents/incidents.service.js');
const { default: Admin } = await import('../../../core/v2/admin/admin.model.js');
const { default: NVR } = await import('../../../core/v2/NVR/nvr.model.js');
const { default: Channel } = await import('../../../core/v2/channels/channels.model.js');
const { Incident } = await import('../../../core/v1/incidents/incidents.model.js');

let admin, nvr, camera;
beforeAll(connectMongo);
afterAll(disconnectMongo);
beforeEach(async () => {
  await clearCollections();
  admin = await Admin.create({ user_id: 'owner-1', login: 'owner-1', email: 'owner@test.com' });
  nvr = await NVR.create({ userId: admin.user_id, nvrName: 'Site', brand: 'hikvision', domain: 'http://nvr.test', location: 'Site', localNvrId: 'owner-nvr' });
  camera = await Channel.create({ userId: admin.user_id, nvrId: nvr._id, localChannelId: '1', streamingPath: '/stream/1', name: 'Dispatch', isAdded: true, detections: { deskAbsenceSettings: { enabled: true } } });
});

const post = async (adminId) => {
  const ctx = serviceCtx({ body: { incidentType: 'deskAbsence', incidentName: 'Desk absence', personPresent: false, timeOfIncident: new Date(), channelId: String(camera._id), nvrId: String(nvr._id), adminId } });
  ctx.next = vi.fn(); // an error reaches next() → global handler answers 500
  await service.createIncidents(ctx.req, ctx.res, ctx.next);
  return ctx;
};

describe('createIncidents — missing or bad adminId falls back to the camera owner', () => {
  it.each(['', undefined, String(new mongoose.Types.ObjectId())])('adminId %j', async (adminId) => {
    const { res, next } = await post(adminId);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
    const saved = await Incident.findOne({ channelId: camera._id }).lean();
    expect(saved.userId).toBe(admin.user_id);
  });

  it('still rejects (not 500) when the camera has no admin', async () => {
    await Admin.deleteMany({});
    const { res, next } = await post('');
    expect(next).not.toHaveBeenCalled();
    expect(await Incident.countDocuments()).toBe(0);
  });
});
