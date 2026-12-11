import { describe, expect, it } from 'vitest';
import { askCreatorInputSchema, closeInputSchema, createInputSchema, readInputSchema, setResumeOnResetInputSchema } from './schemas';

const REQUEST = 'r-1';
const BASE = { requestId: REQUEST, provider: 'claude', cwd: '/synthetic', prompt: 'p' };

function messagesOf(schema: { safeParse: (value: unknown) => { error?: { issues: { message: string }[] } } }, input: unknown): string[] {
  return schema.safeParse(input).error?.issues.map((issue) => issue.message) ?? [];
}

// Los clientes del MCP comparan estos textos: tienen que salir igual que con zod 3, también cuando falla un
// check (`.min`, `.max`, `.int`) y no solo el tipo.
describe('MCP input diagnostics', () => {
  it.each([
    ['requestIdEmpty', { ...BASE, requestId: '' }, 'requestId: valor recibido '],
    ['requestIdTooLong', { ...BASE, requestId: 'x'.repeat(129) }, `requestId: valor recibido ${'x'.repeat(129)}`],
    ['requestIdMissing', { provider: 'claude', cwd: '/c', prompt: 'p' }, 'requestId: valor recibido <undefined>'],
    ['cwdEmpty', { ...BASE, cwd: '' }, 'cwd: valor recibido '],
    ['titleBlank', { ...BASE, title: '   ' }, 'title: valor recibido '],
    ['titleTooLong', { ...BASE, title: 'x'.repeat(81) }, `title: valor recibido ${'x'.repeat(81)}`],
    ['accountIdObject', { ...BASE, accountId: { a: 1 } }, 'accountId: valor recibido <object>'],
    ['providerNull', { ...BASE, provider: null }, 'provider: valor recibido null'],
    ['promptNumber', { ...BASE, prompt: 5 }, 'Se requiere texto'],
  ])('createInput_%s_keepsOwnDiagnostic', (_name, input, expected) => {
    // Arrange: casos de arriba. Act
    const messages = messagesOf(createInputSchema, input);
    // Assert
    expect(messages).toEqual([expected]);
  });

  it.each([
    ['afterSeqNegative', { conversationId: 'c', afterSeq: -1 }, 'afterSeq: valor recibido -1'],
    ['afterSeqFraction', { conversationId: 'c', afterSeq: 1.5 }, 'afterSeq: valor recibido 1.5'],
    ['maxBytesZero', { conversationId: 'c', maxBytes: 0 }, 'maxBytes: valor recibido 0'],
    ['maxBytesTooBig', { conversationId: 'c', maxBytes: 99_999_999 }, 'maxBytes: valor recibido 99999999'],
  ])('readInput_%s_keepsOwnDiagnostic', (_name, input, expected) => {
    // Arrange: casos de arriba. Act
    const messages = messagesOf(readInputSchema, input);
    // Assert
    expect(messages).toEqual([expected]);
  });

  it('askCreatorInput_emptyText_saysTextRequired', () => {
    // Arrange
    const input = { requestId: REQUEST, text: '' };
    // Act
    const messages = messagesOf(askCreatorInputSchema, input);
    // Assert
    expect(messages).toEqual(['Se requiere texto']);
  });

  it.each(['claude', 'codex', 'agy'])('createInput_provider%s_acepta', (provider) => {
    // Arrange
    const input = { ...BASE, provider };
    // Act
    const parsed = createInputSchema.safeParse(input);
    // Assert
    expect(parsed).toMatchObject({ success: true, data: { provider } });
  });

  it('createInput_proveedorSinMcpDeMage_rechazaConElValor', () => {
    // Arrange
    const input = { ...BASE, provider: 'openai-compatible' };
    // Act
    const messages = messagesOf(createInputSchema, input);
    // Assert
    expect(messages).toEqual(['provider: valor recibido openai-compatible']);
  });

  it('createInput_detachedTrue_aceptaYConservaElResto', () => {
    // Arrange
    const input = { ...BASE, detached: true, resumeOnReset: true, model: 'm', title: 'T' };
    // Act
    const parsed = createInputSchema.safeParse(input);
    // Assert
    expect(parsed).toMatchObject({ success: true, data: { detached: true, resumeOnReset: true, model: 'm', title: 'T' } });
  });

  it('createInput_detachedNoBooleano_rechazaConLoRecibido', () => {
    expect(messagesOf(createInputSchema, { ...BASE, detached: 'sí' })).toEqual(['detached: valor recibido sí']);
  });

  it.each([['close'], ['keepAlive']])('createInput_detachedConOnDone_%s_rechazaConElValor', (onDone) => {
    // Arrange
    const input = { ...BASE, detached: true, onDone };
    // Act
    const messages = messagesOf(createInputSchema, input);
    // Assert
    expect(messages).toEqual([`onDone: valor recibido ${onDone} (no se admite con detached: true)`]);
  });

  it('createInputSchema_projectVacio_rechazaConElValor', () => {
    expect(messagesOf(createInputSchema, { ...BASE, project: '' })).toEqual(['project: valor recibido ']);
    expect(messagesOf(createInputSchema, { ...BASE, project: 7 })).toEqual(['project: valor recibido 7']);
  });
  it('createInputSchema_projectConTexto_loConserva', () => {
    expect(createInputSchema.safeParse({ ...BASE, project: 'Mage' })).toMatchObject({ success: true, data: { project: 'Mage' } });
  });
  it('createInput_detachedFalseConOnDone_acepta', () => {
    expect(createInputSchema.safeParse({ ...BASE, detached: false, onDone: 'keepAlive' }).success).toBe(true);
  });

  it('setResumeOnResetInput_enabledBooleano_acepta', () => {
    expect(setResumeOnResetInputSchema.safeParse({ enabled: true }).success).toBe(true);
    expect(setResumeOnResetInputSchema.safeParse({ enabled: false }).success).toBe(true);
  });

  it.each([
    ['sinEnabled', {}, 'enabled: valor recibido <undefined>'],
    ['enabledTexto', { enabled: 'sí' }, 'enabled: valor recibido sí'],
  ])('setResumeOnResetInput_%s_rechazaConLoRecibido', (_name, input, expected) => {
    expect(messagesOf(setResumeOnResetInputSchema, input)).toEqual([expected]);
  });

  it('setResumeOnResetInput_conIdDeSesion_rechaza', () => {
    // Actúa solo sobre quien llama: no hay forma de pasarle otra sesión.
    expect(setResumeOnResetInputSchema.safeParse({ enabled: true, conversationId: 'otra' }).success).toBe(false);
    expect(setResumeOnResetInputSchema.safeParse({ enabled: true, sessionId: 'otra' }).success).toBe(false);
  });

  it('closeInput_emptyConversationId_keepsOwnDiagnostic', () => {
    // Arrange
    const input = { requestId: REQUEST, conversationId: '' };
    // Act
    const messages = messagesOf(closeInputSchema, input);
    // Assert
    expect(messages).toEqual(['conversationId: valor recibido ']);
  });
});
