import type { PlainKey } from './SettingsKit';
import { settingSelector } from './settingsSearch';

// El salto de la búsqueda de Ajustes: trae a la vista el elemento de un ajuste y lo resalta un momento. La transición vive
// en `index.css` (clase `mg-setting-found`); con movimiento reducido solo queda la marca, sin animación.

export const FLASH_CLASS = 'mg-setting-found';
const FLASH_MS = 1200;
// Algunas secciones montan su contenido al cargar datos: se reintenta un segundo y, si el ajuste no sale (un grupo que
// solo existe con datos), se queda en la sección.
const RETRY_MS = 60;
const MAX_ATTEMPTS = 17;

// Devuelve la función que cancela el salto pendiente y quita la marca.
export function flashSetting(root: ParentNode, labelKey: PlainKey): () => void {
  const selector = settingSelector(labelKey);
  let timer: number | undefined;
  let marked: Element | null = null;
  let attempts = 0;
  const attempt = (): void => {
    const target = root.querySelector(selector);
    attempts += 1;
    if (target === null) {
      if (attempts < MAX_ATTEMPTS) timer = window.setTimeout(attempt, RETRY_MS);
      return;
    }
    target.scrollIntoView({ block: 'center' });
    target.classList.add(FLASH_CLASS);
    marked = target;
    timer = window.setTimeout(() => target.classList.remove(FLASH_CLASS), FLASH_MS);
  };
  attempt();
  return () => {
    window.clearTimeout(timer);
    marked?.classList.remove(FLASH_CLASS);
  };
}
