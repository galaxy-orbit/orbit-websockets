import 'reflect-metadata';

export const WEBSOCKET_GATEWAY_METADATA = 'websocket:gateway';
export const WEBSOCKET_SERVER_METADATA = 'websocket:server';
export const SUBSCRIBE_MESSAGE_METADATA = 'websocket:subscribe';
export const MESSAGE_BODY_METADATA = 'websocket:messageBody';
export const CONNECTED_SOCKET_METADATA = 'websocket:connectedSocket';

export interface GatewayOptions {
  namespace?: string;
  path?: string;
  port?: number;
  cors?: boolean | { origin?: string | string[]; credentials?: boolean };
}

export interface SubscribeMessageMetadata {
  message: string;
  methodName: string;
}

export function WebSocketGateway(options?: GatewayOptions): ClassDecorator;
export function WebSocketGateway(port?: number, options?: Omit<GatewayOptions, 'port'>): ClassDecorator;
export function WebSocketGateway(
  portOrOptions?: number | GatewayOptions,
  options?: Omit<GatewayOptions, 'port'>
): ClassDecorator {
  return (target) => {
    let gatewayOptions: GatewayOptions = {};

    if (typeof portOrOptions === 'number') {
      gatewayOptions = { port: portOrOptions, ...options };
    } else if (portOrOptions) {
      gatewayOptions = portOrOptions;
    }

    Reflect.defineMetadata(WEBSOCKET_GATEWAY_METADATA, gatewayOptions, target);
  };
}

export function WebSocketServer(): PropertyDecorator {
  return (target, propertyKey) => {
    Reflect.defineMetadata(WEBSOCKET_SERVER_METADATA, propertyKey, target.constructor);
  };
}

export function SubscribeMessage(message: string): MethodDecorator {
  return (target, propertyKey, descriptor) => {
    const existing: SubscribeMessageMetadata[] = 
      Reflect.getMetadata(SUBSCRIBE_MESSAGE_METADATA, target.constructor) || [];
    
    existing.push({
      message,
      methodName: propertyKey as string,
    });
    
    Reflect.defineMetadata(SUBSCRIBE_MESSAGE_METADATA, existing, target.constructor);
    return descriptor;
  };
}

export function MessageBody(): ParameterDecorator {
  return (target, propertyKey, parameterIndex) => {
    const existing: Map<number, string> = 
      Reflect.getMetadata(MESSAGE_BODY_METADATA, target, propertyKey!) || new Map();
    existing.set(parameterIndex, 'body');
    Reflect.defineMetadata(MESSAGE_BODY_METADATA, existing, target, propertyKey!);
  };
}

export function ConnectedSocket(): ParameterDecorator {
  return (target, propertyKey, parameterIndex) => {
    const existing: Map<number, string> = 
      Reflect.getMetadata(CONNECTED_SOCKET_METADATA, target, propertyKey!) || new Map();
    existing.set(parameterIndex, 'socket');
    Reflect.defineMetadata(CONNECTED_SOCKET_METADATA, existing, target, propertyKey!);
  };
}
