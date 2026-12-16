# MUSESU Parking App Overhaul: Design

Date: 2026-12-08
Status: approved in chat, pending written-spec review

## Goal

Fix all known bugs in the MUSESU parking app and turn it into a professional, easy-to-use
tool for parking attendants and admins. Attendants check vehicles in and out quickly;
clients receive SMS receipts; admins manage staff, locations, prices, reports and bulk SMS.

## Decisions (from the user)

| Topic | Decision |
|---|---|
| Old APKs | Require tokens now. All attendants install the new APK on release day. |
| Schema changes | Allowed, delivered as one idempotent SQL migration the user runs on prod. |
| Language | Kinyarwanda by default, English toggle in Settings. |
| Pricing | Price per category, set by admins, prefilled and editable at check-in. |
| New features | Active parkings list, debt payment, admin management, bulk SMS. |
| Git | Nothing is committed unless the user asks. |

## Current state (summary)

- Expo 53 / React Native 0.79 / expo-router / react-native-paper / axios / AsyncStorage.
- `api.php`: one mysqli file, `?endpoint=` routing, no auth, secrets committed.
- Mista.io SMS (`https://api.mista.io/sms`, sender `E-Notifier`).
- Local dev DB: XAMPP MySQL database `parking-app` (root, no password) mirrors prod.

## Bugs fixed by this work

1. `remove_parking` never saves the departure date.
2. `remove_parking` binds `payment_status` as integer (`'ssis'`).
3. Add-parking sends `payment_status` / `arrival_date`, API reads `status` / `date`;
   category default `'Car'` is invalid; location has no default.
4. Search reads `arrival_date` / `departure_date` / `category`; API returns
   `arrival_dates` / `departure_dates` / `category_id`.
5. Signup uses a hardcoded LAN URL.
6. Stats and reports filter on `v.client_id` instead of `p.user_id`.
7. Report `to_date` filters on empty `departure_dates`.
8. `remove_parking` returns non-JSON and the app ignores the result.
9. Logout keeps `userId`.
10. Settings buttons do nothing; `isAdmin` is hardcoded.
11. Secrets (DB password, Mista key) are in source; the API has no auth or rate limit.

## Architecture

### Backend files

| File | Purpose | In git |
|---|---|---|
| `api.php` | Entry point and router; endpoint handlers. URL unchanged. | yes |
| `lib.php` | DB connection, JSON responses, input reading, auth, role checks, plate/phone/date normalization, SMS sending. | yes |
| `config.php` | DB credentials, Mista key, `sms_enabled`, token lifetime. | no (gitignored) |
| `config.example.php` | Template for `config.php` with placeholder values. | yes |
| `migrations/2026-12-08-overhaul.sql` | Idempotent schema migration. | yes |
| `tests/api_smoke.php` | CLI smoke test against local XAMPP. | yes |

`message.php` is deleted (test script containing the API key).

### Database migration

The migration must be safe to run twice (check `information_schema` before each
`ALTER`, or use `IF NOT EXISTS` where MariaDB supports it).

- `users`: add `role ENUM('admin','attendant') NOT NULL DEFAULT 'attendant'`,
  `active TINYINT(1) NOT NULL DEFAULT 1`, `phone VARCHAR(20) NULL`,
  `failed_logins INT NOT NULL DEFAULT 0`, `locked_until DATETIME NULL`.
  Set `role='admin'` for user id 1.
- `categories`: add `price DECIMAL(10,2) NOT NULL DEFAULT 200`.
- `locations`: existing `status` column is the active flag (1 active, 0 disabled).
- `parkings`: make `departure_dates` nullable; add `paid_at DATETIME NULL`,
  `paid_by INT NULL`; add indexes on `vehicle_id`, `(parking_status, location_id)`,
  `user_id`, `arrival_dates`. Backfill `paid_at = created_at` for rows already paid.
  Date and time columns stay `varchar` to protect existing prod data; all new writes
  use `Y-m-d` and `H:i:s`.
- `vehicles`: add index on `plate_number`; normalize existing plates to uppercase
  with no spaces.
- `personal_access_tokens`: reused for login tokens (`tokenable_type='user'`,
  `token` = sha256 of the random token, `expires_at` = now + 30 days).
- New table `sms_log(id, user_id, kind ENUM('receipt','debt','bulk'), recipients INT,
  message TEXT, response TEXT, created_at)`.

### API contract

- All endpoints: `POST api.php?endpoint=<name>`, JSON body.
- All endpoints except `login` need `Authorization: Bearer <token>`.
- Success: `{"success": true, "data": ...}`. Error: `{"success": false, "error": "<message>"}`
  with status 400 (validation), 401 (no or bad token), 403 (role), 404, 409 (conflict),
  423 (locked), 500.
- CORS headers include `Authorization`; `OPTIONS` returns 204.
- All SQL uses prepared statements.

| Endpoint | Role | Input | Output / behavior |
|---|---|---|---|
| `login` | public | email, password | token, user {id, name, email, role}. 5 failures lock the account 15 min. Inactive users rejected. |
| `logout` | any | - | Deletes the current token. |
| `me` | any | - | Current user. |
| `update_profile` | any | name?, phone?, current_password + new_password? | Updated user. |
| `categories` | any | - | id, name, price. |
| `locations` | any | include_inactive? (admin) | id, location, description, status. |
| `checkin` | any | plate, category_id, phone?, location_id, charges, payment_status | Creates vehicle if new, updates phone if given, rejects (409) if plate already active. Server sets arrival date/time and `user_id`; sets `paid_at/paid_by` when paid. |
| `active_parkings` | any | location_id? | Active parkings with plate, category, phone, location, arrival, charges, payment status. |
| `checkout` | any | parking_id, payment_status, phone? | Sets status `completed`, departure date/time (server time), payment fields; updates vehicle phone if given; sends receipt SMS; returns `{parking, unpaid_total, sms: {sent, error?}}`. |
| `vehicle_history` | any | plate | Vehicle, parkings (newest first), paid_total, unpaid_total, unpaid_count. |
| `pay_debt` | any | plate, phone? | Marks all unpaid parkings of the plate paid (`paid_at`, `paid_by`), sends debt receipt SMS, returns amount collected. |
| `today_stats` | any | location_id? | Attendant: own records. Admin: all. Totals: entries, active, paid count, unpaid count, revenue collected today (by `paid_at`), busiest hour, per-location active counts. |
| `users_list` | admin | - | id, name, email, phone, role, active. |
| `user_save` | admin | id?, name, email, phone?, role, active, password? | Create (password required) or update. An admin cannot demote or disable themself. |
| `location_save` | admin | id?, location, description?, status | Create or update. |
| `category_save` | admin | id, price (and name?) | Update price. |
| `report` | admin | from_date?, to_date?, user_id?, location_id? | Rows plus summary (entries, completed, active, paid/unpaid counts and amounts, collected revenue) and per-attendant breakdown. Dates filter on `arrival_dates`. |
| `bulk_sms_preview` | admin | location_id? | Count of distinct valid client phones (vehicles with a phone; with location, those that parked there). |
| `bulk_sms_send` | admin | location_id?, message | Sends to the same set; logs to `sms_log`; returns sent and failed counts. |

### SMS

- Phone normalization: strip non-digits; `07XXXXXXXX` becomes `2507XXXXXXXX`; a phone is valid
  only as `2507` + 8 digits.
- Messages are built with `json_encode`, never string concatenation.
- `sms_enabled=false` in config: nothing is sent, and the call is logged and reported as a dry run.
- An SMS failure never rolls back the parking update; the app shows a warning.
- Receipt text (Kinyarwanda) includes plate, date, today's charge, payment status, and remaining debt.

### App structure

- `app/_layout.tsx`: PaperProvider with brand theme, AuthProvider, LanguageProvider;
  redirects to `/(auth)/login` when there is no token, and to `/(tabs)` when there is one.
- `lib/api.ts`: axios instance (base URL from `app/config.tsx`, bearer token, unwraps
  `{success,data}`, throws readable errors, logs out on 401).
- `lib/auth.tsx`: token + user in AsyncStorage; `login`, `logout`, `user`, `isAdmin`.
- `lib/i18n.tsx`: `rw` and `en` string tables, `t(key)`, language saved in AsyncStorage.
- `lib/format.ts`: `formatRwf`, `formatDate`, `normalizePlate`, `normalizePhone`.
- `constants/theme.ts`: Paper MD3 theme (one brand color, light theme).
- Remove the Expo template leftovers that become unused.

Screens:

| Screen | Content |
|---|---|
| `(auth)/login` | Branded login. Signup and splash removed. |
| `(tabs)/index` Home | Greeting, today stat cards, location filter chips, active parkings list with pull-to-refresh. Tapping an entry opens the checkout sheet: paid/unpaid choice, phone prefilled, confirm. Shows the SMS result. |
| `(tabs)/add-parking` Check-in | Category chips with price, editable amount, plate input (uppercase, no spaces), phone (prefilled for a known plate), location chips from the API (last choice remembered), paid/unpaid toggle, one large submit button. Form resets after success. |
| `(tabs)/search` Search | Plate search, vehicle summary, debt banner with "Pay all unpaid" (confirm dialog), history list with status badges. Active entries can be checked out here too. |
| `(tabs)/settings` Settings | Profile, password change, language toggle, logout. Admin section links: Users, Locations, Prices, Reports, Bulk SMS. |
| `admin/users` | List; add/edit dialog (name, email, phone, role, active, password). |
| `admin/locations` | List; add/edit dialog; active toggle. |
| `admin/prices` | Category price editor. |
| `admin/reports` | Date range, attendant and location filters, summary cards, per-attendant breakdown, rows. |
| `admin/bulk-sms` | Location filter, message box with character count, recipient count preview, confirm dialog, result. |

Admin routes check `isAdmin` and redirect otherwise; the API enforces roles regardless.

## Error handling

- API: every handler validates input and returns 400 with a message; DB errors return 500
  with a generic message (detail goes to `error_log`).
- App: every request shows a loading state; errors appear in a Snackbar using the API
  message; buttons are disabled while a request runs to prevent double submits.

## Testing

- `php tests/api_smoke.php` runs against `http://localhost/parking-app/api.php` with the
  local `parking-app` DB and `sms_enabled=false`. It covers login, the lockout, a 401 without
  a token, a 403 for attendants on admin endpoints, check-in, duplicate check-in (409),
  active list, checkout (departure date saved, payment status stored as text), history
  totals, debt payment, today stats, report filters, and the bulk SMS preview and dry-run send.
- App: `npx tsc --noEmit` and `npx expo lint` pass; screens checked in Expo web.
- The user tests the release APK on a phone.

## Release steps (user)

1. Rotate the DB password and Mista API key (both are in git history).
2. Back up the prod DB, run the migration, create `config.php` on the server.
3. Upload `api.php`, `lib.php`, `config.php`.
4. Build and install the new APK for all attendants the same day.

## Out of scope

Offline mode, payments through mobile money, duration-based pricing, iOS build,
push notifications.
