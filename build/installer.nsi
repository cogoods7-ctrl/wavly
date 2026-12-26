; Wavly installer (NSIS). Built with: makensis build/installer.nsi  (after electron-builder --win --dir)
Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"

!define APPNAME "Wavly"
!define VERSION "1.1.0"
!define PUBLISHER "Wavly"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Wavly"

Name "${APPNAME}"
!ifdef NSIS_WIN32_MAKENSIS
  OutFile "..\dist\Wavly-Setup.exe"
!else
  OutFile "../dist/Wavly-Setup.exe"
!endif
InstallDir "$LOCALAPPDATA\Programs\Wavly"
InstallDirRegKey HKCU "Software\Wavly" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 64
BrandingText "Wavly ${VERSION}"

VIProductVersion "1.1.0.0"
VIAddVersionKey "ProductName" "Wavly"
VIAddVersionKey "CompanyName" "${PUBLISHER}"
VIAddVersionKey "FileDescription" "Wavly Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Copyright (c) 2026 Wavly"

!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Welcome to Wavly"
!define MUI_WELCOMEPAGE_TEXT "Wavly is the music editor made for dance studios.$\r$\n$\r$\nCut songs to competition length on the beat, add count-ins, build mixes, and run your recital - just by telling Wavly what you want.$\r$\n$\r$\nClick Next to continue."
!define MUI_FINISHPAGE_RUN "$INSTDIR\Wavly.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open Wavly now"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Wavly" SecMain
  SetOutPath "$INSTDIR"
  ; close Wavly if it is open, so its files can be updated
  nsExec::Exec 'taskkill /IM Wavly.exe'
  Sleep 1200
  ; replace any previous version's files
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
!ifdef NSIS_WIN32_MAKENSIS
  File /r "..\dist\win-unpacked\*.*"
!else
  File /r "../dist/win-unpacked/*.*"
!endif
  WriteUninstaller "$INSTDIR\Uninstall Wavly.exe"

  CreateShortCut "$SMPROGRAMS\Wavly.lnk" "$INSTDIR\Wavly.exe" "" "$INSTDIR\Wavly.exe" 0
  CreateShortCut "$DESKTOP\Wavly.lnk" "$INSTDIR\Wavly.exe" "" "$INSTDIR\Wavly.exe" 0

  WriteRegStr HKCU "Software\Wavly" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "Wavly"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\Wavly.exe,0"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall Wavly.exe"'
  WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall Wavly.exe" /S'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" "$0"

  ; open .wavly project files with Wavly
  WriteRegStr HKCU "Software\Classes\.wavly" "" "Wavly.Project"
  WriteRegStr HKCU "Software\Classes\Wavly.Project" "" "Wavly Project"
  WriteRegStr HKCU "Software\Classes\Wavly.Project\DefaultIcon" "" "$INSTDIR\Wavly.exe,0"
  WriteRegStr HKCU "Software\Classes\Wavly.Project\shell\open\command" "" '"$INSTDIR\Wavly.exe" "%1"'
  ; "Edit with Wavly" on audio files
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\audio\shell\Wavly" "" "Edit with Wavly"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\audio\shell\Wavly" "Icon" "$INSTDIR\Wavly.exe,0"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\audio\shell\Wavly\command" "" '"$INSTDIR\Wavly.exe" "%1"'
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
SectionEnd

Section "Uninstall"
  Delete "$SMPROGRAMS\Wavly.lnk"
  Delete "$DESKTOP\Wavly.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "Software\Wavly"
  DeleteRegKey HKCU "Software\Classes\Wavly.Project"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\audio\shell\Wavly"
  ReadRegStr $0 HKCU "Software\Classes\.wavly" ""
  StrCmp $0 "Wavly.Project" 0 +2
    DeleteRegKey HKCU "Software\Classes\.wavly"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
SectionEnd
