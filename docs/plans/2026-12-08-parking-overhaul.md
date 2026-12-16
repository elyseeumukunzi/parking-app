# MUSESU Parking App Overhaul Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix every known bug and rebuild the parking app into a secure, bilingual, role-based tool with active-parking checkout, debt payment, admin management and bulk SMS.

**Architecture:** PHP backend stays behind `api.php?endpoint=` (same URL) with helpers in `lib.php` and secrets in a gitignored `config.php`; bearer tokens live in the existing `personal_access_tokens` table. The Expo app gets an auth/i18n/toast foundation in `lib/`, a shared API client, reusable parking components, and admin screens under `app/admin/`.

**Tech Stack:** PHP 8.2 + mysqli, MariaDB 10.4 locally (prod engine unknown, so SQL must also run on MySQL 5.7/8), Expo 53, React Native 0.79, expo-router 5, react-native-paper 5 (MD3), axios, AsyncStorage, date-fns.

**Spec:** `docs/specs/2026-12-08-parking-overhaul-design.md`. Read it first; this plan does not repeat its endpoint table.

## Global Constraints

- Do not run `git commit` or `git push`. The user commits manually.
- No new npm or composer dependencies.
- All SQL uses prepared statements; no string-built SQL with user input.
- Timezone: `date_default_timezone_set('Africa/Kigali')` in `lib.php`.
- Dates written as `Y-m-d`, times as `H:i:s`.
- Plates: uppercase, all whitespace and dashes removed, before every read and write.
- Phones: valid only as `2507` + 8 digits after normalization; otherwise treated as no phone.
- Every API response: `{"success":true,"data":...}` or `{"success":false,"error":"..."}`.
- Local test environment: `http://localhost/parking-app/api.php`, DB `parking-app`, user `root`, empty password, `sms_enabled => false`.
- UI copy: every visible string goes through `t('key')` with both `rw` and `en` entries.
- Brand color `#0F766E` (teal); light theme only.
- PHP CLI prints harmless "Module openssl already loaded" warnings; ignore them.

## Review Focus

1. Plate typed as `raa 123b`, `RAA-123B`, `RAA123B` must hit the same vehicle (Task 3 test `plate_normalization`).
2. Double-tapping check-in must not create two active parkings (Task 3 test `duplicate_checkin_409`; Task 7 disables the button while pending).
3. Phones like `0788 123 456`, `+250788123456`, `788123456`, `12345` (Task 2 test `phone_normalization`).
4. A disabled user or deleted token must get 401 on the next call, and the app must return to login (Task 2 test `disabled_user_401`; Task 5 401 handler).
5. Checkout of an already completed parking, or negative or non-numeric charges, must be rejected (Task 3 tests `checkout_twice_409`, `bad_charges_400`).

---

## File Map

| File | Responsibility | Task |
|---|---|---|
| `migrations/2026-12-08-overhaul.sql` | Idempotent schema migration | 1 |
| `config.example.php`, `config.php` (gitignored) | Secrets and switches | 2 |
| `lib.php` | DB, responses, input, auth, normalization, SMS | 2 |
| `api.php` | Router and endpoint handlers | 2–4 |
| `tests/api_smoke.php` | CLI smoke test with seed and cleanup | 2–4 |
| `lib/types.ts` | Shared TS types matching API shapes | 5 |
| `lib/api.ts` | axios client | 5 |
| `lib/auth.tsx` | AuthProvider, `useAuth` | 5 |
| `lib/i18n.tsx` | LanguageProvider, `useT` | 5 |
| `lib/toast.tsx` | ToastProvider, `useToast` | 5 |
| `lib/format.ts` | Formatting helpers | 5 |
| `constants/theme.ts` | Paper theme | 5 |
| `components/StatCard.tsx`, `components/ParkingCard.tsx`, `components/CheckoutDialog.tsx` | Shared UI | 6 |
| `app/(tabs)/*`, `app/(auth)/login.tsx`, `app/admin/*` | Screens | 5–10 |

## Shared API shapes (authoritative for Tasks 3–10)

```ts
// lib/types.ts
export type Role = 'admin' | 'attendant';
export interface User { id: number; name: string; email: string; phone: string | null; role: Role; active: boolean; }
export interface Category { id: number; name: string; price: number; }
export interface Location { id: number; location: string; description: string | null; status: number; }
export type PayStatus = 'paid' | 'unpaid';
export interface Parking {
  id: number; plate_number: string; category_id: number; category: string | null; phone: string | null;
  location_id: number; location: string | null; arrival_date: string; arrival_time: string;
  departure_date: string | null; departure_time: string | null; parking_status: 'active' | 'completed';
  payment_status: PayStatus; charges: number; user_id: number | null; attendant: string | null;
}
export interface SmsResult { sent: boolean; dry_run: boolean; error?: string; }
export interface CheckoutResult { parking: Parking; unpaid_total: number; sms: SmsResult; }
export interface VehicleHistory {
  vehicle: { id: number; plate_number: string; phone: string | null; category_id: number } | null;
  parkings: Parking[]; paid_total: number; unpaid_total: number; unpaid_count: number;
}
export interface PayDebtResult { amount: number; count: number; sms: SmsResult; }
export interface TodayStats {
  total_entries: number; active_entries: number; paid_entries: number; unpaid_entries: number;
  revenue: number; busiest_hour: string | null; locations: { id: number; location: string; active: number }[];
}
export interface ReportResult {
  rows: Parking[];
  summary: { total_entries: number; completed_entries: number; active_entries: number; paid_entries: number;
             unpaid_entries: number; paid_amount: number; unpaid_amount: number; collected: number };
  by_attendant: { user_id: number; name: string; entries: number; paid_amount: number; unpaid_amount: number }[];
}
```

PHP builds `Parking` with one shared SQL select (`parking_select()` in `api.php`): it aliases
`arrival_dates AS arrival_date`, `departure_dates AS departure_date`, joins `vehicles`,
`categories`, `locations`, `users`, and casts `charges` to a float in PHP.

---

### Task 1: Database migration

**Files:**
- Create: `migrations/2026-12-08-overhaul.sql`

**Interfaces:**
- Produces: the columns, indexes and `sms_log` table listed in the spec, "Database migration" section.

- [ ] **Step 1: Back up the local DB**

Run: `/c/xampp/mysql/bin/mysqldump.exe -u root parking-app > "$SCRATCH/parking-app-backup.sql"` (scratchpad dir).
Expected: file size > 0.

- [ ] **Step 2: Write the migration**

Make every `ALTER`/`CREATE INDEX` conditional with this pattern, because prod may be MySQL, which lacks `ADD COLUMN IF NOT EXISTS`:

```sql
SET @s = IF((SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'role') = 0,
  'ALTER TABLE users ADD COLUMN role ENUM(''admin'',''attendant'') NOT NULL DEFAULT ''attendant''',
  'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;
```

Indexes use the same pattern against `information_schema.STATISTICS`. `sms_log` uses `CREATE TABLE IF NOT EXISTS`. The data updates are naturally idempotent:
- `UPDATE users SET role='admin' WHERE id=1`
- `UPDATE vehicles SET plate_number = UPPER(REPLACE(REPLACE(plate_number,' ',''),'-',''))`
- `UPDATE parkings SET paid_at = created_at WHERE payment_status='paid' AND paid_at IS NULL`
- `MODIFY departure_dates VARCHAR(255) NULL` is safe to repeat.

- [ ] **Step 3: Run it twice**

Run: `/c/xampp/mysql/bin/mysql.exe -u root parking-app < migrations/2026-12-08-overhaul.sql` twice.
Expected: both runs exit 0 with no error.

- [ ] **Step 4: Verify**

Run: `mysql -u root parking-app -e "SHOW COLUMNS FROM users; SHOW COLUMNS FROM categories; SHOW COLUMNS FROM parkings; SHOW TABLES LIKE 'sms_log'; SELECT id, role FROM users;"`
Expected: `users` shows role, active, phone, failed_logins, locked_until; `categories.price` exists; `parkings` shows paid_at and paid_by, and `departure_dates` has Null=YES; `sms_log` exists; user 1 is admin.

---

### Task 2: Backend core: config, lib, router, auth endpoints, test harness

**Files:**
- Create: `config.example.php`, `config.php`, `lib.php`, `tests/api_smoke.php`
- Modify: `api.php` (replace wholesale; old endpoints are removed except as reimplemented in Tasks 3–4), `.gitignore` (add `config.php`)
- Delete: `message.php`

**Interfaces:**
- Consumes: Task 1 schema.
- Produces (`lib.php`):
  - `config(): array` returns the array from `config.php`, loaded once.
  - `db(): mysqli` is a shared connection with `utf8mb4` and `MYSQLI_REPORT_ERROR|MYSQLI_REPORT_STRICT`.
  - `ok(mixed $data = null): never` and `fail(string $error, int $code = 400): never` echo JSON and exit.
  - `input(): array` decodes the JSON body (`[]` when empty or invalid).
  - `auth_user(): array` reads `Authorization: Bearer`, checks `sha256` against `personal_access_tokens` (not expired, user active), updates `last_used_at`, and returns the user `['id','name','email','phone','role','active']`; otherwise `fail('Unauthorized',401)`. Use `$_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? getallheaders()` because Apache can strip the header.
  - `require_admin(array $user): void` fails 403 unless the role is admin.
  - `normalize_plate(string $p): string`
  - `normalize_phone(?string $p): ?string` returns `2507XXXXXXXX` or null.
  - `money(mixed $v): ?float` returns a float ≥ 0 or null when invalid.
  - `sms_send(array $phones, string $message, string $kind, int $userId): array` returns `['sent'=>int,'failed'=>int,'dry_run'=>bool,'error'=>?string]`. It posts to `https://api.mista.io/sms` once per phone with `json_encode(['recipient'=>..,'sender_id'=>config sms_sender,'type'=>'plain','message'=>..])`, sets a 15 s curl timeout, and writes one `sms_log` row per call. When `sms_enabled` is false it sends nothing and returns `dry_run=true` with `sent` equal to the count. Mark the per-recipient loop with `// ponytail: one HTTP call per recipient; batch if Mista supports multi-recipient and bulk lists grow past a few hundred`.
- Produces (`config.php` keys): `db_host, db_user, db_pass, db_name, mista_key, sms_sender ('E-Notifier'), sms_enabled (bool), token_days (30)`. The local values are root, an empty password and `parking-app`. Copy the real Mista key from the old `api.php` into the local `config.php` only; `config.example.php` holds placeholders.
- Produces (`api.php`): CORS headers (`Authorization` allowed, `OPTIONS` returns 204); `$ep = $_GET['endpoint'] ?? ''`; `login` is public; every other endpoint calls `auth_user()` first; an unknown endpoint returns 404. Catch `Throwable` around dispatch: `error_log` the detail and `fail('Server error', 500)`.
- Endpoints in this task: `login`, `logout`, `me`, `update_profile` (spec table).
  - Login lockout: after 5 failures, set `locked_until = NOW() + 15 min` and return 423 while locked; reset the counter on success.
- Produces (`tests/api_smoke.php`):
  - `call(string $ep, array $body = [], ?string $token = null): array` returns `[int $status, ?array $json]`.
  - `check(bool $cond, string $name): void` prints `PASS name` or `FAIL name`, then counts.
  - Exit code 1 if anything failed, and print `ALL PASS` otherwise.
  - Seed at start, using `config()` for DB access via `require __DIR__.'/../lib.php'`:
    - delete users with emails ending in `@test.local`, and their tokens;
    - delete vehicles whose plates start with `TST`, and their parkings;
    - insert `admin@test.local` (role admin) and `att@test.local` (role attendant), both with password `secret123`.

- [ ] **Step 1: Write the test harness and the auth tests**

Tests:
- `login_ok`: 200, token present, `user.role == 'admin'`.
- `login_bad_password_401`.
- `no_token_401`: `me` without a token.
- `me_ok`.
- `lockout_423`: 5 bad passwords for `att@test.local`, then a correct password gets 423; afterwards reset via SQL `UPDATE users SET failed_logins=0, locked_until=NULL`.
- `phone_normalization`: call `normalize_phone` directly. The input `'0788 123 456'`, `'+250788123456'` and `'788123456'` cases all give `'250788123456'`; `'12345'` gives null; null gives null.
- `plate_fn`: `normalize_plate(' raa-123 b ') === 'RAA123B'`.
- `disabled_user_401`: log in as the attendant, set `active=0` via SQL, `me` returns 401, then set `active=1`.
- `logout_revokes`: `logout`, then `me` with the same token returns 401.
- `update_profile_password`: wrong `current_password` returns 400; the right one returns 200; a login with the new password works; then restore it.

- [ ] **Step 2: Run and see it fail**

Run: `/c/xampp/php/php.exe tests/api_smoke.php`
Expected: FAIL lines (endpoints do not exist yet).

- [ ] **Step 3: Implement `config.example.php`, `config.php`, `lib.php`, the new `api.php` router and the auth endpoints; delete `message.php`; add `config.php` to `.gitignore`**

- [ ] **Step 4: Run until it passes**

Run: `/c/xampp/php/php.exe tests/api_smoke.php`
Expected: `ALL PASS`, exit 0.

- [ ] **Step 5: Check that secrets are out of tracked files**

Run: `git grep -n -E "<old-db-password-prefix>|<old-db-user>" -- . ':!config.php'`
Expected: no output.

---

### Task 3: Parking endpoints

**Files:**
- Modify: `api.php`, `tests/api_smoke.php`

**Interfaces:**
- Consumes: Task 2 `lib.php` functions and the test harness.
- Produces endpoints: `categories`, `locations`, `checkin`, `active_parkings`, `checkout`, `vehicle_history`, `pay_debt`, `today_stats`. Shapes follow "Shared API shapes" above. Also produces `parking_select(): string` (the shared SELECT ... FROM ... JOIN fragment) and `parking_row(array $r): array` (casts types).
- Rules:
  - `checkin`:
    - the plate is required and must be 3–12 characters after normalization;
    - `category_id` and `location_id` must exist, and the location must be active;
    - `charges` goes through `money()` and fails 400 when null;
    - `payment_status` must be `paid` or `unpaid`;
    - an active parking for the same plate returns 409 with error `Vehicle already parked`;
    - a new vehicle gets `client_id` = current user id;
    - a valid phone updates `vehicles.phone`;
    - `user_id` = current user; `paid_at=NOW()` and `paid_by` = current user when paid;
    - returns the new `Parking`.
  - `checkout`:
    - the parking must exist, else 404;
    - a parking that is not active returns 409;
    - set `departure_dates=date('Y-m-d')`, `departure_time=date('H:i:s')`, `parking_status='completed'` and `payment_status`;
    - when it becomes paid and `paid_at` is null, set `paid_at` and `paid_by`;
    - the phone is the input phone if valid, else the vehicle phone; a valid input phone also updates `vehicles.phone`;
    - compute `unpaid_total` for the vehicle after the update;
    - send the receipt SMS when a phone exists, else return `sms = {sent:false, dry_run:false, error:'No phone'}`.
  - `pay_debt` marks all unpaid parkings of the plate (any status) paid with `paid_at`/`paid_by`, and returns 400 `No debt` when there is none. Send the debt SMS when a phone exists.
  - `today_stats`:
    - `total_entries`, `active_entries`, `paid_entries` and `unpaid_entries` cover parkings with `arrival_dates = today`;
    - `revenue` = sum of charges with `DATE(paid_at) = today`;
    - `busiest_hour` is formatted `"HH:00 - HH:00"`, or null;
    - `locations` = active locations with their count of `parking_status='active'` parkings;
    - attendants see only their own records (`p.user_id` for entries and the active counts; `paid_by` for revenue); admins see all;
    - the optional `location_id` filters everything.
  - `locations` returns active locations only, unless the caller is an admin who sent `include_inactive: true`.
- SMS copy (exact):
  - Receipt: `"MUSESU Ltd Parking: Ikinyabiziga {plate} gisohotse le {d/m/Y H:i}. Igiciro: {charges} RWF ({Cyishyuwe|Ntikirishyurwa}). Ideni risigaye: {unpaid_total} RWF. Murakoze, mugende amahoro."`
  - Debt: `"MUSESU Ltd Parking: Twakiriye {amount} RWF y'ideni ry'ikinyabiziga {plate} le {d/m/Y H:i}. Nta deni risigaye. Murakoze."`
  - Amounts are formatted with `number_format($v, 0, '.', ',')`.

- [ ] **Step 1: Add the failing tests** (as the attendant unless noted)
  - `categories_list`: 3 rows, each with a numeric `price`.
  - `checkin_ok`: plate `'tst 001'`, so data `plate_number == 'TST001'` and status active.
  - `plate_normalization`: `vehicle_history` with `'TST-001'` returns 1 parking.
  - `duplicate_checkin_409`: check in `'TST001'` again.
  - `bad_charges_400`: charges `-5` and `'abc'`.
  - `active_list_contains`.
  - `checkout_ok`: `departure_date == date('Y-m-d')`, `payment_status === 'unpaid'` (a string, not 0), `sms.dry_run === true` when a phone was given.
  - `checkout_twice_409`.
  - `history_totals`: check in and check out `TST002` twice unpaid at 200 each, so `unpaid_total == 400` and `unpaid_count == 2`.
  - `pay_debt_ok`: amount 400; history then shows `unpaid_total == 0`.
  - `pay_debt_none_400`.
  - `today_stats_scoped`: the attendant's `total_entries` counts only their own parkings. Insert one parking for the admin, and the attendant's count does not change.

- [ ] **Step 2: Run** `php tests/api_smoke.php`. Expected: the new tests FAIL.

- [ ] **Step 3: Implement the endpoints in `api.php`**

- [ ] **Step 4: Run** `php tests/api_smoke.php`. Expected: `ALL PASS`.

---

### Task 4: Admin endpoints

**Files:**
- Modify: `api.php`, `tests/api_smoke.php`

**Interfaces:**
- Consumes: Task 3 `parking_select()`, `parking_row()`; Task 2 `require_admin`, `sms_send`.
- Produces endpoints: `users_list`, `user_save`, `location_save`, `category_save`, `report`, `bulk_sms_preview`, `bulk_sms_send` (spec table; `ReportResult` shape above).
- Rules:
  - `user_save`:
    - a unique email (409 on conflict);
    - a password of at least 6 characters, required on create;
    - the role must be `admin` or `attendant`;
    - an admin editing themself cannot change their role or set `active=0` (400 `Cannot demote or disable yourself`);
    - setting `active=0` deletes that user's tokens.
  - `report`:
    - filters on `arrival_dates BETWEEN from AND to` (each optional, validated `Y-m-d`), `p.user_id` and `p.location_id`;
    - `collected` = sum of charges where `paid_at` falls in the same range;
    - rows are ordered newest first and capped at 1000 (`// ponytail: row cap, paginate when a range exceeds 1000`).
  - Bulk recipients: distinct valid normalized phones from `vehicles` (with `location_id`: only vehicles with a parking at that location).
  - `bulk_sms_send`: the message is required, at most 459 characters (3 SMS parts), else 400; it uses `kind='bulk'`.

- [ ] **Step 1: Add the failing tests**
  - `admin_only_403`: the attendant calls `users_list`.
  - `users_list_ok`.
  - `user_create_ok`, then `user_dup_email_409`.
  - `self_demote_400`.
  - `disable_user_revokes`: disable the created user; their token returns 401.
  - `category_price_save`: set the price to 300, `categories` shows 300, restore it.
  - `location_save_ok`: create a location; set it inactive; `locations` (attendant) excludes it; delete it via SQL in cleanup.
  - `report_filters`: the report for the attendant, from today to today, includes the TST rows, `summary.total_entries >= 3`, and `by_attendant` holds the attendant.
  - `bulk_preview_count`: `recipients >= 1` after a check-in with phone `0788000001`.
  - `bulk_send_dry_run`: `dry_run == true`, and `sms_log` gains one row of kind bulk.
  - `bulk_too_long_400`.

- [ ] **Step 2: Run.** Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: `ALL PASS`.

---

### Task 5: App foundation and login

**Files:**
- Create: `lib/types.ts` (content above), `lib/api.ts`, `lib/auth.tsx`, `lib/i18n.tsx`, `lib/toast.tsx`, `lib/format.ts`, `constants/theme.ts`
- Modify: `app/_layout.tsx`, `app/(auth)/login.tsx`, `app/(tabs)/_layout.tsx`, `app/config.tsx` (keep `API_BASE_URL`; add a commented local URL `http://<LAN-IP>/parking-app/api.php?endpoint=`), `app/+not-found.tsx` (use Paper `Text`)
- Delete: `app/(auth)/splash.tsx`, `app/(auth)/signup.tsx`, `app/(auth)/reports.tsx` (replaced in Task 10), `components/Collapsible.tsx`, `ExternalLink.tsx`, `HelloWave.tsx`, `ParallaxScrollView.tsx`, `ThemedText.tsx`, `ThemedView.tsx`, `components/ui/IconSymbol*.tsx`, `assets/images/*react-logo*`, `hooks/useThemeColor.ts`, `constants/Colors.ts`. Grep for importers first; none may remain.

**Interfaces:**
- `lib/api.ts`:
  - `api<T>(endpoint: string, body?: object): Promise<T>` POSTs to `CONFIG.API_BASE_URL + endpoint` with a bearer token from the auth store and returns `data`;
  - on `success:false` it throws `ApiError` (message = server `error`, `status`);
  - on 401 it calls the registered `onUnauthorized()`;
  - network failure throws `ApiError` with message `t('errors.network')`-equivalent English fallback `'Network error'`;
  - `setAuthToken(token: string | null)` and `setOnUnauthorized(fn)` are module-level setters.
- `lib/auth.tsx`:
  - `AuthProvider`;
  - `useAuth(): { user: User | null; ready: boolean; isAdmin: boolean; login(email, password): Promise<void>; logout(): Promise<void>; setUser(u: User): void }`;
  - storage keys `auth.token` and `auth.user`;
  - on start it restores both, then calls `me` to refresh, and logs out on 401.
- `lib/i18n.tsx`:
  - `LanguageProvider`;
  - `useT(): { t(key: StrKey, vars?: Record<string, string | number>): string; lang: 'rw' | 'en'; setLang(l): void }`;
  - `strings = { rw: {...}, en: {...} }` with `en` typed `Record<keyof typeof strings.rw, string>`, so a missing key is a TS error;
  - `{name}` placeholder substitution;
  - storage key `lang`, default `rw`.
  - Later tasks add their keys here.
- `lib/toast.tsx`: `ToastProvider`; `useToast(): { show(msg: string, kind?: 'info' | 'error' | 'success'): void }` renders one Paper `Snackbar`.
- `lib/format.ts`:
  - `formatRwf(n: number): string` returns `"1,200 RWF"`;
  - `formatDate(d: string): string`: `"2026-12-08"` becomes `"08/12/2026"`;
  - `formatTime(t: string): string`: `"14:05:33"` becomes `"14:05"`;
  - `normalizePlate(s: string): string` (same rule as PHP);
  - `errorMessage(e: unknown): string`.
- `constants/theme.ts`: `theme` = `MD3LightTheme` with primary `#0F766E`, `roundness: 3`.
- Root `app/_layout.tsx`:
  - order: `PaperProvider` > `LanguageProvider` > `AuthProvider` > `ToastProvider` > `Stack`;
  - the gate uses `useSegments()`: a user not ready shows a spinner; no user outside `(auth)` goes to `/(auth)/login`; a user inside `(auth)` goes to `/(tabs)`;
  - Stack screens: `(auth)` and `(tabs)` without a header, `admin` with a header.
- Tabs `app/(tabs)/_layout.tsx`:
  - MaterialCommunityIcons from `@expo/vector-icons`: `home-variant`, `car-arrow-right`, `magnify`, `cog`;
  - titles come from `t()`; keep `HapticTab` and `TabBarBackground`.
- Login screen: brand header (`MUSESU Parking`, tagline from `t`), email, password with a show/hide eye, submit disabled while pending, error toast, and a language switch chip on the login screen.

- [ ] **Step 1: Implement the files above**
- [ ] **Step 2: Typecheck** — Run: `npx tsc --noEmit`. Expected: no errors. (The two existing `unknown` errors disappear with the rewritten files.)
- [ ] **Step 3: Lint** — Run: `npx expo lint`. Expected: no errors.
- [ ] **Step 4: Web check**
  - Run `npx expo start --web --port 8081` in the background. Point `app/config.tsx` at `http://localhost/parking-app/api.php?endpoint=` for local verification (set it back before finishing the task).
  - Open it in Chrome via claude-in-chrome.
  - Expected:
    - the login screen renders;
    - logging in with `admin@test.local` / `secret123` reaches the tabs;
    - reloading keeps you logged in;
    - deleting the token row in the DB and reloading returns you to login.
  - If the browser tools are unavailable, report that and skip; do not fake the result.

---

### Task 6: Shared components and the Home screen

**Files:**
- Create: `components/StatCard.tsx`, `components/ParkingCard.tsx`, `components/CheckoutDialog.tsx`
- Modify: `app/(tabs)/index.tsx`, `lib/i18n.tsx` (keys)

**Interfaces:**
- Consumes: `api`, `useT`, `useToast`, `format`, and the types from Task 5.
- Produces:
  - `StatCard({ label: string; value: string | number; icon: string; color?: string })`
  - `ParkingCard({ parking: Parking; onPress?: () => void; showDate?: boolean })` shows the plate in large monospace-style text, category, location, arrival time, a charge chip, a paid/unpaid badge (green `#15803D` / red `#B91C1C`) and an active/completed badge.
  - `CheckoutDialog({ parking: Parking | null; onDismiss(): void; onDone(r: CheckoutResult): void })` is a Paper `Portal` + `Dialog` with:
    - a summary;
    - a paid/unpaid `SegmentedButtons` (default = current status);
    - a phone input prefilled from `parking.phone`;
    - a confirm button disabled while pending.

    It calls `checkout`, then toasts success, or a warning toast `t('checkout.smsFailed')` when `sms.sent` is false and not a dry run.
- Home:
  - a greeting with the user's name;
  - a 2×2 grid of `StatCard` (entries, active, unpaid, revenue);
  - location filter chips (All + `TodayStats.locations` with active counts);
  - a `FlatList` of `active_parkings` (filtered) with `RefreshControl`;
  - tapping a card opens `CheckoutDialog`;
  - `onDone` refreshes both stats and the list;
  - an empty state with an icon;
  - `useFocusEffect` refreshes on tab focus.

- [ ] **Step 1: Implement**
- [ ] **Step 2:** `npx tsc --noEmit` and `npx expo lint`. Expected: clean.
- [ ] **Step 3: Web check**
  - Check in a `TST` plate via a curl call to the API.
  - Expected: it appears on Home; checking it out through the dialog removes it from the list; the stats update.

---

### Task 7: Check-in screen

**Files:**
- Modify: `app/(tabs)/add-parking.tsx`, `lib/i18n.tsx`

**Interfaces:**
- Consumes: `categories`, `locations`, `vehicle_history`, `checkin`; `normalizePlate`.
- Behavior:
  - Category chips with name and price, required, with no preselection until loaded; selecting one sets the amount to its price.
  - Plate input: `autoCapitalize="characters"`, value shown normalized.
  - On plate blur (at least 3 characters), call `vehicle_history`:
    - prefill the phone and category when the vehicle exists;
    - show an info line with the existing debt;
    - show an error line when it is already active.
  - Location chips are remembered in AsyncStorage `lastLocationId`; the paid/unpaid `SegmentedButtons` defaults to paid.
  - Submit:
    - disabled until plate, category, location and amount are valid, and while pending;
    - on success, toast, reset plate and phone (keep location and category), and focus the plate.
  - A 409 shows the server message.

- [ ] **Step 1: Implement**
- [ ] **Step 2:** tsc + lint clean.
- [ ] **Step 3: Web check**
  - Expected:
    - the check-in succeeds;
    - a second check-in of the same plate shows "already parked";
    - a known plate prefills the phone.

---

### Task 8: Search and debt payment

**Files:**
- Modify: `app/(tabs)/search.tsx`, `lib/i18n.tsx`

**Interfaces:**
- Consumes: `vehicle_history`, `pay_debt`, `ParkingCard`, `CheckoutDialog`.
- Behavior:
  - Search bar (Paper `Searchbar`, submit on enter or button).
  - Vehicle header with plate, phone and paid total.
  - A red debt banner when `unpaid_total > 0` shows the amount and count, plus a "Pay all" button. The button opens a confirm dialog with the amount and an optional phone, calls `pay_debt`, toasts, and reloads.
  - The history list of `ParkingCard` with `showDate`; active cards open `CheckoutDialog`.
  - An empty state when not found.

- [ ] **Step 1: Implement**
- [ ] **Step 2:** tsc + lint clean.
- [ ] **Step 3: Web check**
  - Expected: a plate with two unpaid parkings shows a 400 RWF debt; "Pay all" clears it.

---

### Task 9: Settings and admin management screens

**Files:**
- Modify: `app/(tabs)/settings.tsx`, `lib/i18n.tsx`
- Create: `app/admin/_layout.tsx` (a Stack that redirects non-admins to `/(tabs)`), `app/admin/users.tsx`, `app/admin/locations.tsx`, `app/admin/prices.tsx`

**Interfaces:**
- Consumes: `useAuth` (`setUser` after a profile update), `update_profile`, `users_list`, `user_save`, `locations` (`include_inactive: true`), `location_save`, `categories`, `category_save`.
- Settings:
  - a profile card (name, phone, save);
  - a password card (current, new, confirm; new is at least 6 characters and must match);
  - language `SegmentedButtons` (Kinyarwanda / English);
  - an admin `List.Section` with links to Users, Locations, Prices, Reports (`/admin/reports`) and Bulk SMS (`/admin/bulk-sms`);
  - logout with a confirm dialog.
- Users:
  - a list with role and active badges;
  - a FAB to add;
  - tapping opens an edit dialog (name, email, phone, role segmented, active switch, password: required on create, optional on edit).
- Locations: a list with active switches; a FAB to add; a tap to edit the name and description.
- Prices: one row per category with a numeric input and a save button per row.

- [ ] **Step 1: Implement**
- [ ] **Step 2:** tsc + lint clean.
- [ ] **Step 3: Web check** as admin:
  - create an attendant;
  - log out and log in as them: the admin section is hidden, and `/admin/users` redirects;
  - log back in as admin: change a price, and it shows on Check-in;
  - switch the language: the tab titles change.

---

### Task 10: Reports and bulk SMS screens

**Files:**
- Create: `app/admin/reports.tsx`, `app/admin/bulk-sms.tsx`
- Modify: `lib/i18n.tsx`

**Interfaces:**
- Consumes: `report`, `users_list`, `locations`, `bulk_sms_preview`, `bulk_sms_send`, `StatCard`, `ParkingCard`.
- Reports:
  - range chips: Today, 7 days, This month, Custom;
  - Custom uses `@react-native-community/datetimepicker` on native, and on web a `TextInput` accepting `YYYY-MM-DD` (`Platform.OS === 'web'`);
  - attendant and location dropdown chips (Paper `Menu`);
  - a "Generate" button;
  - summary `StatCard`s (entries, completed, paid amount, unpaid amount, collected);
  - a per-attendant table;
  - a rows list of `ParkingCard` with `showDate`.
- Bulk SMS:
  - location chips (All + each);
  - the recipient count loads on change via `bulk_sms_preview`;
  - a message `TextInput` (multiline) with a counter `n/459` and the SMS part count (`ceil(n/153)`, 1 if n ≤ 160);
  - "Send" is disabled when empty or 0 recipients;
  - a confirm dialog states the count;
  - the result toast shows sent/failed (and "dry run" when applicable).

- [ ] **Step 1: Implement**
- [ ] **Step 2:** tsc + lint clean.
- [ ] **Step 3: Web check**
  - Expected: today's report shows the TST rows and matching totals; the bulk preview count is at least 1; a send in dry run reports success.

---

### Task 11: Final verification and cleanup

**Files:**
- Modify: any file with findings; `app/config.tsx` (confirm the prod URL is restored); `README.md` (replace the Expo template text with: setup, `config.php`, migration, smoke test, build, and release steps from the spec).

- [ ] **Step 1:** `php tests/api_smoke.php` gives `ALL PASS`; `npx tsc --noEmit` and `npx expo lint` are clean.
- [ ] **Step 2: Security review**
  - Run: `git grep -n -E "<old-db-password-prefix>|<old-db-user>|192\.168\."`. Expected: no output.
  - Confirm every endpoint except `login` calls `auth_user()`, and every admin endpoint calls `require_admin()`.
- [ ] **Step 3: Leftover scan**
  - Run: `git grep -n -E "user_report|remove_parking|get_parking|list_users|save_parking|AsyncStorage.getItem\('userId'\)" app components lib`.
  - Expected: no output.
- [ ] **Step 4: End-to-end web walk-through**
  - Flow: login, check in, Home list, checkout, search, pay debt, report, bulk dry run, logout.
  - Record a GIF `parking_overhaul_e2e.gif` if the browser tools are available.
- [ ] **Step 5:** Write a short release checklist into `README.md`:
  - rotate the secrets;
  - back up the prod DB;
  - run the migration;
  - upload `api.php`, `lib.php` and `config.php`;
  - build the APK;
  - install it on every phone the same day.
