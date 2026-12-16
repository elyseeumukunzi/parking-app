<?php
// Smoke tests: php tests/api_smoke.php  (needs Apache serving api.php + local DB)
require __DIR__ . '/../lib.php';
if (config()['sms_enabled']) { echo "Refusing to run: sms_enabled is true (tests would text real clients). Set it to false.
"; exit(2); }

const BASE = 'http://localhost/parking-app/api.php';
$GLOBALS['fails'] = 0;

function call(string $ep, array $body = [], ?string $token = null): array {
    $h = ['Content-Type: application/json'];
    if ($token) $h[] = 'Authorization: Bearer ' . $token;
    $c = curl_init(BASE . '?endpoint=' . urlencode($ep));
    curl_setopt_array($c, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => json_encode($body),
        CURLOPT_HTTPHEADER => $h, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 20]);
    $r = curl_exec($c);
    $s = (int)curl_getinfo($c, CURLINFO_HTTP_CODE);
    curl_close($c);
    return [$s, json_decode((string)$r, true)];
}
function check(bool $cond, string $name): void {
    echo ($cond ? 'PASS ' : 'FAIL ') . $name . "\n";
    if (!$cond) $GLOBALS['fails']++;
}
function sql(string $q, array $p = []): void {
    $st = db()->prepare($q);
    if ($p) $st->bind_param(str_repeat('s', count($p)), ...$p);
    $st->execute();
}

// ---- seed
sql("DELETE t FROM personal_access_tokens t JOIN users u ON t.tokenable_id=u.id WHERE u.email LIKE '%@test.local'");
sql("DELETE FROM users WHERE email LIKE '%@test.local'");
sql("DELETE p FROM parkings p JOIN vehicles v ON p.vehicle_id=v.id WHERE v.plate_number LIKE 'TST%'");
sql("DELETE FROM vehicles WHERE plate_number LIKE 'TST%'");
$hash = password_hash('secret123', PASSWORD_DEFAULT);
sql("INSERT INTO users (name,email,password,role) VALUES ('Test Admin','admin@test.local',?,'admin')", [$hash]);
sql("INSERT INTO users (name,email,password,role) VALUES ('Test Att','att@test.local',?,'attendant')", [$hash]);

// ---- auth tests
[$s, $j] = call('login', ['email' => 'admin@test.local', 'password' => 'secret123']);
check($s === 200 && !empty($j['data']['token']) && ($j['data']['user']['role'] ?? '') === 'admin', 'login_ok');
$tok = $j['data']['token'] ?? '';

[$s] = call('login', ['email' => 'admin@test.local', 'password' => 'nope']);
check($s === 401, 'login_bad_password_401');

[$s] = call('me');
check($s === 401, 'no_token_401');

[$s, $j] = call('me', [], $tok);
check($s === 200 && ($j['data']['email'] ?? '') === 'admin@test.local', 'me_ok');

for ($i = 0; $i < 5; $i++) call('login', ['email' => 'att@test.local', 'password' => 'bad']);
[$s] = call('login', ['email' => 'att@test.local', 'password' => 'secret123']);
check($s === 423, 'lockout_423');
sql("UPDATE users SET failed_logins=0, locked_until=NULL");

check(normalize_phone('0788 123 456') === '250788123456'
    && normalize_phone('+250788123456') === '250788123456'
    && normalize_phone('788123456') === '250788123456'
    && normalize_phone('12345') === null && normalize_phone(null) === null, 'phone_normalization');
check(normalize_plate(' raa-123 b ') === 'RAA123B', 'plate_fn');

[, $j] = call('login', ['email' => 'att@test.local', 'password' => 'secret123']);
$at = $j['data']['token'] ?? '';
sql("UPDATE users SET active=0 WHERE email='att@test.local'");
[$s] = call('me', [], $at);
check($s === 401, 'disabled_user_401');
sql("UPDATE users SET active=1 WHERE email='att@test.local'");

[$s] = call('logout', [], $at);
[$s2] = call('me', [], $at);
check($s === 200 && $s2 === 401, 'logout_revokes');

[, $j] = call('login', ['email' => 'att@test.local', 'password' => 'secret123']);
$at = $j['data']['token'] ?? '';
[$s] = call('update_profile', ['current_password' => 'wrong', 'new_password' => 'newpass99'], $at);
[$s2] = call('update_profile', ['current_password' => 'secret123', 'new_password' => 'newpass99'], $at);
[$s3] = call('login', ['email' => 'att@test.local', 'password' => 'newpass99']);
check($s === 400 && $s2 === 200 && $s3 === 200, 'update_profile_password');
sql("UPDATE users SET password=? WHERE email='att@test.local'", [$hash]);

// ---- parking tests (attendant unless noted)
sql("DELETE p FROM parkings p JOIN vehicles v ON p.vehicle_id=v.id WHERE v.plate_number LIKE 'TST%'");
sql("DELETE FROM vehicles WHERE plate_number LIKE 'TST%'");
[$s, $j] = call('categories', [], $at);
$cats = $j['data'] ?? [];
check($s === 200 && count($cats) === 3 && is_numeric($cats[0]['price'] ?? null), 'categories_list');

[$s, $j] = call('locations', [], $at);
$nLoc = count($j['data'] ?? []);
check($s === 200 && $nLoc >= 1, 'locations_active');

$ci = ['plate' => 'tst 001', 'category_id' => 1, 'phone' => '0788123456', 'location_id' => 1, 'charges' => 200, 'payment_status' => 'unpaid'];
[$s, $j] = call('checkin', $ci, $at);
$pid = $j['data']['id'] ?? 0;
check($s === 200 && ($j['data']['plate_number'] ?? '') === 'TST001' && ($j['data']['parking_status'] ?? '') === 'active'
    && ($j['data']['phone'] ?? '') === '250788123456' && ($j['data']['charges'] ?? -1) == 200, 'checkin_ok');

[, $j] = call('checkin', ['plate' => 'TST004', 'category_id' => 1, 'location_id' => 1, 'charges' => 200, 'payment_status' => 'paid'], $at);
call('checkout', ['parking_id' => $j['data']['id'] ?? 0, 'payment_status' => 'paid'], $at);
[, $j] = call('checkin', ['plate' => 'TST004', 'category_id' => 2, 'location_id' => 1, 'charges' => 200, 'payment_status' => 'paid'], $at);
check(($j['data']['category'] ?? '') === 'MOTO' && ($j['data']['category_id'] ?? 0) === 2, 'checkin_updates_category');

[$s, $j] = call('vehicle_history', ['plate' => 'TST-001'], $at);
check($s === 200 && count($j['data']['parkings'] ?? []) === 1, 'plate_normalization');

[$s, $j] = call('checkin', $ci, $at);
check($s === 409 && ($j['error'] ?? '') === 'Vehicle already parked', 'duplicate_checkin_409');

[$s1] = call('checkin', ['plate' => 'TST003', 'charges' => -5] + $ci, $at);
[$s2] = call('checkin', ['plate' => 'TST003', 'charges' => 'abc'] + $ci, $at);
[$s3] = call('checkin', ['plate' => 'TST003', 'location_id' => 999] + $ci, $at);
check($s1 === 400 && $s2 === 400 && $s3 === 400, 'bad_charges_400');

[$s, $j] = call('active_parkings', [], $at);
check($s === 200 && in_array($pid, array_column($j['data'] ?? [], 'id'), true), 'active_list_contains');

[$s, $j] = call('checkout', ['parking_id' => $pid, 'payment_status' => 'unpaid'], $at);
$d = $j['data'] ?? [];
check($s === 200 && ($d['parking']['departure_date'] ?? '') === date('Y-m-d') && ($d['parking']['payment_status'] ?? null) === 'unpaid'
    && ($d['parking']['parking_status'] ?? '') === 'completed' && ($d['sms']['dry_run'] ?? null) === true
    && ($d['sms']['sent'] ?? null) === true && ($d['unpaid_total'] ?? -1) == 200, 'checkout_ok');

[$s] = call('checkout', ['parking_id' => $pid, 'payment_status' => 'unpaid'], $at);
[$s2] = call('checkout', ['parking_id' => 99999999, 'payment_status' => 'unpaid'], $at);
check($s === 409 && $s2 === 404, 'checkout_twice_409');

for ($i = 0; $i < 2; $i++) {
    [, $j] = call('checkin', ['plate' => 'TST002', 'category_id' => 2, 'location_id' => 1, 'charges' => 200, 'payment_status' => 'unpaid'], $at);
    call('checkout', ['parking_id' => $j['data']['id'] ?? 0, 'payment_status' => 'unpaid'], $at);
}
[, $j] = call('vehicle_history', ['plate' => 'tst002'], $at);
check(($j['data']['unpaid_total'] ?? -1) == 400 && ($j['data']['unpaid_count'] ?? null) === 2, 'history_totals');

[$s, $j] = call('pay_debt', ['plate' => 'TST002'], $at);
[, $h] = call('vehicle_history', ['plate' => 'TST002'], $at);
check($s === 200 && ($j['data']['amount'] ?? -1) == 400 && ($j['data']['count'] ?? null) === 2
    && ($h['data']['unpaid_total'] ?? -1) == 0 && ($h['data']['paid_total'] ?? -1) == 400, 'pay_debt_ok');

[$s] = call('pay_debt', ['plate' => 'TST002'], $at);
check($s === 400, 'pay_debt_none_400');

[, $j] = call('today_stats', [], $at);
$before = $j['data']['total_entries'] ?? -1;
[$s, $j] = call('checkin', ['plate' => 'TST900', 'category_id' => 1, 'location_id' => 1, 'charges' => 200, 'payment_status' => 'paid'], $tok);
[, $j2] = call('today_stats', [], $at);
[, $j3] = call('today_stats', [], $tok);
check($s === 200 && $before >= 3 && ($j2['data']['total_entries'] ?? -2) === $before
    && ($j3['data']['total_entries'] ?? 0) > $before && ($j3['data']['revenue'] ?? 0) >= 200
    && isset($j3['data']['locations'][0]['active']) && array_key_exists('busiest_hour', $j3['data']), 'today_stats_scoped');

// ---- admin tests
[$s] = call('users_list', [], $at);
check($s === 403, 'admin_only_403');
[$s, $j] = call('users_list', [], $tok);
$em = array_column($j['data'] ?? [], 'email');
check($s === 200 && in_array('admin@test.local', $em, true) && !isset($j['data'][0]['password']) && is_bool($j['data'][0]['active'] ?? null), 'users_list_ok');

$nu = ['name' => 'New Att', 'email' => 'new@test.local', 'phone' => '0788000002', 'role' => 'attendant', 'active' => 1, 'password' => 'abc123'];
[$s, $j] = call('user_save', $nu, $tok);
$nid = $j['data']['id'] ?? 0;
[$s2, $j2] = call('login', ['email' => 'new@test.local', 'password' => 'abc123']);
check($s === 200 && $nid > 0 && ($j['data']['phone'] ?? '') === '250788000002' && $s2 === 200, 'user_create_ok');
$nt = $j2['data']['token'] ?? '';
[$s] = call('user_save', $nu, $tok);
check($s === 409, 'user_dup_email_409');
[$s1] = call('user_save', ['password' => 'abc'] + $nu + ['x' => 1], $tok);
[$s2] = call('user_save', ['email' => 'n2@test.local', 'password' => ''] + $nu, $tok);
[$s3] = call('user_save', ['email' => 'n3@test.local', 'role' => 'boss'] + $nu, $tok);
check($s1 === 400 && $s2 === 400 && $s3 === 400, 'user_validation_400');

[, $j] = call('me', [], $tok);
$aid = $j['data']['id'] ?? 0;
[$s1, $j1] = call('user_save', ['id' => $aid, 'name' => 'Test Admin', 'email' => 'admin@test.local', 'role' => 'attendant', 'active' => 1], $tok);
[$s2] = call('user_save', ['id' => $aid, 'name' => 'Test Admin', 'email' => 'admin@test.local', 'role' => 'admin', 'active' => 0], $tok);
check($s1 === 400 && $s2 === 400 && ($j1['error'] ?? '') === 'Cannot demote or disable yourself', 'self_demote_400');

[$s, $j] = call('user_save', ['id' => $nid, 'name' => 'New Att', 'email' => 'new@test.local', 'role' => 'attendant', 'active' => 0], $tok);
[$s2] = call('me', [], $nt);
check($s === 200 && ($j['data']['active'] ?? null) === false && $s2 === 401, 'disable_user_revokes');

$old = $cats[0]['price'];
[$s] = call('category_save', ['id' => $cats[0]['id'], 'price' => 300], $tok);
[, $j] = call('categories', [], $at);
$got = $j['data'][0]['price'] ?? 0;
[$s2] = call('category_save', ['id' => $cats[0]['id'], 'price' => -1], $tok);
call('category_save', ['id' => $cats[0]['id'], 'price' => $old], $tok);
check($s === 200 && $got == 300 && $s2 === 400, 'category_price_save');

[$s, $j] = call('location_save', ['location' => 'TST Lot', 'description' => 'x', 'status' => 1], $tok);
$lid = $j['data']['id'] ?? 0;
[, $j2] = call('locations', [], $at);
$vis = in_array($lid, array_column($j2['data'] ?? [], 'id'), true);
[$s3] = call('location_save', ['id' => $lid, 'location' => 'TST Lot', 'status' => 0], $tok);
[, $j3] = call('locations', [], $at);
check($s === 200 && $lid > 0 && $vis && $s3 === 200 && !in_array($lid, array_column($j3['data'] ?? [], 'id'), true), 'location_save_ok');
sql("DELETE FROM locations WHERE location = 'TST Lot'");

[$s, $j] = call('report', ['from_date' => date('Y-m-d'), 'to_date' => date('Y-m-d'), 'user_id' => $at_id = (int)(db()->query("SELECT id FROM users WHERE email='att@test.local'")->fetch_row()[0])], $tok);
$r = $j['data'] ?? [];
check($s === 200 && ($r['summary']['total_entries'] ?? 0) >= 3 && count($r['rows'] ?? []) === $r['summary']['total_entries']
    && ($r['by_attendant'][0]['user_id'] ?? 0) === $at_id && count($r['by_attendant']) === 1
    && isset($r['summary']['collected']) && ($r['rows'][0]['plate_number'] ?? '') !== '', 'report_filters');
[$s] = call('report', ['from_date' => 'garbage'], $tok);
[$s2] = call('report', [], $at);
check($s === 400 && $s2 === 403, 'report_validation');

call('checkin', ['plate' => 'TST910', 'category_id' => 1, 'phone' => '0788000001', 'location_id' => 1, 'charges' => 200, 'payment_status' => 'unpaid'], $at);
[$s, $j] = call('bulk_sms_preview', [], $tok);
[, $j2] = call('bulk_sms_preview', ['location_id' => 1], $tok);
check($s === 200 && ($j['data']['recipients'] ?? 0) >= 1 && ($j2['data']['recipients'] ?? 0) >= 1, 'bulk_preview_count');

$n0 = db()->query("SELECT COUNT(*) FROM sms_log WHERE kind='bulk'")->fetch_row()[0];
[$s, $j] = call('bulk_sms_send', ['message' => 'TST hello'], $tok);
$n1 = db()->query("SELECT COUNT(*) FROM sms_log WHERE kind='bulk'")->fetch_row()[0];
check($s === 200 && ($j['data']['dry_run'] ?? null) === true && (int)$n1 === (int)$n0 + 1 && ($j['data']['sent'] ?? 0) >= 1, 'bulk_send_dry_run');

[$s1] = call('bulk_sms_send', ['message' => str_repeat('a', 460)], $tok);
[$s2] = call('bulk_sms_send', ['message' => '  '], $tok);
check($s1 === 400 && $s2 === 400, 'bulk_too_long_400');
sql("DELETE FROM sms_log WHERE message LIKE 'TST%'");

// user_save: phone kept when key absent, own password change keeps own token, "false" string disables
[, $j] = call('user_save', ['id' => $nid, 'name' => 'New Att', 'email' => 'new@test.local', 'role' => 'attendant', 'active' => 'true'], $tok);
check(($j['data']['phone'] ?? '') === '250788000002' && ($j['data']['active'] ?? null) === true, 'user_save_keeps_phone');
[$s] = call('user_save', ['id' => $aid, 'name' => 'Test Admin', 'email' => 'admin@test.local', 'role' => 'admin', 'password' => 'secret123'], $tok);
[$s2] = call('me', [], $tok);
check($s === 200 && $s2 === 200, 'self_password_keeps_token');
[, $j] = call('user_save', ['id' => $nid, 'name' => 'New Att', 'email' => 'new@test.local', 'role' => 'attendant', 'active' => 'false'], $tok);
check(($j['data']['active'] ?? null) === false, 'active_string_false');

foreach ([2, 'abc', [], null, ''] as $bad) {
    [$s1] = call('user_save', ['id' => $nid, 'name' => 'New Att', 'email' => 'new@test.local', 'role' => 'attendant', 'active' => $bad], $tok);
    [$s2] = call('location_save', ['location' => 'TST Bad', 'status' => $bad], $tok);
    check($s1 === 400 && $s2 === 400, 'active_invalid_400');
}
sql("DELETE FROM locations WHERE location = 'TST Bad'");

// location bounds
[$s] = call('location_save', ['location' => str_repeat('a', 256)], $tok);
check($s === 400, 'location_long_400');

sql("DELETE p FROM parkings p JOIN vehicles v ON p.vehicle_id=v.id WHERE v.plate_number LIKE 'TST%'");
sql("DELETE FROM vehicles WHERE plate_number LIKE 'TST%'");
sql("DELETE s FROM sms_log s JOIN users u ON s.user_id=u.id WHERE u.email LIKE '%@test.local'");
sql("DELETE t FROM personal_access_tokens t JOIN users u ON t.tokenable_id=u.id WHERE u.email LIKE '%@test.local'");
sql("DELETE FROM users WHERE email LIKE '%@test.local'");

echo $GLOBALS['fails'] ? "{$GLOBALS['fails']} FAILED\n" : "ALL PASS\n";
exit($GLOBALS['fails'] ? 1 : 0);
