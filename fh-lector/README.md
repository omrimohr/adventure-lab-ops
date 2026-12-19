# FH lector (separate, read-only FareHarbor reader)

Standalone Apps Script project, NOT the ops project. The ops app will ask it for data with `READER_KEY`.

Setup (Omri):
1. script.google.com → New project → name "FH lector". Paste `Code.gs`; Project Settings → show `appsscript.json` and paste it.
2. Project Settings → Script Properties: `FH_USER`, `FH_PASS` (user "Ops app lector", Group "Ops app – lectura"), `FH_COMPANY` = thegaiaexperience, `READER_KEY` = a long random text.
3. Run `probarLogin`, then `probarManifest` (accept the permission prompt). Results go to the Execution log.
4. Only if both work: Deploy → New deployment → Web app (execute as me, anyone) and give Claude the URL (not the key).

Only GET requests to the paths in `READ_PATHS` are sent. The login flow in `login_()` is a first version and may need adjusting after the first test.
