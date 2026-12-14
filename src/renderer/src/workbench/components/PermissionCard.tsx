import { usePanelLayoutStore } from '../panelLayoutStore';
import { Icon } from './Icon';
import { PermissionDecisionButtons } from './PermissionDecisionButtons';
import { usePermissionKeys } from './usePermissionKeys';
import { permissionReasonText } from './permissionReason';
import type { Block } from '../types';
import { useT } from '../../i18n/uiLanguage';

// La tarjeta dice qué se va a hacer y ofrece decidir, sin el diff: el detalle completo (diff línea a línea,
// permisos configurados) lo abre «Más información» en el panel. Contestada, se queda en el hilo con la decisión:
// es el registro de lo que se autorizó.

// `texto` es la CLAVE del catálogo: se traduce al pintar.
type StateKey = 'chat.permission.state.allowed' | 'chat.permission.state.denied' | 'chat.permission.state.cancelled';

const ESTADO: Readonly<Record<string, { readonly texto: StateKey; readonly clase: string }>> = {
  allowed: { texto: 'chat.permission.state.allowed', clase: 'text-mg-diff-add' },
  denied: { texto: 'chat.permission.state.denied', clase: 'text-mg-danger' },
  cancelled: { texto: 'chat.permission.state.cancelled', clase: 'text-mg-muted' },
};

export function PermissionCard({ block }: { readonly block: Extract<Block, { kind: 'permission' }> }): React.JSX.Element {
  const revealPanel = usePanelLayoutStore((s) => s.revealPanelById);
  const resuelto = ESTADO[block.state];
  const t = useT();
  const keys = usePermissionKeys();
  const reasonText = permissionReasonText(block.reason, t);

  return (
    <div
      // El `role="group"` con nombre da a la tarjeta una etiqueta propia en el arbol de accesibilidad:
      // sin el, un lector de pantalla lee los tres botones sin decir a que peticion pertenecen.
      role="group"
      aria-label={t('chat.permission.cardAria', { target: block.target })}
      data-permission-card={block.state}
      data-permission-pending={block.state === 'pending' ? 'true' : undefined}
      className={`rounded-mg-card border p-[11px_13px] ${
        block.state === 'pending' ? 'border-mg-warn/50 bg-mg-warn-bg' : 'border-mg-border bg-mg-block'
      }`}
    >
      <div className="mb-[7px] flex items-center gap-[7px] text-ui-xs font-medium text-mg-ter">
        <Icon name="lock" />
        <span>{t('chat.permission.title')}</span>
        {resuelto !== undefined && <span className={`font-normal ${resuelto.clase}`}>· {t(resuelto.texto)}</span>}
      </div>
      {reasonText !== null && (
        <div
          data-permission-reason={block.reason?.type}
          data-permission-reason-source={block.reason?.type === 'rule' ? block.reason.ruleSource : undefined}
          title={reasonText}
          className="-mt-[3px] mb-[6px] truncate text-ui-sm text-mg-ter"
        >
          {reasonText}
        </div>
      )}

      <div className="text-ui-base leading-[1.5] text-mg-body2">{block.prompt}</div>
      <div className="mt-[6px] overflow-x-auto rounded-mg-ctl bg-mg-code p-[7px_10px] font-mono text-ui-md text-mg-body">
        {block.target}
      </div>
      {block.summary.trim().length > 0 && <div className="mt-[5px] text-ui-sm text-mg-ter">{block.summary}</div>}

      {block.state === 'pending' && (
        <div className="mt-[10px] flex flex-wrap items-center gap-[8px]">
          <PermissionDecisionButtons toolLabel={block.toolName} requestId={block.requestId} allowScopes={block.allowScopes ?? []} rule={block.rule ?? null} compact keys={keys} />
          {/* El detalle vive en el panel: aquí solo el camino hasta él. */}
          <button
            onClick={() => revealPanel('permissions')}
            className="text-ui-md text-mg-sec underline decoration-dotted hover:text-mg-body"
          >
            {t('chat.permission.moreInfo')}
          </button>
        </div>
      )}
    </div>
  );
}
