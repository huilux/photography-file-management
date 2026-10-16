const storageKey = 'photography.video.settings';
interface VideoSettings { volume: number; muted: boolean; playbackRate: number; loop: boolean }
const defaults: VideoSettings = { volume: 1, muted: false, playbackRate: 1, loop: false };
let sessionSettings = { ...defaults };

function settingsFrom(value: unknown): VideoSettings {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return {
    volume: typeof raw.volume === 'number' && Number.isFinite(raw.volume) && raw.volume >= 0 && raw.volume <= 1 ? raw.volume : defaults.volume,
    muted: typeof raw.muted === 'boolean' ? raw.muted : defaults.muted,
    playbackRate: typeof raw.playbackRate === 'number' && Number.isFinite(raw.playbackRate) && raw.playbackRate >= 0.25 && raw.playbackRate <= 4 ? raw.playbackRate : defaults.playbackRate,
    loop: typeof raw.loop === 'boolean' ? raw.loop : defaults.loop,
  };
}

function readSettings(): VideoSettings {
  let raw: string | null;
  try { raw = window.localStorage.getItem(storageKey); } catch { return sessionSettings; }
  try { sessionSettings = settingsFrom(raw ? JSON.parse(raw) : null); } catch { sessionSettings = { ...defaults }; }
  return sessionSettings;
}

export function applyVideoSettings(video: HTMLVideoElement): void {
  const settings = readSettings();
  video.volume = settings.volume;
  video.muted = settings.muted;
  video.defaultPlaybackRate = settings.playbackRate;
  video.playbackRate = settings.playbackRate;
  video.loop = settings.loop;
}

export function rememberVideoSettings(video: HTMLVideoElement): void {
  sessionSettings = settingsFrom({ volume: video.volume, muted: video.muted, playbackRate: video.playbackRate, loop: video.loop });
  try { window.localStorage.setItem(storageKey, JSON.stringify(sessionSettings)); } catch { /* Keep the user's choice for this session if storage is unavailable. */ }
}
