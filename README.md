# package-watch

Reads the official package catalogues of telecom operators every day and sends what it finds to
alldatapackages.com, which updates changed packages, adds new ones and archives packages that
are no longer offered — automatically, with version history.

- `readers/<operator>.mjs` — one reader per operator (see `SCHEMA.md` for the output format).
- `run.mjs` — `node run.mjs stc mobily zain` reads and saves `out/<operator>.json`;
  add `--post` to send the readings to the website (`WATCH_URL`, `WATCH_TOKEN`).
- `.github/workflows/daily.yml` — runs every day at 05:30 Saudi time: STC, Mobily and Zain (Saudi Arabia); stc, Ooredoo and Virgin Mobile (Kuwait). Zain Kuwait (`readers/zain-kuwait.mjs`) blocks connections from outside the Gulf, so it runs by hand from a Gulf connection.

Safety: a section that could not be read changes nothing; a package is archived only after it has
been missing on 3 daily checks in a row; unusual price jumps or many changes at once are applied
only after they repeat on 3 daily checks.
