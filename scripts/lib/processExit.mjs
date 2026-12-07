// Esperar a que salgan los procesos que lanzó una prueba antes de borrar su carpeta temporal: en Windows, un proceso que
// aún tiene abierto algo de ella hace que el borrado falle con EPERM aunque reintente.
import fs from 'node:fs';
import path from 'node:path';

// Un fichero vacío por proceso, con su PID de nombre: varios procesos pueden apuntarse a la vez sin pisarse.
export function recordPid(dir, pid) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, String(pid)), '');
}

export function readRecordedPids(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).map(Number).filter((pid) => Number.isInteger(pid) && pid > 0);
}

// La señal 0 no mata: solo dice si el proceso existe. EPERM es que existe y no es nuestro.
function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    if (error.code === 'EPERM') return true;
    throw error;
  }
}

// Devuelve los que siguen vivos al agotar el tope (vacío si salieron todos).
export async function waitForPidsToExit(pids, { timeoutMs, pollMs }) {
  const deadline = Date.now() + timeoutMs;
  let alive = pids.filter(isAlive);
  while (alive.length > 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    alive = alive.filter(isAlive);
  }
  return alive;
}
