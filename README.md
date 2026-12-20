# BancoFamily · Panel de control familiar
Todo en una sola carpeta. Sube el CONTENIDO a la raíz del repositorio (incluido `.nojekyll`).

## Acceso: solo huella
La web no usa contraseña ni Google. La primera vez, "Activar con huella" crea una sesión privada de Supabase ligada a ESE teléfono y registra tu huella; luego cada apertura pide la huella.

## Supabase
1. SQL Editor: pega y ejecuta `schema.sql`.
2. Authentication → Sign In / Providers: **activa "Allow anonymous sign-ins"**; desactiva Email y Google.
3. Sube los archivos a GitHub y abre la web desde el teléfono.

## IMPORTANTE
Tus datos quedan ligados a la sesión de este teléfono. Si borras los datos del navegador, desinstalas la app o cambias de teléfono, NO podrás recuperarlos desde otro lado. Usa **Respaldo** (descarga un .json) con frecuencia y **Restaurar** para volver a cargarlo. Guarda el archivo en un lugar seguro: contiene tus finanzas.
