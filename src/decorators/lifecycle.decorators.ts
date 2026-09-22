import 'reflect-metadata';

export const ON_GATEWAY_INIT = 'websocket:onInit';
export const ON_GATEWAY_CONNECTION = 'websocket:onConnection';
export const ON_GATEWAY_DISCONNECT = 'websocket:onDisconnect';

export interface OnGatewayInit {
  afterInit(server: any): void;
}

export interface OnGatewayConnection {
  handleConnection(client: any, ...args: any[]): void;
}

export interface OnGatewayDisconnect {
  handleDisconnect(client: any): void;
}
