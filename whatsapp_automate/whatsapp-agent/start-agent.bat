@echo off
cd /d "%~dp0"
echo Starting WhatsApp Ollama Agent...
node index.js >> logs\startup.log 2>&1
