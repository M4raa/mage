// Entrada del bundle de `library-spike.mjs` : el código de producción, sin copiar nada.
export { LibraryService } from '../src/main/capabilities/library/libraryService';
export { libraryStatePath, saveLibraryState } from '../src/main/capabilities/library/libraryState';
export { bundledContents, loadBundledCatalog } from '../src/main/capabilities/catalog/libraryCatalog';
export { nodeCapabilityFs } from '../src/main/capabilities/capabilityFs';
export { parseCapabilityPackage } from '../src/main/capabilities/capabilityPackage';
export { execFileRunner } from '../src/main/capabilities/commandRunner';
export { NativeCommandError, runNativeCommand } from '../src/main/capabilities/nativeRunner';
export { nativeListCommand } from '../src/main/capabilities/nativeCommands';
export { parseCodexMcpList } from '../src/main/config/codexMcp';
export { scrubAgentEnv } from '../src/main/os/agentEnv';
import { codexResolverDeps, findCodexBinary as findCodexBinaryWith } from '../src/main/os/codexBinaryResolver';
import { claudeResolverDeps, resolveClaudeBinary as resolveClaudeBinaryWith } from '../src/main/os/claudeBinaryResolver';

// Un spike corre sin empaquetar: valen MAGE_CLAUDE_BIN y MAGE_CODEX_BIN.
export const findCodexBinary = (): string | null => findCodexBinaryWith(codexResolverDeps(false));
export const resolveClaudeBinary = (): string => resolveClaudeBinaryWith(claudeResolverDeps(false));
