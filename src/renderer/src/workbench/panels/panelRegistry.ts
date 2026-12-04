// Registro de paneles acoplables estilo JetBrains. Módulo PURO de código (no serializado), como
// keybindings/actionCatalog.ts: catálogo estático con los metadatos de cada panel y su punto de render, consumido
// por panelLayout.ts (reconciliación) y por el shell (LeftDock, RightDock y BottomDock: tiras de iconos y panes).
// Cada panel es autónomo: lee su estado directamente del store en vez de recibirlo por prop.
// Ver docs/arquitectura/interfaz.md#registro-de-paneles.

import { createElement } from 'react';
import { t } from '../../i18n/uiLanguage';
import type { Anchor, PanelId, ZoneKey } from '@shared/panelLayout';
import type { IconName } from '../components/Icon';
import { ChatSidebar } from '../components/ChatSidebar';
import { PermissionPanel } from '../components/PermissionPanel';
import { TranscriptContextPanel } from '../components/TranscriptContextPanel';
import { TranscriptLogPanel } from '../components/TranscriptLogPanel';
import { MemoryPanel } from '../components/MemoryPanel';
import { McpPanel } from '../components/McpPanel';
import { InstructionsPanel } from '../components/InstructionsPanel';
import { CommandsPanel } from '../components/CommandsPanel';
import { AgentsPanel } from '../components/AgentsPanel';
import { ToolsPanel } from '../components/ToolsPanel';
import { ArtifactsPanel } from '../components/ArtifactsPanel';
import { FilesPanel } from '../components/FilesPanel';
import { UsagePanel } from '../components/UsagePanel';
import { ActivityPanel } from '../components/ActivityPanel';
import { GitPanel } from '../components/GitPanel';
import { PullRequestsPanel } from '../components/PullRequestsPanel';
import { BrowserPanel } from '../browser/BrowserPanel';
import { TasksPanel } from '../tasks/TasksPanel';

export interface PanelDefinition {
  readonly id: PanelId;
  readonly title: string;
  readonly icon: IconName; // forma propia de la suite (`panel*`), monocroma y sin emoji
  readonly defaultAnchor: Anchor;
  readonly defaultZone: ZoneKey;
  readonly defaultHidden?: boolean; // escondido en un perfil nuevo: sale en «Añadir panel»
  readonly render: () => React.JSX.Element;
}

// Las zonas 'a' («arriba») y 'b' («medio») de cada lado renderizan SIEMPRE en el panel de SU MISMO lado (izquierda o
// derecha); la zona compartida de abajo (anchor 'bottom') es una tercera posición distinta, con icono en la barra
// lateral pero panel en el borde inferior (ver AccountRail.tsx y RightDock.tsx). Los paneles de la derecha comparten
// TODOS la zona 'a' (un panel activo a la vez, se cambia por icono, ver ZonePane.tsx) y 'b' queda libre para lo que el
// usuario mueva ahí.
type PanelTitleKey = 'menu.panel.conversations' | 'menu.panel.usage' | 'menu.panel.permissions' | 'menu.panel.context' | 'menu.panel.logs' | 'menu.panel.memory' | 'menu.panel.instructions' | 'menu.panel.commands' | 'menu.panel.agents' | 'menu.panel.tools' | 'menu.panel.artifacts' | 'menu.panel.tasks' | 'menu.panel.files' | 'menu.panel.git' | 'menu.panel.activity' | 'menu.panel.pullRequests' | 'menu.panel.browser';

// Cómo se escribe cada panel aquí: el título es una CLAVE del catálogo de textos (o el literal, para «MCP»).
type PanelSpec = Omit<PanelDefinition, 'title'> & ({ readonly titleKey: PanelTitleKey } | { readonly title: string });

// `title` es un GETTER: se traduce al LEERLO, no al importar el módulo (el idioma aún no se conoce), y sigue siendo un
// `string` para quien lo lee (tiras, menús, atajos).
function definePanel(spec: PanelSpec): PanelDefinition {
  if ('title' in spec) return spec;
  const { titleKey, ...rest } = spec;
  return {
    ...rest,
    get title() {
      return t(titleKey);
    },
  };
}

// Visibles por defecto: Conversaciones, Tareas programadas y Artifacts (estos dos bajo Conversaciones), Contexto, Ficheros, Actividad y Navegador. El resto, escondido (`defaultHidden`): se añade desde «Añadir panel».
const PANEL_SPECS: readonly PanelSpec[] = [
  { id: 'conversations', titleKey: 'menu.panel.conversations', icon: 'panelConversations', defaultAnchor: 'left', defaultZone: 'a', render: () => createElement(ChatSidebar) },
  { id: 'usage', titleKey: 'menu.panel.usage', icon: 'panelUsage', defaultAnchor: 'left', defaultZone: 'b', defaultHidden: true, render: () => createElement(UsagePanel) },
  // Tareas programadas: lista compacta bajo Conversaciones, en la zona apilada del borde izquierdo (se ve junto a Artifacts).
  { id: 'tasks', titleKey: 'menu.panel.tasks', icon: 'panelTasks', defaultAnchor: 'left', defaultZone: 'b', render: () => createElement(TasksPanel) },
  { id: 'permissions', titleKey: 'menu.panel.permissions', icon: 'panelPermissions', defaultAnchor: 'right', defaultZone: 'a', defaultHidden: true, render: () => createElement(PermissionPanel) },
  { id: 'context', titleKey: 'menu.panel.context', icon: 'panelContext', defaultAnchor: 'right', defaultZone: 'a', render: () => createElement(TranscriptContextPanel) },
  { id: 'logs', titleKey: 'menu.panel.logs', icon: 'panelLogs', defaultAnchor: 'right', defaultZone: 'a', defaultHidden: true, render: () => createElement(TranscriptLogPanel) },
  { id: 'memory', titleKey: 'menu.panel.memory', icon: 'panelMemory', defaultAnchor: 'right', defaultZone: 'a', defaultHidden: true, render: () => createElement(MemoryPanel) },
  { id: 'mcp', title: 'MCP', icon: 'panelMcp', defaultAnchor: 'right', defaultZone: 'a', defaultHidden: true, render: () => createElement(McpPanel) },
  // Añadir ids nuevos en la MISMA zona NO obliga a borrar `panels-layout.json`: `reconcileLayoutWithRegistry` los
  // añade al final y solo abre uno si la zona estaba vacía. Lo que sí obligaría a borrarlo es cambiar el
  // `defaultZone` de uno que YA existía.
  { id: 'instructions', titleKey: 'menu.panel.instructions', icon: 'panelInstructions', defaultAnchor: 'right', defaultZone: 'a', defaultHidden: true, render: () => createElement(InstructionsPanel) },
  { id: 'commands', titleKey: 'menu.panel.commands', icon: 'panelCommands', defaultAnchor: 'right', defaultZone: 'a', defaultHidden: true, render: () => createElement(CommandsPanel) },
  { id: 'agents', titleKey: 'menu.panel.agents', icon: 'panelAgents', defaultAnchor: 'right', defaultZone: 'a', defaultHidden: true, render: () => createElement(AgentsPanel) },
  // Herramientas que la sesión cargó de verdad.
  { id: 'tools', titleKey: 'menu.panel.tools', icon: 'panelTools', defaultAnchor: 'right', defaultZone: 'a', defaultHidden: true, render: () => createElement(ToolsPanel) },
  // Artifacts publicados por la conversación activa. Vive bajo Conversaciones (izquierda, zona apilada) y se ve por
  // defecto; en ese lado enseña la lista compacta de los más recientes. Movido a otro borde, vuelve a ser el panel de
  // los artifacts de la conversación.
  { id: 'artifacts', titleKey: 'menu.panel.artifacts', icon: 'panelArtifacts', defaultAnchor: 'left', defaultZone: 'b', render: () => createElement(ArtifactsPanel) },
  // Ficheros que la conversación ha CREADO. Lo que lo abre solo es que el agente cree un fichero
  // (`revealPanelById('files')` desde el store).
  { id: 'files', titleKey: 'menu.panel.files', icon: 'panelFiles', defaultAnchor: 'right', defaultZone: 'a', render: () => createElement(FilesPanel) },
  // Lo que el agente HACE, paso a paso (las herramientas no van en el chat). Lo abre la línea de estado del chat
  // (`revealPanelById`).
  { id: 'activity', titleKey: 'menu.panel.activity', icon: 'panelActivity', defaultAnchor: 'right', defaultZone: 'a', render: () => createElement(ActivityPanel) },
  // Las PR del repo de la pestaña y las de la conversación. Lo abre «Abrir en el panel» de la barra de PR.
  { id: 'pullRequests', titleKey: 'menu.panel.pullRequests', icon: 'panelPullRequests', defaultAnchor: 'right', defaultZone: 'a', defaultHidden: true, render: () => createElement(PullRequestsPanel) },
  // Git de la carpeta: rama, cambios sin confirmar y últimos commits, con las acciones del selector de rama. Lo abre
  // «Ver cambios y commits» del selector.
  { id: 'git', titleKey: 'menu.panel.git', icon: 'panelGit', defaultAnchor: 'right', defaultZone: 'a', defaultHidden: true, render: () => createElement(GitPanel) },
  // Navegador de la sesión: lo revela el agente al abrirlo.
  { id: 'browser', titleKey: 'menu.panel.browser', icon: 'globe', defaultAnchor: 'right', defaultZone: 'a', render: () => createElement(BrowserPanel) },
];

export const PANEL_REGISTRY: readonly PanelDefinition[] = PANEL_SPECS.map(definePanel);

export function findPanelDefinition(id: PanelId): PanelDefinition | undefined {
  return PANEL_REGISTRY.find((p) => p.id === id);
}

// Resuelve una lista de ids de panel (p. ej. ZoneState.panelIds) a sus PanelDefinition reales, en el mismo orden,
// descartando en silencio cualquier id que no exista en el registro ACTUAL: no debería pasar tras
// reconcileLayoutWithRegistry, pero esta función de presentación no lo asume (nunca lanza: un id huérfano no pinta
// icono y no rompe el resto de la tira).
export function resolvePanelDefinitions(ids: readonly PanelId[]): readonly PanelDefinition[] {
  return ids.map(findPanelDefinition).filter((p): p is PanelDefinition => p !== undefined);
}
