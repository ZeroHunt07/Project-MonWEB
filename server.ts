import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import express from 'express';
import {createServer as createViteServer} from 'vite';
import {WebSocket, WebSocketServer} from 'ws';
import type {
  ClientToServerMessage,
  DisplayInfo,
  QualityPreset,
  ServerToClientMessage,
  TransportMode,
  ViewerSummary,
} from './src/types/protocol.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const SCREEN_ID_REGEX = /^[A-Z0-9][A-Z0-9-]{1,22}[A-Z0-9]$/;
const MAX_RELAY_BUFFER_BYTES = 512 * 1024;
const HOST_RECLAIM_GRACE_MS = 15_000;

interface ViewerConn {
  id: string;
  ws: WebSocket;
  label: string;
  joinedAt: number;
  transport: TransportMode;
}

interface SessionRoom {
  screenId: string;
  hostWs: WebSocket | null;
  hostTokenHash: string;
  createdAt: number;
  displayInfo: DisplayInfo;
  paused: boolean;
  viewers: Map<string, ViewerConn>;
  reclaimTimer: NodeJS.Timeout | null;
}

interface SocketMeta {
  role: 'unassigned' | 'host' | 'viewer';
  screenId: string | null;
  viewerId: string | null;
  subscribedScreenId: string | null;
  isAlive: boolean;
}

const sessions = new Map<string, SessionRoom>();
const statusSubscribers = new Map<string, Set<WebSocket>>();
const socketMeta = new WeakMap<WebSocket, SocketMeta>();

function generateDefaultScreenId(): string {
  let raw = '';
  const bytes = crypto.randomBytes(8);
  for (let i = 0; i < 8; i++) {
    raw += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

function createUniqueScreenId(): string {
  for (let attempt = 0; attempt < 20; attempt++) {
    const id = generateDefaultScreenId();
    if (!sessions.has(id)) {
      return id;
    }
  }
  throw new Error('Failed to allocate unique Screen ID');
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  const aBuf = Buffer.from(aHex, 'hex');
  const bBuf = Buffer.from(bHex, 'hex');
  if (aBuf.length !== bBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(aBuf, bBuf);
}

function sanitizeScreenId(input: unknown): string {
  if (typeof input !== 'string') {
    return '';
  }
  const normalized = input
    .toUpperCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^A-Z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 24);
  if (normalized.length < 3) {
    return '';
  }
  return SCREEN_ID_REGEX.test(normalized) ? normalized : '';
}

function sanitizeLabel(input: unknown): string {
  if (typeof input !== 'string') {
    return 'Remote Viewer';
  }
  const trimmed = input.trim().slice(0, 40);
  return trimmed.length > 0 ? trimmed : 'Remote Viewer';
}

function sanitizeQuality(input: unknown): QualityPreset {
  if (input === 'low-latency' || input === 'balanced' || input === 'crisp') {
    return input;
  }
  return 'low-latency';
}

function sanitizeDisplayInfo(input: unknown, fallback?: DisplayInfo): DisplayInfo {
  const obj = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};
  const width =
    typeof obj.width === 'number' && Number.isFinite(obj.width) && obj.width > 0 && obj.width <= 16384
      ? Math.round(obj.width)
      : (fallback?.width ?? 1920);
  const height =
    typeof obj.height === 'number' && Number.isFinite(obj.height) && obj.height > 0 && obj.height <= 16384
      ? Math.round(obj.height)
      : (fallback?.height ?? 1080);
  const frameRate =
    typeof obj.frameRate === 'number' && Number.isFinite(obj.frameRate) && obj.frameRate > 0 && obj.frameRate <= 240
      ? Math.round(obj.frameRate)
      : (fallback?.frameRate ?? 60);
  const hasAudio = typeof obj.hasAudio === 'boolean' ? obj.hasAudio : (fallback?.hasAudio ?? false);
  const qualityPreset = obj.qualityPreset ? sanitizeQuality(obj.qualityPreset) : (fallback?.qualityPreset ?? 'low-latency');
  const deviceLabel =
    typeof obj.deviceLabel === 'string' && obj.deviceLabel.trim().length > 0
      ? obj.deviceLabel.trim().slice(0, 48)
      : (fallback?.deviceLabel ?? 'Laptop Display');

  return {width, height, frameRate, hasAudio, qualityPreset, deviceLabel};
}

function sendJson(ws: WebSocket | null, payload: ServerToClientMessage): void {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastScreenStatus(screenId: string): void {
  const subs = statusSubscribers.get(screenId);
  if (!subs || subs.size === 0) {
    return;
  }
  const room = sessions.get(screenId);
  const payload: ServerToClientMessage = {
    type: 'screen:status',
    screenId,
    online: Boolean(room),
    paused: room ? room.paused : false,
    displayInfo: room ? room.displayInfo : null,
  };
  for (const subWs of subs) {
    sendJson(subWs, payload);
  }
}

function subscribeSocket(ws: WebSocket, screenId: string): void {
  const meta = socketMeta.get(ws);
  if (!meta) return;

  if (meta.subscribedScreenId && meta.subscribedScreenId !== screenId) {
    const prevSet = statusSubscribers.get(meta.subscribedScreenId);
    if (prevSet) {
      prevSet.delete(ws);
      if (prevSet.size === 0) {
        statusSubscribers.delete(meta.subscribedScreenId);
      }
    }
  }

  let set = statusSubscribers.get(screenId);
  if (!set) {
    set = new Set();
    statusSubscribers.set(screenId, set);
  }
  set.add(ws);
  meta.subscribedScreenId = screenId;

  const room = sessions.get(screenId);
  sendJson(ws, {
    type: 'screen:status',
    screenId,
    online: Boolean(room),
    paused: room ? room.paused : false,
    displayInfo: room ? room.displayInfo : null,
  });
}

function unsubscribeSocket(ws: WebSocket): void {
  const meta = socketMeta.get(ws);
  if (!meta || !meta.subscribedScreenId) return;
  const set = statusSubscribers.get(meta.subscribedScreenId);
  if (set) {
    set.delete(ws);
    if (set.size === 0) {
      statusSubscribers.delete(meta.subscribedScreenId);
    }
  }
  meta.subscribedScreenId = null;
}

function hasActiveRelayViewer(room: SessionRoom): boolean {
  for (const viewer of room.viewers.values()) {
    if (viewer.transport === 'relay') {
      return true;
    }
  }
  return false;
}

function toViewerSummary(viewer: ViewerConn): ViewerSummary {
  return {
    id: viewer.id,
    label: viewer.label,
    joinedAt: viewer.joinedAt,
    transport: viewer.transport,
  };
}

function closeRoom(screenId: string, reason: string): void {
  const room = sessions.get(screenId);
  if (!room) {
    return;
  }
  if (room.reclaimTimer) {
    clearTimeout(room.reclaimTimer);
    room.reclaimTimer = null;
  }
  for (const viewer of room.viewers.values()) {
    sendJson(viewer.ws, {type: 'session:ended', reason});
    const meta = socketMeta.get(viewer.ws);
    if (meta) {
      meta.role = 'unassigned';
      meta.screenId = null;
      meta.viewerId = null;
    }
  }
  room.viewers.clear();
  sessions.delete(screenId);
  broadcastScreenStatus(screenId);
}

function detachRole(ws: WebSocket): void {
  const meta = socketMeta.get(ws);
  if (!meta || !meta.screenId) {
    return;
  }
  const room = sessions.get(meta.screenId);
  if (!room) {
    meta.role = 'unassigned';
    meta.screenId = null;
    meta.viewerId = null;
    return;
  }

  if (meta.role === 'host' && room.hostWs === ws) {
    room.hostWs = null;
    if (room.reclaimTimer) {
      clearTimeout(room.reclaimTimer);
    }
    room.reclaimTimer = setTimeout(() => {
      const current = sessions.get(room.screenId);
      if (current && current.hostWs === null) {
        closeRoom(room.screenId, 'Screen went offline.');
      }
    }, HOST_RECLAIM_GRACE_MS);
  } else if (meta.role === 'viewer' && meta.viewerId) {
    const removed = room.viewers.delete(meta.viewerId);
    if (removed) {
      sendJson(room.hostWs, {type: 'viewer:disconnected', viewerId: meta.viewerId});
      sendJson(room.hostWs, {type: 'host:relay-demand', active: hasActiveRelayViewer(room)});
    }
  }

  meta.role = 'unassigned';
  meta.screenId = null;
  meta.viewerId = null;
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({limit: '32kb'}));

  app.get('/api/health', (_req, res) => {
    res.json({status: 'ok', activeSessions: sessions.size});
  });

  app.get('/api/screen/:id/status', (req, res) => {
    const screenId = sanitizeScreenId(req.params.id);
    if (!screenId) {
      res.status(400).json({online: false});
      return;
    }
    const room = sessions.get(screenId);
    if (!room) {
      res.json({online: false, screenId});
      return;
    }
    res.json({
      online: true,
      screenId,
      paused: room.paused,
      viewerCount: room.viewers.size,
      displayInfo: room.displayInfo,
    });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 4 * 1024 * 1024,
  });

  wss.on('connection', (ws) => {
    socketMeta.set(ws, {
      role: 'unassigned',
      screenId: null,
      viewerId: null,
      subscribedScreenId: null,
      isAlive: true,
    });

    ws.on('pong', () => {
      const meta = socketMeta.get(ws);
      if (meta) {
        meta.isAlive = true;
      }
    });

    ws.on('message', (data, isBinary) => {
      const meta = socketMeta.get(ws);
      if (!meta) {
        return;
      }

      if (isBinary) {
        if (meta.role !== 'host' || !meta.screenId) {
          return;
        }
        const room = sessions.get(meta.screenId);
        if (!room || room.hostWs !== ws || room.paused) {
          return;
        }
        const frameBuf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
        for (const viewer of room.viewers.values()) {
          if (
            viewer.transport === 'relay' &&
            viewer.ws.readyState === WebSocket.OPEN &&
            viewer.ws.bufferedAmount < MAX_RELAY_BUFFER_BYTES
          ) {
            viewer.ws.send(frameBuf, {binary: true});
          }
        }
        return;
      }

      let msg: ClientToServerMessage;
      try {
        msg = JSON.parse(data.toString('utf8')) as ClientToServerMessage;
      } catch {
        return;
      }

      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
        return;
      }

      switch (msg.type) {
        case 'ping': {
          if (typeof msg.t === 'number') {
            sendJson(ws, {type: 'pong', t: msg.t});
          }
          break;
        }

        case 'host:create': {
          detachRole(ws);
          let screenId = msg.screenId ? sanitizeScreenId(msg.screenId) : '';
          if (msg.screenId && !screenId) {
            sendJson(ws, {
              type: 'host:error',
              message: 'Screen ID must be 3–24 characters using letters, numbers, or hyphens.',
            });
            return;
          }
          if (!screenId) {
            screenId = createUniqueScreenId();
          } else if (sessions.has(screenId)) {
            const existing = sessions.get(screenId);
            if (existing && existing.hostWs !== null) {
              sendJson(ws, {
                type: 'host:error',
                message: `Screen ID "${screenId}" is already online on another device.`,
              });
              return;
            }
            // Replace stale grace-window room for the same ID
            closeRoom(screenId, 'Host restarted screen share.');
          }

          const hostToken = crypto.randomBytes(24).toString('hex');
          const hostTokenHash = crypto.createHash('sha256').update(hostToken).digest('hex');

          const room: SessionRoom = {
            screenId,
            hostWs: ws,
            hostTokenHash,
            createdAt: Date.now(),
            displayInfo: sanitizeDisplayInfo(msg.displayInfo),
            paused: false,
            viewers: new Map(),
            reclaimTimer: null,
          };

          sessions.set(screenId, room);
          meta.role = 'host';
          meta.screenId = screenId;
          meta.viewerId = null;

          sendJson(ws, {
            type: 'host:created',
            screenId,
            hostToken,
          });
          broadcastScreenStatus(screenId);
          break;
        }

        case 'host:reclaim': {
          const screenId = sanitizeScreenId(msg.screenId);
          const room = screenId ? sessions.get(screenId) : undefined;
          if (!room || typeof msg.hostToken !== 'string') {
            sendJson(ws, {type: 'host:error', message: 'Session expired. Start sharing again.'});
            return;
          }
          const incomingHash = crypto.createHash('sha256').update(msg.hostToken).digest('hex');
          if (!timingSafeHexEqual(incomingHash, room.hostTokenHash)) {
            sendJson(ws, {type: 'host:error', message: 'Invalid host credentials.'});
            return;
          }
          if (room.reclaimTimer) {
            clearTimeout(room.reclaimTimer);
            room.reclaimTimer = null;
          }
          room.hostWs = ws;
          room.displayInfo = sanitizeDisplayInfo(msg.displayInfo, room.displayInfo);
          meta.role = 'host';
          meta.screenId = screenId;
          meta.viewerId = null;

          sendJson(ws, {
            type: 'host:reclaimed',
            screenId,
            viewers: Array.from(room.viewers.values()).map(toViewerSummary),
            relayActive: hasActiveRelayViewer(room),
          });
          broadcastScreenStatus(screenId);
          break;
        }

        case 'host:update-info': {
          if (meta.role !== 'host' || !meta.screenId) {
            return;
          }
          const room = sessions.get(meta.screenId);
          if (!room || room.hostWs !== ws) {
            return;
          }
          if (msg.displayInfo) {
            room.displayInfo = sanitizeDisplayInfo(msg.displayInfo, room.displayInfo);
          }
          if (typeof msg.paused === 'boolean') {
            room.paused = msg.paused;
          }
          for (const viewer of room.viewers.values()) {
            sendJson(viewer.ws, {
              type: 'session:state',
              displayInfo: room.displayInfo,
              paused: room.paused,
            });
          }
          broadcastScreenStatus(room.screenId);
          break;
        }

        case 'host:signal': {
          if (meta.role !== 'host' || !meta.screenId) {
            return;
          }
          const room = sessions.get(meta.screenId);
          if (!room || room.hostWs !== ws) {
            return;
          }
          const viewer = room.viewers.get(msg.viewerId);
          if (viewer && msg.signal) {
            sendJson(viewer.ws, {type: 'signal:from-host', signal: msg.signal});
          }
          break;
        }

        case 'host:kick-viewer': {
          if (meta.role !== 'host' || !meta.screenId) {
            return;
          }
          const room = sessions.get(meta.screenId);
          if (!room || room.hostWs !== ws) {
            return;
          }
          const viewer = room.viewers.get(msg.viewerId);
          if (viewer) {
            room.viewers.delete(msg.viewerId);
            const vMeta = socketMeta.get(viewer.ws);
            if (vMeta) {
              vMeta.role = 'unassigned';
              vMeta.screenId = null;
              vMeta.viewerId = null;
            }
            sendJson(viewer.ws, {
              type: 'viewer:error',
              errorCode: 'REMOVED',
              message: 'The host disconnected this viewer.',
            });
            sendJson(room.hostWs, {type: 'viewer:disconnected', viewerId: msg.viewerId});
            sendJson(room.hostWs, {type: 'host:relay-demand', active: hasActiveRelayViewer(room)});
          }
          break;
        }

        case 'host:end': {
          if (meta.role !== 'host' || !meta.screenId) {
            return;
          }
          const room = sessions.get(meta.screenId);
          if (!room || room.hostWs !== ws) {
            return;
          }
          closeRoom(room.screenId, 'Screen went offline.');
          meta.role = 'unassigned';
          meta.screenId = null;
          meta.viewerId = null;
          break;
        }

        case 'viewer:subscribe': {
          const screenId = sanitizeScreenId(msg.screenId);
          if (!screenId) {
            unsubscribeSocket(ws);
            return;
          }
          subscribeSocket(ws, screenId);
          break;
        }

        case 'viewer:unsubscribe': {
          unsubscribeSocket(ws);
          break;
        }

        case 'viewer:join': {
          detachRole(ws);
          const screenId = sanitizeScreenId(msg.screenId);
          if (!screenId) {
            sendJson(ws, {
              type: 'viewer:error',
              errorCode: 'BAD_REQUEST',
              message: 'Enter a valid Screen ID (3–24 letters/numbers).',
            });
            return;
          }

          subscribeSocket(ws, screenId);

          const room = sessions.get(screenId);
          if (!room) {
            sendJson(ws, {
              type: 'viewer:error',
              errorCode: 'NOT_FOUND',
              message: `"${screenId}" is currently offline.`,
            });
            return;
          }

          const viewerId = crypto.randomUUID();
          const viewer: ViewerConn = {
            id: viewerId,
            ws,
            label: sanitizeLabel(msg.label),
            joinedAt: Date.now(),
            transport: 'webrtc',
          };

          room.viewers.set(viewerId, viewer);
          meta.role = 'viewer';
          meta.screenId = screenId;
          meta.viewerId = viewerId;

          sendJson(ws, {
            type: 'viewer:joined',
            viewerId,
            screenId,
            displayInfo: room.displayInfo,
            paused: room.paused,
          });
          sendJson(room.hostWs, {
            type: 'viewer:connected',
            viewer: toViewerSummary(viewer),
          });
          break;
        }

        case 'viewer:signal': {
          if (meta.role !== 'viewer' || !meta.screenId || !meta.viewerId) {
            return;
          }
          const room = sessions.get(meta.screenId);
          if (!room) {
            return;
          }
          if (msg.signal) {
            sendJson(room.hostWs, {
              type: 'signal:from-viewer',
              viewerId: meta.viewerId,
              signal: msg.signal,
            });
          }
          break;
        }

        case 'viewer:request-quality': {
          if (meta.role !== 'viewer' || !meta.screenId || !meta.viewerId) {
            return;
          }
          const room = sessions.get(meta.screenId);
          if (!room) {
            return;
          }
          const qualityPreset = sanitizeQuality(msg.qualityPreset);
          sendJson(room.hostWs, {
            type: 'host:quality-requested',
            qualityPreset,
            viewerId: meta.viewerId,
          });
          break;
        }

        case 'viewer:set-transport': {
          if (meta.role !== 'viewer' || !meta.screenId || !meta.viewerId) {
            return;
          }
          const room = sessions.get(meta.screenId);
          if (!room) {
            return;
          }
          const viewer = room.viewers.get(meta.viewerId);
          if (!viewer) {
            return;
          }
          const transport: TransportMode = msg.transport === 'relay' ? 'relay' : 'webrtc';
          viewer.transport = transport;
          const relayActive = hasActiveRelayViewer(room);
          sendJson(room.hostWs, {
            type: 'viewer:transport-updated',
            viewerId: meta.viewerId,
            transport,
            relayActive,
          });
          sendJson(room.hostWs, {
            type: 'host:relay-demand',
            active: relayActive,
          });
          break;
        }

        case 'viewer:request-keyframe': {
          if (meta.role !== 'viewer' || !meta.screenId) {
            return;
          }
          const room = sessions.get(meta.screenId);
          if (room) {
            sendJson(room.hostWs, {type: 'host:keyframe-requested'});
          }
          break;
        }
      }
    });

    ws.on('close', () => {
      unsubscribeSocket(ws);
      detachRole(ws);
    });

    ws.on('error', () => {
      unsubscribeSocket(ws);
      detachRole(ws);
    });
  });

  const heartbeatInterval = setInterval(() => {
    for (const client of wss.clients) {
      const meta = socketMeta.get(client);
      if (!meta) {
        continue;
      }
      if (!meta.isAlive) {
        client.terminate();
        continue;
      }
      meta.isAlive = false;
      client.ping();
    }
  }, 20_000);

  wss.on('close', () => {
    clearInterval(heartbeatInterval);
  });

  const distDir = path.resolve(__dirname, 'dist');
  const isDev = process.env.NODE_ENV === 'development' || !fs.existsSync(path.join(distDir, 'index.html'));

  if (isDev) {
    const vite = await createViteServer({
      server: {middlewareMode: true, hmr: false},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  server.listen(port, '0.0.0.0', () => {
    console.log(`DeskView server listening on http://0.0.0.0:${port} (${isDev ? 'dev' : 'prod'})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start DeskView server:', err);
  process.exit(1);
});
