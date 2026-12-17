import { describe, test, expect } from 'bun:test';
import 'reflect-metadata';
import { BunWebSocketAdapter } from './ws-adapter';
import {
  WebSocketGateway,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
  WebSocketServer,
} from '../decorators/gateway.decorators';

function fakeSocket() {
  const sent: any[] = [];
  return {
    sent,
    closed: false,
    data: undefined as any,
    send(raw: string) { sent.push(JSON.parse(raw)); },
    close() { this.closed = true; },
  };
}

@WebSocketGateway({ path: '/ws', namespace: 'chat' })
class ChatGateway {
  @WebSocketServer() server: any;
  events: string[] = [];
  serverInstance: any;

  handleConnection(client: any) { this.events.push(`connect:${client.id}`); }
  handleDisconnect(client: any) { this.events.push(`disconnect:${client.id}`); }

  @SubscribeMessage('join')
  join(@MessageBody() body: any, @ConnectedSocket() client: any) {
    return { event: 'joined', data: { room: body.room, id: client.id } };
  }

  @SubscribeMessage('echo')
  echo(@MessageBody() body: any) {
    return body;
  }

  @SubscribeMessage('empty')
  empty() { return undefined; }

  @SubscribeMessage('roomOnly')
  roomOnly(@MessageBody() body: any, @ConnectedSocket() client: any) {
    (this as any).server.to(body.room).emit('room-msg', { hello: 'room' });
    client.broadcast('others', { from: client.id });
    return undefined;
  }
}

describe('BunWebSocketAdapter deep behaviour', () => {
  function setup() {
    const adapter = new BunWebSocketAdapter();
    const gateway = new ChatGateway();
    adapter.registerGateway(ChatGateway, gateway);
    return { adapter, gateway };
  }

  test('registerGateway injects server instance via @WebSocketServer', () => {
    const { gateway } = setup();
    expect(gateway.server).toBeDefined();
    expect(gateway.server.clients).toBeInstanceOf(Set);
    expect(typeof gateway.server.emit).toBe('function');
    expect(typeof gateway.server.to).toBe('function');
  });

  test('handleUpgrade matches exact gateway path, subpaths and root', () => {
    const { adapter } = setup();
    let upgraded = 0;
    const server = { upgrade: () => { upgraded++; return true; } };
    expect(adapter.handleUpgrade(new Request('http://localhost/ws'), server)).toBe(true);
    expect(adapter.handleUpgrade(new Request('http://localhost/ws/room/1'), server)).toBe(true);
    expect(upgraded).toBe(2);
    expect(adapter.handleUpgrade(new Request('http://localhost/other'), server)).toBe(false);

    const root = new BunWebSocketAdapter();
    class RootGateway {}
    root.registerGateway(RootGateway as any, {} as any);
    expect(root.handleUpgrade(new Request('http://localhost/anything'), server)).toBe(true);

    const noGateways = new BunWebSocketAdapter();
    expect(noGateways.handleUpgrade(new Request('http://localhost/ws'), server)).toBe(false);
  });

  test('namespace-only gateway path is normalized for upgrade', () => {
    const adapter = new BunWebSocketAdapter();
    class NamespaceOnly {}
    adapter.registerGateway(NamespaceOnly as any, {} as any);
    (adapter as any).gateways.set('ns', { instance: {}, options: { namespace: 'events' } });
    const server = { upgrade: () => true };
    expect(adapter.handleUpgrade(new Request('http://localhost/events'), server)).toBe(true);
    expect(adapter.handleUpgrade(new Request('http://localhost/events/1'), server)).toBe(true);
  });

  test('connection lifecycle: open/message/close via Bun handlers; broadcasts and rooms', async () => {
    const { adapter, gateway } = setup();
    const handlers = adapter.createBunWebSocketHandlers();
    const ws1 = fakeSocket();
    const ws2 = fakeSocket();
    const ws3 = fakeSocket();
    handlers.open(ws1);
    handlers.open(ws2);
    handlers.open(ws3);

    const clients = [...(await (async () => { const list: any[] = []; for (const ws of [ws1, ws2, ws3]) list.push((adapter as any).clients.get(ws.data.clientId)); return list; })())];
    expect(clients.every(Boolean)).toBe(true);
    expect(gateway.events).toEqual(['connect:client_0', 'connect:client_1', 'connect:client_2']);
    expect(gateway.server.clients.size).toBe(3);

    // handler returning object payload
    handlers.message(ws1, JSON.stringify({ event: 'echo', data: { x: 1 } }));
    await new Promise((r) => setTimeout(r, 5));
    expect(ws1.sent.at(-1)).toEqual({ event: 'echo', data: { x: 1 } });

    // handler returning { event, data }
    handlers.message(ws1, JSON.stringify({ event: 'join', data: { room: 'lobby' } }));
    await new Promise((r) => setTimeout(r, 5));
    expect(ws1.sent.at(-1)).toEqual({ event: 'joined', data: { room: 'lobby', id: ws1.data.clientId } });

    // undefined result sends nothing
    const before = ws1.sent.length;
    handlers.message(ws1, JSON.stringify({ event: 'empty', data: {} }));
    await new Promise((r) => setTimeout(r, 5));
    expect(ws1.sent).toHaveLength(before);

    // room emit + client.broadcast
    adapter.joinRoom(ws1.data.clientId, 'lobby');
    adapter.joinRoom(ws2.data.clientId, 'lobby');
    handlers.message(ws1, JSON.stringify({ event: 'roomOnly', data: { room: 'lobby' } }));
    await new Promise((r) => setTimeout(r, 5));
    expect(ws1.sent.some((m: any) => m.event === 'room-msg')).toBe(true);
    expect(ws2.sent.some((m: any) => m.event === 'room-msg')).toBe(true);
    expect(ws3.sent.some((m: any) => m.event === 'room-msg')).toBe(false);
    expect(ws2.sent.some((m: any) => m.event === 'others')).toBe(true);
    expect(ws1.sent.some((m: any) => m.event === 'others')).toBe(false);

    // server.emit reaches everyone
    gateway.server.emit('all', { ok: true });
    expect(ws1.sent.at(-1)).toEqual({ event: 'all', data: { ok: true } });
    expect(ws3.sent.at(-1)).toEqual({ event: 'all', data: { ok: true } });

    // client.send / client.broadcast helpers
    const c2 = (adapter as any).clients.get(ws2.data.clientId);
    c2.send('direct', 1);
    expect(ws2.sent.at(-1)).toEqual({ event: 'direct', data: 1 });
    c2.broadcast('toOthers', 2);
    expect(ws1.sent.at(-1)).toEqual({ event: 'toOthers', data: 2 });
    expect(ws2.sent.at(-1)).toEqual({ event: 'direct', data: 1 });

    // leaving a room stops delivery
    adapter.leaveRoom(ws2.data.clientId, 'lobby');
    adapter.leaveRoom(ws2.data.clientId, 'lobby');
    adapter.leaveRoom('ghost', 'no-room');
    gateway.server.to('lobby').emit('after-leave', {});
    expect(ws2.sent.some((m: any) => m.event === 'after-leave')).toBe(false);
    gateway.server.to('missing-room').emit('nobody', {});
  });

  test('malformed/eventless JSON and unknown sockets are ignored; unknown events do nothing', async () => {
    const { adapter } = setup();
    const handlers = adapter.createBunWebSocketHandlers();
    const ws = fakeSocket();
    handlers.open(ws);
    handlers.message(ws, 'not-json');
    handlers.message(ws, JSON.stringify({ data: 1 }));
    handlers.message(ws, JSON.stringify({ event: 'does-not-exist', data: 1 }));
    handlers.message({ data: {} } as any, JSON.stringify({ event: 'echo', data: 1 }));
    await new Promise((r) => setTimeout(r, 5));
    expect(ws.sent).toEqual([]);

    // Buffer messages are decoded via toString()
    handlers.message(ws, Buffer.from(JSON.stringify({ event: 'echo', data: 'buf' })));
    await new Promise((r) => setTimeout(r, 5));
    expect(ws.sent.at(-1)).toEqual({ event: 'echo', data: 'buf' });
  });

  test('handler result with falsy payload is still sent; numeric/string returns sent under event name', async () => {
    const adapter = new BunWebSocketAdapter();
    class EdgeGateway {
      @SubscribeMessage('zero')
      zero() { return 0; }
      @SubscribeMessage('false')
      falsey() { return false; }
    }
    adapter.registerGateway(EdgeGateway, new EdgeGateway());
    const handlers = adapter.createBunWebSocketHandlers();
    const ws = fakeSocket();
    handlers.open(ws);
    handlers.message(ws, JSON.stringify({ event: 'zero', data: null }));
    handlers.message(ws, JSON.stringify({ event: 'false', data: null }));
    await new Promise((r) => setTimeout(r, 5));
    expect(ws.sent).toEqual([
      { event: 'zero', data: 0 },
      { event: 'false', data: false },
    ]);
  });

  test('resolveParams falls back to positional body/socket when no decorators are used', async () => {
    const adapter = new BunWebSocketAdapter();
    const seen: any[] = [];
    class PositionalGateway {
      @SubscribeMessage('pos')
      pos(body: any, socket: any) { seen.push([body, typeof socket.send]); return 'ok'; }
      @SubscribeMessage('single')
      single(body: any) { seen.push([body]); return 'ok'; }
    }
    adapter.registerGateway(PositionalGateway, new PositionalGateway());
    const handlers = adapter.createBunWebSocketHandlers();
    const ws = fakeSocket();
    handlers.open(ws);
    handlers.message(ws, JSON.stringify({ event: 'pos', data: { v: 1 } }));
    handlers.message(ws, JSON.stringify({ event: 'single', data: { v: 2 } }));
    await new Promise((r) => setTimeout(r, 5));
    expect(seen[0][0]).toEqual({ v: 1 });
    expect(seen[0][1]).toBe('function');
    expect(seen[1][0]).toEqual({ v: 2 });
  });

  test('disconnect cleans room memberships, calls gateway hook and removes client; close() tears down server', async () => {
    const { adapter, gateway } = setup();
    const handlers = adapter.createBunWebSocketHandlers();
    const ws = fakeSocket();
    handlers.open(ws);
    const clientId = ws.data.clientId;
    adapter.joinRoom(clientId, 'room-a');
    adapter.joinRoom(clientId, 'room-b');

    // closing an unknown socket is a no-op
    handlers.close({ data: { clientId: 'missing' } });

    handlers.close(ws);
    expect(gateway.events.some((e) => e.startsWith('disconnect:'))).toBe(true);
    expect((adapter as any).clients.size).toBe(0);
    expect((adapter as any).rooms.size).toBe(0);

    // close() disconnects clients and stops server
    const ws2 = fakeSocket();
    handlers.open(ws2);
    adapter.joinRoom(ws2.data.clientId, 'r');
    let stopped = false;
    adapter.setServer({ stop: () => { stopped = true; } });
    adapter.close();
    expect(ws2.closed).toBe(true);
    expect(stopped).toBe(true);
    expect((adapter as any).clients.size).toBe(0);
    expect((adapter as any).rooms.size).toBe(0);
    adapter.close(); // idempotent when server is null
  });

  test('gateway decorators metadata (OnConnect/OnDisconnect are plain methods)', () => {
    expect(Reflect.getMetadata('websocket:gateway', ChatGateway)).toEqual({ path: '/ws', namespace: 'chat' });
    const messages = Reflect.getMetadata('websocket:subscribe', ChatGateway) as any[];
    expect(messages.map((m) => m.message)).toEqual(['join', 'echo', 'empty', 'roomOnly']);
  });
});