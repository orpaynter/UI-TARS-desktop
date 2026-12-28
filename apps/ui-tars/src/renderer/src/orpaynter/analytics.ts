/**
 * Usage analytics: off until the person turns it on in Account.
 * Sends screen names and button events only, never email addresses, documents,
 * search words or prompts. Clarity runs with every word and picture masked,
 * because this app can show screenshots of someone's own computer.
 */
import { config } from './config';

const CHOICE = 'orpaynter-share-usage';
const CLIENT_ID = 'orpaynter-usage-id';

type AnyFn = ((...args: unknown[]) => void) & { q?: unknown[] };
const w = window as unknown as Record<string, unknown> & {
  dataLayer?: unknown[];
  clarity?: AnyFn;
};

let started = false;

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage is unavailable, so the choice lasts until the app closes.
  }
};

export const isSharingUsage = () => read(CHOICE) === 'yes';

function gtag(..._args: unknown[]) {
  // Google's script expects the raw arguments object, not an array.
  // eslint-disable-next-line prefer-rest-params
  (w.dataLayer ??= []).push(arguments);
}

function loadScript(src: string) {
  const script = document.createElement('script');
  script.async = true;
  script.src = src;
  document.head.appendChild(script);
}

function start() {
  if (started) return;
  started = true;

  if (config.ga4Id) {
    let clientId = read(CLIENT_ID);
    if (!clientId) {
      clientId = `${Math.floor(Math.random() * 2 ** 31)}.${Math.floor(Date.now() / 1000)}`;
      write(CLIENT_ID, clientId);
    }
    loadScript(`https://www.googletagmanager.com/gtag/js?id=${config.ga4Id}`);
    gtag('js', new Date());
    // The app runs from a file, where cookies do not work, so the id is passed in.
    gtag('config', config.ga4Id, {
      client_id: clientId,
      client_storage: 'none',
      send_page_view: false,
      allow_google_signals: false,
      app_name: 'OrPaynter Desktop',
    });
  }

  if (config.clarityId) {
    document.documentElement.setAttribute('data-clarity-mask', 'true');
    const clarity: AnyFn = (...args: unknown[]) => {
      (clarity.q ??= []).push(args);
    };
    w.clarity ??= clarity;
    loadScript(`https://www.clarity.ms/tag/${config.clarityId}`);
  }
}

export function setSharingUsage(on: boolean) {
  write(CHOICE, on ? 'yes' : 'no');
  if (config.ga4Id) w[`ga-disable-${config.ga4Id}`] = !on;
  if (on) start();
  else w.clarity?.('stop');
}

export type UsageEvent =
  | 'sign_up'
  | 'login'
  | 'checkout_started'
  | 'plan_active'
  | 'document_added'
  | 'document_search';

export function track(event: UsageEvent, detail?: Record<string, string>) {
  if (!isSharingUsage()) return;
  start();
  if (config.ga4Id) gtag('event', event, detail);
}

export function trackScreen(path: string) {
  if (!isSharingUsage()) return;
  start();
  if (config.ga4Id) {
    gtag('event', 'page_view', {
      page_title: `Desktop ${path}`,
      page_location: `https://www.orpaynter.com/desktop-app${path}`,
    });
  }
}
