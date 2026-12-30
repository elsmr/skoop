; One click instead of Tauri's wizard: a small window with the logo and a
; progress bar, then the app opens. These are hooks into Tauri's template, not a
; copy of it, so its silent, passive (/P), upgrade and uninstall code stays
; Tauri's own and follows its updates.
;
; Tauri includes this file after MUI2.nsh and before it declares its variables
; and pages, so whatever uses those lives in a macro it expands later.

; tokens.css, dark: --background, --foreground, --border, --primary.
!define SKOOP_BACKGROUND 110C0B
!define SKOOP_FOREGROUND F4F1ED
; The last two and the title bar as Win32 wants them, 0x00BBGGRR.
!define SKOOP_BACKGROUND_BGR 0x0B0C11
!define SKOOP_TRACK_BGR 0x2A2C34
!define SKOOP_BAR_BGR 0x3925D2

; In 96 dpi pixels, without the title bar.
!define SKOOP_WIDTH 360
!define SKOOP_HEIGHT 280

; 1 when a person opened the installer, rather than /S or /P.
Var SkoopOneClick
; 1 when a version is installed already.
Var SkoopOverInstalled
; Our label in place of NSIS's, which names every file and command and is only
; shown for the reason of an abort.
Var SkoopLabel
; 1 once files are being replaced: from there an abort gives no reason.
Var SkoopCopying
Var SkoopDpi

Caption "$(^Name)" ; without NSIS's " Setup"
!define MUI_CUSTOMFUNCTION_GUIINIT SkoopWindow

!macro SkoopScale value out
  IntOp ${out} ${value} * $SkoopDpi
  IntOp ${out} ${out} / 96
!macroend

!macro SkoopPlace control x y width height
  !insertmacro SkoopScale ${x} $1
  !insertmacro SkoopScale ${y} $2
  !insertmacro SkoopScale ${width} $3
  !insertmacro SkoopScale ${height} $4
  System::Call 'user32::SetWindowPos(p ${control}, p 0, i r1, i r2, i r3, i r4, i 0x34)' ; NOZORDER | NOACTIVATE | FRAMECHANGED
!macroend

; Tauri's page order stays; this only replaces what its installation page shows.
!macroundef MUI_PAGE_INSTFILES
!macro MUI_PAGE_INSTFILES
  !define MUI_PAGE_CUSTOMFUNCTION_PRE SkoopBefore
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW SkoopProgress
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE SkoopAfter
  !insertmacro MUI_PAGE_INIT
  ; The white "verifying installer" box, shown when the checksum takes over a
  ; second. Without the dialog NSIS still checks, unseen, and still refuses a
  ; damaged file; CRCCheck off would find it halfway through copying, or crash.
  ; After MUI_PAGE_INIT, which puts the dialog in.
  PERemoveResource "#Dialog" "#111" "ALL"
  !insertmacro MUI_PAGEDECLARATION_INSTFILES
  !insertmacro SkoopFunctions
!macroend

!macro SkoopFunctions
  ; Runs before the first page, and never with /S.
  Function SkoopWindow
    ${If} $PassiveMode <> 1
      StrCpy $SkoopOneClick 1
      ; Passive mode skips every page but the progress.
      StrCpy $PassiveMode 1

      ReadRegStr $0 SHCTX "${UNINSTKEY}" "DisplayVersion"
      ${If} $0 != ""
        nsis_tauri_utils::SemverCompare "${VERSION}" $0
        Pop $1
        ${If} $1 = -1
          MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "${PRODUCTNAME} $0 is installed, which is newer than this installer. Replace it with ${VERSION}?" IDOK +2
          Quit
        ${EndIf}
      ${EndIf}
    ${EndIf}

    ReadRegStr $0 SHCTX "${UNINSTKEY}" "UninstallString"
    ${If} $0 != ""
    ${AndIf} $UpdateMode <> 1
      ; Copy over it: for the same version the reinstall page would run the
      ; uninstaller first, which forgets "start at login".
      StrCpy $SkoopOverInstalled 1
      StrCpy $UpdateMode 1
    ${EndIf}

    System::Call 'user32::GetDpiForWindow(p $HWNDPARENT) i .s'
    Pop $SkoopDpi
    ${If} $SkoopDpi == "error" ; before Windows 10 1607
      StrCpy $SkoopDpi 96
    ${EndIf}

    ; Everything the wizard draws around a page.
    FindWindow $0 "" "" $HWNDPARENT
    ${While} $0 <> 0
      ShowWindow $0 ${SW_HIDE}
      FindWindow $0 "" "" $HWNDPARENT $0
    ${EndWhile}
    SetCtlColors $HWNDPARENT "" ${SKOOP_BACKGROUND}

    ; A title bar in the window's colour: dark buttons from Windows 10 20H1,
    ; the colour itself from Windows 11. Older ones ignore it.
    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4)'
    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 35, *i ${SKOOP_BACKGROUND_BGR}, i 4)'

    ; Windows centred the dialog on its monitor: keep that centre, and add the
    ; frame around the size we want.
    System::Call '*(i, i, i, i) p .r9'
    System::Call 'user32::GetWindowRect(p $HWNDPARENT, p r9)'
    System::Call '*$9(i .r1, i .r2, i .r3, i .r4)'
    System::Call 'user32::GetClientRect(p $HWNDPARENT, p r9)'
    System::Call '*$9(i, i, i .r5, i .r6)'
    System::Free $9
    !insertmacro SkoopScale ${SKOOP_WIDTH} $7
    !insertmacro SkoopScale ${SKOOP_HEIGHT} $8
    IntOp $7 $7 - $5 ; how much wider and taller
    IntOp $8 $8 - $6
    IntOp $3 $3 - $1
    IntOp $3 $3 + $7
    IntOp $4 $4 - $2
    IntOp $4 $4 + $8
    IntOp $7 $7 / 2
    IntOp $8 $8 / 2
    IntOp $1 $1 - $7
    IntOp $2 $2 - $8
    System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i r1, i r2, i r3, i r4, i 0x34)'
  FunctionEnd

  Function SkoopBefore
    ; Tauri removes an MSI install first and returns to its wizard when that is
    ; cancelled. There is no wizard here, and going on would install a second copy.
    ${If} $WixUninstallKey != ""
    ${AndIf} $UninstallExitCode <> 0
      Quit
    ${EndIf}
  FunctionEnd

  Function SkoopProgress
    ; Only the reinstall page was to see an update. From here a missing WebView2
    ; must be installed, which Tauri skips in an update.
    ${If} $SkoopOverInstalled = 1
      StrCpy $UpdateMode 0
    ${EndIf}

    ShowWindow $mui.InstFilesPage.Log ${SW_HIDE}
    ShowWindow $mui.InstFilesPage.ShowLogButton ${SW_HIDE}
    SetCtlColors $mui.InstFilesPage "" ${SKOOP_BACKGROUND}
    !insertmacro SkoopPlace $mui.InstFilesPage 0 0 ${SKOOP_WIDTH} ${SKOOP_HEIGHT}

    ; The logo is the installer's own icon, which NSIS stores as resource 103.
    !insertmacro SkoopScale 112 $3
    System::Call 'kernel32::GetModuleHandle(p 0) p .r1'
    System::Call 'comctl32::LoadIconWithScaleDown(p r1, p 103, i r3, i r3, *p .r2)'
    System::Call 'user32::CreateWindowEx(i 0, w "STATIC", w "", i 0x50000003, i 0, i 0, i 0, i 0, p $mui.InstFilesPage, p 0, p 0, p 0) p .r5' ; WS_CHILD | WS_VISIBLE | SS_ICON
    SendMessage $5 0x0170 $2 0 ; STM_SETICON
    SetCtlColors $5 "" ${SKOOP_BACKGROUND}
    !insertmacro SkoopPlace $5 124 44 112 112

    ; Without its theme the bar takes our colours and loses its bevel.
    System::Call 'uxtheme::SetWindowTheme(p $mui.InstFilesPage.ProgressBar, w " ", w " ")'
    System::Call 'user32::SetWindowLong(p $mui.InstFilesPage.ProgressBar, i -20, i 0)' ; GWL_EXSTYLE
    System::Call 'user32::SetWindowLong(p $mui.InstFilesPage.ProgressBar, i -16, i 0x50000001)' ; WS_CHILD | WS_VISIBLE | PBS_SMOOTH
    SendMessage $mui.InstFilesPage.ProgressBar 0x2001 0 ${SKOOP_TRACK_BGR} ; PBM_SETBKCOLOR
    SendMessage $mui.InstFilesPage.ProgressBar 0x0409 0 ${SKOOP_BAR_BGR} ; PBM_SETBARCOLOR
    !insertmacro SkoopPlace $mui.InstFilesPage.ProgressBar 70 188 220 4

    System::Call 'user32::CreateWindowEx(i 0, w "STATIC", w "", i 0x50000081, i 0, i 0, i 0, i 0, p $mui.InstFilesPage, p 0, p 0, p 0) p .s' ; WS_CHILD | WS_VISIBLE | SS_NOPREFIX | SS_CENTER
    Pop $SkoopLabel
    CreateFont $6 "Segoe UI" 10
    SendMessage $SkoopLabel ${WM_SETFONT} $6 1
    SetCtlColors $SkoopLabel ${SKOOP_FOREGROUND} ${SKOOP_BACKGROUND}
    !insertmacro SkoopPlace $SkoopLabel 24 208 312 60
    SendMessage $SkoopLabel ${WM_SETTEXT} 0 "STR:Installing ${PRODUCTNAME}${U+2026}"
    SendMessage $mui.InstFilesPage.Text ${WM_SETFONT} $6 1
    SetCtlColors $mui.InstFilesPage.Text ${SKOOP_FOREGROUND} ${SKOOP_BACKGROUND}
    System::Call 'user32::SetWindowLong(p $mui.InstFilesPage.Text, i -16, i 0x40000081)' ; SS_NOPREFIX | SS_CENTER
    !insertmacro SkoopPlace $mui.InstFilesPage.Text 24 208 312 60
    ShowWindow $mui.InstFilesPage.Text ${SW_HIDE}
  FunctionEnd

  Function SkoopAfter
    IfAbort 0 done
    ShowWindow $mui.InstFilesPage.ProgressBar ${SW_HIDE}
    ${If} $SkoopCopying = 1
      SendMessage $SkoopLabel ${WM_SETTEXT} 0 "STR:${PRODUCTNAME} was not installed. Close this window and try again."
    ${Else}
      ShowWindow $SkoopLabel ${SW_HIDE}
      ShowWindow $mui.InstFilesPage.Text ${SW_SHOW}
    ${EndIf}
    done:
  FunctionEnd

  ; Before Tauri's WebView2 section, whose downloader draws its own label and bar
  ; across the page unless it finds no progress bar (1004) there. NSIS has the
  ; bar's handle by now and doesn't look it up again.
  Section
    ${IfNot} ${Silent}
      System::Call 'user32::SetWindowLong(p $mui.InstFilesPage.ProgressBar, i -12, i 0)' ; GWL_ID
    ${EndIf}
  SectionEnd
!macroend

; The app keeps running in the tray. Once it is gone its server closes the
; database and exits by itself: only stop that, and its ffmpeg, if it doesn't.
!macro SkoopStop
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  ${If} ${FileExists} "$INSTDIR\skoop.exe"
    ${For} $0 1 20
      ClearErrors
      FileOpen $1 "$INSTDIR\skoop.exe" a ; fails while it runs
      ${IfNot} ${Errors}
        FileClose $1
        ${Break}
      ${EndIf}
      Sleep 250
    ${Next}
    ClearErrors
  ${EndIf}
  ; Passive: whoever agreed to close the app is not asked again for its parts.
  Push $PassiveMode
  StrCpy $PassiveMode 1
  !insertmacro CheckIfAppIsRunning "$INSTDIR\skoop.exe" "${PRODUCTNAME}"
  !insertmacro CheckIfAppIsRunning "$INSTDIR\ffmpeg.exe" "${PRODUCTNAME}"
  !insertmacro CheckIfAppIsRunning "$INSTDIR\ffprobe.exe" "${PRODUCTNAME}"
  Pop $PassiveMode
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro SkoopStop
  ${If} $SkoopOverInstalled = 1
    ; Back to an update: a desktop shortcut someone removed stays removed.
    StrCpy $UpdateMode 1
  ${EndIf}
  StrCpy $SkoopCopying 1
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ${If} $SkoopOneClick = 1
    Call RunMainBinary
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro SkoopStop
!macroend
