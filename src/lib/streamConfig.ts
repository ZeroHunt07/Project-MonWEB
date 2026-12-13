import type {QualityPreset} from '../types/protocol';

export const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    {urls: 'stun:stun.l.google.com:19302'},
    {urls: 'stun:stun1.l.google.com:19302'},
    {urls: 'stun:stun.cloudflare.com:3478'},
  ],
  iceCandidatePoolSize: 4,
};

export interface PresetConfig {
  label: string;
  description: string;
  maxBitrate: number;
  maxFramerate: number;
  contentHint: 'motion' | 'detail' | 'text';
  relayMaxWidth: number;
  relayFps: number;
  relayQuality: number;
}

export const QUALITY_PRESETS: Record<QualityPreset, PresetConfig> = {
  'low-latency': {
    label: 'Low Latency',
    description: '60 fps priority · Fast cursor & video motion',
    maxBitrate: 3_500_000,
    maxFramerate: 60,
    contentHint: 'motion',
    relayMaxWidth: 1440,
    relayFps: 18,
    relayQuality: 0.66,
  },
  balanced: {
    label: 'Balanced',
    description: '30 fps · Steady clarity & lower data use',
    maxBitrate: 2_000_000,
    maxFramerate: 30,
    contentHint: 'detail',
    relayMaxWidth: 1280,
    relayFps: 12,
    relayQuality: 0.68,
  },
  crisp: {
    label: 'Crisp Text',
    description: '15 fps · Sharp code & document readability',
    maxBitrate: 1_500_000,
    maxFramerate: 15,
    contentHint: 'text',
    relayMaxWidth: 1920,
    relayFps: 6,
    relayQuality: 0.84,
  },
};

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const HOST_ID_STORAGE_KEY = 'deskview_host_screen_id';
const WATCH_ID_STORAGE_KEY = 'deskview_watch_screen_id';

export function getWebSocketUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

export function normalizeScreenId(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/\s+/g, '-')
    .replace(/[^A-Z0-9-]/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 24);
}

export function isValidScreenId(raw: string): boolean {
  const trimmed = raw.replace(/^-|-$/g, '');
  return trimmed.length >= 3 && /^[A-Z0-9][A-Z0-9-]{1,22}[A-Z0-9]$/.test(trimmed);
}

export function generateRandomScreenId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let raw = '';
  for (let i = 0; i < 8; i++) {
    raw += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

export function getOrCreateHostScreenId(): string {
  try {
    const existing = localStorage.getItem(HOST_ID_STORAGE_KEY);
    if (existing && isValidScreenId(existing)) {
      return existing;
    }
    const created = generateRandomScreenId();
    localStorage.setItem(HOST_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return generateRandomScreenId();
  }
}

export function saveHostScreenId(id: string): void {
  try {
    const clean = normalizeScreenId(id).replace(/^-|-$/g, '');
    if (isValidScreenId(clean)) {
      localStorage.setItem(HOST_ID_STORAGE_KEY, clean);
    }
  } catch {
    // Ignore storage restriction
  }
}

export function getSavedWatchScreenId(): string {
  try {
    return localStorage.getItem(WATCH_ID_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveWatchScreenId(id: string): void {
  try {
    const clean = normalizeScreenId(id).replace(/^-|-$/g, '');
    if (clean) {
      localStorage.setItem(WATCH_ID_STORAGE_KEY, clean);
    } else {
      localStorage.removeItem(WATCH_ID_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restriction
  }
}

export function detectDeviceLabel(): string {
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android Device';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac Browser';
  if (/Windows/i.test(ua)) return 'Windows Browser';
  if (/Linux/i.test(ua)) return 'Linux Browser';
  return 'Remote Browser';
}
