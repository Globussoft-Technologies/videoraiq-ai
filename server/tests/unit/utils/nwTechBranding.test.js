import { afterEach, expect, it, vi } from 'vitest';
import { applyNwTechEmailBranding } from '../../../utils/branding.js';
import { isAllWave, reportBrandName, reportEmailLogo, withScheduledReportBrand } from '../../../utils/reportBranding.js';

afterEach(() => vi.unstubAllEnvs());

it('applies NWTech to existing scheduled reports and embeds a single inline logo', async () => {
  vi.stubEnv('IS_NWTECHS', 'true');
  await withScheduledReportBrand({ allWaveBrand: true }, async () => {
    await Promise.resolve();
    expect(isAllWave()).toBe(false);
    expect(reportBrandName()).toBe('NWTech LMT');

    const report = {
      from: { name: 'VideoraIQ', email: 'reports@example.com' },
      html: `<div style="background:linear-gradient(#609ff7,#9274f5)">${reportEmailLogo()}</div>`,
      attachments: [{ filename: 'report.csv' }],
    };
    applyNwTechEmailBranding(report);
    applyNwTechEmailBranding(report);
    expect(report.from).toEqual({ name: 'NWTech LMT', email: 'reports@example.com' });
    expect(report.html).toContain('alt="NWTech LMT"');
    expect(report.html).toContain('#245b89');
    expect(report.attachments).toHaveLength(2);
    const logo = report.attachments[1];
    expect(report.html).toContain(`cid:${logo.content_id}`);
    expect(logo).toMatchObject({ filename: 'nwtech-logo-on-dark.png', type: 'image/png', disposition: 'inline' });
    expect(Buffer.from(logo.content, 'base64').subarray(0, 8)).toEqual(
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    );
  });
});

it('uses the deployment logo for older account and incident email templates', () => {
  vi.stubEnv('IS_NWTECHS', 'true');
  const email = { html: '<img alt="VideoraIQ" src="https://videoraiq.com/wp-content/uploads/2025/06/videoraIQ-dark-blue.webp">' };
  applyNwTechEmailBranding(email);
  expect(email.html).toMatch(/cid:.*alt="NWTech LMT"/);
  expect(email.attachments).toHaveLength(1);
  expect(email.attachments[0].filename).toBe('nwtech-logo.png');
});

it('preserves existing delivery branding when the flag is false', () => {
  vi.stubEnv('IS_NWTECHS', 'false');
  expect(withScheduledReportBrand({}, reportBrandName)).toBe('VideoraIQ');
  expect(withScheduledReportBrand({ allWaveBrand: true }, reportBrandName)).toBe('waveIQ');
  const email = { from: { name: 'VideoraIQ' }, html: 'Original' };
  applyNwTechEmailBranding(email);
  expect(email).toEqual({ from: { name: 'VideoraIQ' }, html: 'Original' });
});
