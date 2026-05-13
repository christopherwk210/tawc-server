import { WebSocket } from 'ws';
import { WebsocketManager } from './websocket-manager';
import { Packets } from './packets';

export class SocketManager {
  private socketIdentityMap = new Map<WebSocket, { slot: string; url: string; }>();

  constructor(readonly wsManager: WebsocketManager) {
    this.wsManager.addMessageHandler((ws, packetPretty) => {
      const { channel, playerSlot, playerURL } = packetPretty;

      if (channel !== 'leave') {
        this.socketIdentityMap.set(ws, { slot: playerSlot, url: playerURL });
      }

      for (const client of this.wsManager.wss.clients) {
        if (client === ws || client.readyState !== WebSocket.OPEN) continue;
  
        const identity = this.socketIdentityMap.get(client);
        const myIdentity = this.socketIdentityMap.get(ws);
  
        if (identity?.url === myIdentity?.url) {
          WebsocketManager.sendPacket(client, packetPretty);
        }
      }
    });

    this.wsManager.addLeaveHandler((ws) => {
      const myIdentity = this.socketIdentityMap.get(ws);
      if (!myIdentity) return;
  
      this.socketIdentityMap.delete(ws);

      const leavePacket: Packets.PacketPretty = {
        channel: 'leave',
        playerSlot: myIdentity.slot,
        playerURL: myIdentity.url,
        data: {}
      };
  
      for (const client of this.wsManager.wss.clients) {
        if (client.readyState !== WebSocket.OPEN) continue;

        const identity = this.socketIdentityMap.get(client);

        if (identity?.url === myIdentity.url) {
          WebsocketManager.sendPacket(client, leavePacket);
        }
      }
    });
  }
}