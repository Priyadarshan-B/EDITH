import {getAuthToken, getWsUrl} from './config';

type MessageHandler = (data: any) => void;

/**
 * Resilient WebSocket client for the EDITH event hub.
 *
 * Hardening rules (learned from real-world drops):
 * - Every handler is bound to the socket instance that created it, so a stale
 *   socket can never fire "disconnected" or schedule a reconnect that would
 *   kill a newer, healthy connection (the classic reconnect churn cascade).
 * - `refreshUrl()` always (re)connects when the current socket is not OPEN,
 *   instead of merely closing a dead socket and leaving the client stuck.
 * - A watchdog sends a lightweight ping every 20s and force-reconnects when
 *   the socket has been silent for 50s (half-open TCP connections never fire
 *   `onclose`, so without this the client would believe it is still online).
 */
export class WebSocketClient {
  private ws: WebSocket | null = null;
  private url: string;
  private listeners: Map<string, Set<MessageHandler>> = new Map();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private lastMessageAt = 0;
  private isExplicitlyClosed = false;
  private retryMs = 1500;

  private static readonly PING_INTERVAL_MS = 20_000;
  private static readonly SILENCE_LIMIT_MS = 50_000;
  private static readonly WATCHDOG_INTERVAL_MS = 10_000;

  constructor(url?: string) {
    this.url = url || getWsUrl();
  }

  refreshUrl() {
    const nextUrl = getWsUrl();
    if (this.url === nextUrl && this.ws && this.ws.readyState === WebSocket.OPEN) {
      return;
    }
    // URL changed or the socket is dead: tear down and dial again.
    this.connect();
  }

  connect() {
    this.isExplicitlyClosed = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const token = getAuthToken();
    const base = getWsUrl();
    this.url = base;
    const fullUrl = token ? `${base}?token=${encodeURIComponent(token)}` : base;

    try {
      this.teardownSocket();
      const ws = new WebSocket(fullUrl);
      this.ws = ws;
      this.lastMessageAt = Date.now();

      ws.onopen = () => {
        if (this.ws !== ws) return;
        this.retryMs = 1500;
        this.startWatchdog();
        this.emit('CONNECTION_STATUS', {connected: true});
      };

      ws.onmessage = event => {
        if (this.ws !== ws) return;
        this.lastMessageAt = Date.now();
        try {
          const envelope = JSON.parse(event.data);
          this.emit(envelope.type, envelope.payload);
        } catch {
          // Ignore malformed WS frame
        }
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.stopWatchdog();
        this.emit('CONNECTION_STATUS', {connected: false});
        if (!this.isExplicitlyClosed) {
          this.scheduleReconnect();
        }
      };

      ws.onerror = () => {
        // Reconnect handled by onclose
      };
    } catch {
      this.scheduleReconnect();
    }
  }

  /** Detach handlers from the current socket before replacing it, so its
   *  late onclose/onopen can never affect the replacement connection. */
  private teardownSocket() {
    if (!this.ws) return;
    const old = this.ws;
    this.ws = null;
    try {
      old.onopen = null;
      old.onmessage = null;
      old.onclose = null;
      old.onerror = null;
      old.close();
    } catch {
      // Socket was already dead; nothing to clean up.
    }
  }

  private startWatchdog() {
    this.stopWatchdog();
    this.watchdogTimer = setInterval(() => {
      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        // Dead socket without an onclose (rare): dial again.
        if (!this.isExplicitlyClosed) this.connect();
        return;
      }
      const silentFor = Date.now() - this.lastMessageAt;
      if (silentFor > WebSocketClient.SILENCE_LIMIT_MS) {
        // Half-open connection: the peer is gone but TCP never reported it.
        this.connect();
        return;
      }
      try {
        ws.send(JSON.stringify({type: 'PING', payload: {timestamp: Date.now()}}));
      } catch {
        this.connect();
      }
    }, WebSocketClient.WATCHDOG_INTERVAL_MS);
  }

  private stopWatchdog() {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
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
    const set = this.listeners.get(type);
    if (!set) return;
    set.delete(handler);
    if (set.size === 0) this.listeners.delete(type);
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
    this.stopWatchdog();
    this.teardownSocket();
  }
}

export const wsClient = new WebSocketClient();