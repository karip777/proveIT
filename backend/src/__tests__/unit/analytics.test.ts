import { config } from '../../config';
import {
  getPostHogAssetOrigin,
  getPostHogConnectOrigin,
  getPostHogCspOrigins,
  renderPostHogAnalytics,
} from '../../lib/analytics';

const originalPostHogConfig = {
  appEnv: config.analytics.appEnv,
  key: config.analytics.posthog.key,
  host: config.analytics.posthog.host,
};

afterEach(() => {
  config.analytics.appEnv = originalPostHogConfig.appEnv;
  config.analytics.posthog.key = originalPostHogConfig.key;
  config.analytics.posthog.host = originalPostHogConfig.host;
});

describe('PostHog analytics helpers', () => {
  it('disables analytics rendering and CSP origins when the key is missing', () => {
    config.analytics.posthog.key = '';
    config.analytics.posthog.host = 'https://us.i.posthog.com';

    expect(renderPostHogAnalytics('test-nonce')).toBe('');
    expect(getPostHogAssetOrigin()).toBeNull();
    expect(getPostHogConnectOrigin()).toBeNull();
    expect(getPostHogCspOrigins()).toEqual({ scriptSrc: [], connectSrc: [] });
  });

  it('uses exact US PostHog CSP origins', () => {
    config.analytics.posthog.key = 'phc_test';
    config.analytics.posthog.host = 'https://us.i.posthog.com';

    expect(getPostHogAssetOrigin()).toBe('https://us-assets.i.posthog.com');
    expect(getPostHogConnectOrigin()).toBe('https://us.i.posthog.com');
    expect(getPostHogCspOrigins()).toEqual({
      scriptSrc: ['https://us-assets.i.posthog.com'],
      connectSrc: ['https://us.i.posthog.com'],
    });
  });

  it('uses exact EU PostHog CSP origins', () => {
    config.analytics.posthog.key = 'phc_test';
    config.analytics.posthog.host = 'https://eu.i.posthog.com';

    expect(getPostHogAssetOrigin()).toBe('https://eu-assets.i.posthog.com');
    expect(getPostHogConnectOrigin()).toBe('https://eu.i.posthog.com');
    expect(getPostHogCspOrigins()).toEqual({
      scriptSrc: ['https://eu-assets.i.posthog.com'],
      connectSrc: ['https://eu.i.posthog.com'],
    });
  });

  it('initializes PostHog without session replay or autocapture', () => {
    config.analytics.appEnv = 'staging';
    config.analytics.posthog.key = 'phc_test';
    config.analytics.posthog.host = 'https://us.i.posthog.com';

    const html = renderPostHogAnalytics('test-nonce');

    expect(html).toContain('nonce="test-nonce"');
    expect(html).toContain('https://us-assets.i.posthog.com/static/array.js');
    expect(html).toContain('"capture_pageview":false');
    expect(html).toContain('"autocapture":false');
    expect(html).toContain('"disable_session_recording":true');
    expect(html).toContain('window.posthog.register({ app_env: "staging" })');
    expect(html).toContain("this.capture('$pageview'");
    expect(html).toContain('eventProperties.app_env = "staging"');
    expect(html).toContain('stopSessionRecording');
  });
});
