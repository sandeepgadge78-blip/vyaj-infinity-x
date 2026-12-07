// On-demand lazy loader for Google Identity Services (GIS) OAuth2 browser client.
// Never loads external Google scripts during offline boot — only when owner clicks "Connect Google Drive".

import type {GisOAuth2Adapter} from './drive-backup.js';

interface GoogleAccountsGlobal {
  readonly google?: {
    readonly accounts?: {
      readonly oauth2?: GisOAuth2Adapter;
    };
  };
}

const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';

export function getLoadedGisOAuth2(): GisOAuth2Adapter | null {
  if (typeof window === 'undefined') return null;
  const g = (window as unknown as GoogleAccountsGlobal).google?.accounts?.oauth2;
  if (g && typeof g.initTokenClient === 'function' && typeof g.hasGrantedAllScopes === 'function') {
    return g;
  }
  return null;
}

export function loadGisOAuth2(timeoutMs = 15_000): Promise<GisOAuth2Adapter> {
  const existing = getLoadedGisOAuth2();
  if (existing) return Promise.resolve(existing);
  if (typeof document === 'undefined') return Promise.reject(new Error('BROWSER_REQUIRED'));
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return Promise.reject(new Error('OFFLINE_DRIVE_UNAVAILABLE'));
  }

  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (err: Error | null, api?: GisOAuth2Adapter) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      if (err) reject(err);
      else resolve(api!);
    };

    const timer = window.setTimeout(() => finish(new Error('GIS_LOAD_TIMEOUT')), timeoutMs);

    let script = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_URL}"]`);
    if (!script) {
      script = document.createElement('script');
      script.src = GIS_SCRIPT_URL;
      script.async = true;
      script.defer = true;
      script.referrerPolicy = 'no-referrer';
      document.head.appendChild(script);
    }

    const onLoad = () => {
      const api = getLoadedGisOAuth2();
      if (api) finish(null, api);
      else finish(new Error('GIS_INIT_FAILED'));
    };
    const onErr = () => finish(new Error('GIS_SCRIPT_BLOCKED'));

    script.addEventListener('load', onLoad, {once: true});
    script.addEventListener('error', onErr, {once: true});
  });
}
