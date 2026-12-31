// Room sync without a server of our own. Every phone in a room listens on one topic of
// free public MQTT relays. Messages are encrypted with a key made from the room code, so the
// relay only sees noise. Two relays are used at once: if one is down, the other carries on.

const RELAYS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];

function relays() {
  // Tests run against a local relay. Ignored anywhere but localhost.
  if (['localhost', '127.0.0.1'].includes(location.hostname)) {
    const r = new URLSearchParams(location.search).get('relay');
    if (r) return r.split(',');
  }
  return RELAYS;
}

async function deriveRoom(code) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('moo-too/v1'), iterations: 150000 }, base, 384));
  const topic = 'mootoo/v1/' + [...bits.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const key = await crypto.subtle.importKey('raw', bits.slice(16), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { topic, key };
}

const toB64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function openRoom(code, { onMessage, onStatus }) {
  const { topic, key } = await deriveRoom(code);
  const seen = new Set();
  let closed = false;
  let wasUp = false;

  const clients = relays().map((url) => {
    const c = window.mqtt.connect(url, {
      clientId: 'mootoo_' + toB64(crypto.getRandomValues(new Uint8Array(9))).replace(/\W/g, ''),
      clean: true, keepalive: 30, reconnectPeriod: 2500, connectTimeout: 9000,
      queueQoSZero: false, resubscribe: false,
    });
    c.ready = false;
    c.on('connect', () => c.subscribe(topic, { qos: 0 }, (err) => { c.ready = !err; status(); }));
    c.on('close', () => { c.ready = false; status(); });
    c.on('error', () => {});
    c.on('message', (_t, payload) => receive(payload.toString()));
    return c;
  });

  function status() {
    if (closed) return;
    const up = clients.some((c) => c.ready);
    if (up !== wasUp) { wasUp = up; onStatus(up); }
  }

  async function receive(text) {
    const id = text.slice(0, 16);
    if (closed || seen.has(id)) return;
    seen.add(id);
    if (seen.size > 600) seen.delete(seen.values().next().value);
    try {
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(id) }, key, fromB64(text.slice(16)));
      if (!closed) onMessage(JSON.parse(new TextDecoder().decode(plain)));
    } catch { /* Not ours, or damaged: ignore. */ }
  }

  return {
    async send(msg) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const id = toB64(iv);
      seen.add(id); // Skip our own echo.
      const data = new TextEncoder().encode(JSON.stringify(msg));
      const text = id + toB64(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data)));
      for (const c of clients) if (c.ready) c.publish(topic, text, { qos: 0 });
    },
    close() { closed = true; for (const c of clients) c.end(); },
  };
}
