import { z } from 'zod';

// Frontera del IPC de migración: el renderer solo manda ids y rutas de cuenta; main comprueba además que cada cuenta
// sea de verdad del proveedor que dice y que el id de conversación sea un segmento de ruta seguro.
const PROVIDER = z.enum(['claude', 'codex', 'agy']);
const SAFE_ID = /^[A-Za-z0-9_-]+$/;
// Un título de pestaña; mas largo no es un título.
const MAX_TITLE_CHARS = 500;
// El nombre visible de una cuenta.
const MAX_ACCOUNT_LABEL_CHARS = 200;

export const MIGRATE_CONVERSATION_SCHEMA = z.object({
  sourceAccountDir: z.string().min(1),
  sourceProvider: PROVIDER,
  sessionId: z.string().regex(SAFE_ID, 'sessionId no valido'),
  cwd: z.string(),
  destAccountDir: z.string().min(1),
  destProvider: PROVIDER,
  title: z.string().max(MAX_TITLE_CHARS).optional(),
  mode: z.enum(['full', 'light']).optional(),
  sourceAccountLabel: z.string().max(MAX_ACCOUNT_LABEL_CHARS).optional(),
}).strict();
