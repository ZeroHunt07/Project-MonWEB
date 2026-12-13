import {useCallback, useEffect, useRef, useState} from 'react';
import {
  detectDeviceLabel,
  getSavedWatchScreenId,
  getWebSocketUrl,
  isValidScreenId,
  normalizeScreenId,
  RTC_CONFIG,
  saveWatchScreenId,
} from '../lib/streamConfig';
import type {
  ClientToServerMessage,
  DisplayInfo,
  QualityPreset,
  RTCSignalPayload,
  ServerToClientMessage,
  TransportMode,
} from '../types/protocol';

export type ViewerStatus = 'idle' | 'connecting' | 'streaming' | 'error';
export type ScreenPresence = 'unset' | 'checking' | 'online' | 'offline';

export interface LiveTelemetry {
  rttMs: number | null;
  fps: number | null;
  bitrateKbps: number | null;
  width: number | null;
  height: number | null;
}

export function useViewerStream(initialScreenId = '') {
  const [watchedScreenId, setWatchedScreenIdState] = useState<string>(() => {
    const fromUrl = normalizeScreenId(initialScreenId).replace(/^-|-$/g, '');
    if (isValidScreenId(fromUrl)) {
      saveWatchScreenId(fromUrl);
      return fromUrl;
    }
    return getSavedWatchScreenId();
  });
  const [presence, setPresence] = useState<ScreenPresence>(() =>
    isValidScreenId(watchedScreenId) ? 'checking' : 'unset',
  );
  const [autoConnect, setAutoConnect] = useState(true);
  const [status, setStatus] = useState<ViewerStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeScreenId, setActiveScreenId] = useState<string | null>(null);
  const [transport, setTransport] = useState<TransportMode>('webrtc');
  const [paused, setPaused] = useState(false);
  const [displayInfo, setDisplayInfo] = useState<DisplayInfo | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [telemetry, setTelemetry] = useState<LiveTelemetry>({
    rttMs: null,
    fps: null,
    bitrateKbps: null,
    width: null,
    height: null,
  });

  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const remoteDescSetRef = useRef(false);
  const transportRef = useRef<TransportMode>('webrtc');
  const relayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fallbackTimerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const watchedScreenIdRef = useRef(watchedScreenId);
  const statusRef = useRef<ViewerStatus>('idle');
  const autoConnectRef = useRef(true);
  const manualPausedWatchRef = useRef(false);
  const deviceLabelRef = useRef(detectDeviceLabel());
  const relayFrameCounterRef = useRef(0);
  const prevBytesRef = useRef<{bytes: number; ts: number} | null>(null);
  const unmountedRef = useRef(false);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    autoConnectRef.current = autoConnect;
  }, [autoConnect]);

  const sendWs = useCallback((msg: ClientToServerMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  const clearFallbackTimer = useCallback(() => {
    if (fallbackTimerRef.current !== null) {
      window.clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
  }, []);

  const closePeer = useCallback(() => {
    if (pcRef.current) {
      pcRef.current.ontrack = null;
      pcRef.current.onicecandidate = null;
      pcRef.current.oniceconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    pendingCandidatesRef.current = [];
    remoteDescSetRef.current = false;
    setRemoteStream(null);
  }, []);

  const switchTransport = useCallback(
    (next: TransportMode) => {
      transportRef.current = next;
      setTransport(next);
      sendWs({type: 'viewer:set-transport', transport: next});
      if (next === 'relay') {
        sendWs({type: 'viewer:request-keyframe'});
      }
    },
    [sendWs],
  );

  const handleHostSignal = useCallback(
    async (signal: RTCSignalPayload) => {
      if (signal.kind === 'offer' && signal.sdp) {
        closePeer();
        const pc = new RTCPeerConnection(RTC_CONFIG);
        pcRef.current = pc;
        const inboundStream = new MediaStream();

        pc.ontrack = (event) => {
          const stream = event.streams[0] ?? inboundStream;
          if (!event.streams[0]) {
            inboundStream.addTrack(event.track);
          }
          setRemoteStream(stream);
          setStatus('streaming');
          clearFallbackTimer();
        };

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            sendWs({
              type: 'viewer:signal',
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

        pc.oniceconnectionstatechange = () => {
          const state = pc.iceConnectionState;
          if (state === 'connected' || state === 'completed') {
            clearFallbackTimer();
            if (transportRef.current !== 'webrtc') {
              switchTransport('webrtc');
            }
          } else if (state === 'failed') {
            clearFallbackTimer();
            if (transportRef.current !== 'relay') {
              switchTransport('relay');
            }
          }
        };

        await pc.setRemoteDescription({type: 'offer', sdp: signal.sdp});
        remoteDescSetRef.current = true;
        for (const cand of pendingCandidatesRef.current) {
          await pc.addIceCandidate(cand);
        }
        pendingCandidatesRef.current = [];

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (answer.sdp) {
          sendWs({
            type: 'viewer:signal',
            signal: {kind: 'answer', sdp: answer.sdp},
          });
        }

        clearFallbackTimer();
        fallbackTimerRef.current = window.setTimeout(() => {
          const currentState = pcRef.current?.iceConnectionState;
          if (currentState !== 'connected' && currentState !== 'completed') {
            switchTransport('relay');
            setStatus('streaming');
          }
        }, 6500);
      } else if (signal.kind === 'ice' && signal.candidate) {
        if (pcRef.current && remoteDescSetRef.current) {
          await pcRef.current.addIceCandidate(signal.candidate);
        } else {
          pendingCandidatesRef.current.push(signal.candidate);
        }
      }
    },
    [clearFallbackTimer, closePeer, sendWs, switchTransport],
  );

  const joinStream = useCallback(
    (targetId: string, label?: string) => {
      const clean = normalizeScreenId(targetId).replace(/^-|-$/g, '');
      if (!isValidScreenId(clean)) {
        setStatus('error');
        setErrorMessage('Enter a valid Screen ID (3–24 letters, numbers, or hyphens).');
        return;
      }

      if (label?.trim()) {
        deviceLabelRef.current = label.trim().slice(0, 40);
      }

      manualPausedWatchRef.current = false;
      watchedScreenIdRef.current = clean;
      setWatchedScreenIdState(clean);
      saveWatchScreenId(clean);

      clearFallbackTimer();
      closePeer();
      setStatus('connecting');
      setErrorMessage(null);
      transportRef.current = 'webrtc';
      setTransport('webrtc');
      prevBytesRef.current = null;

      sendWs({
        type: 'viewer:join',
        screenId: clean,
        label: deviceLabelRef.current,
      });
    },
    [clearFallbackTimer, closePeer, sendWs],
  );

  const disconnect = useCallback(() => {
    manualPausedWatchRef.current = true;
    clearFallbackTimer();
    closePeer();
    setStatus('idle');
    setActiveScreenId(null);
    setErrorMessage(null);
    setPaused(false);
    setTelemetry({rttMs: null, fps: null, bitrateKbps: null, width: null, height: null});
  }, [clearFallbackTimer, closePeer]);

  const setWatchedScreenId = useCallback(
    (raw: string) => {
      const normalized = normalizeScreenId(raw);
      setWatchedScreenIdState(normalized);
      const clean = normalized.replace(/^-|-$/g, '');
      watchedScreenIdRef.current = clean;
      manualPausedWatchRef.current = false;

      if (isValidScreenId(clean)) {
        saveWatchScreenId(clean);
        setPresence('checking');
        sendWs({type: 'viewer:subscribe', screenId: clean});
      } else {
        setPresence('unset');
        setDisplayInfo(null);
        sendWs({type: 'viewer:unsubscribe'});
      }
    },
    [sendWs],
  );

  const requestQuality = useCallback(
    (qualityPreset: QualityPreset) => {
      sendWs({type: 'viewer:request-quality', qualityPreset});
    },
    [sendWs],
  );

  // Persistent WebSocket presence & streaming connection
  useEffect(() => {
    unmountedRef.current = false;

    const openSocket = () => {
      if (unmountedRef.current) return;
      const ws = new WebSocket(getWebSocketUrl());
      ws.binaryType = 'blob';
      wsRef.current = ws;

      ws.onopen = () => {
        const currentId = watchedScreenIdRef.current.replace(/^-|-$/g, '');
        if (isValidScreenId(currentId)) {
          setPresence('checking');
          ws.send(JSON.stringify({type: 'viewer:subscribe', screenId: currentId} satisfies ClientToServerMessage));
        }
      };

      ws.onmessage = async (event) => {
        if (event.data instanceof Blob) {
          relayFrameCounterRef.current += 1;
          if (transportRef.current !== 'relay') {
            transportRef.current = 'relay';
            setTransport('relay');
          }
          setStatus('streaming');
          const canvas = relayCanvasRef.current;
          if (!canvas) return;
          try {
            const bitmap = await createImageBitmap(event.data);
            if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
              canvas.width = bitmap.width;
              canvas.height = bitmap.height;
            }
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(bitmap, 0, 0);
            }
            setTelemetry((prev) => ({
              ...prev,
              width: bitmap.width,
              height: bitmap.height,
            }));
            bitmap.close();
          } catch {
            // Skip malformed frame
          }
          return;
        }

        if (typeof event.data !== 'string') return;
        let msg: ServerToClientMessage;
        try {
          msg = JSON.parse(event.data) as ServerToClientMessage;
        } catch {
          return;
        }

        switch (msg.type) {
          case 'pong': {
            const rtt = Math.max(1, Math.round(performance.now() - msg.t));
            setTelemetry((prev) => ({...prev, rttMs: rtt}));
            break;
          }

          case 'screen:status': {
            const cleanTarget = watchedScreenIdRef.current.replace(/^-|-$/g, '');
            if (msg.screenId !== cleanTarget) return;

            if (msg.online) {
              setPresence('online');
              setDisplayInfo(msg.displayInfo);
              setPaused(msg.paused);
              if (
                autoConnectRef.current &&
                !manualPausedWatchRef.current &&
                (statusRef.current === 'idle' || statusRef.current === 'error')
              ) {
                joinStream(msg.screenId);
              }
            } else {
              setPresence('offline');
              setDisplayInfo(null);
              setPaused(false);
              manualPausedWatchRef.current = false;
              if (statusRef.current === 'streaming' || statusRef.current === 'connecting') {
                clearFallbackTimer();
                closePeer();
                setStatus('idle');
                setActiveScreenId(null);
              }
            }
            break;
          }

          case 'viewer:joined':
            setActiveScreenId(msg.screenId);
            setDisplayInfo(msg.displayInfo);
            setPaused(msg.paused);
            setErrorMessage(null);
            break;

          case 'viewer:error':
            clearFallbackTimer();
            closePeer();
            setActiveScreenId(null);
            if (msg.errorCode === 'NOT_FOUND') {
              setPresence('offline');
              setStatus('idle');
            } else {
              setStatus('error');
              setErrorMessage(msg.message);
            }
            break;

          case 'session:state':
            setDisplayInfo(msg.displayInfo);
            setPaused(msg.paused);
            break;

          case 'session:ended':
            clearFallbackTimer();
            closePeer();
            setActiveScreenId(null);
            setStatus('idle');
            setPresence('offline');
            setPaused(false);
            manualPausedWatchRef.current = false;
            break;

          case 'signal:from-host':
            void handleHostSignal(msg.signal);
            break;
        }
      };

      ws.onclose = () => {
        if (unmountedRef.current) return;
        clearFallbackTimer();
        closePeer();
        if (statusRef.current === 'streaming') {
          setStatus('idle');
        }
        reconnectTimerRef.current = window.setTimeout(() => {
          openSocket();
        }, 2000);
      };
    };

    openSocket();

    return () => {
      unmountedRef.current = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      clearFallbackTimer();
      closePeer();
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [clearFallbackTimer, closePeer, handleHostSignal, joinStream]);

  // Real-time RTT ping & WebRTC/Relay telemetry sampling
  useEffect(() => {
    if (status !== 'streaming' && status !== 'connecting') {
      return;
    }

    const pingId = window.setInterval(() => {
      sendWs({type: 'ping', t: performance.now()});
    }, 2500);

    const statsId = window.setInterval(async () => {
      if (transportRef.current === 'relay') {
        const fps = relayFrameCounterRef.current;
        relayFrameCounterRef.current = 0;
        setTelemetry((prev) => ({...prev, fps, bitrateKbps: null}));
        return;
      }

      const pc = pcRef.current;
      if (!pc) return;
      try {
        const stats = await pc.getStats();
        let nextFps: number | null = null;
        let nextW: number | null = null;
        let nextH: number | null = null;
        let nextRtt: number | null = null;
        let nextBitrate: number | null = null;

        stats.forEach((report) => {
          if (report.type === 'inbound-rtp' && report.kind === 'video') {
            if (typeof report.framesPerSecond === 'number') {
              nextFps = Math.round(report.framesPerSecond);
            }
            if (typeof report.frameWidth === 'number') {
              nextW = report.frameWidth;
            }
            if (typeof report.frameHeight === 'number') {
              nextH = report.frameHeight;
            }
            if (typeof report.bytesReceived === 'number') {
              const now = performance.now();
              if (prevBytesRef.current) {
                const dt = (now - prevBytesRef.current.ts) / 1000;
                if (dt > 0.2) {
                  nextBitrate = Math.round(((report.bytesReceived - prevBytesRef.current.bytes) * 8) / dt / 1000);
                }
              }
              prevBytesRef.current = {bytes: report.bytesReceived, ts: now};
            }
          }
          if (report.type === 'candidate-pair' && report.state === 'succeeded') {
            if (typeof report.currentRoundTripTime === 'number') {
              nextRtt = Math.max(1, Math.round(report.currentRoundTripTime * 1000));
            }
          }
        });

        setTelemetry((prev) => ({
          rttMs: nextRtt ?? prev.rttMs,
          fps: nextFps ?? prev.fps,
          bitrateKbps: nextBitrate ?? prev.bitrateKbps,
          width: nextW ?? prev.width,
          height: nextH ?? prev.height,
        }));
      } catch {
        // Ignore transient stats errors
      }
    }, 1000);

    return () => {
      window.clearInterval(pingId);
      window.clearInterval(statsId);
    };
  }, [sendWs, status]);

  return {
    watchedScreenId,
    setWatchedScreenId,
    presence,
    autoConnect,
    setAutoConnect,
    status,
    errorMessage,
    activeScreenId,
    transport,
    paused,
    displayInfo,
    remoteStream,
    telemetry,
    relayCanvasRef,
    joinStream,
    disconnect,
    switchTransport,
    requestQuality,
  };
}
