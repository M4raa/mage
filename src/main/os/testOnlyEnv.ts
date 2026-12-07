// Las variables de entorno de prueba (los binarios MAGE_<CLI>_BIN y los falsos en proceso de verify:gui) solo valen sin
// empaquetar: con la app instalada una variable de entorno nunca cambia lo que hace Mage. Es la única guarda: quien lee
// una variable de prueba pasa por aquí.
export function testOnlyEnv(isPackaged: boolean, value: string | undefined): string | undefined {
  return isPackaged ? undefined : value;
}
