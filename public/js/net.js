// WebSocket client with automatic reconnect.

export class Net {
  constructor({ onMessage, onOpen, onClose, onStatus }) {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    this.url = `${proto}//${location.host}/ws`;
    this.onMessage = onMessage;
    this.onOpen = onOpen;
    this.onClose = onClose;
    this.onStatus = onStatus;
    this.ws = null;
    this.open = false;
    this.manual = false;
    this.attempts = 0;
    this.retryTimer = null;
    this.latency = 0;
    this._ping = null;
  }

  _startPing() {
    if (this._ping) return;
    this._ping = setInterval(() => {
      if (this.open) this.send({ t: 'ping', ts: Date.now() });
    }, 5000);
    this._ping.unref?.();
  }

  connect() {
    this._startPing();
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    if (this.ws && (this.open || this.ws.readyState === WebSocket.CONNECTING)) return;
    this.manual = false;
    let ws;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.addEventListener('open', () => {
      this.open = true;
      this.attempts = 0;
      this.onStatus?.('online');
      this.onOpen?.();
    });
    ws.addEventListener('message', (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      if (msg.t === 'pong') {
        this.latency = Date.now() - msg.ts;
        return;
      }
      this.onMessage?.(msg);
    });
    ws.addEventListener('close', () => {
      this.open = false;
      if (this.ws === ws) this.ws = null;
      this.onStatus?.('offline');
      this.onClose?.();
      if (!this.manual) this.scheduleReconnect();
    });
    ws.addEventListener('error', () => {});
  }

  scheduleReconnect() {
    if (this.manual || this.retryTimer) return;
    this.attempts++;
    if (this.attempts > 20) {
      this.onStatus?.('failed');
      return;
    }
    const delay = Math.min(8000, 500 * Math.pow(1.5, Math.min(this.attempts, 8)));
    this.onStatus?.('retrying', this.attempts);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, delay);
  }

  send(msg) {
    if (!this.open || !this.ws) return false;
    try {
      this.ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  close() {
    this.manual = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this._ping) { clearInterval(this._ping); this._ping = null; }
    try { this.ws?.close(); } catch {}
    this.ws = null;
    this.open = false;
  }
}
