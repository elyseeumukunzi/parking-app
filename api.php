<?php
require __DIR__ . '/lib.php';

header('Content-Type: application/json');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: POST, GET, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, Authorization');
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') { http_response_code(204); exit; }

function user_out(array $u): array {
    return ['id' => (int)$u['id'], 'name' => $u['name'], 'email' => $u['email'],
            'phone' => $u['phone'], 'role' => $u['role'], 'active' => (bool)$u['active']];
}

function ep_login(): never {
    $in = input();
    $email = trim((string)($in['email'] ?? ''));
    $pass = (string)($in['password'] ?? '');
    if ($email === '' || $pass === '') fail('Missing fields');
    $st = db()->prepare('SELECT *, (locked_until IS NOT NULL AND locked_until > NOW()) AS locked FROM users WHERE email = ?');
    $st->bind_param('s', $email);
    $st->execute();
    $u = $st->get_result()->fetch_assoc();
    if (!$u) fail('Invalid credentials', 401);
    if ($u['locked']) fail('Account locked. Try again in 15 minutes.', 423);
    if (!password_verify($pass, $u['password'])) {
        // 5th failure locks for 15 min and restarts the counter
        $st = db()->prepare('UPDATE users SET failed_logins = failed_logins + 1,
            locked_until = IF(failed_logins >= 5, DATE_ADD(NOW(), INTERVAL 15 MINUTE), locked_until),
            failed_logins = IF(failed_logins >= 5, 0, failed_logins) WHERE id = ?');
        $st->bind_param('i', $u['id']);
        $st->execute();
        fail('Invalid credentials', 401);
    }
    if (!$u['active']) fail('Account disabled', 403);
    $st = db()->prepare('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?');
    $st->bind_param('i', $u['id']);
    $st->execute();
    $token = bin2hex(random_bytes(32));
    $hash = hash('sha256', $token);
    $days = (int)config()['token_days'];
    $st = db()->prepare("INSERT INTO personal_access_tokens (tokenable_type, tokenable_id, name, token, expires_at, created_at)
        VALUES ('user', ?, 'app', ?, DATE_ADD(NOW(), INTERVAL ? DAY), NOW())");
    $st->bind_param('isi', $u['id'], $hash, $days);
    $st->execute();
    ok(['token' => $token, 'user' => user_out($u)]);
}

function ep_logout(): never {
    $st = db()->prepare('DELETE FROM personal_access_tokens WHERE token = ?');
    $h = hash('sha256', (string)bearer_token());
    $st->bind_param('s', $h);
    $st->execute();
    ok();
}

function ep_update_profile(array $user): never {
    $in = input();
    $name = array_key_exists('name', $in) ? trim((string)$in['name']) : $user['name'];
    if ($name === '') fail('Name required');
    $phone = $user['phone'];
    if (array_key_exists('phone', $in)) {
        $raw = trim((string)$in['phone']);
        $phone = $raw === '' ? null : (normalize_phone($raw) ?? fail('Invalid phone'));
    }
    if (!empty($in['new_password'])) {
        $st = db()->prepare('SELECT password FROM users WHERE id = ?');
        $st->bind_param('i', $user['id']);
        $st->execute();
        $cur = $st->get_result()->fetch_assoc();
        if (!password_verify((string)($in['current_password'] ?? ''), $cur['password'])) fail('Current password is wrong');
        if (strlen((string)$in['new_password']) < 6) fail('Password must be at least 6 characters');
        $h = password_hash((string)$in['new_password'], PASSWORD_DEFAULT);
        $st = db()->prepare('UPDATE users SET password = ? WHERE id = ?');
        $st->bind_param('si', $h, $user['id']);
        $st->execute();
        $keep = hash('sha256', (string)bearer_token()); // revoke other sessions, keep this one
        q("DELETE FROM personal_access_tokens WHERE tokenable_type = 'user' AND tokenable_id = ? AND token <> ?", [$user['id'], $keep]);
    }
    $st = db()->prepare('UPDATE users SET name = ?, phone = ? WHERE id = ?');
    $st->bind_param('ssi', $name, $phone, $user['id']);
    $st->execute();
    ok(['id' => $user['id'], 'name' => $name, 'email' => $user['email'], 'phone' => $phone,
        'role' => $user['role'], 'active' => true]);
}

function q(string $sql, array $p = []): mysqli_result|bool {
    return db()->execute_query($sql, $p);
}

function parking_select(): string {
    return "SELECT p.id, v.plate_number, v.category_id, c.name AS category, v.phone, p.location_id, l.location,
        p.arrival_dates AS arrival_date, p.arrival_time, p.departure_dates AS departure_date, p.departure_time,
        p.parking_status, p.payment_status, p.charges, p.user_id, u.name AS attendant
        FROM parkings p JOIN vehicles v ON v.id = p.vehicle_id
        LEFT JOIN categories c ON c.id = v.category_id
        LEFT JOIN locations l ON l.id = p.location_id
        LEFT JOIN users u ON u.id = p.user_id";
}

function parking_row(array $r): array {
    foreach (['id', 'category_id', 'location_id'] as $k) $r[$k] = (int)$r[$k];
    $r['user_id'] = $r['user_id'] === null ? null : (int)$r['user_id'];
    $r['charges'] = (float)$r['charges'];
    return $r;
}

function parking_get(int $id): array {
    return parking_row(q(parking_select() . ' WHERE p.id = ?', [$id])->fetch_assoc());
}

function vehicle_by_plate(string $plate): ?array {
    return q('SELECT * FROM vehicles WHERE plate_number = ? ORDER BY id LIMIT 1', [$plate])->fetch_assoc() ?: null;
}

// [total, count] of unpaid parkings of a vehicle (any status)
function unpaid_of(int $vid): array {
    $r = q("SELECT COALESCE(SUM(CAST(charges AS DECIMAL(12,2))),0) t, COUNT(*) n FROM parkings
        WHERE vehicle_id = ? AND payment_status = 'unpaid'", [$vid])->fetch_assoc();
    return [(float)$r['t'], (int)$r['n']];
}

function rwf(float $v): string { return number_format($v, 0, '.', ','); }

function sms_one(?string $phone, string $msg, string $kind, int $uid): array {
    if (!$phone) return ['sent' => false, 'dry_run' => false, 'error' => 'No phone'];
    $r = sms_send([$phone], $msg, $kind, $uid);
    $o = ['sent' => $r['sent'] > 0, 'dry_run' => $r['dry_run']];
    if ($r['error']) $o['error'] = $r['error'];
    return $o;
}

function plate_in(array $in): string {
    $plate = normalize_plate((string)($in['plate'] ?? ''));
    if (strlen($plate) < 3 || strlen($plate) > 12) fail('Invalid plate');
    return $plate;
}

function pay_status_in(array $in): string {
    $s = $in['payment_status'] ?? null;
    return $s === 'paid' || $s === 'unpaid' ? $s : fail('Invalid payment status');
}

function ep_categories(): never {
    $rows = q('SELECT id, name, price FROM categories ORDER BY id')->fetch_all(MYSQLI_ASSOC);
    ok(array_map(fn($r) => ['id' => (int)$r['id'], 'name' => $r['name'], 'price' => (float)$r['price']], $rows));
}

function ep_locations(array $user): never {
    $all = $user['role'] === 'admin' && !empty(input()['include_inactive']);
    $rows = q('SELECT id, location, description, status FROM locations' . ($all ? '' : ' WHERE status = 1') . ' ORDER BY id')
        ->fetch_all(MYSQLI_ASSOC);
    ok(array_map(fn($r) => ['id' => (int)$r['id'], 'location' => $r['location'], 'description' => $r['description'],
        'status' => (int)$r['status']], $rows));
}

function ep_checkin(array $user): never {
    $in = input();
    $plate = plate_in($in);
    $cat = (int)($in['category_id'] ?? 0);
    $loc = (int)($in['location_id'] ?? 0);
    if (!q('SELECT 1 FROM categories WHERE id = ?', [$cat])->fetch_row()) fail('Invalid category');
    if (!q('SELECT 1 FROM locations WHERE id = ? AND status = 1', [$loc])->fetch_row()) fail('Invalid location');
    $charges = money($in['charges'] ?? null) ?? fail('Invalid charges');
    $pay = pay_status_in($in);
    $phone = normalize_phone($in['phone'] ?? null);
    $now = date('Y-m-d H:i:s');
    db()->begin_transaction();
    try {
        $v = q('SELECT * FROM vehicles WHERE plate_number = ? ORDER BY id LIMIT 1 FOR UPDATE', [$plate])->fetch_assoc();
        if ($v && q("SELECT 1 FROM parkings WHERE vehicle_id = ? AND parking_status = 'active'", [$v['id']])->fetch_row()) {
            db()->rollback();
            fail('Vehicle already parked', 409);
        }
        if (!$v) {
            // ponytail: a brand-new plate has no row to lock, so a simultaneous double tap can still create two vehicles
            q('INSERT INTO vehicles (plate_number, phone, category_id, client_id, created_at, updated_at) VALUES (?,?,?,?,NOW(),NOW())',
                [$plate, $phone, $cat, $user['id']]);
            $vid = db()->insert_id;
        } else {
            $vid = (int)$v['id'];
            q('UPDATE vehicles SET phone = ?, category_id = ?, updated_at = NOW() WHERE id = ?', [$phone ?? $v['phone'], $cat, $vid]);
        }
        q("INSERT INTO parkings (vehicle_id, location_id, arrival_dates, arrival_time, parking_status, charges, user_id,
            payment_status, created_at, paid_at, paid_by) VALUES (?,?,?,?,'active',?,?,?,NOW(),?,?)",
            [$vid, $loc, substr($now, 0, 10), substr($now, 11), $charges, $user['id'], $pay,
             $pay === 'paid' ? $now : null, $pay === 'paid' ? $user['id'] : null]);
        $pid = db()->insert_id;
        db()->commit();
    } catch (Throwable $e) {
        db()->rollback();
        throw $e;
    }
    ok(parking_get($pid));
}
function ep_active_parkings(): never {
    $loc = (int)(input()['location_id'] ?? 0);
    $rows = q(parking_select() . " WHERE p.parking_status = 'active'" . ($loc ? ' AND p.location_id = ?' : '')
        . ' ORDER BY p.id DESC', $loc ? [$loc] : [])->fetch_all(MYSQLI_ASSOC);
    ok(array_map('parking_row', $rows));
}

function ep_checkout(array $user): never {
    $in = input();
    $pay = pay_status_in($in);
    $p = q('SELECT p.*, v.phone AS vphone FROM parkings p JOIN vehicles v ON v.id = p.vehicle_id WHERE p.id = ?',
        [(int)($in['parking_id'] ?? 0)])->fetch_assoc() ?: fail('Parking not found', 404);
    if ($p['parking_status'] !== 'active') fail('Parking already completed', 409);
    $inPhone = normalize_phone($in['phone'] ?? null);
    $phone = $inPhone ?? normalize_phone($p['vphone']);
    $now = date('Y-m-d H:i:s');
    $paid = $pay === 'paid';
    q("UPDATE parkings SET departure_dates = ?, departure_time = ?, parking_status = 'completed', payment_status = ?,
        paid_at = ?, paid_by = ?, updated_at = NOW() WHERE id = ? AND parking_status = 'active'",
        [substr($now, 0, 10), substr($now, 11), $pay, $paid ? ($p['paid_at'] ?? $now) : null,
         $paid ? ($p['paid_by'] ?? $user['id']) : null, $p['id']]);
    if (db()->affected_rows === 0) fail('Parking already checked out', 409); // lost the race: no SMS
    if ($inPhone) q('UPDATE vehicles SET phone = ?, updated_at = NOW() WHERE id = ?', [$inPhone, $p['vehicle_id']]);
    $row = parking_get((int)$p['id']);
    [$total] = unpaid_of((int)$p['vehicle_id']);
    $msg = "MUSESU Ltd Parking: Ikinyabiziga {$row['plate_number']} gisohotse le " . date('d/m/Y H:i', strtotime($now))
        . ". Igiciro: " . rwf($row['charges']) . " RWF (" . ($paid ? 'Cyishyuwe' : 'Ntikirishyurwa')
        . "). Ideni risigaye: " . rwf($total) . " RWF. Murakoze, mugende amahoro.";
    ok(['parking' => $row, 'unpaid_total' => $total, 'sms' => sms_one($phone, $msg, 'receipt', $user['id'])]);
}

function ep_vehicle_history(): never {
    $plate = plate_in(input());
    $v = vehicle_by_plate($plate);
    if (!$v) ok(['vehicle' => null, 'parkings' => [], 'paid_total' => 0.0, 'unpaid_total' => 0.0, 'unpaid_count' => 0]);
    $rows = array_map('parking_row', q(parking_select() . ' WHERE p.vehicle_id = ? ORDER BY p.id DESC', [$v['id']])
        ->fetch_all(MYSQLI_ASSOC));
    $sum = fn(string $s) => (float)array_sum(array_column(array_filter($rows, fn($r) => $r['payment_status'] === $s), 'charges'));
    ok(['vehicle' => ['id' => (int)$v['id'], 'plate_number' => $v['plate_number'], 'phone' => $v['phone'],
            'category_id' => (int)$v['category_id']],
        'parkings' => $rows, 'paid_total' => $sum('paid'), 'unpaid_total' => $sum('unpaid'),
        'unpaid_count' => count(array_filter($rows, fn($r) => $r['payment_status'] === 'unpaid'))]);
}

function ep_pay_debt(array $user): never {
    $in = input();
    $plate = plate_in($in);
    $v = vehicle_by_plate($plate) ?? fail('No debt');
    $inPhone = normalize_phone($in['phone'] ?? null);
    $phone = $inPhone ?? normalize_phone($v['phone']);
    $now = date('Y-m-d H:i:s');
    db()->begin_transaction();
    try {
        // lock the unpaid rows, sum exactly those, then mark exactly those paid
        $rows = q("SELECT id, charges FROM parkings WHERE vehicle_id = ? AND payment_status = 'unpaid' FOR UPDATE", [$v['id']])
            ->fetch_all(MYSQLI_ASSOC);
        $count = count($rows);
        if ($count === 0) { db()->rollback(); fail('No debt'); }
        $amount = (float)array_sum(array_map(fn($r) => (float)$r['charges'], $rows));
        $ids = array_map(fn($r) => (int)$r['id'], $rows);
        q("UPDATE parkings SET payment_status = 'paid', paid_at = ?, paid_by = ?, updated_at = NOW()
            WHERE payment_status = 'unpaid' AND id IN (" . implode(',', array_fill(0, $count, '?')) . ')',
            [$now, $user['id'], ...$ids]);
        if ($inPhone) q('UPDATE vehicles SET phone = ?, updated_at = NOW() WHERE id = ?', [$inPhone, $v['id']]);
        db()->commit();
    } catch (Throwable $e) {
        db()->rollback();
        throw $e;
    }
    $msg = "MUSESU Ltd Parking: Twakiriye " . rwf($amount) . " RWF y'ideni ry'ikinyabiziga $plate le "
        . date('d/m/Y H:i', strtotime($now)) . ". Nta deni risigaye. Murakoze.";
    ok(['amount' => $amount, 'count' => $count, 'sms' => sms_one($phone, $msg, 'debt', $user['id'])]);
}

function ep_today_stats(array $user): never {
    $loc = (int)(input()['location_id'] ?? 0);
    $own = $user['role'] !== 'admin';
    $today = date('Y-m-d');
    $extra = fn(string $col) => ($own ? " AND $col = ?" : "") . ($loc ? " AND p.location_id = ?" : "");
    $args = [...($own ? [$user["id"]] : []), ...($loc ? [$loc] : [])];
    $cond = "p.arrival_dates = ?" . $extra("p.user_id");
    $p = [$today, ...$args];
    $e = q("SELECT COUNT(*) t, COALESCE(SUM(payment_status = 'paid'),0) pd,
        COALESCE(SUM(payment_status = 'unpaid'),0) up FROM parkings p WHERE $cond", $p)->fetch_assoc();
    // active = same set active_parkings shows: all attendants, all days
    $act = (int)q("SELECT COUNT(*) FROM parkings p WHERE p.parking_status = 'active'" . ($loc ? ' AND p.location_id = ?' : ''),
        $loc ? [$loc] : [])->fetch_row()[0];
    $b = q("SELECT SUBSTRING(arrival_time,1,2) h FROM parkings p WHERE $cond GROUP BY h ORDER BY COUNT(*) DESC, h LIMIT 1", $p)
        ->fetch_assoc();
    $cond = "DATE(p.paid_at) = ?" . $extra("p.paid_by");
    $rev = (float)q("SELECT COALESCE(SUM(CAST(charges AS DECIMAL(12,2))),0) FROM parkings p WHERE $cond", $p)->fetch_row()[0];
    $locs = q("SELECT l.id, l.location, COUNT(p.id) active FROM locations l
        LEFT JOIN parkings p ON p.location_id = l.id AND p.parking_status = 'active'
        WHERE l.status = 1" . ($loc ? ' AND l.id = ?' : '') . ' GROUP BY l.id, l.location ORDER BY l.id', $loc ? [$loc] : [])
        ->fetch_all(MYSQLI_ASSOC);
    $h = $b ? (int)$b['h'] : null;
    ok(['total_entries' => (int)$e['t'], 'active_entries' => $act, 'paid_entries' => (int)$e['pd'],
        'unpaid_entries' => (int)$e['up'], 'revenue' => $rev,
        'busiest_hour' => $h === null ? null : sprintf('%02d:00 - %02d:00', $h, ($h + 1) % 24),
        'locations' => array_map(fn($r) => ['id' => (int)$r['id'], 'location' => $r['location'], 'active' => (int)$r['active']], $locs)]);
}

// ---- admin endpoints
function ep_users_list(): never {
    ok(array_map('user_out', q('SELECT id, name, email, phone, role, active FROM users ORDER BY id')->fetch_all(MYSQLI_ASSOC)));
}

function ep_user_save(array $me): never {
    $in = input();
    $id = (int)($in['id'] ?? 0);
    $name = trim((string)($in['name'] ?? ''));
    $email = trim((string)($in['email'] ?? ''));
    if ($name === '') fail('Name required');
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) fail('Invalid email');
    $phone = null;
    if ($id) $phone = q('SELECT phone FROM users WHERE id = ?', [$id])->fetch_row()[0] ?? null; // keep when key absent
    if (array_key_exists('phone', $in)) {
        $raw = trim((string)$in['phone']);
        $phone = $raw === '' ? null : (normalize_phone($raw) ?? fail('Invalid phone'));
    }
    $role = $in['role'] ?? '';
    if ($role !== 'admin' && $role !== 'attendant') fail('Invalid role');
    $active = 1;
    if (array_key_exists('active', $in)) $active = (int)($in['active'] === null || $in['active'] === '' ? fail('Invalid active value') : filter_var($in['active'], FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE) ?? fail('Invalid active value'));
    $pass = (string)($in['password'] ?? '');
    if (($id === 0 || $pass !== '') && strlen($pass) < 6) fail('Password must be at least 6 characters');
    if ($id === $me['id'] && ($role !== 'admin' || !$active)) fail('Cannot demote or disable yourself');
    if ($id && !q('SELECT 1 FROM users WHERE id = ?', [$id])->fetch_row()) fail('User not found', 404);
    if (q('SELECT 1 FROM users WHERE email = ? AND id <> ?', [$email, $id])->fetch_row()) fail('Email already in use', 409);
    $hash = $pass === '' ? null : password_hash($pass, PASSWORD_DEFAULT);
    try {
        if ($id) {
            q('UPDATE users SET name = ?, email = ?, phone = ?, role = ?, active = ?, password = COALESCE(?, password),
                updated_at = NOW() WHERE id = ?', [$name, $email, $phone, $role, $active, $hash, $id]);
        } else {
            q('INSERT INTO users (name, email, phone, role, active, password, created_at, updated_at) VALUES (?,?,?,?,?,?,NOW(),NOW())',
                [$name, $email, $phone, $role, $active, $hash]);
            $id = db()->insert_id;
        }
    } catch (mysqli_sql_exception $e) {
        if ($e->getCode() === 1062) fail('Email already in use', 409); // lost a race with the pre-check
        throw $e;
    }
    if (!$active || $hash) { // keep the caller's own token when they change their own password
        $keep = $id === $me['id'] ? hash('sha256', (string)bearer_token()) : '';
        q("DELETE FROM personal_access_tokens WHERE tokenable_type = 'user' AND tokenable_id = ? AND token <> ?", [$id, $keep]);
    }
    ok(user_out(q('SELECT id, name, email, phone, role, active FROM users WHERE id = ?', [$id])->fetch_assoc()));
}

function ep_location_save(): never {
    $in = input();
    $id = (int)($in['id'] ?? 0);
    $name = trim((string)($in['location'] ?? ''));
    if ($name === '') fail('Location name required');
    $desc = trim((string)($in['description'] ?? '')) ?: null;
    if (mb_strlen($name) > 255 || mb_strlen((string)$desc) > 255) fail('Name or description too long (max 255)');
    $status = 1;
    if (array_key_exists('status', $in)) $status = (int)($in['status'] === null || $in['status'] === '' ? fail('Invalid status value') : filter_var($in['status'], FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE) ?? fail('Invalid status value'));
    if ($id) {
        if (!q('SELECT 1 FROM locations WHERE id = ?', [$id])->fetch_row()) fail('Location not found', 404);
        q('UPDATE locations SET location = ?, description = ?, status = ? WHERE id = ?', [$name, $desc, $status, $id]);
    } else {
        q('INSERT INTO locations (location, description, status) VALUES (?,?,?)', [$name, $desc, $status]);
        $id = db()->insert_id;
    }
    $r = q('SELECT id, location, description, status FROM locations WHERE id = ?', [$id])->fetch_assoc();
    ok(['id' => (int)$r['id'], 'location' => $r['location'], 'description' => $r['description'], 'status' => (int)$r['status']]);
}

function ep_category_save(): never {
    $in = input();
    $id = (int)($in['id'] ?? 0);
    $price = money($in['price'] ?? null) ?? fail('Invalid price');
    if (!q('SELECT 1 FROM categories WHERE id = ?', [$id])->fetch_row()) fail('Category not found', 404);
    q('UPDATE categories SET price = ?, updated_at = NOW() WHERE id = ?', [$price, $id]);
    $r = q('SELECT id, name, price FROM categories WHERE id = ?', [$id])->fetch_assoc();
    ok(['id' => (int)$r['id'], 'name' => $r['name'], 'price' => (float)$r['price']]);
}

function date_in(array $in, string $k): ?string {
    $v = trim((string)($in[$k] ?? ''));
    if ($v === '') return null;
    $d = DateTime::createFromFormat('!Y-m-d', $v);
    return $d && $d->format('Y-m-d') === $v ? $v : fail("Invalid $k");
}

function ep_report(): never {
    $in = input();
    $from = date_in($in, 'from_date');
    $to = date_in($in, 'to_date');
    $uid = (int)($in['user_id'] ?? 0);
    $loc = (int)($in['location_id'] ?? 0);
    // shared filters; $dcol is the date column the range applies to, $ucol the user column
    $where = function (string $dcol, string $ucol) use ($from, $to, $uid, $loc): array {
        $w = ['1=1']; $a = [];
        if ($from) { $w[] = "$dcol >= ?"; $a[] = $from; }
        if ($to) { $w[] = "$dcol <= ?"; $a[] = $to; }
        if ($uid) { $w[] = "$ucol = ?"; $a[] = $uid; }
        if ($loc) { $w[] = 'p.location_id = ?'; $a[] = $loc; }
        return [implode(' AND ', $w), $a];
    };
    [$w, $a] = $where('p.arrival_dates', 'p.user_id');
    // ponytail: row cap, paginate when a range exceeds 1000
    $rows = array_map('parking_row', q(parking_select() . " WHERE $w ORDER BY p.id DESC LIMIT 1000", $a)->fetch_all(MYSQLI_ASSOC));
    $truncated = count($rows) >= 1000;
    $amt = fn(string $s) => "COALESCE(SUM(CASE WHEN p.payment_status = '$s' THEN CAST(p.charges AS DECIMAL(12,2)) ELSE 0 END),0)";
    $sm = q("SELECT COUNT(*) t, COALESCE(SUM(p.parking_status = 'completed'),0) c, COALESCE(SUM(p.parking_status = 'active'),0) a,
        COALESCE(SUM(p.payment_status = 'paid'),0) pn, COALESCE(SUM(p.payment_status = 'unpaid'),0) un,
        {$amt('paid')} pa, {$amt('unpaid')} ua FROM parkings p WHERE $w", $a)->fetch_assoc();
    $by = q("SELECT COALESCE(p.user_id, 0) user_id, COALESCE(u.name, '—') name, COUNT(*) n, {$amt('paid')} pa, {$amt('unpaid')} ua FROM parkings p
        LEFT JOIN users u ON u.id = p.user_id WHERE $w GROUP BY p.user_id, u.name ORDER BY n DESC, p.user_id", $a)->fetch_all(MYSQLI_ASSOC);
    // collected = charges paid within the range, credited to the paying user (paid_by)
    [$w2, $a2] = $where('DATE(p.paid_at)', 'p.paid_by');
    $col = (float)q("SELECT COALESCE(SUM(CAST(p.charges AS DECIMAL(12,2))),0) FROM parkings p WHERE p.paid_at IS NOT NULL AND $w2", $a2)->fetch_row()[0];
    ok(['rows' => $rows, 'truncated' => $truncated,
        'summary' => ['total_entries' => (int)$sm['t'], 'completed_entries' => (int)$sm['c'], 'active_entries' => (int)$sm['a'],
            'paid_entries' => (int)$sm['pn'], 'unpaid_entries' => (int)$sm['un'], 'paid_amount' => (float)$sm['pa'],
            'unpaid_amount' => (float)$sm['ua'], 'collected' => $col],
        'by_attendant' => array_map(fn($r) => ['user_id' => (int)$r['user_id'], 'name' => $r['name'], 'entries' => (int)$r['n'],
            'paid_amount' => (float)$r['pa'], 'unpaid_amount' => (float)$r['ua']], $by)]);
}

// distinct valid normalized client phones, optionally only vehicles that parked at a location
function bulk_phones(int $loc): array {
    $rows = q('SELECT DISTINCT v.phone FROM vehicles v WHERE v.phone IS NOT NULL AND v.phone <> \'\''
        . ($loc ? ' AND EXISTS (SELECT 1 FROM parkings p WHERE p.vehicle_id = v.id AND p.location_id = ?)' : ''),
        $loc ? [$loc] : [])->fetch_all(MYSQLI_NUM);
    return array_values(array_unique(array_filter(array_map(fn($r) => normalize_phone($r[0]), $rows))));
}

function ep_bulk_sms_preview(): never {
    ok(['recipients' => count(bulk_phones((int)(input()['location_id'] ?? 0)))]);
}

function ep_bulk_sms_send(array $user): never {
    $in = input();
    $msg = trim((string)($in['message'] ?? ''));
    if ($msg === '') fail('Message required');
    if (mb_strlen($msg) > 459) fail('Message too long (max 459 characters)');
    $phones = bulk_phones((int)($in['location_id'] ?? 0));
    if (!$phones) fail('No recipients');
    $r = sms_send($phones, $msg, 'bulk', $user['id']);
    ok(['sent' => $r['sent'], 'failed' => $r['failed'], 'dry_run' => $r['dry_run'], 'recipients' => count($phones)]);
}

$ep = $_GET['endpoint'] ?? '';
try {
    if ($ep === 'login') ep_login();
    $user = auth_user();
    switch ($ep) {
        case 'logout': ep_logout();
        case 'me': ok($user);
        case 'update_profile': ep_update_profile($user);
        case 'categories': ep_categories();
        case 'locations': ep_locations($user);
        case 'checkin': ep_checkin($user);
        case 'active_parkings': ep_active_parkings();
        case 'checkout': ep_checkout($user);
        case 'vehicle_history': ep_vehicle_history();
        case 'pay_debt': ep_pay_debt($user);
        case 'today_stats': ep_today_stats($user);
        case 'users_list': require_admin($user); ep_users_list();
        case 'user_save': require_admin($user); ep_user_save($user);
        case 'location_save': require_admin($user); ep_location_save();
        case 'category_save': require_admin($user); ep_category_save();
        case 'report': require_admin($user); ep_report();
        case 'bulk_sms_preview': require_admin($user); ep_bulk_sms_preview();
        case 'bulk_sms_send': require_admin($user); ep_bulk_sms_send($user);
        default: fail('Endpoint not found', 404);
    }
} catch (Throwable $e) {
    error_log($e);
    fail('Server error', 500);
}
