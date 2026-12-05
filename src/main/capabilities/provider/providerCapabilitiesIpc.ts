import { z } from 'zod';
import { IpcChannel } from '@shared/ipc';
import { PLUGIN_PROVIDERS, type ProviderAccountParams } from '@shared/providerCapabilities';
import { describeIssues, previewValue } from '../capabilityPackage';
import type { ProviderCapabilitiesService } from './providerCapabilitiesService';

// Frontera IPC de los plugins y hooks de Codex y agy. Valida la forma; que la cuenta sea una que Mage conoce lo comprueba el
// servicio (`accountHome`): el renderer no puede pedir que se lance ni se lea nada en una ruta cualquiera.

export interface ProviderCapabilitiesIpcDeps {
  readonly handle: (channel: string, listener: (event: unknown, arg: unknown) => unknown) => void;
  readonly service: Pick<ProviderCapabilitiesService, 'plugins' | 'cachedPlugins' | 'hooks' | 'skills'>;
}

const ACCOUNT_PARAMS = z.object({ provider: z.enum(PLUGIN_PROVIDERS), accountDir: z.string().min(1) });

export function parseProviderAccountParams(raw: unknown): ProviderAccountParams {
  const result = ACCOUNT_PARAMS.safeParse(raw);
  if (!result.success) throw new Error(`Cuenta de proveedor inválida (${describeIssues(result.error)}): ${previewValue(raw)}`);
  return result.data;
}

export function registerProviderCapabilitiesIpc(deps: ProviderCapabilitiesIpcDeps): void {
  // `async`: un argumento inválido llega al renderer como un rechazo, igual que un fallo del CLI.
  deps.handle(IpcChannel.CapabilitiesProviderPlugins, async (_event, arg) => deps.service.plugins(parseProviderAccountParams(arg)));
  deps.handle(IpcChannel.CapabilitiesProviderPluginsCached, async (_event, arg) => deps.service.cachedPlugins(parseProviderAccountParams(arg)));
  deps.handle(IpcChannel.CapabilitiesProviderHooks, async (_event, arg) => deps.service.hooks(parseProviderAccountParams(arg)));
  deps.handle(IpcChannel.CapabilitiesProviderSkills, async (_event, arg) => deps.service.skills(parseProviderAccountParams(arg)));
}
