export type QualityPreset = 'low-latency' | 'balanced' | 'crisp';

export type TransportMode = 'webrtc' | 'relay';

export interface DisplayInfo {
  width: number;
  height: number;
  frameRate: number;
  hasAudio: boolean;
  qualityPreset: QualityPreset;
  deviceLabel: string;
}

export interface ViewerSummary {
  id: string;
  label: string;
  joinedAt: number;
  transport: TransportMode;
}

export interface RTCSignalPayload {
  kind: 'offer' | 'answer' | 'ice';
  sdp?: string;
  candidate?: {
    candidate: string;
    sdpMid: string | null;
    sdpMLineIndex: number | null;
  };
}

export type ClientToServerMessage =
  | {
      type: 'host:create';
      screenId?: string;
      displayInfo: DisplayInfo;
    }
  | {
      type: 'host:reclaim';
      screenId: string;
      hostToken: string;
      displayInfo: DisplayInfo;
    }
  | {
      type: 'host:update-info';
      displayInfo?: Partial<DisplayInfo>;
      paused?: boolean;
    }
  | {
      type: 'host:signal';
      viewerId: string;
      signal: RTCSignalPayload;
    }
  | {
      type: 'host:kick-viewer';
      viewerId: string;
    }
  | {
      type: 'host:end';
    }
  | {
      type: 'viewer:subscribe';
      screenId: string;
    }
  | {
      type: 'viewer:unsubscribe';
    }
  | {
      type: 'viewer:join';
      screenId: string;
      label?: string;
    }
  | {
      type: 'viewer:signal';
      signal: RTCSignalPayload;
    }
  | {
      type: 'viewer:request-quality';
      qualityPreset: QualityPreset;
    }
  | {
      type: 'viewer:set-transport';
      transport: TransportMode;
    }
  | {
      type: 'viewer:request-keyframe';
    }
  | {
      type: 'ping';
      t: number;
    };

export type ServerToClientMessage =
  | {
      type: 'host:created';
      screenId: string;
      hostToken: string;
    }
  | {
      type: 'host:reclaimed';
      screenId: string;
      viewers: ViewerSummary[];
      relayActive: boolean;
    }
  | {
      type: 'host:error';
      message: string;
    }
  | {
      type: 'viewer:connected';
      viewer: ViewerSummary;
    }
  | {
      type: 'viewer:disconnected';
      viewerId: string;
    }
  | {
      type: 'viewer:transport-updated';
      viewerId: string;
      transport: TransportMode;
      relayActive: boolean;
    }
  | {
      type: 'host:relay-demand';
      active: boolean;
    }
  | {
      type: 'host:quality-requested';
      qualityPreset: QualityPreset;
      viewerId: string;
    }
  | {
      type: 'host:keyframe-requested';
    }
  | {
      type: 'screen:status';
      screenId: string;
      online: boolean;
      paused: boolean;
      displayInfo: DisplayInfo | null;
    }
  | {
      type: 'viewer:joined';
      viewerId: string;
      screenId: string;
      displayInfo: DisplayInfo;
      paused: boolean;
    }
  | {
      type: 'viewer:error';
      errorCode: 'NOT_FOUND' | 'BAD_REQUEST' | 'REMOVED';
      message: string;
    }
  | {
      type: 'session:state';
      displayInfo: DisplayInfo;
      paused: boolean;
    }
  | {
      type: 'session:ended';
      reason: string;
    }
  | {
      type: 'signal:from-host';
      signal: RTCSignalPayload;
    }
  | {
      type: 'signal:from-viewer';
      viewerId: string;
      signal: RTCSignalPayload;
    }
  | {
      type: 'pong';
      t: number;
    };
