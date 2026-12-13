import {useCallback, useEffect, useRef, useState} from 'react';
import {
  detectDeviceLabel,
  getOrCreateHostScreenId,
  getWebSocketUrl,
  isValidScreenId,
  normalizeScreenId,
  QUALITY_PRESETS,
  saveHostScreenId,
} from '../lib/streamConfig';
import type {
  ClientToServerMessage,
  DisplayInfo,
  QualityPreset,
  RTCSignalPayload,
  ServerToClientMessage,
  ViewerSummary,
} from '../types/protocol';

export type HostStatus = 'idle' | 'requesting' | 'live' | 'reconnecting' | 'error';

interface PeerEntry {
  pc: RTCPeerConnection;
  pendingCandidates: RTCIceCandidateInit[];
  remoteDescSet: boolean;
}

export function useHostStream() {
  const [status, setStatus] = useState<HostStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [screenId, setScreenId] = useState<string>(() => getOrCreateHostScreenId());
  const [paused, setPaused] = useState(false);
  const [viewers, setViewers] = useState<ViewerSummary[]>([]);
  const [relayActive, setRelayActive] = useState(false);
  const [qualityPreset, setQualityPreset] = useState<QualityPreset>('low-latency');
  const [displayInfo, setDisplayInfo] = useState<DisplayInfo>({
    width: 1920,
    height: 1080,
    frameRate: 60,
    hasAudio: false,
    qualityPreset: 'low-latency',
    deviceLabel: detectDeviceLabel(),
  });
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, PeerEntry>>(new Map());
  const hostTokenRef = useRef<string | null>(null);
  const activeScreenIdRef = useRef<string | null>(null);
  const pausedRef = useRef(false);
  const relayActiveRef = useRef(false);
  const qualityPresetRef = useRef<QualityPreset>('low-latency');
  const stoppingRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);

  const updatePreferredScreenId = useCallback((nextId: string) => {
    const cleaned = normalizeScreenId(nextId);
    setScreenId(cleaned);
    if (isValidScreenId(cleaned)) {
      saveHostScreenId(cleaned);
    }
  }, []);

  const sendWs = useCallback((msg: ClientToServerMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  const applyTrackParameters = useCallback(async (preset: QualityPreset) => {
    const cfg = QUALITY_PRESETS[preset];
    const stream = streamRef.current;
    if (stream) {
      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack && 'contentHint' in videoTrack) {
        try {
          videoTrack.contentHint = cfg.contentHint;
        } catch {
          // Ignore browsers that reject contentHint assignment
        }
      }
    }

    for (const entry of peersRef.current.values()) {
      for (const sender of entry.pc.getSenders()) {
        if (sender.track?.kind === 'video') {
          try {
            const params = sender.getParameters();
            if (!params.encodings || params.encodings.length === 0) {
              params.encodings = [{}];
            }
            params.encodings[0].maxBitrate = cfg.maxBitrate;
            params.encodings[0].maxFramerate = cfg.maxFramerate;
            params.degradationPreference =
              preset === 'low-latency' ? 'maintain-framerate' : preset === 'crisp' ? 'maintain-resolution' : 'balanced';
            await sender.setParameters(params);
          } catch {
            // Some browsers restrict dynamic parameter updates
          }
        }
      }
    }
  }, []);

  const closePeer = useCallback((viewerId: string) => {
    const entry = peersRef.current.get(viewerId);
    if (entry) {
      entry.pc.onicecandidate = null;
      entry.pc.onconnectionstatechange = null;
      entry.pc.close();
      peersRef.current.delete(viewerId);
    }
  }, []);

  const createOfferForViewer = useCallback(
    async (viewerId: string) => {
      const stream = streamRef.current;
      if (!stream) return;

      closePeer(viewerId);

      const {RTC_CONFIG} = await import('../lib/streamConfig');
      const pc = new RTCPeerConnection(RTC_CONFIG);
      const entry: PeerEntry = {pc, pendingCandidates: [], remoteDescSet: false};
      peersRef.current.set(viewerId, entry);

      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream);
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendWs({
            type: 'host:signal',
            viewerId,
            signal: {
              kind: 'ice',
              candidate: {
                candidate: event.candidate.candidate,
                sdpMid: event.candidate.sdpMid,
                sdpMLineIndex: event.candidate.sdpMLineIndex,
              },
            },
          });
        }
      };

      await applyTrackParameters(qualityPresetRef.current);

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      if (offer.sdp) {
        sendWs({
          type: 'host:signal',
          viewerId,
          signal: {kind: 'offer', sdp: offer.sdp},
        });
      }
    },
    [applyTrackParameters, closePeer, sendWs],
  );

  const handleViewerSignal = useCallback(async (viewerId: string, signal: RTCSignalPayload) => {
    const entry = peersRef.current.get(viewerId);
    if (!entry) return;

    if (signal.kind === 'answer' && signal.sdp) {
      await entry.pc.setRemoteDescription({type: 'answer', sdp: signal.sdp});
      entry.remoteDescSet = true;
      for (const cand of entry.pendingCandidates) {
        await entry.pc.addIceCandidate(cand);
      }
      entry.pendingCandidates = [];
    } else if (signal.kind === 'ice' && signal.candidate) {
      if (entry.remoteDescSet) {
        await entry.pc.addIceCandidate(signal.candidate);
      } else {
        entry.pendingCandidates.push(signal.candidate);
      }
    }
  }, []);

  const cleanupAll = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    for (const id of Array.from(peersRef.current.keys())) {
      closePeer(id);
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.onended = null;
        track.stop();
      }
      streamRef.current = null;
    }
    setPreviewStream(null);
    if (wsRef.current) {
      wsRef.current.onclose = null;
      wsRef.current.onmessage = null;
      wsRef.current.close();
      wsRef.current = null;
    }
    hostTokenRef.current = null;
    activeScreenIdRef.current = null;
    relayActiveRef.current = false;
    pausedRef.current = false;
    setViewers([]);
    setRelayActive(false);
    setPaused(false);
  }, [closePeer]);

  const stopSharing = useCallback(() => {
    stoppingRef.current = true;
    sendWs({type: 'host:end'});
    cleanupAll();
    setStatus('idle');
    setErrorMessage(null);
  }, [cleanupAll, sendWs]);

  const connectWebSocket = useCallback(
    (requestedId: string, info: DisplayInfo, isReclaim: boolean) => {
      const ws = new WebSocket(getWebSocketUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        if (isReclaim && activeScreenIdRef.current && hostTokenRef.current) {
          sendWs({
            type: 'host:reclaim',
            screenId: activeScreenIdRef.current,
            hostToken: hostTokenRef.current,
            displayInfo: info,
          });
        } else {
          sendWs({
            type: 'host:create',
            screenId: requestedId,
            displayInfo: info,
          });
        }
      };

      ws.onmessage = async (event) => {
        if (typeof event.data !== 'string') return;
        let msg: ServerToClientMessage;
        try {
          msg = JSON.parse(event.data) as ServerToClientMessage;
        } catch {
          return;
        }

        switch (msg.type) {
          case 'host:created':
            activeScreenIdRef.current = msg.screenId;
            hostTokenRef.current = msg.hostToken;
            setScreenId(msg.screenId);
            saveHostScreenId(msg.screenId);
            setStatus('live');
            setErrorMessage(null);
            break;

          case 'host:reclaimed':
            setViewers(msg.viewers);
            relayActiveRef.current = msg.relayActive;
            setRelayActive(msg.relayActive);
            setStatus('live');
            setErrorMessage(null);
            for (const v of msg.viewers) {
              void createOfferForViewer(v.id);
            }
            break;

          case 'host:error':
            setErrorMessage(msg.message);
            setStatus('error');
            cleanupAll();
            break;

          case 'viewer:connected':
            setViewers((prev) => [...prev.filter((v) => v.id !== msg.viewer.id), msg.viewer]);
            void createOfferForViewer(msg.viewer.id);
            break;

          case 'viewer:disconnected':
            setViewers((prev) => prev.filter((v) => v.id !== msg.viewerId));
            closePeer(msg.viewerId);
            break;

          case 'viewer:transport-updated':
            setViewers((prev) =>
              prev.map((v) => (v.id === msg.viewerId ? {...v, transport: msg.transport} : v)),
            );
            relayActiveRef.current = msg.relayActive;
            setRelayActive(msg.relayActive);
            break;

          case 'host:relay-demand':
            relayActiveRef.current = msg.active;
            setRelayActive(msg.active);
            break;

          case 'host:quality-requested':
            qualityPresetRef.current = msg.qualityPreset;
            setQualityPreset(msg.qualityPreset);
            setDisplayInfo((prev) => {
              const next = {...prev, qualityPreset: msg.qualityPreset};
              sendWs({type: 'host:update-info', displayInfo: next});
              return next;
            });
            void applyTrackParameters(msg.qualityPreset);
            break;

          case 'signal:from-viewer':
            void handleViewerSignal(msg.viewerId, msg.signal);
            break;
        }
      };

      ws.onclose = () => {
        if (stoppingRef.current || !streamRef.current) {
          return;
        }
        setStatus('reconnecting');
        reconnectTimerRef.current = window.setTimeout(() => {
          if (!stoppingRef.current && streamRef.current) {
            connectWebSocket(requestedId, info, true);
          }
        }, 1500);
      };
    },
    [applyTrackParameters, cleanupAll, closePeer, createOfferForViewer, handleViewerSignal, sendWs],
  );

  const startSharing = useCallback(
    async (options: {screenId?: string; includeAudio?: boolean; preset?: QualityPreset}) => {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        setStatus('error');
        setErrorMessage(
          'Screen capture is unavailable in this browser context. Open this page directly in Chrome, Edge, Firefox, or Safari on your laptop.',
        );
        return;
      }

      const targetId = normalizeScreenId(options.screenId ?? screenId).replace(/^-|-$/g, '');
      if (!isValidScreenId(targetId)) {
        setStatus('error');
        setErrorMessage('Screen ID must be 3–24 characters using letters, numbers, or hyphens.');
        return;
      }

      saveHostScreenId(targetId);
      setScreenId(targetId);

      stoppingRef.current = false;
      setStatus('requesting');
      setErrorMessage(null);

      const chosenPreset = options.preset ?? qualityPresetRef.current;
      qualityPresetRef.current = chosenPreset;
      setQualityPreset(chosenPreset);

      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: {
            frameRate: {ideal: QUALITY_PRESETS[chosenPreset].maxFramerate, max: 60},
            cursor: 'always',
          } as MediaTrackConstraints,
          audio: options.includeAudio ?? false,
        });

        const videoTrack = stream.getVideoTracks()[0];
        if (!videoTrack) {
          throw new Error('No video track was shared.');
        }

        if ('contentHint' in videoTrack) {
          try {
            videoTrack.contentHint = QUALITY_PRESETS[chosenPreset].contentHint;
          } catch {
            // Ignore unsupported contentHint
          }
        }

        const settings = videoTrack.getSettings();
        const info: DisplayInfo = {
          width: settings.width ?? 1920,
          height: settings.height ?? 1080,
          frameRate: Math.round(settings.frameRate ?? QUALITY_PRESETS[chosenPreset].maxFramerate),
          hasAudio: stream.getAudioTracks().length > 0,
          qualityPreset: chosenPreset,
          deviceLabel: detectDeviceLabel(),
        };

        streamRef.current = stream;
        setPreviewStream(stream);
        setDisplayInfo(info);

        videoTrack.onended = () => {
          stopSharing();
        };

        connectWebSocket(targetId, info, false);
      } catch (err) {
        cleanupAll();
        setStatus('idle');
        if (err instanceof DOMException && err.name === 'NotAllowedError') {
          setErrorMessage('Screen selection was canceled or blocked by browser permissions.');
        } else {
          setErrorMessage(err instanceof Error ? err.message : 'Unable to start screen sharing.');
        }
      }
    },
    [cleanupAll, connectWebSocket, screenId, stopSharing],
  );

  const togglePause = useCallback(() => {
    const stream = streamRef.current;
    if (!stream) return;
    const nextPaused = !pausedRef.current;
    pausedRef.current = nextPaused;
    setPaused(nextPaused);
    for (const track of stream.getTracks()) {
      track.enabled = !nextPaused;
    }
    sendWs({type: 'host:update-info', paused: nextPaused});
  }, [sendWs]);

  const changeQualityPreset = useCallback(
    (preset: QualityPreset) => {
      qualityPresetRef.current = preset;
      setQualityPreset(preset);
      setDisplayInfo((prev) => {
        const next = {...prev, qualityPreset: preset};
        sendWs({type: 'host:update-info', displayInfo: next});
        return next;
      });
      void applyTrackParameters(preset);
    },
    [applyTrackParameters, sendWs],
  );

  const kickViewer = useCallback(
    (viewerId: string) => {
      sendWs({type: 'host:kick-viewer', viewerId});
      closePeer(viewerId);
      setViewers((prev) => prev.filter((v) => v.id !== viewerId));
    },
    [closePeer, sendWs],
  );

  // Adaptive low-latency WebSocket binary frame relay loop (active ONLY when at least one viewer falls back to relay)
  useEffect(() => {
    if (status !== 'live' || !relayActive || paused || !previewStream) {
      return;
    }

    let cancelled = false;
    const videoEl = document.createElement('video');
    videoEl.muted = true;
    videoEl.playsInline = true;
    videoEl.srcObject = previewStream;
    void videoEl.play().catch(() => {});

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', {alpha: false});
    let encoding = false;
    let timerId: number | null = null;

    const tick = () => {
      if (cancelled) return;
      const preset = QUALITY_PRESETS[qualityPresetRef.current];
      const intervalMs = Math.round(1000 / preset.relayFps);
      const ws = wsRef.current;

      if (
        !encoding &&
        !pausedRef.current &&
        ctx &&
        ws &&
        ws.readyState === WebSocket.OPEN &&
        ws.bufferedAmount < 256 * 1024 &&
        videoEl.videoWidth > 0 &&
        videoEl.videoHeight > 0
      ) {
        const scale = Math.min(1, preset.relayMaxWidth / videoEl.videoWidth);
        const w = Math.max(2, Math.round(videoEl.videoWidth * scale));
        const h = Math.max(2, Math.round(videoEl.videoHeight * scale));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        ctx.drawImage(videoEl, 0, 0, w, h);
        encoding = true;
        canvas.toBlob(
          async (blob) => {
            try {
              if (blob && !cancelled && wsRef.current?.readyState === WebSocket.OPEN) {
                const buf = await blob.arrayBuffer();
                wsRef.current.send(buf);
              }
            } finally {
              encoding = false;
            }
          },
          'image/webp',
          preset.relayQuality,
        );
      }

      timerId = window.setTimeout(tick, intervalMs);
    };

    timerId = window.setTimeout(tick, 100);

    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
      videoEl.srcObject = null;
    };
  }, [paused, previewStream, relayActive, status]);

  useEffect(() => {
    return () => {
      stoppingRef.current = true;
      cleanupAll();
    };
  }, [cleanupAll]);

  return {
    status,
    errorMessage,
    screenId,
    setScreenId: updatePreferredScreenId,
    paused,
    viewers,
    relayActive,
    qualityPreset,
    displayInfo,
    previewStream,
    startSharing,
    stopSharing,
    togglePause,
    changeQualityPreset,
    kickViewer,
  };
}
