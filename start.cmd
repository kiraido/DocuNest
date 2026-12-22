@echo off
setlocal
cd /d "%~dp0"
set "PY=.venv\Scripts\python.exe"
if not exist "%PY%" (
  python -m venv .venv || goto fail
)
"%PY%" -c "import flask, waitress, pymupdf, httpx" >nul 2>&1
if errorlevel 1 (
  echo Installing DocuNest dependencies...
  "%PY%" -m pip install -r requirements.txt || goto fail
)
"%PY%" run.py
if errorlevel 1 goto fail
exit /b 0
:fail
echo DocuNest failed to start. Check Python 3.11+, dependencies and port 18623.
pause
exit /b 1
