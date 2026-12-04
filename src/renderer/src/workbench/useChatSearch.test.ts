import { describe, expect, it } from 'vitest';
import { requestChatFind, takePendingChatFind } from './useChatSearch';

describe('takePendingChatFind', () => {
  it('takePendingChatFind_pedidaConTermino_loDevuelveUnaSolaVez', () => {
    // Arrange
    requestChatFind('vg-tab-a', 'pimpinela');

    // Act
    const primera = takePendingChatFind('vg-tab-a');
    const segunda = takePendingChatFind('vg-tab-a');

    // Assert
    expect(primera).toBe('pimpinela');
    expect(segunda).toBeUndefined();
  });

  it('takePendingChatFind_otraPestana_noLaToma', () => {
    requestChatFind('vg-tab-b', 'factura');

    expect(takePendingChatFind('vg-tab-c')).toBeUndefined();
    expect(takePendingChatFind('vg-tab-b')).toBe('factura');
  });

  it('takePendingChatFind_ctrlFSinTermino_noDejaNadaPendiente', () => {
    requestChatFind('vg-tab-d');

    expect(takePendingChatFind('vg-tab-d')).toBeUndefined();
  });

  it('takePendingChatFind_dosPeticiones_quedaLaUltima', () => {
    requestChatFind('vg-tab-e', 'uno');
    requestChatFind('vg-tab-e', 'dos');

    expect(takePendingChatFind('vg-tab-e')).toBe('dos');
  });
});
