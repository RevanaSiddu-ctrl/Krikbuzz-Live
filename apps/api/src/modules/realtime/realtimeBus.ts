import { EventEmitter } from 'node:events';
import type { ServerWsMessage } from '@krikbuzz/shared';

/**
 * Abstraction for match-room event pub/sub so a Redis Pub/Sub adapter can be
 * plugged in for multi-instance horizontal scaling without changing WS handlers.
 */
export interface RealtimeBus {
  publish(matchId: string, message: ServerWsMessage): Promise<void>;
  subscribe(
    matchId: string,
    handler: (message: ServerWsMessage) => void,
  ): () => void;
  close(): Promise<void>;
}

class InMemoryRealtimeBus implements RealtimeBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(0);
  }

  async publish(matchId: string, message: ServerWsMessage): Promise<void> {
    this.emitter.emit(`match:${matchId}`, message);
  }

  subscribe(
    matchId: string,
    handler: (message: ServerWsMessage) => void,
  ): () => void {
    const channel = `match:${matchId}`;
    this.emitter.on(channel, handler);
    return () => {
      this.emitter.off(channel, handler);
    };
  }

  async close(): Promise<void> {
    this.emitter.removeAllListeners();
  }
}

let activeBus: RealtimeBus = new InMemoryRealtimeBus();

export function getRealtimeBus(): RealtimeBus {
  return activeBus;
}

export function setRealtimeBusForScaling(bus: RealtimeBus): void {
  activeBus = bus;
}
