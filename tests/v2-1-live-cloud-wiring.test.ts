import {describe, expect, it} from 'vitest';
import {
  BLOCKED_LEGACY_PROJECTS,
  defaultCloudSettings,
  getLoadedGisOAuth2,
  validateDriveClientId,
  validateFirebasePublicConfig
} from '@vyaj/cloud';

describe('VYAJ INFINITY X v2.1.0 — Live Cloud Config & Safety Guards', () => {
  it('blocks legacy production project hishob-4b548 and validates new Firebase Web Config strictly', () => {
    expect(BLOCKED_LEGACY_PROJECTS).toContain('hishob-4b548');

    expect(() =>
      validateFirebasePublicConfig({
        projectId: 'hishob-4b548',
        apiKey: 'AIza' + 'x'.repeat(35),
        appId: '1:528801714157:web:c7e43ad3b05203b87be1e4',
        ownerUid: 'owner_uid_1'
      })
    ).toThrow('LEGACY_PROJECT_BLOCKED');

    const ok = validateFirebasePublicConfig({
      projectId: 'vyaj-infinity-x-prod',
      apiKey: 'AIza' + 'A'.repeat(35),
      appId: '1:123456789:web:abcdef123456',
      ownerUid: 'owner_sandeep_01'
    });
    expect(ok.projectId).toBe('vyaj-infinity-x-prod');
    expect(ok.ownerUid).toBe('owner_sandeep_01');
  });

  it('validates Google Drive OAuth Web Client ID format and fails closed offline in Node', () => {
    expect(validateDriveClientId('123456789-abc.apps.googleusercontent.com')).toBe(
      '123456789-abc.apps.googleusercontent.com'
    );
    expect(() => validateDriveClientId('not-a-valid-client')).toThrow('INVALID_DRIVE_CLIENT_ID');
    expect(getLoadedGisOAuth2()).toBeNull();
    expect(defaultCloudSettings().receipts.length).toBe(0);
  });
});
