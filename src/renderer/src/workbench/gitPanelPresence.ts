// Qué carpetas tienen el panel Git abierto ahora mismo. El panel pinta el último fallo de una acción de git, así
// que quien lanza la acción no lo repite como aviso mientras el panel esté a la vista: se ve una sola vez.

const mountedByCwd = new Map<string, number>();

// Apunta un panel montado en esa carpeta; devuelve lo que lo desapunta (varios paneles pueden compartir carpeta).
export function markGitPanelMounted(cwd: string): () => void {
  mountedByCwd.set(cwd, (mountedByCwd.get(cwd) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const remaining = (mountedByCwd.get(cwd) ?? 0) - 1;
    if (remaining > 0) mountedByCwd.set(cwd, remaining);
    else mountedByCwd.delete(cwd);
  };
}

export function isGitPanelMounted(cwd: string): boolean {
  return mountedByCwd.has(cwd);
}
