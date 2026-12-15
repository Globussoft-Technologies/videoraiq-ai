import { expect, it, vi } from 'vitest';
import { DETECTION_MODES_MAP } from '../../../constants/detectionTypes.js';

vi.mock('axios', () => ({ default: { post: vi.fn() } }));
vi.mock('../../../utils/database.js', () => ({ redis: {} }));
vi.mock('../../../utils/adminEndpoints.js', () => ({
  resolveAdminEndpoints: vi.fn().mockResolvedValue({ detectionUrl: 'http://ds.test' }),
}));

const { default: axios } = await import('axios');
const { default: python } = await import('../../../services/python.service.js');

it.each([
  ['startNewDetection', '/stream'],
  ['updateNewDetection', '/detectors/update'],
])('%s sends posture zones and per-zone triggers to the detection service', async (method, path) => {
  axios.post.mockClear();
  axios.post.mockResolvedValue({ data: { status: 'ok' } });

  const zones = [
    [[0, 0], [100, 0], [100, 100], [0, 100]],
    [[100, 0], [200, 0], [200, 100], [100, 100]],
  ];
  await python[method]({
    camera_id: 'camera',
    nvr_id: 'nvr',
    admin_id: 'admin',
    detection_modes: DETECTION_MODES_MAP.personPostureDetectionSettings,
    zones,
    zone_configs: [{ name: 'Workstation', trigger_on: 'sitting' }, { name: 'Walkway' }],
    confidence_thresholds: { trigger_on: 'standing', trigger_notification: false },
    severity: 'moderate',
  });

  expect(axios.post).toHaveBeenCalledTimes(1);
  expect(axios.post).toHaveBeenCalledWith(
    `http://ds.test${path}`,
    {
      camera_id: 'camera',
      nvr_id: 'nvr',
      admin_id: 'admin',
      detectors: [{
        name: 'personPostureDetectionSettings',
        zones,
        zone_configs: [
          { name: 'Workstation', trigger_on: 'sitting' },
          { name: 'Walkway', trigger_on: 'standing' },
        ],
        trigger_on: 'standing',
        zone_name: 'Workstation',
        severity: 'moderate',
        trigger_notification: false,
      }],
    },
    expect.any(Object),
  );
});
