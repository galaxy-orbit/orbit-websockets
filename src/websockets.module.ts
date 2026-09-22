import type { DynamicModule, Container } from '@galaxy-stack/orbit-core';
import { BunWebSocketAdapter } from './adapters/ws-adapter';
import { WEBSOCKET_GATEWAY_METADATA } from './decorators/gateway.decorators';

export const WS_ADAPTER = Symbol('WS_ADAPTER');
export const WS_GATEWAYS = Symbol('WS_GATEWAYS');

export interface WebSocketsModuleOptions {
  gateways?: any[];
}

export class WebSocketsModule {
  private static adapter: BunWebSocketAdapter | null = null;
  private static gatewayClasses: any[] = [];

  static forRoot(options: WebSocketsModuleOptions = {}): DynamicModule {
    const gateways = options.gateways || [];
    this.gatewayClasses = gateways;

    return {
      module: WebSocketsModule,
      global: true,
      providers: [
        {
          provide: WS_ADAPTER,
          useFactory: () => {
            this.adapter = new BunWebSocketAdapter();
            return this.adapter;
          },
        },
        {
          provide: 'WebSocketAdapter',
          useExisting: WS_ADAPTER,
        },
        {
          provide: WS_GATEWAYS,
          useValue: gateways,
        },
        ...gateways.map(Gateway => ({
          provide: Gateway,
          useClass: Gateway,
        })),
      ],
      exports: [WS_ADAPTER, 'WebSocketAdapter', WS_GATEWAYS, ...gateways],
    };
  }

  static registerGatewaysFromContainer(container: Container): void {
    if (!this.adapter) return;
    
    for (const GatewayClass of this.gatewayClasses) {
      const instance = container.get(GatewayClass);
      if (instance) {
        this.adapter.registerGateway(GatewayClass, instance);
      }
    }
  }

  static getAdapter(): BunWebSocketAdapter | null {
    return this.adapter;
  }

  static getBunWebSocketHandlers() {
    return this.adapter?.createBunWebSocketHandlers() || null;
  }

  static forFeature(gateways: any[]): DynamicModule {
    return {
      module: WebSocketsModule,
      providers: gateways.map(Gateway => ({
        provide: Gateway,
        useClass: Gateway,
      })),
      exports: gateways,
    };
  }
}
