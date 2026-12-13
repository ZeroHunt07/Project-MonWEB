import {
  Camera,
  Maximize2,
  Minimize2,
  Monitor,
  RefreshCw,
  Volume2,
  VolumeX,
  Wifi,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';
import type {useViewerStream} from '../hooks/useViewerStream';
import {detectDeviceLabel, isValidScreenId, QUALITY_PRESETS} from '../lib/streamConfig';
import type {QualityPreset} from '../types/protocol';

interface ViewerWorkspaceProps {
  viewer: ReturnType<typeof useViewerStream>;
}

export function ViewerWorkspace({viewer}: ViewerWorkspaceProps) {
  const [deviceLabel, setDeviceLabel] = useState(() => detectDeviceLabel());
  const [zoomed, setZoomed] = useState(false);
  const [muted, setMuted] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [snapshotNotice, setSnapshotNotice] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  // Attach remote MediaStream to <video>
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (viewer.remoteStream) {
      video.srcObject = viewer.remoteStream;
      void video.play().catch(() => {});
    } else {
      video.srcObject = null;
    }
  }, [viewer.remoteStream]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const cleanId = viewer.watchedScreenId.replace(/^-|-$/g, '');
  const idValid = isValidScreenId(cleanId);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!idValid) return;
    viewer.joinStream(cleanId, deviceLabel);
  };

  const handleToggleFullscreen = async () => {
    const el = stageRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {
      // Fullscreen unsupported
    }
  };

  const handleSnapshot = () => {
    const canvas = document.createElement('canvas');
    if (viewer.transport === 'relay' && viewer.relayCanvasRef.current) {
      const src = viewer.relayCanvasRef.current;
      if (src.width === 0 || src.height === 0) return;
      canvas.width = src.width;
      canvas.height = src.height;
      canvas.getContext('2d')?.drawImage(src, 0, 0);
    } else if (videoRef.current && videoRef.current.videoWidth > 0) {
      const vid = videoRef.current;
      canvas.width = vid.videoWidth;
      canvas.height = vid.videoHeight;
      canvas.getContext('2d')?.drawImage(vid, 0, 0);
    } else {
      return;
    }

    const link = document.createElement('a');
    link.download = `deskview-${viewer.activeScreenId ?? 'screen'}-${Date.now()}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
    setSnapshotNotice(true);
    window.setTimeout(() => setSnapshotNotice(false), 1800);
  };

  if (viewer.status === 'idle' || viewer.status === 'error') {
    const isOnline = viewer.presence === 'online';
    const isOffline = viewer.presence === 'offline';
    const isChecking = viewer.presence === 'checking';

    return (
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-stretch">
        <section className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-6 sm:p-8 flex flex-col justify-between">
          <form onSubmit={handleSubmit}>
            <p className="text-xs font-medium text-blue-600">Remote Monitor</p>
            <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 text-balance">
              Monitor your laptop screen
            </h1>
            <p className="mt-2 text-sm text-slate-600 max-w-xl leading-relaxed">
              Enter your laptop Screen ID once. Its live availability updates automatically and connects as soon as
              your laptop goes online.
            </p>

            {viewer.errorMessage && (
              <div
                role="alert"
                className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              >
                {viewer.errorMessage}
              </div>
            )}

            <div className="mt-6 space-y-4">
              <div>
                <label htmlFor="watch-screen-id" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Screen ID
                </label>
                <input
                  id="watch-screen-id"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={24}
                  value={viewer.watchedScreenId}
                  onChange={(e) => viewer.setWatchedScreenId(e.target.value)}
                  placeholder="MY-LAPTOP"
                  className="w-full rounded-lg border border-slate-200 bg-white px-4 py-3 text-lg font-mono font-semibold tracking-wider text-slate-900 placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 uppercase"
                />
              </div>

              {/* Real-time Availability Panel */}
              {idValid && (
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                        isOnline
                          ? 'bg-emerald-600'
                          : isChecking
                            ? 'bg-amber-500 animate-pulse'
                            : 'bg-slate-400'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900">
                        {isOnline
                          ? `${cleanId} is Online`
                          : isChecking
                            ? `Checking ${cleanId}...`
                            : `${cleanId} is Offline`}
                      </div>
                      <div className="text-xs text-slate-500">
                        {isOnline
                          ? `${viewer.displayInfo?.width ?? 1920}×${viewer.displayInfo?.height ?? 1080} · Ready to stream`
                          : isOffline
                            ? 'Waiting for laptop to start sharing — updates live'
                            : 'Connecting to presence service...'}
                      </div>
                    </div>
                  </div>

                  {isOnline && (
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Monitor className="h-3.5 w-3.5" />
                      Watch Live
                    </button>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                <div>
                  <label htmlFor="viewer-label" className="block text-xs font-medium text-slate-700 mb-1.5">
                    This device name
                  </label>
                  <input
                    id="viewer-label"
                    type="text"
                    maxLength={40}
                    value={deviceLabel}
                    onChange={(e) => setDeviceLabel(e.target.value)}
                    placeholder="iPhone / Work Mac"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>

                <div className="flex flex-col justify-end">
                  <button
                    type="button"
                    onClick={() => viewer.setAutoConnect(!viewer.autoConnect)}
                    aria-pressed={viewer.autoConnect}
                    className={`flex items-center justify-between rounded-lg border px-3.5 py-2.5 text-sm transition-colors cursor-pointer ${
                      viewer.autoConnect
                        ? 'border-blue-600 bg-blue-50/70 text-slate-900'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <span className="font-medium whitespace-nowrap text-xs sm:text-sm">Auto-open when online</span>
                    <span className="text-xs font-mono text-slate-500">{viewer.autoConnect ? 'On' : 'Off'}</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="mt-8 pt-6 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4">
              <button
                type="submit"
                disabled={!idValid || !isOnline}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Monitor className="h-4 w-4" />
                {isOnline ? 'Watch Screen Now' : 'Waiting for Screen Online'}
              </button>
              <span className="text-xs text-slate-500">Zero PINs · Instant presence sync</span>
            </div>
          </form>
        </section>

        <aside className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-6 sm:p-8 flex flex-col justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Always ready when your laptop is</h2>
            <ul className="mt-5 space-y-4 text-xs text-slate-600 leading-relaxed">
              <li>
                <strong className="block text-sm font-semibold text-slate-900 mb-0.5">Live Online / Offline indicator</strong>
                Leave this page open or bookmarked on your phone. The instant your laptop starts sharing, it switches to
                Online.
              </li>
              <li>
                <strong className="block text-sm font-semibold text-slate-900 mb-0.5">
                  Auto-connect & auto-reconnect
                </strong>
                If your laptop sleeps or stops sharing, your monitor returns to waiting mode and reconnects automatically
                next time.
              </li>
              <li>
                <strong className="block text-sm font-semibold text-slate-900 mb-0.5">
                  Low-latency P2P + global relay
                </strong>
                Connects peer-to-peer for 60 fps responsiveness and falls back to WebSocket binary relay behind strict
                firewalls.
              </li>
            </ul>
          </div>

          <div className="mt-6 pt-5 border-t border-slate-100 text-xs text-slate-500">
            Bookmark <span className="font-mono text-slate-700">/?watch={cleanId || 'YOUR-ID'}</span> for one-tap
            monitoring.
          </div>
        </aside>
      </div>
    );
  }

  const resW = viewer.telemetry.width ?? viewer.displayInfo?.width;
  const resH = viewer.telemetry.height ?? viewer.displayInfo?.height;
  const activePreset = viewer.displayInfo?.qualityPreset ?? 'low-latency';

  return (
    <div
      ref={stageRef}
      className={`rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col ${
        isFullscreen ? 'h-screen rounded-none border-0' : ''
      }`}
    >
      {/* Control & Telemetry Strip */}
      <div className="px-4 sm:px-5 py-3 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-900 whitespace-nowrap">
            <span
              className={`h-2 w-2 rounded-full ${
                viewer.status === 'connecting'
                  ? 'bg-amber-500 animate-pulse'
                  : viewer.paused
                    ? 'bg-amber-500'
                    : 'bg-emerald-600'
              }`}
            />
            {viewer.status === 'connecting' ? 'Connecting' : viewer.paused ? 'Online · Paused' : 'Online'}
          </span>

          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>

          <span className="text-xs font-mono tabular-nums text-slate-600">
            {viewer.activeScreenId}
            {resW && resH ? ` · ${resW}×${resH}` : ''}
            {viewer.telemetry.fps !== null ? ` · ${viewer.telemetry.fps} fps` : ''}
            {viewer.telemetry.rttMs !== null ? ` · ${viewer.telemetry.rttMs} ms` : ''}
            {viewer.telemetry.bitrateKbps !== null ? ` · ${viewer.telemetry.bitrateKbps} kbps` : ''}
            {` · ${viewer.transport === 'relay' ? 'Relay' : 'WebRTC P2P'}`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => viewer.switchTransport(viewer.transport === 'webrtc' ? 'relay' : 'webrtc')}
            title="Switch streaming transport"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Wifi className="h-3.5 w-3.5 text-slate-500" />
            {viewer.transport === 'webrtc' ? 'P2P' : 'Relay'}
          </button>

          <select
            aria-label="Stream quality preset"
            value={activePreset}
            onChange={(e) => viewer.requestQuality(e.target.value as QualityPreset)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 cursor-pointer"
          >
            {(Object.keys(QUALITY_PRESETS) as QualityPreset[]).map((key) => (
              <option key={key} value={key}>
                {QUALITY_PRESETS[key].label}
              </option>
            ))}
          </select>

          {viewer.displayInfo?.hasAudio && viewer.transport === 'webrtc' && (
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5 text-blue-600" />}
              {muted ? 'Unmute' : 'Mute'}
            </button>
          )}

          <button
            type="button"
            onClick={() => setZoomed((z) => !z)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            {zoomed ? <ZoomOut className="h-3.5 w-3.5" /> : <ZoomIn className="h-3.5 w-3.5" />}
            {zoomed ? 'Fit Screen' : '100% Scale'}
          </button>

          <button
            type="button"
            onClick={handleSnapshot}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Camera className="h-3.5 w-3.5" />
            {snapshotNotice ? 'Saved PNG' : 'Snapshot'}
          </button>

          <button
            type="button"
            onClick={() => void handleToggleFullscreen()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            {isFullscreen ? 'Exit' : 'Fullscreen'}
          </button>

          <button
            type="button"
            onClick={viewer.disconnect}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            Disconnect
          </button>
        </div>
      </div>

      {/* Live Monitor Viewport */}
      <div
        className={`relative bg-slate-950 w-full flex-1 ${
          isFullscreen ? 'h-full' : 'min-h-[380px] sm:min-h-[540px] lg:h-[68vh]'
        } ${zoomed ? 'overflow-auto' : 'overflow-hidden flex items-center justify-center'}`}
      >
        {viewer.transport === 'webrtc' ? (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted={muted}
            className={zoomed ? 'max-w-none h-auto w-auto block' : 'h-full w-full object-contain block'}
          />
        ) : (
          <canvas
            ref={viewer.relayCanvasRef}
            className={zoomed ? 'max-w-none block' : 'max-h-full max-w-full object-contain block'}
          />
        )}

        {viewer.status === 'connecting' && (
          <div className="absolute inset-0 bg-slate-950/85 flex flex-col items-center justify-center text-white px-4 text-center">
            <RefreshCw className="h-6 w-6 animate-spin text-blue-400 mb-3" />
            <p className="text-sm font-semibold">Establishing low-latency stream...</p>
            <p className="mt-1 text-xs text-slate-400">
              Negotiating direct peer connection with {viewer.displayInfo?.deviceLabel ?? 'host laptop'}
            </p>
          </div>
        )}

        {viewer.paused && viewer.status === 'streaming' && (
          <div className="absolute inset-0 bg-slate-950/75 flex flex-col items-center justify-center text-white px-4 text-center">
            <p className="text-base font-semibold">Stream paused by host</p>
            <p className="mt-1 text-xs text-slate-300">
              Your connection remains synced and will resume automatically.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
