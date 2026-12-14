// La versión «siguiente» de la prueba local de actualización: la del paquete con el parche + 1. Tiene que ser MAYOR
// que la instalada o el actualizador no hace nada.
export function nextPatchVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (match === null) throw new Error(`Versión no semver (x.y.z): ${JSON.stringify(version)}`);
  return `${match[1]}.${match[2]}.${Number(match[3]) + 1}`;
}

// La `ProductVersion` del ejecutable de Windows lleva un cuarto número (0.1.9 → «0.1.9.0»); la app dice la del paquete.
export function appVersionFromFileVersion(fileVersion) {
  const match = /^(\d+\.\d+\.\d+)\.0$/.exec(fileVersion);
  if (match === null) throw new Error(`ProductVersion inesperada (x.y.z.0): ${JSON.stringify(fileVersion)}`);
  return match[1];
}
