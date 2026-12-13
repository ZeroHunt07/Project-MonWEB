import {
  Check,
  Copy,
  Eye,
  ExternalLink,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  Square,
  UserX,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState} from 'react';
import type {useHostStream} from '../hooks/useHostStream';
import {generateRandomScreenId, isValidScreenId, QUALITY_PRESETS} from '../lib/streamConfig';
import type {QualityPreset} from '../types/protocol';
import {QrCodeBox} from './QrCodeBox';

interface HostWorkspaceProps {
  host: ReturnType<typeof useHostStream>;
}

export function HostWorkspace({host}: HostWorkspaceProps) {
  const [includeAudio, setIncludeAudio] = useState(false);
  const [selectedPreset, setSelectedPreset] = useState<QualityPreset>('low-latency');
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const cleanId = host.screenId.replace(/^-|-$/g, '');

  const watchUrl = useMemo(() => {
    if (!isValidScreenId(cleanId)) return '';
    return `${window.location.origin}/?watch=${encodeURIComponent(cleanId)}`;
  }, [cleanId]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (host.previewStream) {
      video.srcObject = host.previewStream;
      void video.play().catch(() => {});
    } else {
      video.srcObject = null;
    }
  }, [host.previewStream]);

  const handleCopyCode = async () => {
    if (!cleanId) return;
    try {
      await navigator.clipboard.writeText(cleanId);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const handleCopyLink = async () => {
    if (!watchUrl) return;
    try {
      await navigator.clipboard.writeText(watchUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const isInIframe = typeof window !== 'undefined' && window.self !== window.top;

  if (host.status === 'idle' || host.status === 'error' || host.status === 'requesting') {
    return (
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-stretch">
        <section className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-6 sm:p-8 flex flex-col justify-between">
          <div>
            <p className="text-xs font-medium text-blue-600">Broadcast from this laptop</p>
            <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 text-balance">
              Share your screen with one permanent ID
            </h1>
            <p className="mt-2 text-sm text-slate-600 max-w-xl leading-relaxed">
              Keep this Screen ID or customize it once. Whenever you start sharing, any device monitoring this ID sees
              it come online automatically.
            </p>

            {host.errorMessage && (
              <div
                role="alert"
                className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex flex-col gap-2"
              >
                <p>{host.errorMessage}</p>
                {isInIframe && (
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-900 underline underline-offset-2 w-fit"
                  >
                    Open in a full browser tab to allow screen capture
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            )}

            <div className="mt-6 space-y-5">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="host-screen-id" className="text-xs font-medium text-slate-700">
                    Your laptop Screen ID
                  </label>
                  <button
                    type="button"
                    onClick={() => host.setScreenId(generateRandomScreenId())}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Generate new ID
                  </button>
                </div>
                <input
                  id="host-screen-id"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={24}
                  value={host.screenId}
                  onChange={(e) => host.setScreenId(e.target.value)}
                  placeholder="MY-LAPTOP"
                  className="w-full rounded-lg border border-slate-200 bg-white px-4 py-3 text-lg font-mono font-semibold tracking-wider text-slate-900 placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 uppercase"
                />
                {watchUrl && (
                  <p className="mt-1.5 text-xs text-slate-500 truncate font-mono">{watchUrl}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-2">Streaming profile</label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(Object.keys(QUALITY_PRESETS) as QualityPreset[]).map((key) => {
                    const preset = QUALITY_PRESETS[key];
                    const active = selectedPreset === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setSelectedPreset(key)}
                        className={`text-left rounded-lg border px-3.5 py-2.5 transition-colors cursor-pointer ${
                          active
                            ? 'border-blue-600 bg-blue-50/70 text-slate-900'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                        }`}
                      >
                        <div className="text-sm font-semibold whitespace-nowrap">{preset.label}</div>
                        <div className="mt-0.5 text-xs text-slate-500 leading-snug">{preset.description}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setIncludeAudio((prev) => !prev)}
                  aria-pressed={includeAudio}
                  className={`w-full sm:w-auto inline-flex items-center justify-between gap-6 rounded-lg border px-4 py-2.5 text-sm transition-colors cursor-pointer ${
                    includeAudio
                      ? 'border-blue-600 bg-blue-50/70 text-slate-900'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                  }`}
                >
                  <span className="flex items-center gap-2 font-medium whitespace-nowrap">
                    {includeAudio ? (
                      <Volume2 className="h-4 w-4 text-blue-600" />
                    ) : (
                      <VolumeX className="h-4 w-4 text-slate-400" />
                    )}
                    Share system audio
                  </span>
                  <span className="text-xs font-mono text-slate-500">{includeAudio ? 'On' : 'Off'}</span>
                </button>
              </div>
            </div>
          </div>

          <div className="mt-8 pt-6 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4">
            <button
              type="button"
              disabled={host.status === 'requesting' || !isValidScreenId(cleanId)}
              onClick={() =>
                void host.startSharing({
                  screenId: cleanId,
                  includeAudio,
                  preset: selectedPreset,
                })
              }
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Monitor className="h-4 w-4" />
              {host.status === 'requesting' ? 'Waiting for screen selection...' : 'Go Online & Share Screen'}
            </button>
            <span className="text-xs text-slate-500">Status updates to Online immediately for watchers</span>
          </div>
        </section>

        <aside className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-6 sm:p-8 flex flex-col justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Your permanent watch link</h2>
            <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
              Bookmark this link or scan the QR code on your phone once. Whenever this laptop is sharing, the monitor
              page turns Online automatically.
            </p>

            {watchUrl && (
              <div className="mt-5 flex flex-col sm:flex-row lg:flex-col xl:flex-row items-start sm:items-center lg:items-start xl:items-center gap-4">
                <QrCodeBox value={watchUrl} size={132} />
                <div className="space-y-2.5 min-w-0">
                  <div className="text-xs font-mono font-semibold text-slate-900">{cleanId}</div>
                  <button
                    type="button"
                    onClick={() => void handleCopyLink()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {copiedLink ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedLink ? 'Watch Link Copied' : 'Copy Watch Link'}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="mt-6 pt-5 border-t border-slate-100 text-xs text-slate-500 flex items-center justify-between">
            <span>Direct WebRTC + Relay fallback</span>
            <span className="font-mono text-slate-400">60 fps max</span>
          </div>
        </aside>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-stretch">
        {/* Live Preview Monitor */}
        <section className="lg:col-span-8 rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-900 whitespace-nowrap">
                <span
                  className={`h-2 w-2 rounded-full ${
                    host.paused
                      ? 'bg-amber-500'
                      : host.status === 'reconnecting'
                        ? 'bg-amber-500 animate-pulse'
                        : 'bg-emerald-600'
                  }`}
                />
                {host.paused ? 'Online · Paused' : host.status === 'reconnecting' ? 'Reconnecting' : 'Online'}
              </span>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-500 truncate">
                {host.displayInfo.width}×{host.displayInfo.height} · {host.displayInfo.frameRate} fps ·{' '}
                {host.relayActive ? 'WebRTC + Relay active' : 'WebRTC P2P'}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={host.togglePause}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                {host.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                {host.paused ? 'Resume' : 'Pause'}
              </button>
              <button
                type="button"
                onClick={host.stopSharing}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Go Offline
              </button>
            </div>
          </div>

          <div className="relative bg-slate-950 aspect-video w-full flex items-center justify-center overflow-hidden">
            <video
              ref={videoRef}
              muted
              playsInline
              autoPlay
              className={`h-full w-full object-contain transition-opacity duration-150 ${
                host.paused ? 'opacity-30' : 'opacity-100'
              }`}
            />
            {host.paused && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-white">
                <p className="text-sm font-semibold">Screen stream paused</p>
                <p className="mt-1 text-xs text-slate-300">Remote viewers see a paused notice until you resume.</p>
              </div>
            )}
          </div>

          <div className="px-5 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-slate-500 mr-1">Stream preset:</span>
              {(Object.keys(QUALITY_PRESETS) as QualityPreset[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => host.changeQualityPreset(key)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    host.qualityPreset === key
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                  }`}
                >
                  {QUALITY_PRESETS[key].label}
                </button>
              ))}
            </div>
            <span className="text-xs text-slate-500 font-mono tabular-nums">ID: {cleanId}</span>
          </div>
        </section>

        {/* Share Credentials & Connected Viewers */}
        <aside className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-6 flex flex-col justify-between gap-6">
          <div>
            <div className="text-xs font-medium text-slate-500">Screen ID (Online)</div>
            <div className="mt-1.5 flex items-center justify-between gap-3">
              <span className="text-xl font-mono font-semibold tracking-wider text-slate-900 tabular-nums truncate">
                {cleanId}
              </span>
              <button
                type="button"
                onClick={() => void handleCopyCode()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {copiedCode ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedCode ? 'Copied' : 'Copy ID'}
              </button>
            </div>

            <div className="mt-5 pt-5 border-t border-slate-100 flex flex-col sm:flex-row lg:flex-col xl:flex-row items-start sm:items-center lg:items-start xl:items-center gap-4">
              {watchUrl && <QrCodeBox value={watchUrl} size={124} />}
              <div className="min-w-0 flex-1 space-y-2.5">
                <p className="text-xs text-slate-600 leading-relaxed">
                  Open this link or scan the QR on any device worldwide to monitor live.
                </p>
                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedLink ? 'Watch Link Copied' : 'Copy Watch Link'}
                </button>
              </div>
            </div>
          </div>

          <div className="pt-5 border-t border-slate-100">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <Eye className="h-3.5 w-3.5 text-slate-500" />
                Active Viewers
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-500">{host.viewers.length}</span>
            </div>

            {host.viewers.length === 0 ? (
              <p className="text-xs text-slate-500 py-3">
                No remote viewers connected yet. Open the watch link or enter your Screen ID on another device.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {host.viewers.map((v) => (
                  <li key={v.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 truncate">{v.label}</div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {v.transport === 'relay' ? 'WebSocket Relay' : 'WebRTC P2P'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => host.kickViewer(v.id)}
                      title="Disconnect viewer"
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-slate-500 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer shrink-0"
                    >
                      <UserX className="h-3.5 w-3.5" />
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
