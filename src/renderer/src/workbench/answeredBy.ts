import type { ProviderSegment } from '@shared/conversationIndex';

// Qué proveedor respondió un mensaje de una conversación migrada: el del primer tramo que llega hasta su hora; lo
// posterior al último tramo, o un mensaje sin hora, es del proveedor actual de la pestaña. Los tramos los escribe main
// al migrar, en orden (ver docs/arquitectura/conversaciones.md#invariantes-y-trampas).
export function answeringProvider(segments: readonly ProviderSegment[] | undefined, atMs: number | undefined, current: string): string {
  if (segments === undefined || atMs === undefined) return current;
  return segments.find((segment) => atMs <= segment.untilMs)?.provider ?? current;
}

const isSegment = (value: unknown): value is ProviderSegment => {
  if (typeof value !== 'object' || value === null) return false;
  const { provider, untilMs } = value as Record<string, unknown>;
  return typeof provider === 'string' && provider.length > 0 && Number.isSafeInteger(untilMs) && (untilMs as number) >= 0;
};

// Saneado al entrar (índice o workspace persistido, que pudo escribir otra versión): sin tramos válidos, undefined.
export function sanitizeAnsweredBy(raw: unknown): readonly ProviderSegment[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const segments = raw.filter(isSegment).map(({ provider, untilMs }) => ({ provider, untilMs }));
  return segments.length === 0 ? undefined : segments;
}
