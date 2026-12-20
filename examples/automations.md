# Resumen de cada mañana

> A las 8 de lunes a viernes, dime cuándo poner la lavadora, cómo está la A-2 y dónde repostar diésel en Alcalá de Henares.

El agente configura la recurrencia en `Europe/Madrid` si dispone de programador. En cada ejecución llama a `get_daily_briefing` con estos argumentos.

```json
{
  "location": "Alcalá de Henares",
  "province": "Madrid",
  "road": "A-2",
  "fuel_type": "gasoleoA"
}
```

Muestra la franja PVPC, las incidencias y las estaciones por precio. Distingue los datos ausentes de los resultados vacíos. Para Madrid capital, el resumen también incluye eventos gratuitos de hoy.

## Aviso de precio

> Avísame cuando la gasolina 95 baje de 1,40 €/l en el código postal 28028.

El agente acuerda la frecuencia y consulta `find_cheapest_fuel` con `{"postal_code":"28028","fuel_type":"gasolina95"}`. Solo avisa al cruzar el umbral. Si no puede guardar el último estado, explica que podría repetir avisos.
