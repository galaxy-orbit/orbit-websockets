import { describe, test, expect } from 'bun:test';
import 'reflect-metadata';
import { BunWebSocketAdapter } from './adapters/ws-adapter';
import { WebSocketGateway, WebSocketServer, SubscribeMessage, MessageBody, ConnectedSocket } from './decorators/gateway.decorators';

// mock socket: records sent messages, supports close
function mockSocket() {
  const sent: string[] = [];
  return {
    sent,
    closed: false,
    send(msg: string) { sent.push(msg); },
    close() { this.closed = true; },
  };
}

@WebSocketGateway({ path: '/ws/chat' })
class ChatGateway {
  @WebSocketServer()
  server: any;

  connections: string[] = [];
  disconnections: string[] = [];

  @SubscribeMessage('chat.message')
  onChat(@MessageBody() body: any) {
    return { echo: body };
  }

  @SubscribeMessage('whoami')
  whoami(@ConnectedSocket() client: any) {
    return { yourId: client.id };
  }

  @SubscribeMessage('async.event')
  async onAsync(@MessageBody() body: any) {
    await Bun.sleep(1);
    return { async: true, body };
  }

  handleConnection(client: any) { this.connections.push(client.id); }
  handleDisconnect(client: any) { this.disconnections.push(client.id); }
}

function makeAdapter(): { adapter: any; gateway: ChatGateway } {
  const adapter = new BunWebSocketAdapter();
  const gateway = new ChatGateway();
  adapter.registerGateway(ChatGateway, gateway);
  return { adapter, gateway };
}

function openClient(adapter: any) {
  const ws: any = mockSocket();
  adapter.handleConnection(ws);
  return { ws, client: (adapter as any).clients.get(ws.data.clientId) as any };
}

function sendMessage(adapter: any, ws: any, event: string, data: any) {
  return adapter.handleMessage(ws, JSON.stringify({ event, data }));
}

describe('BunWebSocketAdapter', () => {
  test('registers gateway and wires SubscribeMessage handlers', () => {
    const { adapter } = makeAdapter();
    expect((adapter as any).messageHandlers.get('chat.message')).toHaveLength(1);
    expect((adapter as any).messageHandlers.get('whoami')).toHaveLength(1);
  });

  test('handleConnection registers client and notifies gateway', () => {
    const { adapter, gateway } = makeAdapter();
    const { client } = openClient(adapter);
    expect(client).toBeDefined();
    expect(client!.id).toBe('client_0');
    expect(gateway.connections).toEqual(['client_0']);
  });

  test('WebSocketServer decorator injects server instance', () => {
    const { gateway } = makeAdapter();
    expect(gateway.server).toBeDefined();
    expect(typeof gateway.server.emit).toBe('function');
    expect(typeof gateway.server.to).toBe('function');
  });

  test('handleMessage echoes the event with the returned value', async () => {
    const { adapter } = makeAdapter();
    const { ws, client } = openClient(adapter);
    await sendMessage(adapter, ws, 'chat.message', { text: 'hi' });
    expect(client!.socket.sent).toEqual([JSON.stringify({ event: 'chat.message', data: { echo: { text: 'hi' } } })]);
  });

  test('async handlers send when resolved', async () => {
    const { adapter } = makeAdapter();
    const { ws, client } = openClient(adapter);
    await sendMessage(adapter, ws, 'async.event', { n: 1 });
    expect(client!.socket.sent).toEqual([JSON.stringify({ event: 'async.event', data: { async: true, body: { n: 1 } } })]);
  });

  test('ConnectedSocket receives the client instance', async () => {
    const { adapter } = makeAdapter();
    const { ws, client } = openClient(adapter);
    await sendMessage(adapter, ws, 'whoami', {});
    const sent = JSON.parse(client!.socket.sent[0]);
    expect(sent.data.yourId).toBe(client!.id);
  });

  test('messages with no registered event are ignored', async () => {
    const { adapter } = makeAdapter();
    const { ws, client } = openClient(adapter);
    await sendMessage(adapter, ws, 'unknown.event', {});
    expect(client!.socket.sent).toEqual([]);
  });

  test('malformed JSON is ignored without throwing', async () => {
    const { adapter } = makeAdapter();
    const { ws, client } = openClient(adapter);
    await (adapter as any).handleMessage(ws, 'not-json');
    expect(client!.socket.sent).toHaveLength(0);
  });

  test('messages without event field are ignored', async () => {
    const { adapter } = makeAdapter();
    const { ws, client } = openClient(adapter);
    await (adapter as any).handleMessage(ws, JSON.stringify({ data: 'no event key' }));
    expect(client!.socket.sent).toHaveLength(0);
  });

  test('handleDisconnect cleans up client and notifies gateway', () => {
    const { adapter, gateway } = makeAdapter();
    const { ws, client } = openClient(adapter);
    (adapter as any).handleDisconnect(ws);
    expect((adapter as any).clients.get(client!.id)).toBeUndefined();
    expect(gateway.disconnections).toEqual(['client_0']);
  });

  test('server instance emits to all clients', () => {
    const { adapter, gateway } = makeAdapter();
    const { client: c1 } = openClient(adapter);
    const { ws: ws2 } = openClient(adapter);
    gateway.server.emit('broadcast.event', { v: 1 });
    expect(c1!.socket.sent).toEqual([JSON.stringify({ event: 'broadcast.event', data: { v: 1 } })]);
    expect(ws2.sent).toEqual([JSON.stringify({ event: 'broadcast.event', data: { v: 1 } })]);
  });

  test('rooms: server.to(room).emit only reaches members', () => {
    const { adapter, gateway } = makeAdapter();
    const { client: c1 } = openClient(adapter);
    const { ws: ws2 } = openClient(adapter);
    adapter.joinRoom(c1!.id, 'admins');

    gateway.server.to('admins').emit('secret', { level: 'admin' });
    gateway.server.to('missing-room').emit('secret', {});

    expect(c1!.socket.sent).toHaveLength(1);
    expect(ws2.sent).toHaveLength(0);
  });

  test('handleUpgrade matches registered gateway paths', () => {
    const adapter = new BunWebSocketAdapter();
    class GW {}
    Reflect.defineMetadata('websocket:gateway', { path: '/ws/chat' }, GW);
    adapter.registerGateway(GW, new GW());

    const upgradeCalls: any[] = [];
    const fakeServer = { upgrade: (req: any) => { upgradeCalls.push(req); return true; } };

    expect(adapter.handleUpgrade(new Request('https://x.com/ws/chat'), fakeServer)).toBe(true);
    expect(upgradeCalls).toHaveLength(1);
    expect(adapter.handleUpgrade(new Request('https://x.com/other'), fakeServer)).toBe(false);
  });
});
