# @galaxy-stack/orbit-websockets

[![npm version](https://img.shields.io/npm/v/@galaxy-stack/orbit-websockets.svg)](https://www.npmjs.com/package/@galaxy-stack/orbit-websockets)
[![docs](https://img.shields.io/badge/docs-galaxy--orbit--framework.vercel.app-blue)](https://galaxy-orbit-framework.vercel.app)

Part of the [Orbit framework](https://github.com/galaxy-orbit/packages) — a NestJS-style backend framework for [Bun](https://bun.sh).

## Installation

```bash
bun add @galaxy-stack/orbit-websockets
```

# @galaxy-stack/orbit-websockets

## Mô tả
Module WebSocket Gateway cho Orbit với decorators theo phong cách NestJS.

## Tính năng chính

### 1. WebSocket Gateway
```typescript
import { 
  WebSocketGateway, 
  SubscribeMessage, 
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@galaxy-stack/orbit-websockets';

@WebSocketGateway({ port: 8080 })
class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: WebSocketServer;

  handleConnection(client: WebSocket) {
    console.log('Client connected');
  }

  handleDisconnect(client: WebSocket) {
    console.log('Client disconnected');
  }

  @SubscribeMessage('chat')
  handleMessage(client: WebSocket, data: { message: string }) {
    // Broadcast to all
    this.server.emit('chat', { message: data.message });
  }
}
```

### 2. Message Patterns
```typescript
@SubscribeMessage('joinRoom')
handleJoinRoom(client: WebSocket, data: { room: string }) {
  client.join(data.room);
  return { event: 'joined', room: data.room };
}

@SubscribeMessage('leaveRoom')
handleLeaveRoom(client: WebSocket, data: { room: string }) {
  client.leave(data.room);
}
```

## Cấu hình Module

```typescript
import { WebSocketsModule } from '@galaxy-stack/orbit-websockets';

@Module({
  imports: [WebSocketsModule.forRoot()],
  providers: [ChatGateway],
})
class AppModule {}
```

## Gateway Options

```typescript
@WebSocketGateway({
  port: 8080,
  path: '/ws',
  cors: {
    origin: '*',
  },
  namespace: '/chat',
})
class ChatGateway {}
```

## Server Methods

```typescript
// Emit to all clients
this.server.emit('event', data);

// Emit to specific room
this.server.to('room-1').emit('event', data);

// Emit to specific client
client.emit('event', data);

// Get all connected clients
const clients = this.server.clients;
```

## Client-side

```javascript
const ws = new WebSocket('ws://localhost:8080/ws');

ws.onopen = () => {
  ws.send(JSON.stringify({
    event: 'chat',
    data: { message: 'Hello!' }
  }));
};

ws.onmessage = (event) => {
  const { event: eventName, data } = JSON.parse(event.data);
  console.log(eventName, data);
};
```

## Guards & Interceptors

```typescript
@UseGuards(WsAuthGuard)
@WebSocketGateway()
class ProtectedGateway {
  @SubscribeMessage('secure')
  @UseInterceptors(LoggingInterceptor)
  handleSecure(client: WebSocket, data: any) {
    return { status: 'ok' };
  }
}
```
