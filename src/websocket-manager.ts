import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { Packets } from './packets';

const ALLOWED_ORIGINS = new Set([
  'https://topheranselmo.com',
  'https://www.topheranselmo.com',
  ...(process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean)
]);

const MAX_MESSAGES_PER_SECOND = 150;
const MAX_CONNECTIONS_PER_IP = 20;

interface TAWCWebSocket extends WebSocket {
  isAlive?: boolean;
  ip?: string;
}

type RateLimitEntry = {
  count: number;
};

export class WebsocketManager {
  wss: WebSocketServer;
  server: http.Server;

  private readonly port = 7094;

  private messageHandlers: ((ws: WebSocket, packetPretty: Packets.PacketPretty) => void | false)[] = [];
  private leaveHandlers: ((ws: WebSocket) => void | false)[] = [];

  private heartbeatInterval?: NodeJS.Timeout;
  private rateLimiterInterval?: NodeJS.Timeout;
  private ipRateLimits = new Map<string, RateLimitEntry>();
  private ipConnections = new Map<string, number>();

  constructor() {
    this.rateLimiterInterval = setInterval(() => {
      this.ipRateLimits.clear();
    }, 1000);

    this.server = new http.Server();

    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: 1024 * 16 // 16 KB
    });

    this.heartbeatInterval = setInterval(() => {
      for (const ws of this.wss.clients as Set<TAWCWebSocket>) {
        if (!ws.isAlive) {
          ws.terminate();
          continue;
        }

        ws.isAlive = false;
        ws.ping();
      }
    }, 30_000);

    this.server.on('upgrade', (req, socket, head) => {
      const origin = req.headers.origin;

      if (!origin || !ALLOWED_ORIGINS.has(origin)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(req, socket, head, (ws) => {
        const tawcWs = ws as TAWCWebSocket;

        const forwarded = req.headers['x-forwarded-for'];

        const ip =
          typeof forwarded === 'string'
            ? forwarded.split(',')[0].trim()
            : (req.socket.remoteAddress ?? 'unknown');

        if (!ip) {
          socket.destroy();
          return;
        }

        tawcWs.ip = ip;

        this.wss.emit('connection', ws, req);
      });
    });

    this.server.listen(this.port, '127.0.0.1', () => {
      console.log(`TAWC websocket server started on wss://localhost:${this.port}`);
    });

    this.server.on('error', err => console.error(err));

    this.wss.on('connection', (ws: TAWCWebSocket) => {
      const totalConnections = this.wss.clients.size;
      console.log(`New client connected. Total connections: ${totalConnections}`);

      const ip = ws.ip ?? 'unknown';
      const count = (this.ipConnections.get(ip) ?? 0) + 1;

      if (count > MAX_CONNECTIONS_PER_IP) {
        ws.close(1008, 'Too many connections');
        return;
      }

      this.ipConnections.set(ip, count);

      ws.isAlive = true;
      ws.on('pong', () => ws.isAlive = true);

      ws.on('message', (message) => {
        const ip = ws.ip ?? 'unknown';

        let entry = this.ipRateLimits.get(ip);
        if (!entry) {
          entry = { count: 0 };
          this.ipRateLimits.set(ip, entry);
        }

        if (++entry.count > MAX_MESSAGES_PER_SECOND) {
          console.warn(`Rate limit exceeded for IP: ${ip}`);
          ws.close(1008, 'Rate limit exceeded');
          return;
        }

        const raw = message.toString();

        if (raw.length > 1024 * 16) {
          ws.close(1009, 'Message too large');
          return;
        }

        try {
          const parsedData = JSON.parse(raw) as Packets.Packet;
          if (!Packets.isPacket(parsedData)) {
            ws.close(1003, 'Invalid packet');
            return;
          }

          const prettyData = Packets.prettify(parsedData);
  
          for (const handler of this.messageHandlers) {
            const result = handler(ws, prettyData);
            if (result === false) break;
          }
        } catch (err) {
          console.error('Invalid packet:', err);
          ws.close(1003, 'Invalid packet');
        }
      });

      ws.on('close', () => {
        const totalConnections = this.wss.clients.size;
        console.log(`Client disconnected. Total connections: ${totalConnections}`);

        const count = this.ipConnections.get(ip);
        if (count) {
          if (count <= 1) {
            this.ipConnections.delete(ip);
          } else {
            this.ipConnections.set(ip, count - 1);
          }
        }

        for (const handler of this.leaveHandlers) {
          const result = handler(ws);
          if (result === false) break;
        }
      });

      ws.on('error', err => console.error(err));
    });

    this.wss.on('close', () => {
      if (this.heartbeatInterval) clearInterval(this.heartbeatInterval);
      if (this.rateLimiterInterval) clearInterval(this.rateLimiterInterval);
    });

    this.wss.on('error', err => console.error(err));
  }

  addMessageHandler(handler: (ws: WebSocket, packetPretty: Packets.PacketPretty) => void | false) {
    this.messageHandlers.push(handler);
  }

  addLeaveHandler(handler: (ws: WebSocket) => void | false) {
    this.leaveHandlers.push(handler);
  }

  static sendPacket(ws: WebSocket, data: Packets.PacketPretty) {
    if (ws.readyState === WebSocket.OPEN) {
      const payload = Packets.unprettify(data);
      ws.send(JSON.stringify(payload));
    }
  }
}