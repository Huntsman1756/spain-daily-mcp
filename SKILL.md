---
name: spain-daily-mcp
description: Consulta el tiempo, el precio de la luz, las gasolineras, el tráfico y la agenda cultural de Madrid.
---

# Spain Daily MCP

Conserva las preferencias en el agente solo cuando el usuario lo solicite. Pregunta por municipio y provincia si faltan para una consulta local. Evita pedir la dirección exacta.

- Para un resumen de hoy llama a `get_daily_briefing` con `location`, `province` y, si procede, `road` y `fuel_type`. Madrid es el valor predeterminado. Solo Madrid capital incluye agenda municipal gratuita.
- Para una pregunta concreta usa la herramienta específica. En `find_cheapest_fuel` puedes acotar por `postal_code`. El orden refleja precio, no distancia.
- Respeta la fecha, las unidades y las fuentes de la respuesta. Comunica los avisos de cobertura y los fallos parciales. Si faltan datos, evita inferir que no hay incidencias.
- Programa avisos únicamente si el agente dispone de programador y el usuario los ha pedido. Consulta de nuevo los datos en cada ejecución.

## Instalación

Desde el repositorio con Node.js 20 o posterior, ejecuta `npm ci` y `npm run build`. Registra `node` con la ruta absoluta de `dist/index.js` como argumento en el cliente MCP por stdio. Conserva los demás servidores. Para HTTP consulta el [README](README.md).

## Verificación y uso por terminal

Comprueba que `node dist/index.js tools` incluye `get_daily_briefing` y verifica la misma herramienta en el cliente tras recargarlo. Sin cliente MCP, ejecuta `node dist/index.js call get_daily_briefing -` y envía `{"location":"Alcalá de Henares","province":"Madrid","fuel_type":"gasoleoA"}` por la entrada estándar. Lee `structuredContent` cuando está disponible y comprueba `isError`.
