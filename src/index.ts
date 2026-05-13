import 'dotenv/config';

import { WebsocketManager } from './websocket-manager';
import { SocketManager } from './socket-manager';

const wsManager = new WebsocketManager();
new SocketManager(wsManager);