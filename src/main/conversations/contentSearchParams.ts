import { z } from 'zod';
import { MAX_CONTENT_QUERY_LENGTH, MAX_CONTENT_TARGETS } from '@shared/conversationSearch';

// Frontera del IPC de la búsqueda por contenido: el renderer solo manda cuentas, ids y la huella de cada conversación. Un id
// acaba en un nombre de fichero, así que es un segmento de ruta seguro; la ruta la resuelve main.
const SAFE_ID = /^[A-Za-z0-9_-]+$/;
const MAX_PATH_CHARS = 4096;
const MAX_STAMP_CHARS = 64;
const MAX_SEARCH_ID_CHARS = 64;

export const CONTENT_SEARCH_PARAMS_SCHEMA = z.object({
  searchId: z.string().min(1).max(MAX_SEARCH_ID_CHARS),
  query: z.string().max(MAX_CONTENT_QUERY_LENGTH),
  targets: z
    .array(
      z.object({
        provider: z.enum(['claude', 'codex', 'agy']),
        accountDir: z.string().min(1).max(MAX_PATH_CHARS),
        cwd: z.string().max(MAX_PATH_CHARS),
        sessionId: z.string().regex(SAFE_ID, 'sessionId no valido'),
        stamp: z.string().min(1).max(MAX_STAMP_CHARS),
      }).strict(),
    )
    .max(MAX_CONTENT_TARGETS),
}).strict();
