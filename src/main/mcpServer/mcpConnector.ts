import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { McpConnector } from '../host/hostConnection';
import { ExternalSessionsPort } from './hostSessionsPort';
import type { IdempotencyStore } from './idempotencyStore';
import { startMageMcpServer, type SessionBinding } from './server';
import type { BrowserToolsPort } from './browserTools';
import type { MageSessionsPort } from './sessionsPort';
import { TunnelTransport } from './tunnelTransport';

// El servidor MCP de Mage de UNA conexión `mcp` del host: con la sesión que la lanzó (credencial MCP_CALLER)
// trabaja sobre sus delegadas; sin ella, sus herramientas se rechazan. La sesión se ata en la primera llamada en que ya
// tiene conversación, no al abrir: agy abre sus MCP antes de que Mage la conozca.
export interface McpConnectorDeps {
  readonly resolveCaller: (credential: string | null) => string | null;
  readonly createPort: (callerSessionId: string) => { readonly port: MageSessionsPort; readonly conversationId: string } | null;
  // El navegador de la sesión que llama; sin él, las `mage_browser_*` no se registran.
  readonly browserFor?: (callerSessionId: string) => BrowserToolsPort;
  readonly creatorChainOf: (conversationId: string) => readonly string[];
  readonly accountIds: () => readonly string[];
  readonly maxDepth: () => number;
  // UNO de main: la idempotencia vale entre conexiones.
  readonly store: IdempotencyStore;
  readonly now: () => string;
  readonly log: (level: 'info' | 'warn', message: string, data?: unknown) => void;
}


export function createMcpConnector(deps: McpConnectorDeps): McpConnector {
  return {
    open({ callerCredential, send }) {
      const transport = new TunnelTransport(send);
      const callerSessionId = deps.resolveCaller(callerCredential);
      if (callerSessionId === null) deps.log('info', 'Cliente MCP sin sesión de Mage: sus herramientas se rechazan');
      const binding = callerSessionId === null ? undefined : () => sessionBinding(deps, callerSessionId);
      const browser = callerSessionId === null ? undefined : deps.browserFor?.(callerSessionId);
      let server: McpServer | null = null;
      let closed = false;
      const unbound = { port: new ExternalSessionsPort(), scope: { accountIds: deps.accountIds() } };
      startMageMcpServer({ ...unbound, binding, store: deps.store, now: deps.now, maxDepth: deps.maxDepth(), transport, browser })
        .then((started) => {
          server = started;
          if (closed) void started.close();
        })
        .catch((err: unknown) => deps.log('warn', 'No se pudo arrancar el servidor MCP de la conexión', { error: err instanceof Error ? err.message : String(err) }));
      return {
        receive: (message) => transport.receive(message),
        close: () => {
          closed = true;
          void server?.close();
          void transport.close();
        },
      };
    },
  };
}

// null mientras la sesión no tenga conversación: sus herramientas se rechazan hasta entonces.
function sessionBinding(deps: McpConnectorDeps, callerSessionId: string): SessionBinding | null {
  const created = deps.createPort(callerSessionId);
  if (created === null) return null;
  const caller = { conversationId: created.conversationId, creatorChain: deps.creatorChainOf(created.conversationId) };
  return { port: created.port, scope: { accountIds: deps.accountIds(), caller } };
}
