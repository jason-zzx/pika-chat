; Replaces the Electron version of the app. Its key is the UUIDv5 electron-builder derives from the old appId.
!define ELECTRON_KEY "Software\11a56c5e-402d-5523-ad26-670d9ae5e02e"
!define MUI_CUSTOMFUNCTION_GUIINIT PrepareElectronUpgrade
Var ElectronDir
Var ElectronMode

!macro FindElectron
  StrCpy $ElectronMode "/currentuser --keep-shortcuts"
  ReadRegStr $ElectronDir HKCU "${ELECTRON_KEY}" "InstallLocation"
  ${If} $ElectronDir == ""
    StrCpy $ElectronMode "/allusers"
    ReadRegStr $ElectronDir HKLM "${ELECTRON_KEY}" "InstallLocation"
  ${EndIf}
!macroend

; Expanded where the template's variables are already declared.
!macro NSIS_HOOK_PREFINISHPAGE
  Function PrepareElectronUpgrade
    !insertmacro FindElectron
    ${If} $ElectronDir != ""
    ${AndIf} $ElectronMode != "/allusers"
      StrCpy $INSTDIR $ElectronDir
    ${EndIf}
    ; electron-updater starts the installer with `--updated`: no pages, as with the updates before.
    ${GetParameters} $0
    ClearErrors
    ${GetOptions} $0 "--updated" $1
    ${IfNot} ${Errors}
      StrCpy $PassiveMode 1
    ${EndIf}
  FunctionEnd
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro FindElectron
  ${If} $ElectronDir != ""
    ${If} ${Silent}
    ${AndIf} $ElectronMode != "/allusers"
      StrCpy $INSTDIR $ElectronDir
    ${EndIf}
    InitPluginsDir
    CopyFiles /SILENT "$ElectronDir\Uninstall Pika Chat.exe" "$PLUGINSDIR\electron-uninstaller.exe"
    SetOutPath $TEMP
    ; `--updated` keeps the user's data, `_?=` makes the uninstaller wait instead of starting a copy of itself.
    ExecWait '"$PLUGINSDIR\electron-uninstaller.exe" /S /KEEP_APP_DATA $ElectronMode --updated _?=$ElectronDir' $0
    DetailPrint "Electron uninstaller: $0"
    SetOutPath $INSTDIR
  ${EndIf}
!macroend
