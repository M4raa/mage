// La versión «siguiente» de la prueba local de actualización: la del paquete con el parche + 1. Tiene que ser MAYOR
// que la instalada o el actualizador no hace nada.
export function nextPatchVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (match === null) throw new Error(`Versión no semver (x.y.z): ${JSON.stringify(version)}`);
  return `${match[1]}.${match[2]}.${Number(match[3]) + 1}`;
}
