import { MEDIA_SCHEME } from '../files/mediaProtocol';

// Política de contenido de las ventanas de Mage, puesta como cabecera de respuesta (recomendación de seguridad de
// Electron). En desarrollo se relaja para el WebSocket de HMR y el refresco de React; en producción queda estricta.
// `mage-file:` solo se admite en `img-src` y `frame-src`: las imágenes y el visor de PDF que sirve el esquema propio
// (ver `files/mediaProtocol.ts`); nunca en scripts, estilos ni conexiones.
export function contentSecurityPolicy(isDev: boolean): string {
  const scriptSrc = isDev ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'" : "script-src 'self'";
  const connectSrc = isDev ? "connect-src 'self' ws: http: https:" : "connect-src 'self'";
  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: ${MEDIA_SCHEME}:`,
    `frame-src ${MEDIA_SCHEME}:`,
    connectSrc,
  ].join('; ') + ';';
}

// Respuestas a las que NO se les pisa la cabecera: las del esquema propio (llevan la suya, restrictiva) y las de la
// extensión del visor de PDF de Chromium, que con la política de la app encima no puede cargar sus propios scripts y
// estilos (medido: el visor se queda sin montar). Son las únicas que no son una página de la app.
const OWN_POLICY_SCHEMES: readonly string[] = [`${MEDIA_SCHEME}:`, 'chrome-extension:'];

export function appliesContentSecurityPolicy(responseUrl: string): boolean {
  return !OWN_POLICY_SCHEMES.some((scheme) => responseUrl.startsWith(scheme));
}
