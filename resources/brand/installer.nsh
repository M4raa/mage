; Instalador de Mage: NSIS de un clic y por usuario. electron-builder lo recoge solo por el nombre (`installer.nsh` en
; buildResources). No hay páginas: solo la ventanita de extracción, con los colores de abajo, y al acabar se abre Mage.
; Las opciones (comando `mage` en el PATH, acceso del escritorio, abrir al iniciar sesión) las ofrece y aplica Mage en
; su bienvenida; aquí queda lo que solo puede hacer el instalador: dejar el idioma para el primer arranque y, al
; desinstalar de verdad, sacar del PATH la carpeta del lanzador.
;
; Colores: los del tema oscuro de la app (--color-mg-window y --color-mg-text de main.css).
; El fichero se compila con -INPUTCHARSET UTF8: los acentos van tal cual.

!define MUI_BGCOLOR "141414"
!define MUI_TEXTCOLOR "F0F0F0"

!include LogicLib.nsh
!include WinMessages.nsh

!macro customHeader
  ; Lo que sale abajo a la izquierda, en lugar de «Nullsoft Install System».
  BrandingText "Mage ${VERSION}"
!macroend

; Tras copiar los ficheros: el idioma del instalador (el del sistema, castellano o inglés), que Mage toma de preferencia
; inicial en su primer arranque (userData/installer-language). Al actualizar no se toca.
!macro customInstall
  ${ifNot} ${isUpdated}
    CreateDirectory "$APPDATA\${PRODUCT_NAME}"
    FileOpen $0 "$APPDATA\${PRODUCT_NAME}\installer-language" w
    ${if} $LANGUAGE == ${LANG_SPANISHINTERNATIONAL}
      FileWrite $0 "es"
    ${else}
      FileWrite $0 "en"
    ${endif}
    FileClose $0
  ${endif}
!macroend

; Desinstalar de verdad quita la carpeta del PATH (la pusiera Mage o un instalador anterior); una actualizacion (el
; desinstalador viejo con --updated) no. Si no estaba, `remove` no cambia nada.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\installer\mage-path.ps1" -Action remove -Directory "$INSTDIR\resources\bin"'
    Pop $0
    SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=5000
  ${endif}
!macroend
