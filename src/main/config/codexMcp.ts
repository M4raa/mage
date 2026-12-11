import { z } from 'zod';
import type { CodexAppView } from '@shared/mcp';

// Lo que Mage lee de codex sobre MCP y conectores, sin arrancar ningun servidor ni gastar un turno.
// Esquemas PROPIOS y tolerantes, medidos contra codex-cli 0.144.4 (`spike/mcp-providers-spike.mjs`):
//  - `CodexMcpServer`: un servidor de su `config.toml` con la forma con la que lo recibe el inventario. OJO:
//    lleva los VALORES de `env`, asi que no sale de main.
//  - `app/list` de `codex app-server`: las Apps de ChatGPT (conectores). SIN VERIFICAR: sin sesion de
//    ChatGPT devuelve `{data:[]}`; los campos salen del esquema que genera
//    `codex app-server generate-json-schema` (AppInfo, marcado EXPERIMENTAL).
// Lo enchufa el adapter de codex (se lanza con el `CODEX_HOME` de cada cuenta).

export const CODEX_APP_LIST_METHOD = 'app/list';

export interface CodexMcpServer {
  readonly name: string;
  readonly enabled: boolean;
  readonly authStatus: string | null;
  // Declaracion con la forma de `.mcp.json` (la que entiende el inventario). null = transporte que Mage
  // no conoce: se enseña el nombre sin config.
  readonly config: Readonly<Record<string, unknown>> | null;
}

const APP_INFO = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string().nullable().catch(null),
    isEnabled: z.boolean().catch(true),
    isAccessible: z.boolean().catch(false),
    installUrl: z.string().nullable().catch(null),
  })
  .passthrough();

const APP_LIST_RESULT = z.object({ data: z.array(z.unknown()), nextCursor: z.string().nullable().catch(null) }).passthrough();

// `result` de una respuesta `app/list`. Devuelve las apps y el cursor para pedir la pagina siguiente.
export function parseCodexAppList(result: unknown): { readonly apps: readonly CodexAppView[]; readonly nextCursor: string | null } {
  const parsed = APP_LIST_RESULT.safeParse(result);
  if (!parsed.success) throw new Error(`Respuesta de app/list inesperada: ${parsed.error.issues.map((issue) => issue.path.join('.') || issue.message).join(', ')}`);
  const apps = parsed.data.data.flatMap((item) => {
    const app = APP_INFO.safeParse(item);
    if (!app.success) return [];
    const { id, name, description, isEnabled, isAccessible, installUrl } = app.data;
    return [{ id, name, description: description ?? '', enabled: isEnabled, accessible: isAccessible, installUrl }];
  });
  return { apps, nextCursor: parsed.data.nextCursor };
}
