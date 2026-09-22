import 'reflect-metadata';
import {
  WEBSOCKET_GATEWAY_METADATA,
  WEBSOCKET_SERVER_METADATA,
  SUBSCRIBE_MESSAGE_METADATA,
  MESSAGE_BODY_METADATA,
  CONNECTED_SOCKET_METADATA,
  type GatewayOptions,
  type SubscribeMessageMetadata,
} from '../decorators/gateway.decorators';

export interface WebSocketClient {
  id: string;
  socket: any;
  data: Map<string, any>;
  send(event: string, data: any): void;
  broadcast(event: string, data: any): void;
  disconnect(): void;
}

export interface WebSocketServerInstance {
  clients: Set<WebSocketClient>;
  emit(event: string, data: any): void;
  to(room: string): { emit(event: string, data: any): void };
}

export class BunWebSocketAdapter {
  private gateways: Map<any, { instance: any; options: GatewayOptions }> = new Map();
  private clients: Map<string, WebSocketClient> = new Map();
  private rooms: Map<string, Set<string>> = new Map();
  private messageHandlers: Map<string, { gateway: any; methodName: string }[]> = new Map();
  private server: any = null;
  private nextClientId = 0;

  registerGateway(gatewayClass: any, instance: any): void {
    const options: GatewayOptions = 
      Reflect.getMetadata(WEBSOCKET_GATEWAY_METADATA, gatewayClass) || {};
    
    this.gateways.set(gatewayClass, { instance, options });

    const serverPropertyKey = Reflect.getMetadata(WEBSOCKET_SERVER_METADATA, gatewayClass);
    if (serverPropertyKey) {
      instance[serverPropertyKey] = this.createServerInstance();
    }

    const subscriptions: SubscribeMessageMetadata[] = 
      Reflect.getMetadata(SUBSCRIBE_MESSAGE_METADATA, gatewayClass) || [];

    for (const sub of subscriptions) {
      const handlers = this.messageHandlers.get(sub.message) || [];
      handlers.push({ gateway: instance, methodName: sub.methodName });
      this.messageHandlers.set(sub.message, handlers);
    }
  }

  private createServerInstance(): WebSocketServerInstance {
    const adapter = this;
    return {
      get clients() {
        return new Set(adapter.clients.values());
      },
      emit(event: string, data: any) {
        const message = JSON.stringify({ event, data });
        for (const client of adapter.clients.values()) {
          client.socket.send(message);
        }
      },
      to(room: string) {
        return {
          emit(event: string, data: any) {
            const clientIds = adapter.rooms.get(room);
            if (!clientIds) return;
            
            const message = JSON.stringify({ event, data });
            for (const clientId of clientIds) {
              const client = adapter.clients.get(clientId);
              if (client) {
                client.socket.send(message);
              }
            }
          },
        };
      },
    };
  }

  handleUpgrade(request: Request, server: any): boolean {
    const url = new URL(request.url);
    const path = url.pathname;

    for (const { options } of this.gateways.values()) {
      const gatewayPath = options.path || options.namespace || '/';
      const normalizedGatewayPath = gatewayPath.startsWith('/') ? gatewayPath : `/${gatewayPath}`;
      
      if (path === normalizedGatewayPath || path.startsWith(normalizedGatewayPath + '/') || normalizedGatewayPath === '/') {
        return server.upgrade(request);
      }
    }

    return false;
  }

  setServer(server: any): void {
    this.server = server;
  }

  createBunWebSocketHandlers() {
    const adapter = this;
    return {
      open(ws: any) {
        adapter.handleConnection(ws);
      },
      message(ws: any, message: string | Buffer) {
        adapter.handleMessage(ws, message);
      },
      close(ws: any) {
        adapter.handleDisconnect(ws);
      },
    };
  }

  private handleConnection(ws: any): void {
    const clientId = `client_${this.nextClientId++}`;
    const adapter = this;

    const client: WebSocketClient = {
      id: clientId,
      socket: ws,
      data: new Map(),
      send(event: string, data: any) {
        ws.send(JSON.stringify({ event, data }));
      },
      broadcast(event: string, data: any) {
        const message = JSON.stringify({ event, data });
        for (const c of adapter.clients.values()) {
          if (c.id !== clientId) {
            c.socket.send(message);
          }
        }
      },
      disconnect() {
        ws.close();
      },
    };

    ws.data = { clientId };
    this.clients.set(clientId, client);

    for (const { instance } of this.gateways.values()) {
      if (typeof instance.handleConnection === 'function') {
        instance.handleConnection(client);
      }
    }
  }

  private async handleMessage(ws: any, message: string | Buffer): Promise<void> {
    const clientId = ws.data?.clientId;
    const client = this.clients.get(clientId);
    if (!client) return;

    let parsed: { event?: string; data?: any };
    try {
      parsed = JSON.parse(message.toString());
    } catch {
      return;
    }

    const event = parsed.event;
    if (!event) return;

    const handlers = this.messageHandlers.get(event) || [];
    
    for (const { gateway, methodName } of handlers) {
      const params = this.resolveParams(gateway.constructor, methodName, {
        body: parsed.data,
        socket: client,
      });

      const result = await gateway[methodName](...params);
      
      if (result !== undefined) {
        if (typeof result === 'object' && result.event) {
          client.send(result.event, result.data);
        } else {
          client.send(event, result);
        }
      }
    }
  }

  private resolveParams(
    gatewayClass: any,
    methodName: string,
    ctx: { body: any; socket: WebSocketClient }
  ): any[] {
    const bodyMetadata: Map<number, string> = 
      Reflect.getMetadata(MESSAGE_BODY_METADATA, gatewayClass.prototype, methodName) || new Map();
    const socketMetadata: Map<number, string> = 
      Reflect.getMetadata(CONNECTED_SOCKET_METADATA, gatewayClass.prototype, methodName) || new Map();

    const paramTypes = 
      Reflect.getMetadata('design:paramtypes', gatewayClass.prototype, methodName) || [];
    const params: any[] = new Array(paramTypes.length).fill(undefined);

    for (const [index] of bodyMetadata) {
      params[index] = ctx.body;
    }

    for (const [index] of socketMetadata) {
      params[index] = ctx.socket;
    }

    if (params.every(p => p === undefined) && paramTypes.length > 0) {
      params[0] = ctx.body;
      if (paramTypes.length > 1) {
        params[1] = ctx.socket;
      }
    }

    return params;
  }

  private handleDisconnect(ws: any): void {
    const clientId = ws.data?.clientId;
    const client = this.clients.get(clientId);
    
    if (client) {
      for (const [roomName, clientIds] of this.rooms) {
        clientIds.delete(clientId);
        if (clientIds.size === 0) {
          this.rooms.delete(roomName);
        }
      }

      for (const { instance } of this.gateways.values()) {
        if (typeof instance.handleDisconnect === 'function') {
          instance.handleDisconnect(client);
        }
      }

      this.clients.delete(clientId);
    }
  }

  joinRoom(clientId: string, room: string): void {
    let roomClients = this.rooms.get(room);
    if (!roomClients) {
      roomClients = new Set();
      this.rooms.set(room, roomClients);
    }
    roomClients.add(clientId);
  }

  leaveRoom(clientId: string, room: string): void {
    const roomClients = this.rooms.get(room);
    if (roomClients) {
      roomClients.delete(clientId);
      if (roomClients.size === 0) {
        this.rooms.delete(room);
      }
    }
  }

  close(): void {
    for (const client of this.clients.values()) {
      client.disconnect();
    }
    this.clients.clear();
    this.rooms.clear();
    
    if (this.server) {
      this.server.stop();
      this.server = null;
    }
  }
}
