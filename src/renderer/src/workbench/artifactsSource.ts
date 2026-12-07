import type { AccountArtifacts, ArtifactOpenResult, ArtifactPage, ArtifactsListParams, ArtifactsMoreParams, ArtifactsOpenParams, ArtifactsThumbnailParams, ArtifactsVisibilityParams, ArtifactsWebLoginParams, ArtifactsWebLogoutParams, ArtifactThumbnail, ArtifactVisibility } from '@shared/artifactLibrary';

// De dónde leen la pantalla «Artifacts» y la tarjeta del chat. Es un objeto (no funciones sueltas) para que verify:gui
// siembre las respuestas sustituyendo sus funciones a través de `__mageDev` (devBridge.ts) sin red ni CLI:
// `window.mage` no se puede sustituir. En producción, siempre el IPC.
export const artifactsSource: {
  list: (params: ArtifactsListParams) => Promise<readonly AccountArtifacts[]>;
  more: (params: ArtifactsMoreParams) => Promise<ArtifactPage>;
  open: (params: ArtifactsOpenParams) => Promise<ArtifactOpenResult>;
  webLogin: (params: ArtifactsWebLoginParams) => Promise<void>;
  webLogout: (params: ArtifactsWebLogoutParams) => Promise<void>;
  // «Abrir fuera»: la URL real en el navegador del sistema.
  openOutside: (url: string) => Promise<void>;
  visibility: (params: ArtifactsVisibilityParams) => Promise<ArtifactVisibility | null>;
  thumbnail: (params: ArtifactsThumbnailParams) => Promise<ArtifactThumbnail | null>;
  publisher: (url: string) => Promise<string | null>;
} = {
  list: (params) => window.mage.listArtifacts(params),
  more: (params) => window.mage.moreArtifacts(params),
  open: (params) => window.mage.openArtifactInViewer(params),
  webLogin: (params) => window.mage.artifactWebLogin(params),
  webLogout: (params) => window.mage.artifactWebLogout(params),
  openOutside: (url) => window.mage.openExternal(url),
  visibility: (params) => window.mage.artifactVisibility(params),
  thumbnail: (params) => window.mage.artifactThumbnail(params),
  publisher: (url) => window.mage.lookupArtifactPublisher(url),
};
