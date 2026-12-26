@echo off
setlocal enabledelayedexpansion
title Analog Horror Studio - PC EXE Builder

echo ========================================================
echo   Analog Horror Studio - Windows Executable Builder
echo ========================================================
echo.

echo [1/3] Installing Python dependencies...
pip install pyinstaller flask flask-cors browser-use edge-tts moviepy google-genai pillow
if errorlevel 1 (
    echo [ERROR] Failed to install dependencies. Make sure Python and pip are in PATH.
    pause
    exit /b 1
)

echo.
echo [2/3] Ensuring Chromium binary is ready for browser-use...
python -m playwright install chromium

echo.
echo [3/3] Packaging AnalogHorrorStudio.exe with PyInstaller...
pyinstaller --onefile --name AnalogHorrorStudio pc_agent.py
if errorlevel 1 (
    echo [ERROR] PyInstaller build failed.
    pause
    exit /b 1
)

echo.
echo ========================================================
echo   Build complete: dist\AnalogHorrorStudio.exe
echo   Launch it to start the local agent on localhost:5000
echo ========================================================
pause
