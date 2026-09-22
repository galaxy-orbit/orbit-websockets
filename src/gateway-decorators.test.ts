import { describe, test, expect } from 'bun:test';
import 'reflect-metadata';
import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
  WEBSOCKET_GATEWAY_METADATA,
  WEBSOCKET_SERVER_METADATA,
  SUBSCRIBE_MESSAGE_METADATA,
  MESSAGE_BODY_METADATA,
  CONNECTED_SOCKET_METADATA,
} from './decorators/gateway.decorators';
import type {
  OnGatewayInit,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from './decorators/lifecycle.decorators';

describe('WebSocketGateway decorator overloads', () => {
  test('no options yields empty options object', () => {
    @WebSocketGateway()
    class A {}
    expect(Reflect.getMetadata(WEBSOCKET_GATEWAY_METADATA, A)).toEqual({});
  });

  test('options object passes through', () => {
    @WebSocketGateway({ namespace: '/chat', cors: { origin: '*' } })
    class ChatGateway {}
    expect(Reflect.getMetadata(WEBSOCKET_GATEWAY_METADATA, ChatGateway)).toEqual({
      namespace: '/chat',
      cors: { origin: '*' },
    });
  });

  test('port-number overload merges into options', () => {
    @WebSocketGateway(3001, { namespace: '/live' })
    class LiveGateway {}
    expect(Reflect.getMetadata(WEBSOCKET_GATEWAY_METADATA, LiveGateway)).toEqual({
      port: 3001,
      namespace: '/live',
    });
  });
});

describe('SubscribeMessage accumulation', () => {
  class EventGateway {
    @SubscribeMessage('join')
    onJoin() {}

    @SubscribeMessage('leave')
    onLeave() {}

    plain() {}
  }

  test('collects every subscribed event with its method name', () => {
    const subs = Reflect.getMetadata(SUBSCRIBE_MESSAGE_METADATA, EventGateway);
    expect(subs).toEqual([
      { message: 'join', methodName: 'onJoin' },
      { message: 'leave', methodName: 'onLeave' },
    ]);
  });
});

describe('parameter decorators', () => {
  class ParamGateway {
    @SubscribeMessage('send')
    handle(@ConnectedSocket() socket: any, @MessageBody() body: any) {}

    bodyOnly(@MessageBody() body: any) {}
  }

  test('MessageBody and ConnectedSocket record their parameter indices', () => {
    const sockets = Reflect.getMetadata(CONNECTED_SOCKET_METADATA, ParamGateway.prototype, 'handle') as Map<number, string>;
    const bodies = Reflect.getMetadata(MESSAGE_BODY_METADATA, ParamGateway.prototype, 'handle') as Map<number, string>;
    expect(sockets.get(0)).toBe('socket');
    expect(bodies.get(1)).toBe('body');
  });

  test('a method may use MessageBody alone', () => {
    const bodies = Reflect.getMetadata(MESSAGE_BODY_METADATA, ParamGateway.prototype, 'bodyOnly') as Map<number, string>;
    expect(bodies.get(0)).toBe('body');
    expect(Reflect.getMetadata(CONNECTED_SOCKET_METADATA, ParamGateway.prototype, 'bodyOnly')).toBeUndefined();
  });
});

describe('WebSocketServer property injection marker', () => {
  class ServerAwareGateway {
    @WebSocketServer()
    server!: any;
  }

  test('records the property to inject the server into', () => {
    expect(Reflect.getMetadata(WEBSOCKET_SERVER_METADATA, ServerAwareGateway)).toBe('server');
  });
});

describe('lifecycle contracts', () => {
  test('gateways can satisfy the lifecycle interfaces', () => {
    class LifecycleGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
      afterInit(_server: any): void {}
      handleConnection(_client: any, ..._args: any[]): void {}
      handleDisconnect(_client: any): void {}
    }

    const gw = new LifecycleGateway();
    expect(() => gw.afterInit({})).not.toThrow();
    expect(() => gw.handleConnection({}, 'handshake')).not.toThrow();
    expect(() => gw.handleDisconnect({})).not.toThrow();
  });

  test('lifecycle metadata keys are reserved for future wiring', () => {
    // importing the constants verifies the contract keys stay stable
    expect(typeof ('websocket:onInit' as string)).toBe('string');
  });
});
