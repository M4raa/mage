import { useEffect, useRef } from 'react';
import { AGY_PROVIDER_ID, CODEX_PROVIDER_ID, ownsConversation, writesClaudeTranscript } from '@shared/providers';
import { conversationIdOfTab } from './conversationId';
import { useWorkbenchStore } from './workbenchStore';
import { transcriptStoreForTab } from './transcriptStore';
import { useThinkingStore } from './thinkingStore';
import type { ChatStatus } from './types';
import { latestCliTitle } from './conversationTitle';

// Ciclo de vida de la lectura de la transcripción de UNA pestaña: abre, cancela y refresca la lectura que consumen
// el panel de Logs, el de Contexto y la HIDRATACIÓN del chat de una conversación reanudada
// (`BlockChat.useHydrateFromTranscript`).
//
// Lo llama `ChatPane` con SU `tabId`, no `App` con el activo ni `RightDock`: un panel montado = una lectura viva, y
// la lectura es de la conversación, no del dock. Ver docs/arquitectura/interfaz-chat.md#invariantes-y-trampas.
//
// Un solo llamador por pestaña: dos `open()` sobre el MISMO store compiten, porque el primero que entra cancela al
// anterior. Sobre stores distintos (otra pestaña, o el detalle de subagentes con `useSubagentTranscriptStore`) son
// independientes.
export function useTranscriptLifecycle(tabId: string): void {
  const configDir = useWorkbenchStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId);
    return tab === undefined ? undefined : (tab.resolvedConfigDir ?? tab.accountId);
  });
  const cwd = useWorkbenchStore((s) => s.tabs.find((t) => t.id === tabId)?.cwd);
  // Sesión a mostrar: la viva si existe, o el `resumeSessionId` de una conversación RESTAURADA (aún sin sesión viva).
  // Sin este respaldo, al reabrir Mage no se cargaba la transcripción y el chat quedaba vacío (la hidratación de
  // BlockChat depende de estas entradas).
  const sessionId = useWorkbenchStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId);
    if (tab === undefined) return undefined;
    const live = s.sessionIdByChat[tabId];
    // Codex y agy: solo se relee el historial de una conversación SIN sesión viva (reabierta): la viva ya pinta sus eventos.
    if (ownsConversation(tab.provider) && live !== undefined) return undefined;
    return conversationIdOfTab(tab, live);
  });
  const chatStatus = useWorkbenchStore((s) => s.statusByChat[tabId]);
  // ¿Hay transcripción que leer para esta pestaña? Solo la escriben los proveedores cuyo motor es el CLI de Claude
  // Code (`agy` lleva la suya en su propia carpeta y en su propio formato).
  const hasTranscript = useWorkbenchStore((s) => {
    const provider = s.tabs.find((t) => t.id === tabId)?.provider;
    return provider === undefined || writesClaudeTranscript(provider) || provider === CODEX_PROVIDER_ID || provider === AGY_PROVIDER_ID;
  });
  // Proveedores con conversación propia: su historial se lee con su lector, no del .jsonl de Claude.
  const ownProvider = useWorkbenchStore((s) => {
    const provider = s.tabs.find((t) => t.id === tabId)?.provider;
    return provider === CODEX_PROVIDER_ID || provider === AGY_PROVIDER_ID ? provider : undefined;
  });
  const useTranscriptStore = transcriptStoreForTab(tabId);
  const openTranscript = useTranscriptStore((s) => s.open);
  const cancelTranscript = useTranscriptStore((s) => s.cancel);
  const refreshTranscript = useTranscriptStore((s) => s.refresh);
  // La conversación pedida no existe en la cuenta: su id, para olvidarlo en la pestaña.
  const missingId = useTranscriptStore((s) => (s.missing ? s.lastParams?.sessionId : undefined));
  const forgetMissingConversation = useWorkbenchStore((s) => s.forgetMissingConversation);
  const loadThinking = useThinkingStore((s) => s.load);
  // Nombre que la conversacion tiene en el CLI: el que le dio el usuario y, sin el, el que genero el CLI. Selector a
  // una CADENA: zustand compara por valor, asi que la pestaña solo se re-renderiza cuando el nombre cambia de verdad.
  // Solo con la lectura completa: la cola de una conversación grande no trae un nombre puesto antes de ella.
  const cliTitle = useTranscriptStore((s) => (s.isFinal ? latestCliTitle(s.entries) : null));
  const renameTab = useWorkbenchStore((s) => s.renameTab);

  useEffect(() => {
    if (cliTitle === null) return;
    const tab = useWorkbenchStore.getState().tabs.find((t) => t.id === tabId);
    // Respaldo: el camino normal es renombrar en Mage, la salida de un `/rename` o el título generado, que llegan por
    // `handleEvent`. Un nombre puesto en Mage que aun no llego al CLI gana: la transcripcion trae el viejo.
    if (tab === undefined || tab.pendingCliTitle !== undefined || tab.title === cliTitle) return;
    renameTab(tabId, cliTitle);
  }, [tabId, cliTitle, renameTab]);

  useEffect(() => {
    if (configDir === undefined || cwd === undefined || sessionId === undefined) return;
    // Proveedor sin transcripción en el config dir (`agy`): pedirla daría un error de «fichero inexistente» en cada
    // pestaña suya, peor que no ofrecer el panel.
    if (!hasTranscript) return;
    void openTranscript({ accountDir: configDir, cwd, sessionId, ...(ownProvider === undefined ? {} : { provider: ownProvider }) });
    // Los pensamientos van APARTE de la transcripcion: son de Mage, no del CLI (que los persiste
    // vacios), y viven en otro fichero. Se piden a la vez porque se consumen a la vez, al hidratar.
    void loadThinking(sessionId);
    return () => cancelTranscript();
    // Reabre solo cuando cambia la sesión real a mostrar (nueva sesión en esta pestaña) o el store al que se abre.
    // `openTranscript` y `cancelTranscript` entran en las dependencias porque con un store por pestaña su identidad
    // no es constante.
  }, [configDir, cwd, sessionId, hasTranscript, ownProvider, openTranscript, cancelTranscript, loadThinking]);

  useEffect(() => {
    if (ownProvider !== undefined && missingId !== undefined) forgetMissingConversation(tabId, missingId);
  }, [tabId, ownProvider, missingId, forgetMissingConversation]);

  // Auto-refresco al TERMINAR cada interaccion: el CLI escribe la transcripcion mientras trabaja, asi
  // que releerla al pasar a `idle` es lo que hace que Logs/Contexto vean el turno recien acabado.
  const prevStatusRef = useRef<{ readonly sessionId: string; readonly status: ChatStatus | undefined } | null>(null);
  useEffect(() => {
    if (sessionId === undefined) return;
    const prev = prevStatusRef.current;
    prevStatusRef.current = { sessionId, status: chatStatus };
    if (prev === null || prev.sessionId !== sessionId) return; // montaje o cambio de sesion: no releer
    if (chatStatus === 'idle' && prev.status !== undefined && prev.status !== 'idle') {
      refreshTranscript();
    }
  }, [sessionId, chatStatus, refreshTranscript]);
}
