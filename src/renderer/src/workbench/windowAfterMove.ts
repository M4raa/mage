// Una ventana secundaria que se queda sin pestañas tras mover la última se cierra; la principal conserva su estado vacío.
export function shouldCloseWindowAfterMove(input: { readonly remainingTabs: number; readonly isMainWindow: boolean }): boolean {
  return input.remainingTabs === 0 && !input.isMainWindow;
}
