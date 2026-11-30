#!/usr/bin/env node
// Punto de entrada mínimo del relevo `mage mcp` (el que registran Claude y Codex): carga solo los módulos del relevo
// (`mcpRelay`, `hostStarter`, `hostLink`, `messages` y `hostLinkDeps`) y no el cliente de terminal entero de `mage.mjs`.
// Hay un relevo por cada CLI conectado, así que cada módulo de menos se ahorra una vez por CLI.
// Sin dependencias: solo `node:*` (lo ejecuta el Electron de la app en modo Node).
import { fileURLToPath } from 'node:url';
import { connectVerified } from './hostLink.mjs';
import { CLIENT_VERSION, linkDeps } from './hostLinkDeps.mjs';
import { runMcpRelay } from './mcpRelay.mjs';
import { createMessages, pickLanguage } from './messages.mjs';

const EXIT_ERROR = 1;
const EXIT_BAD_ARGUMENTS = 2;
const MCP_COMMAND = 'mcp';
const USER_DATA_FLAG = '--user-data-dir';

// Acepta EXACTAMENTE la forma que registra Mage: `mcp --user-data-dir <perfil>`.
export function parseMcpArgs(argv) {
  const [command, flag, userDataDir] = argv;
  const isRegisteredForm = argv.length === 3 && command === MCP_COMMAND && flag === USER_DATA_FLAG && typeof userDataDir === 'string' && userDataDir !== '';
  if (!isRegisteredForm) throw new Error(`Argumentos de mage mcp no válidos, se esperaba "mcp --user-data-dir <perfil>": ${JSON.stringify(argv)}`);
  return { userDataDir };
}

function runRelay({ userDataDir }) {
  const language = pickLanguage({ env: process.env, intlLocale: Intl.DateTimeFormat().resolvedOptions().locale });
  return runMcpRelay({
    connect: (client) => connectVerified({ userDataDir, clientVersion: CLIENT_VERSION, deps: linkDeps, client, language }),
    stdin: process.stdin, stdout: process.stdout, stderr: process.stderr, env: process.env, messages: createMessages(language), exit: process.exit,
  });
}

function failWith(error, code) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

function main() {
  let args;
  try {
    args = parseMcpArgs(process.argv.slice(2));
  } catch (error) {
    return failWith(error, EXIT_BAD_ARGUMENTS);
  }
  process.on('unhandledRejection', (error) => failWith(error, EXIT_ERROR));
  return runRelay(args).catch((error) => failWith(error, EXIT_ERROR));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
