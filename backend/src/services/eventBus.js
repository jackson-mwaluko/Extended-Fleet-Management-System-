import { EventEmitter } from 'events';
import logger from '../config/logger.js';

// Lightweight pub/sub used to push notifications and chat messages to SSE
// clients. Subscribers listen on `bus`; senders call publish(). With
// REDIS_URL set, publish() goes through Redis so a user connected to another
// server instance still receives the event; otherwise it stays in-process.
export const bus = new EventEmitter();
bus.setMaxListeners(0); // many SSE subscribers

const CHANNEL = 'fleetops:events';
let redisPub = null;

if (process.env.REDIS_URL) {
  try {
    const { default: Redis } = await import('ioredis');
    const sub = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: null });
    redisPub = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: null });
    sub.on('error', (err) => logger.warn({ err }, 'Event bus Redis subscriber error'));
    redisPub.on('error', (err) => logger.warn({ err }, 'Event bus Redis publisher error'));
    await sub.subscribe(CHANNEL);
    sub.on('message', (_, raw) => {
      try {
        const { event, payload } = JSON.parse(raw);
        bus.emit(event, payload);
      } catch { /* ignore malformed events */ }
    });
  } catch (err) {
    redisPub = null;
    logger.warn({ err }, 'Event bus falling back to in-process delivery');
  }
}

export function publish(event, payload) {
  if (redisPub?.status === 'ready') {
    redisPub.publish(CHANNEL, JSON.stringify({ event, payload })).catch(() => bus.emit(event, payload));
  } else {
    bus.emit(event, payload);
  }
}

export default bus;
