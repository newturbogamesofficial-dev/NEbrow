@echo off
setlocal
cd /d "%~dp0"

if not exist "node_modules\electron\dist\electron.exe" (
  echo [ERROR] node_modules\electron\dist\electron.exe not found. Run npm install first.
  pause
  exit /b 1
)

set OUT=build\NEbrow-win

if exist "%OUT%" rmdir /s /q "%OUT%"
mkdir "%OUT%"

echo Copying Electron runtime...
xcopy "node_modules\electron\dist" "%OUT%" /E /I /Q /Y >nul

echo Copying app files...
mkdir "%OUT%\resources\app"
for %%F in (main.js preload.js index.html renderer.js styles.css package.json avatar.png icon.ico) do (
  if exist "%%F" (
    copy /Y "%%F" "%OUT%\resources\app\" >nul
  ) else (
    echo [WARN] %%F not found, skipped
  )
)

ren "%OUT%\electron.exe" NEbrow.exe

echo.
echo Done: %OUT%\NEbrow.exe
echo Now open nebrow.iss in Inno Setup and press F9 to build the installer.
pause
