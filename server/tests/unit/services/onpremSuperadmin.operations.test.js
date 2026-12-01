import { expect, it, vi } from 'vitest';
import { build } from 'esbuild';
vi.mock('../../../utils/database.js', () => ({ redis: { get: vi.fn(), set: vi.fn(), publish: vi.fn(), on: vi.fn() } }));

it('loads all embedded operations alongside existing core models without a super admin service', async () => {
  await import('../../../core/v2/whatsapp/whatsapp.sharedSender.model.js');
  const operations = await import('../../../core/v2/onpremSuperadmin/operations.js');
  expect(operations.default).toBeTypeOf('function');
  expect(operations.startBackground).toBeTypeOf('function');
});

it('links the complete embedded backend using only files inside the core server image', async () => {
  const result = await build({ entryPoints: ['core/v2/onpremSuperadmin/operations.js'], bundle: true,
    platform: 'node', format: 'esm', packages: 'external', write: false, metafile: true });
  expect(Object.keys(result.metafile.inputs).some(file => file.includes('server-superadmin'))).toBe(false);
  expect(Object.keys(result.metafile.inputs).every(file => !file.startsWith('../'))).toBe(true);
});
