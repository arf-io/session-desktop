!macro preInit
  ; This macro is inserted at the beginning of the NSIS .OnInit callback
  ; Check Windows version and enforce minimum Windows 10 requirement
  ${If} ${AtLeastWin10}
    ; Windows 10 or later - continue with installation
    Goto continue_install
  ${Else}
      MessageBox MB_OK|MB_ICONSTOP "This application requires Windows 10 or later.$\r$\n$\r$\nYour Windows version is not supported.$\r$\n$\r$\nPlease upgrade to Windows 10 or later to continue."
      Abort "Windows version requirement not met"
  ${EndIf}

  continue_install:
  ; Continue with normal installation process
!macroend

!ifndef BUILD_UNINSTALLER
  Function AddToStartup
    CreateShortCut "$SMSTARTUP\${PRODUCT_FILENAME}.lnk" "$INSTDIR\${PRODUCT_FILENAME}.exe" ""
  FunctionEnd

  ; Using the readme setting as an easy way to add an add to startup option
  !define MUI_FINISHPAGE_SHOWREADME
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "Start ${PRODUCT_NAME} when Windows starts"
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION AddToStartup
!endif

!macro customUnInstall
  ; Custom uninstall macro
  ; This runs during the uninstallation process
  ; Only our own shortcut: "Session.lnk" belongs to Session.
  Delete "$SMSTARTUP\${PRODUCT_FILENAME}.lnk"
!macroend

; The folder of the program must not be the folder of the messages, nor lie in it or around it: an
; update and the uninstaller remove the program's folder with everything in it. Both have the same name,
; so choosing "AppData\Roaming" in the window would be enough. Everything in there is refused.
!macro refusePlaceOfMessages PLACE
  Push $R7
  Push $R8
  Push $R9
  ; for "all users" $APPDATA is another folder; the messages always lie in the one of the person
  SetShellVarContext current
  StrCpy $R8 "$APPDATA\"
  ${If} $installMode == "all"
    SetShellVarContext all
  ${EndIf}
  StrCpy $R7 "${PLACE}\"
  ; the beginning of the one against the whole of the other, both ways; == does not look at the case
  StrLen $R9 $R8
  StrCpy $R9 $R7 $R9
  ${If} $R9 == $R8
    StrCpy $R9 "refuse"
  ${Else}
    StrLen $R9 $R7
    StrCpy $R9 $R8 $R9
    ${If} $R9 == $R7
      StrCpy $R9 "refuse"
    ${EndIf}
  ${EndIf}
  ${If} $R9 == "refuse"
    MessageBox MB_OK|MB_ICONSTOP "${PRODUCT_NAME} cannot be installed in this folder, because your messages are kept there and an update would delete them.$\r$\n$\r$\nPlease start the installation again and choose another folder. Nothing was changed." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  Pop $R9
  Pop $R8
  Pop $R7
!macroend

; A silent installation takes the folder from /D= and shows no page.
!macro customInit
  ${If} ${Silent}
    !insertmacro refusePlaceOfMessages "$INSTDIR"
  ${EndIf}
!macroend

; After the page with the folder, before anything is removed or written. It never shows a page itself.
!macro customPageAfterChangeDir
  Page custom checkPlaceOfProgram
  Function checkPlaceOfProgram
    ; the packaging tool adds the name of the program afterwards, where it is missing (instFilesPre)
    ${StrContains} $0 "${APP_FILENAME}" $INSTDIR
    ${If} $0 == ""
      !insertmacro refusePlaceOfMessages "$INSTDIR\${APP_FILENAME}"
    ${Else}
      !insertmacro refusePlaceOfMessages "$INSTDIR"
    ${EndIf}
    Abort
  FunctionEnd
!macroend
