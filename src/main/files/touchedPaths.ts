import { basename, resolve } from 'node:path';
import type { MageEvent } from '@shared/events';
import { fileTouchesOf, type FileTouch } from '@shared/fileTouches';
import type { TranscriptBatch } from '@shared/transcripts';
import { toolUseInputsOf } from '@shared/transcriptToolUses';
import { NEVER_SERVED_FILE_NAMES } from './projectFileService';

// Ficheros que las conversaciones de ESTA ejecución han visto, creado o editado con una herramienta: Ficheros los abre sin
// preguntar aunque estén fuera de su carpeta. Lo decide main con lo que sale del CLI (eventos en vivo y transcripciones
// que ya lee), nunca un dato que mande el renderer: si la ruta viajara por IPC, el límite lo pondría quien debe respetarlo.
// Es global por ejecución, como los ficheros aprobados a mano. Sin tope: una entrada por fichero distinto tocado (miles
// como mucho); si algún día no basta, se acota por conversación.

export interface TouchedPathDeps {
  // Clave canónica de una ruta (8.3 resuelto y, en win32, sin mayúsculas): la misma al registrar y al consultar.
  readonly canonicalKey: (path: string) => string;
}

export class TouchedPathRegistry {
  private readonly keys = new Set<string>();

  constructor(private readonly deps: TouchedPathDeps) {}

  // Las rutas relativas se resuelven contra la carpeta de la conversación que las tocó.
  recordTouches(cwd: string, touches: readonly FileTouch[]): void {
    for (const touch of touches) {
      const path = resolve(cwd, touch.path);
      if (NEVER_SERVED_FILE_NAMES.has(basename(path).toLowerCase())) continue;
      this.keys.add(this.deps.canonicalKey(path));
    }
  }

  recordEvent(cwd: string, event: MageEvent): void {
    if (event.kind !== 'tool_use') return;
    this.recordTouches(cwd, fileTouchesOf(event.tool.toolName, event.tool.input));
  }

  recordBatch(cwd: string, batch: TranscriptBatch): void {
    for (const entry of batch.entries) {
      for (const use of toolUseInputsOf(entry)) this.recordTouches(cwd, fileTouchesOf(use.toolName, use.input));
    }
  }

  has(realPath: string): boolean {
    return this.keys.has(this.deps.canonicalKey(realPath));
  }
}
