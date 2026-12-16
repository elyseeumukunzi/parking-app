# MUSESU Parking

Mobile app (Expo / React Native, also runs on web) for parking attendants, plus a small PHP + MariaDB JSON API.
Attendants check vehicles in and out, search a plate, and collect unpaid debts. Admins manage users,
locations and categories, run reports, and send bulk SMS to clients.

## Repository layout

- `api.php`, `lib.php` - the whole backend (single `?endpoint=` router, bearer-token auth).
- `config.example.php` - copy to `config.php` (gitignored) with DB and SMS settings.
- `.htaccess` - passes the Authorization header to PHP and blocks `config.php`, `*.sql` and `*.md`. Targets Apache 2.4 with a 2.2 fallback. Disable directory listing in your host panel (cPanel) instead of via `.htaccess`.
- `migrations/` - SQL migrations (`2026-12-08-overhaul.sql`).
- `tests/api_smoke.php` - end-to-end API smoke test.
- `app/` - Expo Router screens (`(auth)`, `(tabs)`, `admin`); `components/`, `lib/` (API client, i18n, config), `constants/`.
- `docs/` - design spec and plans.

## Local setup

1. Install XAMPP (PHP 8.2, MariaDB) and place this repo in `htdocs/parking-app`.
2. Create the database (e.g. `parking-app`), import your base schema/data, then run the migration:
   `mysql -u root parking-app < migrations/2026-12-08-overhaul.sql`
3. `cp config.example.php config.php` and fill in the DB credentials. Keep `sms_enabled` false locally
   (SMS then runs as a dry run and only writes to `sms_log`). Set `mista_key` and `sms_enabled` true only on production.
4. The API is then at `http://localhost/parking-app/api.php?endpoint=...`.

## Smoke test

```
php tests/api_smoke.php
```

It uses the local database (creating and removing its own test rows) and must end with `ALL PASS`.

## Running the app

```
npm install
npx expo start        # press w for web, or scan the QR code with Expo Go
npx tsc --noEmit      # type check
npx expo lint
```

The app talks to production by default (`lib/config.ts`). To test against your local XAMPP from a phone on
the same Wi-Fi, create `.env.local` (gitignored) with
`EXPO_PUBLIC_API_URL=http://<LAN-IP>/parking-app/api.php?endpoint=` and restart `npx expo start`.

## Building the APK

Builds use EAS (`eas.json`; the `preview` and `production` profiles both produce an APK):

```
npm install -g eas-cli
eas login
eas build -p android --profile production
```

Download the APK from the EAS build page and install it on the phones. The `android:build` script in
`package.json` needs a prebuilt `android/` folder (`npx expo prebuild`), which this repo does not keep.

## Release checklist

1. Rotate the DB password and the Mista API key (both are in git history).
2. Back up the production database.
3. Run `migrations/2026-12-08-overhaul.sql` on production.
4. Upload `api.php`, `lib.php`, `config.php` (created on the server from `config.example.php`) and `.htaccess`.
5. Build the APK. EAS builds skip the gitignored `.env.local`, so they use production. For a local build (`npm run android:build`), delete or rename `.env.local` first.
6. Verify `GET /config.php` returns 403 on the server.
7. Install the new APK on every attendant's phone the same day (old apps do not speak the new API).
8. Confirm the host runs PHP >= 8.2 (`mysqli::execute_query`).
9. Confirm user id 1 is the intended admin after the migration (`SELECT id,name,email,role FROM users`).
10. `display_errors` must be Off in production.

Notes:

- The migration merges vehicles whose plates collide after normalization (parkings are repointed to the lowest id,
  the most recent phone is kept, extra vehicle rows are deleted). Back up the database first.
- If the `Authorization` header does not reach PHP under FastCGI, add `CGIPassAuth On` to `.htaccess`.
