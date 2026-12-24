; What the full app adds to Tauri's installer: it replaces the Electron version, and has a local server.

; The UUIDv5 that electron-builder made from the old appId.
!define ELECTRON_KEY "Software\11a56c5e-402d-5523-ad26-670d9ae5e02e"
; Stays in the folder of the old version, unless that is one for all users.
InstallDirRegKey HKCU "${ELECTRON_KEY}" "InstallLocation"
!define MUI_CUSTOMFUNCTION_GUIINIT SkipPagesForElectron
Var ElectronDir
Var ElectronMode

; The template ends the app only after the hooks, and leaves the server files of other versions behind.
!macro EndAppAndRemoveServer
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  ; The server ends by itself soon after the app. Until then, its program cannot be deleted.
  ${For} $0 1 50
    ClearErrors
    Delete "$INSTDIR\pika-chat-server\node.exe"
    ${IfNot} ${Errors}
      ${ExitFor}
    ${EndIf}
    Sleep 200
  ${Next}
  RMDir /r "$INSTDIR\pika-chat-server"
  ; Downloads of the Electron version. When it starts this installer from there, that file stays until the next time.
  RMDir /r "$LOCALAPPDATA\pika-chat-desktop-updater"
!macroend

; Expanded where the template's variables exist and a function can be defined.
!macro NSIS_HOOK_PREFINISHPAGE
  Function SkipPagesForElectron
    ${GetOptions} $InstallerArgs "--updated" $0
    ${IfNot} ${Errors}
      StrCpy $PassiveMode 1
    ${EndIf}
  FunctionEnd
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro EndAppAndRemoveServer

  StrCpy $ElectronMode "/currentuser"
  ReadRegStr $ElectronDir HKCU "${ELECTRON_KEY}" "InstallLocation"
  ${If} $ElectronDir == ""
    StrCpy $ElectronMode "/allusers"
    ReadRegStr $ElectronDir HKLM "${ELECTRON_KEY}" "InstallLocation"
  ${EndIf}
  ${If} ${FileExists} "$ElectronDir\Uninstall Pika Chat.exe"
    ; The silent uninstaller would end the app without asking.
    !insertmacro CheckIfAppIsRunning "$ElectronDir\Pika Chat.exe" "${PRODUCTNAME}"
    InitPluginsDir
    CopyFiles /SILENT "$ElectronDir\Uninstall Pika Chat.exe" "$PLUGINSDIR\electron-uninstaller.exe"
    ; The uninstaller also removes the folder, which must not be the current one.
    SetOutPath $TEMP
    ; Files can stay locked for a moment after the app has ended.
    ${For} $0 1 5
      ; `--updated` keeps the user's data. Without `_?=`, the uninstaller goes on in a copy that nothing waits for.
      ExecWait '"$PLUGINSDIR\electron-uninstaller.exe" /S $ElectronMode --updated _?=$ElectronDir'
      ; For all users, every attempt asks for administrator rights.
      ${IfNot} ${FileExists} "$ElectronDir\Uninstall Pika Chat.exe"
      ${OrIf} $ElectronMode == "/allusers"
        ${ExitFor}
      ${EndIf}
      Sleep 1000
    ${Next}
    ${If} ${FileExists} "$ElectronDir\Uninstall Pika Chat.exe"
      Abort "$(unableToUninstall)"
    ${EndIf}
    SetOutPath $INSTDIR
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; The Electron version leaves it to the installer to start the new one.
  ${GetOptions} $InstallerArgs "--updated" $0
  ${IfNot} ${Errors}
    Call RunMainBinary
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro EndAppAndRemoveServer
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    RMDir /r "$APPDATA\${PRODUCTNAME}"
  ${EndIf}
!macroend
