import { describe, expect, it } from 'vitest';
import { codeSpanPath } from './codePathLink';

describe('codeSpanPath', () => {
  it('codeSpanPath_rutaRelativaConExtension_devuelveLaRuta', () => {
    expect(codeSpanPath('src/app.ts')).toEqual({ path: 'src/app.ts', line: null });
  });

  it('codeSpanPath_ficheroSueltoConExtension_devuelveLaRuta', () => {
    expect(codeSpanPath('README.md')).toEqual({ path: 'README.md', line: null });
  });

  it('codeSpanPath_carpetaSinExtension_devuelveLaRuta', () => {
    expect(codeSpanPath('src/workbench/')).toEqual({ path: 'src/workbench/', line: null });
  });

  it('codeSpanPath_conSufijoDeLinea_separaLaLinea', () => {
    expect(codeSpanPath('src/app.ts:42')).toEqual({ path: 'src/app.ts', line: 42 });
  });

  it('codeSpanPath_conSufijoDeLineaYColumna_separaLaLinea', () => {
    expect(codeSpanPath('src/app.ts:42:7')).toEqual({ path: 'src/app.ts', line: 42 });
  });

  it('codeSpanPath_rutaDeWindowsConUnidad_devuelveLaRuta', () => {
    expect(codeSpanPath('C:\\proyecto\\src\\app.ts:3')).toEqual({ path: 'C:\\proyecto\\src\\app.ts', line: 3 });
  });

  it('codeSpanPath_comandoConEspacios_devuelveNull', () => {
    expect(codeSpanPath('pnpm test')).toBeNull();
  });

  it('codeSpanPath_url_devuelveNull', () => {
    expect(codeSpanPath('https://ejemplo.com/a.ts')).toBeNull();
  });

  it('codeSpanPath_opcionConGuion_devuelveNull', () => {
    expect(codeSpanPath('--max-workers=1')).toBeNull();
  });

  it('codeSpanPath_palabraSinSeparadorNiExtension_devuelveNull', () => {
    expect(codeSpanPath('useState')).toBeNull();
  });

  it('codeSpanPath_numeroDeVersion_devuelveNull', () => {
    expect(codeSpanPath('0.1.3')).toBeNull();
  });

  it('codeSpanPath_soloSufijoDeLinea_devuelveNull', () => {
    expect(codeSpanPath(':42')).toBeNull();
  });

  it.each(['console.log', 'window.mage', 'process.env', 'JSON.parse'])('codeSpanPath_miembroConPunto_devuelveNull (%s)', (text) => {
    expect(codeSpanPath(text)).toBeNull();
  });

  it.each(['README.md', 'package.json', 'main.tsx'])('codeSpanPath_ficheroSueltoConExtensionConocida_devuelveLaRuta (%s)', (text) => {
    expect(codeSpanPath(text)).toEqual({ path: text, line: null });
  });

  it('codeSpanPath_extensionConocidaEnMayusculas_devuelveLaRuta', () => {
    expect(codeSpanPath('NOTAS.MD')).toEqual({ path: 'NOTAS.MD', line: null });
  });

  it('codeSpanPath_ficheroOcultoSinCarpeta_devuelveNull', () => {
    expect(codeSpanPath('.gitignore')).toBeNull();
  });

  it('codeSpanPath_ficheroOcultoConCarpeta_devuelveLaRuta', () => {
    expect(codeSpanPath('./.env')).toEqual({ path: './.env', line: null });
  });

  it('codeSpanPath_extensionDesconocidaConCarpeta_devuelveLaRuta', () => {
    expect(codeSpanPath('logs/app.log')).toEqual({ path: 'logs/app.log', line: null });
  });

  it('codeSpanPath_textoVacio_devuelveNull', () => {
    expect(codeSpanPath('')).toBeNull();
  });
});
