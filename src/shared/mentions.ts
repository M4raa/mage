import type { DocumentRef, ImageAttachment } from './ipc';

// Menciones @ de ficheros de la carpeta de la conversacion (Q05). Contrato main<->renderer: el renderer
// manda rutas y main las resuelve en el MOMENTO DE ENVIAR (clase, tamano y contenido se miden en main
// leyendo el disco; nunca se fia de lo que diga el renderer).

// `office` son los tres formatos de Office modernos (de los que main extrae el texto); `doc`, `xls`, `ppt` y OpenDocument son `binary`.
export type MentionKind = 'image' | 'pdf' | 'office' | 'text' | 'binary';

export const OFFICE_KINDS = ['docx', 'pptx', 'xlsx'] as const;
export type OfficeKind = (typeof OFFICE_KINDS)[number];

// Cuantos bytes del principio se miran para decidir si un fichero sin extension conocida es texto (main y renderer).
export const SNIFF_BYTES = 8000;

// Extension en minusculas, sin el punto ('' si no tiene).
export function fileExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot < 0 ? '' : fileName.slice(dot + 1).toLowerCase();
}

// El formato de Office que dice la extension del nombre, o null.
export function officeKindOf(fileName: string): OfficeKind | null {
  const extension = fileExtension(fileName);
  return OFFICE_KINDS.find((kind) => kind === extension) ?? null;
}

// Lo que manda el renderer: la clase y el tamano se miden en main.
export interface MentionRef {
  readonly absPath: string;
  readonly relPath: string;
}

export interface MentionCandidate {
  readonly relPath: string;
  readonly absPath: string;
  readonly kind: MentionKind;
  readonly bytes: number;
}

export interface MentionSearchParams {
  readonly cwd: string;
  readonly accountDir: string;
  readonly query: string;
  readonly limit: number;
}

export interface MentionSearchResult {
  readonly candidates: readonly MentionCandidate[];
  readonly truncated: boolean;
  readonly reason: 'ok' | 'untrusted';
}

export type MentionOutcome = 'inline' | 'attached' | 'pathOnly' | 'missing' | 'outsideFolder';

export interface MentionResolveParams {
  readonly cwd: string;
  readonly accountDir: string;
  readonly provider: string;
  readonly refs: readonly MentionRef[];
}

export interface MentionResolution {
  // Lo que se AÑADE al final del mensaje del usuario.
  readonly text: string;
  // Solo las imagenes: un PDF (en Claude) y un Office (en todos) NO viajan en base64 por IPC, sino por su ruta real en `documents`.
  readonly attachments: readonly ImageAttachment[];
  readonly documents: readonly DocumentRef[];
  readonly outcomes: readonly { readonly relPath: string; readonly outcome: MentionOutcome; readonly kind: MentionKind | null }[];
}

export interface MentionPreviewParams {
  readonly cwd: string;
  readonly accountDir: string;
  readonly absPath: string;
}

export type MentionPreview =
  | { readonly kind: 'image'; readonly dataUrl: string }
  | { readonly kind: 'text'; readonly head: string }
  | { readonly kind: 'none' };
