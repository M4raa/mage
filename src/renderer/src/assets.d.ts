// Un SVG importado desde el renderer es su URL (Vite lo copia al build o lo incrusta como `data:`).
declare module '*.svg' {
  const url: string;
  export default url;
}
