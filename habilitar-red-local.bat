@echo off
echo ==============================================================
echo  Habilitando puerto 3000 en el Firewall de Windows (Red Local)
echo ==============================================================
echo Si te pide permiso de Administrador, dale que SI.
echo.
netsh advfirewall firewall show rule name="Gestion General (Puerto 3000)" >nul 2>&1
if %errorlevel%==0 (
  echo La regla ya existe en el Firewall.
) else (
  netsh advfirewall firewall add rule name="Gestion General (Puerto 3000)" dir=in action=allow protocol=TCP localport=3000 profile=private,domain
  if %errorlevel%==0 (
    echo Listo! Otras computadoras y celulares en el mismo Wi-Fi ya pueden conectarse.
  ) else (
    echo ERROR: Hace clic derecho sobre este archivo y elegi "Ejecutar como administrador".
  )
)
echo.
pause
