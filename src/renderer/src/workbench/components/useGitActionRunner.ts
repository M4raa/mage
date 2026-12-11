import type { GitAction } from '@shared/git';
import { useT } from '../../i18n/uiLanguage';
import { isGitPanelMounted } from '../gitPanelPresence';
import { reportActionError } from '../notificationStore';
import { useWorkbenchStore } from '../workbenchStore';

// Lanza una acción de git de la pestaña. Un fallo sale UNA vez: como aviso, salvo que el panel Git de esa carpeta
// esté a la vista, que ya pinta el último fallo de la vista (`view.error`).
// `onDone` solo corre si la acción fue bien.
export function useGitActionRunner(tabId: string): (action: GitAction, onDone?: () => void) => void {
  const t = useT();
  const runGitAction = useWorkbenchStore((s) => s.runGitAction);
  return (action, onDone) => {
    const failed = action.kind === 'switch' || action.kind === 'trackRemote' ? 'chat.git.switchBranchFailed' : 'chat.git.actionFailed';
    void runGitAction(tabId, action).then(onDone, (err: unknown) => {
      const cwd = useWorkbenchStore.getState().tabs.find((tab) => tab.id === tabId)?.cwd ?? '';
      if (!isGitPanelMounted(cwd)) reportActionError(t(failed), err, 'git');
    });
  };
}
