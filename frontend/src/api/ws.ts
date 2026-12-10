import {getAuthToken, getWsUrl} from './config';

type MessageHandler = (data: any) => void;

export class WebSocketClient {
  private ws: WebSocket | null = null;
  private url: string;
  private listeners: Map<string, Set<MessageHandler>> = new Map();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private isExplicitlyClosed = false;
  private retryMs = 1500;

  constructor(url?: string) {
    this.url = url || getWsUrl();
  }

  refreshUrl() {
    const nextUrl = getWsUrl();
    if (this.url === nextUrl && this.ws && this.ws.readyState === WebSocket.OPEN) {
      return;
    }
    this.url = nextUrl;
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
    } else {
      this.connect();
    }
  }

  connect() {
    this.isExplicitlyClosed = false;
    const token = getAuthToken();
    const base = getWsUrl();
    this.url = base;
    const fullUrl = token ? `${base}?token=${encodeURIComponent(token)}` : base;

    try {
      if (this.ws) {
        try {
          this.ws.close();
        } catch {}
      }
      this.ws = new WebSocket(fullUrl);

      this.ws.onopen = () => {
        this.retryMs = 1500;
        this.emit('CONNECTION_STATUS', {connected: true});
      };

      this.ws.onmessage = event => {
        try {
          const envelope = JSON.parse(event.data);
          this.emit(envelope.type, envelope.payload);
        } catch {
          // Ignore malformed WS frame
        }
      };

      this.ws.onclose = () => {
        this.emit('CONNECTION_STATUS', {connected: false});
        if (!this.isExplicitlyClosed) {
          this.scheduleReconnect();
        }
      };

      this.ws.onerror = () => {
        // Reconnect handled by onclose
      };
    } catch {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) return;
    const delay = this.retryMs;
    this.retryMs = Math.min(8000, Math.round(this.retryMs * 1.4));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  on(type: string, handler: MessageHandler): () => void {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }
    this.listeners.get(type)!.add(handler);
    return () => this.off(type, handler);
  }

  off(type: string, handler: MessageHandler) {
    this.listeners.get(type)?.delete(handler);
  }

  private emit(type: string, data: any) {
    this.listeners.get(type)?.forEach(h => {
      try {
        h(data);
      } catch {}
    });
  }

  isOpen(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  send(type: string, payload: any): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({type, payload}));
      return true;
    }
    return false;
  }

  close() {
    this.isExplicitlyClosed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }
  }
}

export const wsClient = new WebSocketClient();
