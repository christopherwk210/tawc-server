import { WebSocketServer, WebSocket } from 'ws';
import { Packets } from './packets';

export class WebsocketManager {
  wss: WebSocketServer;

  private messageHandlers: ((ws: WebSocket, packetPretty: Packets.PacketPretty) => void | false)[] = [];
  private leaveHandlers: ((ws: WebSocket) => void | false)[] = [];

  constructor() {
    this.wss = new WebSocketServer({ port: 7094 });

    this.wss.on('listening', () => {
      console.log(`TAWC websocket server started on wss://localhost:${this.wss.options.port}`);
    });

    this.wss.on('connection', (ws) => {
      const totalConnections = this.wss.clients.size;
      console.log(`New client connected. Total connections: ${totalConnections}`);

      ws.on('message', (message) => {
        const parsedData = JSON.parse(message.toString()) as Packets.Packet;
        const prettyData = Packets.prettify(parsedData);

        for (const handler of this.messageHandlers) {
          const result = handler(ws, prettyData);
          if (result === false) break;
        }
      });

      ws.on('close', () => {
        const totalConnections = this.wss.clients.size;
        console.log(`Client disconnected. Total connections: ${totalConnections}`);

        for (const handler of this.leaveHandlers) {
          const result = handler(ws);
          if (result === false) break;
        }
      });
    });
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