@echo off
cd /d "%~dp0"
echo ===================================================
echo  Synchronisation du site avec GitHub + Vercel
echo ===================================================
echo.

git add -A
git commit -m "Mise a jour du %date% %time%"
git push

echo.
echo ---------------------------------------------------
echo  Deploiement en production (Vercel)...
echo ---------------------------------------------------
vercel --prod

echo.
echo ===================================================
echo  Termine. Ferme cette fenetre ou appuie sur une touche.
echo ===================================================
pause
