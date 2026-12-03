import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../utils/database.js', () => ({ redis: {} }));
import service from '../../core/v1/client/client.service.js';
import NVR from '../../core/v1/NVR/nvr.model.js';
let currentRoster;

const roster = [
  ['11', 'TestingLw', 'active', 'c@example.test'],
  ['12', 'asffd', 'expired', 'b@example.test'],
  ['13', 'Rahul', 'expired', 'a@example.test'],
  ['14', 'sANj', 'expired', 'd@example.test'],
  ['15', 'testing dev', 'expired', 'f@example.test'],
  ['16', 'Staging', 'pending', 'e@example.test'],
].map(([user_id, name_f, status, email]) => ({
  user_id, name_f, status, email, login: name_f,
  createdAt: '2026-01-01', subscriptionSnapshot: { planName: 'Test Plan' },
}));

beforeEach(() => {
  currentRoster = roster;
  vi.spyOn(service, '_getClientRoster').mockImplementation(async () => currentRoster);
  vi.spyOn(service, '_getLatestInvoiceName').mockResolvedValue('Test Plan');
  vi.spyOn(NVR, 'aggregate').mockResolvedValue([]);
});
afterEach(() => vi.restoreAllMocks());
async function list(query) {
  const res = { send: vi.fn(), status: vi.fn() }; res.status.mockReturnValue(res);
  await service.listAdmins({ query }, res);
  return res.send.mock.calls[0][0].body.data;
}

describe('client sorting across status groups and pages', () => {
  it('sorts all names ascending before pagination, regardless of status', async () => {
    const first = await list({ sortBy: 'name', sortOrder: 'asc', limit: '3' });
    const second = await list({ sortBy: 'name', sortOrder: 'asc', skip: '3', limit: '3' });
    expect(first.admins.map(row => row.name)).toEqual(['asffd', 'Rahul', 'sANj']);
    expect(second.admins.map(row => row.name)).toEqual(['Staging', 'testing dev', 'TestingLw']);
    expect(first.totalCount).toBe(6);
    expect(second.totalCount).toBe(6);
  });
  it('sorts all names descending across pages', async () => {
    const first = await list({ sortBy: 'name', sortOrder: 'desc', limit: '3' });
    const second = await list({ sortBy: 'name', sortOrder: 'desc', skip: '3', limit: '3' });
    expect([...first.admins, ...second.admins].map(row => row.name))
      .toEqual(['TestingLw', 'testing dev', 'Staging', 'sANj', 'Rahul', 'asffd']);
  });
  it('sorts email globally instead of keeping active clients on top', async () => {
    const data = await list({ sortBy: 'email', sortOrder: 'asc' });
    expect(data.admins.map(row => row.userId)).toEqual(['13', '12', '11', '14', '16', '15']);
  });
  it.each([
    ['asc', ['13', '12', '11', '14', '16', '15']],
    ['desc', ['15', '16', '14', '11', '12', '13']],
  ])('sorts email %s across all pages without duplicates', async (sortOrder, expected) => {
    const pages = [];
    for (const skip of [0, 2, 4]) {
      const data = await list({ sortBy: 'email', sortOrder, skip: String(skip), limit: '2' });
      expect(data.totalCount).toBe(6);
      pages.push(...data.admins.map(row => row.userId));
    }
    expect(pages).toEqual(expected);
    expect(new Set(pages).size).toBe(6);
  });
  it('compares email case-insensitively and keeps equal values stable in descending order', async () => {
    currentRoster = [
      { ...roster[0], user_id: '22', email: 'SAME@example.test' },
      { ...roster[1], user_id: '21', email: 'same@example.test' },
      { ...roster[2], user_id: '23', email: 'z@example.test' },
    ];
    const first = await list({ sortBy: 'email', sortOrder: 'desc', limit: '2' });
    const second = await list({ sortBy: 'email', sortOrder: 'desc', skip: '2', limit: '2' });
    expect([...first.admins, ...second.admins].map(row => row.userId)).toEqual(['23', '21', '22']);
  });
  it('keeps descending email sorting with status and plan filters', async () => {
    const first = await list({ sortBy: 'email', sortOrder: 'desc', status: 'expired', plan: 'test plan', limit: '2' });
    const second = await list({ sortBy: 'email', sortOrder: 'desc', status: 'expired', plan: 'test plan', skip: '2', limit: '2' });
    expect(first.totalCount).toBe(4);
    expect([...first.admins, ...second.admins].map(row => row.userId)).toEqual(['15', '14', '12', '13']);
  });
  it('retains active-first ordering when no column is selected', async () => {
    const data = await list({});
    expect(data.admins.map(row => row.status)).toEqual(['active', 'expired', 'expired', 'expired', 'expired', 'pending']);
  });
  it('retains search, plan and status filters before pagination', async () => {
    const data = await list({ sortBy: 'name', sortOrder: 'asc', status: 'expired', plan: 'test plan', search: 'testing dev', limit: '1' });
    expect(data.totalCount).toBe(1);
    expect(data.admins[0].name).toBe('testing dev');
  });
  it('uses stable IDs for equal names on different pages', async () => {
    currentRoster = [
      { ...roster[0], user_id: '22', name_f: 'Same' },
      { ...roster[1], user_id: '21', name_f: 'Same' },
    ];
    const first = await list({ sortBy: 'name', sortOrder: 'asc', limit: '1' });
    const second = await list({ sortBy: 'name', sortOrder: 'asc', skip: '1', limit: '1' });
    expect([first.admins[0].userId, second.admins[0].userId]).toEqual(['21', '22']);
  });
});
