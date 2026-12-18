@echo off
cd /d "%~dp0"
if not exist projects\MarketPlace-Scraper\main.py git clone https://github.com/Cogxioms/MarketPlace-Scraper.git projects\MarketPlace-Scraper || goto failed
if not exist projects\faceBook-Group-Scraper-\main.py git clone https://github.com/Cogxioms/faceBook-Group-Scraper-.git projects\faceBook-Group-Scraper- || goto failed
if not exist .venv\Scripts\python.exe (
  echo Setting up for the first time...
  py -3 -m venv .venv || python -m venv .venv || goto failed
)
if not exist .venv\installed (
  .venv\Scripts\python -m pip install -r requirements.txt || goto failed
  .venv\Scripts\python -m playwright install chromium || goto failed
  echo ok> .venv\installed
)
.venv\Scripts\python server.py
if errorlevel 1 goto failed
exit /b 0
:failed
echo Something went wrong. Read the message above.
pause
exit /b 1
