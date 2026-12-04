; Included by electron-builder's NSIS scripts (build/installer.nsh).

; Uninstalling: the vunemi: link handler (toast-launch.ts, claimScheme) goes
; with the app, but only when it opens the exe being uninstalled, so one that
; another copy registered stays. An update runs this uninstaller too, and the
; new version keeps the handler: skipped then.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    Push $0
    ReadRegStr $0 HKCU "Software\Classes\vunemi\shell\open\command" ""
    ${if} $0 == '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" -- "%1"'
      DeleteRegKey HKCU "Software\Classes\vunemi"
    ${endIf}
    Pop $0
  ${endIf}
!macroend
