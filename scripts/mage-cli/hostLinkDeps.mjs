// Dependencias reales del enlace con el host (sockets, ficheros, aleatoriedad) que comparten `mage.mjs` y el relay
// mínimo `mageMcp.mjs`. Solo módulos de Node: así el relay no arrastra nada más del cliente de terminal.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';

export const CLIENT_VERSION = 'mage-chat';

function connectSocket(address) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(address);
    socket.once('connect', () => resolve(socket));
    socket.once('error', reject);
  });
}

export const linkDeps = {
  platform: process.platform,
  readFile: (file) => fs.readFileSync(file, 'utf8'),
  lstat: fs.lstatSync,
  getuid: process.getuid?.bind(process) ?? (() => -1),
  connect: connectSocket,
  randomBytes,
};
