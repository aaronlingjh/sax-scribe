@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion

echo ============================================
echo   Sax Scribe - Windows Local Launcher
echo ============================================
echo.

cd /d "%~dp0"

:: Prefer Python 3.11 (required by basic-pitch + SheetSage2)
set PY=
where py >nul 2>&1 && (
    py -3.11 --version >nul 2>&1 && set PY=py -3.11
)
if "%PY%"=="" (
    where python >nul 2>&1 && set PY=python
)
if "%PY%"=="" (
    echo [错误] 找不到 Python。请先安装 Python 3.11:
    echo https://www.python.org/downloads/release/python-3119/
    echo 安装时记得勾选 "Add Python to PATH"。
    pause
    exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
    echo [1/3] 正在创建虚拟环境 .venv ...
    %PY% -m venv .venv
    if errorlevel 1 (
        echo [错误] 创建虚拟环境失败，请确认已安装 Python 3.11。
        pause
        exit /b 1
    )
    call .venv\Scripts\activate.bat
    python -m pip install --upgrade pip "setuptools<81" wheel

    echo.
    echo [2/3] 检测显卡并安装 PyTorch ...
    nvidia-smi >nul 2>&1
    if not errorlevel 1 (
        echo 检测到 NVIDIA GPU，安装 CUDA 加速版 PyTorch...
        pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu124
    ) else (
        echo 未检测到 NVIDIA GPU，安装 CPU 版 PyTorch...
        pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu
    )

    echo.
    echo [3/3] 安装 Sax Scribe 依赖（首次可能需要几分钟）...
    pip install -r requirements.txt
) else (
    call .venv\Scripts\activate.bat
)

echo.
echo ============================================
echo   Sax Scribe 已启动！
echo   电脑浏览器打开: http://localhost:8000
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /R /C:"IPv4"') do (
    set IP=%%a
    set IP=!IP: =!
    echo   手机浏览器打开 (同一 Wi-Fi): http://!IP!:8000
)
echo   (如果手机连不上，请在 Windows 防火墙允许端口 8000)
echo ============================================
echo.

uvicorn app:app --host 0.0.0.0 --port 8000
pause
