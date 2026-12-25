; Pravix joins "Open with" for the audio files it plays. Offered only, never
; made the default: the extensions' own default stays the user's choice (the
; association electron-builder would write takes it over). The extension list
; matches electron/audio-types.ts (PLAYABLE_AUDIO); a test keeps them in step.

!macro PravixOfferFor EXT
  WriteRegStr SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "Pravix.Audio" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".${EXT}" ""
!macroend

!macro PravixWithdrawFrom EXT
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "Pravix.Audio"
!macroend

!macro PravixEachAudioExtension MACRO
  !insertmacro ${MACRO} "mp3"
  !insertmacro ${MACRO} "m4a"
  !insertmacro ${MACRO} "aac"
  !insertmacro ${MACRO} "flac"
  !insertmacro ${MACRO} "ogg"
  !insertmacro ${MACRO} "oga"
  !insertmacro ${MACRO} "opus"
  !insertmacro ${MACRO} "wav"
  !insertmacro ${MACRO} "webm"
!macroend

!macro customInit
  nsExec::Exec 'taskkill /F /IM Pravix.exe /T'
  nsExec::Exec 'taskkill /F /IM PravixMedia.exe /T'
  Sleep 500
!macroend

!macro customInstall
  WriteRegStr SHELL_CONTEXT "Software\Classes\Pravix.Audio" "" "Audio file"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Pravix.Audio\DefaultIcon" "" "$appExe,0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Pravix.Audio\shell\open" "" "Play with Pravix"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Pravix.Audio\shell\open\command" "" '"$appExe" "%1"'
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\shell\open\command" "" '"$appExe" "%1"'
  !insertmacro PravixEachAudioExtension PravixOfferFor
  ; Let Explorer pick the new "Open with" entries up now.
  System::Call "shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)"
!macroend

!macro customUnInstall
  nsExec::Exec 'taskkill /F /IM Pravix.exe /T'
  nsExec::Exec 'taskkill /F /IM PravixMedia.exe /T'
  Sleep 500
  !insertmacro PravixEachAudioExtension PravixWithdrawFrom
  DeleteRegKey SHELL_CONTEXT "Software\Classes\Pravix.Audio"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}"
  System::Call "shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)"
!macroend
