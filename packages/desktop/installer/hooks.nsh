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
; 1 when that is over an installed version.
Var SkoopOverInstalled
Var SkoopDpi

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
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW SkoopProgress
  !insertmacro MUI_PAGE_INIT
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
      ReadRegStr $0 SHCTX "${UNINSTKEY}" "UninstallString"
      ${If} $0 != ""
      ${AndIf} $UpdateMode <> 1
        ; Copy over it: for the same version the reinstall page would run the
        ; uninstaller first, which forgets "start at login".
        StrCpy $SkoopOverInstalled 1
        StrCpy $UpdateMode 1
      ${EndIf}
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
    SendMessage $HWNDPARENT ${WM_SETTEXT} 0 "STR:${PRODUCTNAME}"

    ; A title bar in the window's colour: dark buttons from Windows 10 20H1,
    ; the colour itself from Windows 11. Older ones ignore it.
    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4)'
    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 35, *i ${SKOOP_BACKGROUND_BGR}, i 4)'

    ; Centred on the primary screen, the frame added around the size we want.
    System::Call '*(i, i, i, i) p .r9'
    System::Call 'user32::GetWindowRect(p $HWNDPARENT, p r9)'
    System::Call '*$9(i .r1, i .r2, i .r3, i .r4)'
    System::Call 'user32::GetClientRect(p $HWNDPARENT, p r9)'
    System::Call '*$9(i, i, i .r5, i .r6)'
    IntOp $3 $3 - $1
    IntOp $3 $3 - $5
    IntOp $4 $4 - $2
    IntOp $4 $4 - $6
    !insertmacro SkoopScale ${SKOOP_WIDTH} $5
    !insertmacro SkoopScale ${SKOOP_HEIGHT} $6
    IntOp $3 $3 + $5
    IntOp $4 $4 + $6
    System::Call 'user32::SystemParametersInfo(i 0x30, i 0, p r9, i 0)' ; SPI_GETWORKAREA
    System::Call '*$9(i .r1, i .r2, i .r5, i .r6)'
    System::Free $9
    IntOp $1 $1 + $5
    IntOp $1 $1 - $3
    IntOp $1 $1 / 2
    IntOp $2 $2 + $6
    IntOp $2 $2 - $4
    IntOp $2 $2 / 2
    System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i r1, i r2, i r3, i r4, i 0x34)'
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
    System::Call 'uxtheme::SetWindowTheme(p $mui.InstFilesPage.ProgressBar, w "", w "")'
    System::Call 'user32::SetWindowLong(p $mui.InstFilesPage.ProgressBar, i -20, i 0)' ; GWL_EXSTYLE
    System::Call 'user32::SetWindowLong(p $mui.InstFilesPage.ProgressBar, i -16, i 0x50000001)' ; WS_CHILD | WS_VISIBLE | PBS_SMOOTH
    SendMessage $mui.InstFilesPage.ProgressBar 0x2001 0 ${SKOOP_TRACK_BGR} ; PBM_SETBKCOLOR
    SendMessage $mui.InstFilesPage.ProgressBar 0x0409 0 ${SKOOP_BAR_BGR} ; PBM_SETBARCOLOR
    !insertmacro SkoopPlace $mui.InstFilesPage.ProgressBar 70 188 220 4

    CreateFont $6 "Segoe UI" 10
    SendMessage $mui.InstFilesPage.Text ${WM_SETFONT} $6 1
    SetCtlColors $mui.InstFilesPage.Text ${SKOOP_FOREGROUND} ${SKOOP_BACKGROUND}
    System::Call 'user32::SetWindowLong(p $mui.InstFilesPage.Text, i -16, i 0x50000081)' ; WS_CHILD | WS_VISIBLE | SS_NOPREFIX | SS_CENTER
    !insertmacro SkoopPlace $mui.InstFilesPage.Text 24 208 312 60
    SendMessage $mui.InstFilesPage.Text ${WM_SETTEXT} 0 "STR:Installing ${PRODUCTNAME}${U+2026}"
  FunctionEnd
!macroend

; The app keeps running in the tray, and its server and that one's ffmpeg hold
; files open for a while after it: stop them all, the app first or it would
; start the server again.
!macro SkoopStop
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  !insertmacro CheckIfAppIsRunning "$INSTDIR\skoop.exe" "${PRODUCTNAME}"
  !insertmacro CheckIfAppIsRunning "$INSTDIR\ffmpeg.exe" "${PRODUCTNAME}"
  !insertmacro CheckIfAppIsRunning "$INSTDIR\ffprobe.exe" "${PRODUCTNAME}"
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro SkoopStop
  ${If} $SkoopOverInstalled = 1
    ; Back to an update: a desktop shortcut someone removed stays removed.
    StrCpy $UpdateMode 1
  ${EndIf}
  DetailPrint "Installing ${PRODUCTNAME}${U+2026}"
  SetDetailsPrint listonly ; not a line per file
!macroend

!macro NSIS_HOOK_POSTINSTALL
  SetDetailsPrint both
  ${If} $SkoopOneClick = 1
    Call RunMainBinary
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro SkoopStop
!macroend
