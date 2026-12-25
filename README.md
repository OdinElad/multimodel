# Tahazit: Weather Forecast

A free, open-source weather app that compares forecasts from five numerical weather models side by side (ECMWF, GFS, ICON, UKMO, Météo-France) and shows where they agree or disagree.

**Live app:** https://odinelad.github.io/multimodel/

## Features
- Median of all models, with outlier detection
- Storm, heavy-rain and wind alerts based on model consensus
- 7-day forecast with a model agreement score per day, hourly table and comparison chart
- Everyday answers: laundry, running, watering the garden, what to wear, driving conditions and more, each one can be shown or hidden
- Rain radar for Israel: the last hour as measured and the next hour as forecast (Israel Meteorological Service), on a full-screen map with relief, roads and towns, with one line that says about when rain starts or stops at your place
- More layers on the same map: temperature, wind and agreement between the models beside each town for the next five days, waves along the coast, official warnings by region, satellite clouds and lightning
- The map also opens for places in the Moscow region, with the layers whose sources cover it: temperature, wind, agreement, satellite clouds and lightning. It says in words what is not there (rain radar, official warnings and waves)
- Sea conditions (off by default, only near the sea): wave height and water temperature
- Notifications: unusual weather, rain starting or stopping, and a daily summary of the topics you choose, with quiet hours
- Which model was most accurate near you in the last week, checked against a real station
- Nearby station observation (Israel Meteorological Service in Israel, METAR worldwide)
- 14 languages, metric or imperial units, saved per user
- Installable as a web app (PWA), works offline with the last saved forecast

## Data sources and attribution
- Weather data by [Open-Meteo.com](https://open-meteo.com/), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The data is processed by this app: medians, averages, agreement scores and alerts are derived from it, and units are converted. Open-Meteo does not endorse this project.
- Place search: Open-Meteo Geocoding API, based on GeoNames (CC BY 4.0).
- Observations in Israel: Israel Meteorological Service (IMS). The IMS is not responsible for the data or its use, and is not a party to its publication in this app.
- Rain radar and radar forecast: Israel Meteorological Service, on the same terms. The images are shown in the app's own colours, with softened edges. The map under them is ours, made from public data (USGS, NOAA, GSHHG, Natural Earth): [map/CREDITS.md](map/CREDITS.md).
- Sea conditions: Open-Meteo Marine API (E.U. Copernicus Marine Service, ECMWF, NOAA, DWD). An estimate, less accurate near the coast.
- Official warnings on the map: Israel Meteorological Service, on the same terms.
- Satellite clouds and lightning: contains modified EUMETSAT Meteosat data, from the open map service [EUMETView](https://view.eumetsat.int/). Coloured by this app.
- Font: [Heebo](https://github.com/OdedEzer/heebo), SIL Open Font License, served from `fonts/`.
- Observations elsewhere: NOAA Aviation Weather Center (METAR), public domain.

## Structure
- `src/` the source of the app; `python3 build.py` puts it together into `index.html` (the whole app: HTML, CSS, JS) and `version.json`
- `server/api.php` small proxy for station observations, radar images and official warnings (runs on PHP hosting, keeps API tokens private, caches results)
- `server/alerts_cron.php`, `server/alerts_lib.php`, `server/subscribe.php` the notifications
- `server/rules.json` thresholds, cards and topics shared by the app and the server
- `tests/` run on every pull request: `node tests/*.test.js`, `sh tests/*.sh`, and Playwright (`node tests/*.pw.js`)
- `server/config.example.php` copy to `config.php` next to `api.php` and add the IMS token

Forecasts are computer model output and do not replace official warnings from your national weather service.

Built by Elad Elimelech. Free, no ads, non-commercial.
