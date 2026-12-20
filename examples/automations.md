# Daily briefing

> On weekdays at 8 am Madrid time, check electricity prices, traffic on the A-2 and diesel prices in Alcalá de Henares.

Use the client's scheduler with `Europe/Madrid`. On each run, call `get_daily_briefing`.

```json
{"location":"Alcalá de Henares","province":"Madrid","road":"A-2","fuel_type":"gasoleoA"}
```

Report the cheapest PVPC window, road incidents and fuel prices. Flag missing sources.

## Fuel price alerts

For an alert below €1.40 per litre, call `find_cheapest_fuel` with `{"municipality":"Madrid","fuel_type":"gasolina95"}`. Agree on a polling interval. If the client can remember the previous result, notify only when the price crosses the threshold.
