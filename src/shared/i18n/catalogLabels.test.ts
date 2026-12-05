import { describe, expect, it } from 'vitest';
import esCatalog from './catalogs/es.json';
import enCatalog from './catalogs/en.json';

const es = esCatalog as Readonly<Record<string, string>>;
const en = enCatalog as Readonly<Record<string, string>>;
const FOLDER_PICKER_KEYS = ['chat.project.pick', 'chat.project.pickAria'] as const;

// El botón abre el diálogo de carpetas del sistema: una carpeta no mete la conversación en ningún proyecto, así que su
// rótulo no puede hablar de proyectos (los proyectos se eligen en su propia columna).
describe('rótulo del botón del diálogo de carpetas', () => {
  it('catalogo_botonDelDialogoDeCarpetas_nombraLaCarpetaYNoElProyecto', () => {
    for (const key of FOLDER_PICKER_KEYS) {
      expect(es[key], key).toMatch(/carpeta/i);
      expect(es[key], key).not.toMatch(/proyecto/i);
      expect(en[key], key).toMatch(/folder/i);
      expect(en[key], key).not.toMatch(/project/i);
    }
  });
});

// Los MCP llegan a agy por sesión (al abrir cada conversación de Gemini), no copiándolos al sincronizar: ningún texto
// que explique cómo le llegan puede hablar de sincronizar.
const AGY_MCP_KEYS = ['mcp.extensions.loadedIn', 'mcp.scope.note', 'mcp.inspector.agyNoStatus'] as const;

describe('textos de cómo llegan los MCP a agy', () => {
  it('catalogo_mcpDeAgy_nombraLaConversacionYNoLaSincronizacion', () => {
    for (const key of AGY_MCP_KEYS) {
      expect(es[key], key).not.toMatch(/sincroniz/i);
      expect(en[key], key).not.toMatch(/\bsync/i);
    }
    for (const key of ['mcp.extensions.loadedIn', 'mcp.scope.note'] as const) {
      expect(es[key], key).toMatch(/conversaci[oó]n/i);
      expect(en[key], key).toMatch(/conversation/i);
    }
  });
});
