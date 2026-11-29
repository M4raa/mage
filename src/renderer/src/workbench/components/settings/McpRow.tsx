// Etiqueta de la línea de detalle que comparten Servidores y Extensiones de «MCP y conectores»: todas del mismo tamaño
// y neutras; `warn` solo para avisar (p. ej. «Solo Claude» o «sin firmar»).
export function MetaChip({ children, warn = false }: { readonly children: React.ReactNode; readonly warn?: boolean }): React.JSX.Element {
  const skin = warn ? 'border-mg-warn-border text-mg-warn-text' : 'border-mg-border-subtle text-mg-sec';
  return <span className={`rounded-[4px] border px-[5px] text-[10px] leading-[15px] ${skin}`}>{children}</span>;
}
