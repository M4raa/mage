import { renderLocalized } from '@shared/i18n/localizedText';
import { useT } from '../../../i18n/uiLanguage';
import { useMcpStore } from '../../mcpStore';
import { useSharedConfigStore } from '../../sharedConfigStore';
import { useAliasOf } from './McpAuthActions';
import { BUTTON_CLASS, Note, type NoteKind } from './SettingsKit';

// Las notas sobre la lista de Servidores: el fallo de «Comprobar estado», los MCP de una cuenta que no están en los
// comunes (punto 34), las colisiones de la importación del primer arranque y los ficheros ilegibles o descartados.
export function McpNotices({ onImport }: { readonly onImport: () => void }): React.JSX.Element {
  const inventory = useMcpStore((s) => s.inventory);
  const probeError = useMcpStore((s) => s.probeError);
  const snapshot = useSharedConfigStore((s) => s.snapshot);
  const aliasOf = useAliasOf();
  const t = useT();
  const importNotes = (snapshot?.mcpCommonImportNotes ?? []).map((note) => renderLocalized(t, note));
  const warnings = [...(inventory?.warnings ?? []).map((w) => renderLocalized(t, w)), ...(snapshot?.mcpCommonWarnings ?? []).map((w) => `mcp-common.json: ${renderLocalized(t, w)}`)];
  return (
    <>
      {probeError !== null && <Note kind="err">{t('mcp.servers.probeError', { error: probeError })}</Note>}
      {(inventory?.unshared ?? []).map((account) => (
        <div key={account.accountDir} data-mcp-unshared="true">
          <Note
            kind="info"
            actions={
              <button type="button" onClick={onImport} className={BUTTON_CLASS}>
                {t('mcp.servers.import')}
              </button>
            }
          >
            {t('mcp.notices.unsharedAccount')} <strong>{aliasOf(account.accountDir)}</strong> {t('mcp.notices.unsharedServers', { count: account.names.length, names: account.names.join(', ') })}
          </Note>
        </div>
      ))}
      <NoteList title={t('mcp.notices.importNotesTitle')} items={importNotes} kind="info" dataAttr="data-mcp-import-notes" />
      <NoteList title={t('mcp.notices.warningsTitle')} items={warnings} kind="warn" dataAttr="data-mcp-warnings" />
    </>
  );
}

interface NoteListProps {
  readonly title: string;
  readonly items: readonly string[];
  readonly kind: NoteKind;
  readonly dataAttr: string;
}

function NoteList({ title, items, kind, dataAttr }: NoteListProps): React.JSX.Element | null {
  if (items.length === 0) return null;
  return (
    <div {...{ [dataAttr]: 'true' }}>
      <Note kind={kind}>
        <strong className="block">{title}</strong>
        <ul className="mt-[2px] flex flex-col gap-[2px]">
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </Note>
    </div>
  );
}
