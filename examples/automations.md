# Automation & Tool Examples

All examples use the zero-install `npx -y spain-daily-mcp` entrypoint (Node.js 20 or later). Each provider fails independently: an unavailable source or warning is never an all-clear.

## Daily briefing

For a commuter briefing, call `get_daily_briefing` with selected `modules`:

```json
{"location":"Madrid","modules":["renfe","weather","holidays"],"renfe":{"network":"Madrid","line":"C-5"},"region":"ES-MD"}
```

For official AEMET weather warnings, configure `AEMET_API_KEY` on the server (optional BYOK) and add `"alerts"` to `modules` with `"area":"72"`.

## Standalone tool examples

- **Electricity window optimization (`get_electricity_prices`)**: estimate the energy component of a 3-hour appliance cycle:
  `{"duration_hours":3,"consumption_kwh":4.5}`
- **Nearest or cheapest fuel (`find_cheapest_fuel`)**: rank stations within 5 km by straight-line distance:
  `{"fuel_type":"gasoleoA","latitude":40.42,"longitude":-3.70,"radius_km":5,"sort_by":"distance"}`
- **Live road incidents (`get_dgt_traffic_incidents`)**: check active incidents on a highway or province:
  `{"road":"A-2","province":"Madrid","limit":10}`
- **Weather, air quality & pollen (`get_weather_and_air_quality`)**: check a 5-day forecast and pollen levels:
  `{"location":"Sevilla","days":5}`
- **Madrid cultural agenda (`search_cultural_events`)**: find free weekend events in Madrid:
  `{"city":"Madrid","free_only":true,"query":"teatro","limit":10}`
- **Commuter rail alerts (`get_renfe_alerts`)**: check active Cercanías alerts on a line or network:
  `{"network":"Madrid","line":"C-5","limit":10}`
- **Live Cercanías trains & delays (`get_renfe_trains`)**: check upcoming stops, estimated arrival times, and reported delays/cancellations across any Spanish Cercanías network (Madrid, Barcelona/Rodalies, Valencia, Sevilla, Málaga, Bilbao, Asturias, Cádiz, Murcia/Alicante, Zaragoza, etc.):
  `{"network":"Madrid","line":"C-5","station":"Atocha","delayed_only":false,"limit":10,"timezone":"Europe/Madrid"}`
- **Public holidays & bridges (`get_public_holidays`)**: plan leave around regional holidays (confirm local municipal calendars before booking):
  `{"region":"ES-CT","vacation_days":4}`
- **Official weather warnings (`get_weather_alerts`)**: check active AEMET CAP warnings when `AEMET_API_KEY` is configured on the server:
  `{"area":"72","limit":10}`

## Weekday checks

> On weekdays at 8 am Madrid time, check electricity prices, traffic on the A-2 and diesel prices in Alcalá de Henares.

Use the client's scheduler with `Europe/Madrid` (configured with `npx -y spain-daily-mcp`). On each run, call `get_daily_briefing`:

```json
{"location":"Alcalá de Henares","province":"Madrid","road":"A-2","fuel_type":"gasoleoA"}
```

From a terminal or cron script without an MCP client, invoke the CLI directly:

```bash
echo '{"location":"Alcalá de Henares","province":"Madrid","road":"A-2","fuel_type":"gasoleoA"}' | npx -y spain-daily-mcp call get_daily_briefing -
```

Report the cheapest PVPC window, road incidents, and fuel prices. Flag any missing or errored sources.

## Fuel price alerts

For an alert below €1.40 per litre, call `find_cheapest_fuel` with `{"municipality":"Madrid","fuel_type":"gasolina95"}`. Agree on a polling interval. If the client remembers the previous result, notify only when the price crosses the threshold.

## Live Cercanías delay check

> Check delayed trains on Madrid C-5 or upcoming trains at Barcelona Sants before heading to the station.

From a terminal or scheduled script, invoke `get_renfe_trains` directly via `npx`:

```bash
echo '{"network":"Madrid","line":"C-5","delayed_only":true,"limit":10,"timezone":"Europe/Madrid"}' | npx -y spain-daily-mcp call get_renfe_trains -
```

Or check upcoming arrivals at a specific station across a network:

```bash
echo '{"network":"Barcelona","station":"Sants","limit":10,"timezone":"Europe/Madrid"}' | npx -y spain-daily-mcp call get_renfe_trains -
```
