@echo off
setlocal
set "SRC=%~dp0"
set "DEST=%APPDATA%\Adobe\CEP\extensions\KaraokeCaptions"

if not exist "%SRC%engine\karaoke_engine.py" (
  echo This installer must be run from the extracted KaraokeCaptions folder, not from inside the zip.
  echo Right-click the zip, choose Extract All, then run install_windows.bat from the extracted folder.
  pause
  exit /b 1
)

if /i "%SRC%"=="%DEST%\" (
  echo You are running this from the install location already, so there is nothing to copy.
  echo Just restart Premiere Pro and open Window ^> Extensions ^> Karaoke Captions.
  pause
  exit /b 0
)

echo Installing Karaoke Captions to %DEST%
if not exist "%DEST%" mkdir "%DEST%"
xcopy "%SRC%*" "%DEST%\" /E /I /Y /Q >nul
for %%V in (9 10 11 12 13 14) do reg add "HKCU\Software\Adobe\CSXS.%%V" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul
echo.
echo Done. Nothing was deleted. Restart Premiere Pro, then open Window ^> Extensions ^> Karaoke Captions.
pause
