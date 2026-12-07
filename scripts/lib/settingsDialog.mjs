// Se ejecuta en la página (sin cierres): Ajustes está pintado cuando el diálogo tiene su pestaña elegida y el panel
// de esa misma sección. El store abre Ajustes en milisegundos; lo que tarda es este primer pintado, que en el renderer
// de desarrollo va por CPU.
export function isSettingsPainted(modal) {
  const dialog = document.querySelector(`${modal}[aria-labelledby="settings-title"]`);
  const tab = dialog?.querySelector('[role="tab"][aria-selected="true"]');
  const panel = dialog?.querySelector('[role="tabpanel"]');
  return Boolean(tab && panel && panel.getAttribute('aria-labelledby') === tab.id);
}

// Abre Ajustes con Ctrl+, y espera al diálogo CON su contenido, no solo al marco del modal. El tope lo fija quien llama.
export async function openSettingsDialog(page, { modal, timeoutMs }) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error(`timeoutMs invalido: ${timeoutMs}`);
  await page.keyboard.press('Control+Comma');
  await page.waitForFunction(isSettingsPainted, modal, { timeout: timeoutMs });
}
