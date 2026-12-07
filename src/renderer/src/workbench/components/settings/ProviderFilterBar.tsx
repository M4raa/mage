import type { Translate } from '@shared/i18n/translator';
import type { ProviderFilter } from '@shared/settings';
import { useT } from '../../../i18n/uiLanguage';
import { useWorkbenchStore } from '../../workbenchStore';
import { PROVIDER_FILTER_OPTIONS, type ProviderFilterOption } from './providerFilterModel';
import { Note, SegmentedField } from './SettingsKit';

// El filtro por proveedor es uno solo para todo Ajustes y se recuerda entre arranques: lo pinta `SettingsView` sobre las
// secciones que lo llevan y cada una lo lee con `useProviderFilter`.

export function useProviderFilter(): ProviderFilter {
  return useWorkbenchStore((s) => s.settings.settingsProviderFilter);
}

function optionLabel(t: Translate, option: ProviderFilterOption): string {
  if (option.label !== null) return option.label;
  return option.labelKey === null ? option.value : t(option.labelKey);
}

export function ProviderFilterBar(): React.JSX.Element {
  const t = useT();
  const filter = useProviderFilter();
  const setFilter = useWorkbenchStore((s) => s.setSettingsProviderFilter);
  const options = PROVIDER_FILTER_OPTIONS.map((option) => ({ value: option.value, label: optionLabel(t, option) }));
  return (
    <div data-provider-filter={filter} className="flex items-center justify-between gap-[12px] border-b border-mg-border-subtle px-[16px] py-[8px]">
      <span className="text-ui-lg text-mg-ter">{t('settings.providerFilter.label')}</span>
      <SegmentedField value={filter} options={options} onChange={setFilter} ariaLabel={t('settings.providerFilter.aria')} />
    </div>
  );
}

// Lo que dice una sección cuando el filtro es un solo proveedor y no tiene nada suyo.
export function nothingForProviderText(t: Translate, filter: ProviderFilter): string {
  if (filter === 'other') return t('settings.providerFilter.nothingOther');
  const option = PROVIDER_FILTER_OPTIONS.find((candidate) => candidate.value === filter);
  return t('settings.providerFilter.nothing', { provider: option === undefined ? filter : optionLabel(t, option) });
}

export function NothingForProvider({ filter }: { readonly filter: ProviderFilter }): React.JSX.Element {
  const t = useT();
  return <div data-provider-filter-empty={filter}><Note kind="info">{nothingForProviderText(t, filter)}</Note></div>;
}
