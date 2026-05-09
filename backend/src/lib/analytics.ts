import { config } from '../config';

const postHogAssetOrigins: Record<string, string> = {
  'https://us.i.posthog.com': 'https://us-assets.i.posthog.com',
  'https://eu.i.posthog.com': 'https://eu-assets.i.posthog.com',
};

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function safeScriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

export function getPostHogConnectOrigin(): string | null {
  if (!config.analytics.posthog.key) return null;
  return config.analytics.posthog.host;
}

export function getPostHogAssetOrigin(): string | null {
  if (!config.analytics.posthog.key) return null;
  return postHogAssetOrigins[config.analytics.posthog.host] || null;
}

export function getPostHogCspOrigins(): { scriptSrc: string[]; connectSrc: string[] } {
  const assetOrigin = getPostHogAssetOrigin();
  const connectOrigin = getPostHogConnectOrigin();

  return {
    scriptSrc: assetOrigin ? [assetOrigin] : [],
    connectSrc: connectOrigin ? [connectOrigin] : [],
  };
}

export function renderPostHogAnalytics(nonce?: string): string {
  const postHogKey = config.analytics.posthog.key;
  const postHogHost = config.analytics.posthog.host;
  const appEnv = config.analytics.appEnv;
  const assetOrigin = getPostHogAssetOrigin();

  if (!postHogKey || !assetOrigin) return '';

  const nonceAttr = nonce ? ` nonce="${escapeHtmlAttribute(nonce)}"` : '';
  const initConfig = {
    api_host: postHogHost,
    capture_pageview: false,
    capture_pageleave: true,
    autocapture: false,
    disable_session_recording: true,
    person_profiles: 'identified_only',
    loaded: '__POSTHOG_LOADED__',
  };
  const serializedConfig = safeScriptJson(initConfig).replace(
    '"__POSTHOG_LOADED__"',
    `function(posthog) {
        if (posthog && typeof posthog.stopSessionRecording === 'function') {
          posthog.stopSessionRecording();
        }
      }`,
  );

  return `
  <script${nonceAttr}>
    (function(documentRef, posthogRef) {
      if (posthogRef.__SV) return;

      window.posthog = posthogRef;
      posthogRef._i = [];
      posthogRef.init = function(apiKey, options, name) {
        function stub(target, methodPath) {
          var parts = methodPath.split('.');
          if (parts.length === 2) {
            target = target[parts[0]];
            methodPath = parts[1];
          }
          target[methodPath] = function() {
            target.push([methodPath].concat(Array.prototype.slice.call(arguments, 0)));
          };
        }

        var script = documentRef.createElement('script');
        script.type = 'text/javascript';
        script.async = true;
        script.crossOrigin = 'anonymous';
        script.src = ${safeScriptJson(`${assetOrigin}/static/array.js`)};
        var firstScript = documentRef.getElementsByTagName('script')[0];
        firstScript.parentNode.insertBefore(script, firstScript);

        var instance = posthogRef;
        if (name !== undefined) {
          instance = posthogRef[name] = [];
        } else {
          name = 'posthog';
        }
        instance.people = instance.people || [];
        instance.toString = function(includePeople) {
          var label = 'posthog';
          if (name !== 'posthog') label += '.' + name;
          if (!includePeople) label += ' (stub)';
          return label;
        };
        instance.people.toString = function() {
          return instance.toString(1) + '.people (stub)';
        };

        var methods = 'capture identify alias people.set people.set_once set_config register register_once unregister opt_out_capturing has_opted_out_capturing opt_in_capturing reset isFeatureEnabled onFeatureFlags getFeatureFlag getFeatureFlagPayload reloadFeatureFlags group identifyGroup get_group_property getSessionId get_session_replay_url get_property get_distinct_id debug stopSessionRecording startSessionRecording'.split(' ');
        for (var i = 0; i < methods.length; i += 1) {
          stub(instance, methods[i]);
        }
        posthogRef._i.push([apiKey, options, name]);
      };
      posthogRef.__SV = 1;
    })(document, window.posthog || []);

    window.proveItAnalytics = {
      appEnv: ${safeScriptJson(appEnv)},
      capture: function(eventName, properties) {
        if (!window.posthog || typeof window.posthog.capture !== 'function') return;
        var eventProperties = {};
        properties = properties || {};
        Object.keys(properties).forEach(function(key) {
          eventProperties[key] = properties[key];
        });
        eventProperties.app_env = ${safeScriptJson(appEnv)};
        window.posthog.capture(eventName, eventProperties);
      },
      capturePageview: function() {
        this.capture('$pageview', {
          path: window.location.pathname,
          current_url: window.location.href
        });
      }
    };

    window.posthog.init(${safeScriptJson(postHogKey)}, ${serializedConfig});
    window.posthog.register({ app_env: ${safeScriptJson(appEnv)} });
    window.proveItAnalytics.capturePageview();
  </script>`;
}
