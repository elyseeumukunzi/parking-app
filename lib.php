<?php
date_default_timezone_set('Africa/Kigali');
mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);

function config(): array {
    static $c;
    return $c ??= require __DIR__ . '/config.php';
}

function db(): mysqli {
    static $m;
    if (!$m) {
        $c = config();
        $m = new mysqli($c['db_host'], $c['db_user'], $c['db_pass'], $c['db_name']);
        $m->set_charset('utf8mb4');
    }
    return $m;
}

function ok(mixed $data = null): never {
    echo json_encode(['success' => true, 'data' => $data]);
    exit;
}

function fail(string $error, int $code = 400): never {
    http_response_code($code);
    echo json_encode(['success' => false, 'error' => $error]);
    exit;
}

function input(): array {
    $d = json_decode((string)file_get_contents('php://input'), true);
    return is_array($d) ? $d : [];
}

function bearer_token(): ?string {
    $h = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? null;
    if (!$h && function_exists('getallheaders')) {
        foreach (getallheaders() as $k => $v) if (strtolower($k) === 'authorization') $h = $v;
    }
    return $h && preg_match('/^Bearer\s+(\S+)$/i', $h, $m) ? $m[1] : null;
}

function auth_user(): array {
    $t = bearer_token() ?? fail('Unauthorized', 401);
    $hash = hash('sha256', $t);
    $st = db()->prepare("SELECT u.id, u.name, u.email, u.phone, u.role, u.active, t.id AS tid
        FROM personal_access_tokens t JOIN users u ON u.id = t.tokenable_id
        WHERE t.token = ? AND t.tokenable_type = 'user' AND u.active = 1
          AND (t.expires_at IS NULL OR t.expires_at > NOW())");
    $st->bind_param('s', $hash);
    $st->execute();
    $u = $st->get_result()->fetch_assoc() ?: fail('Unauthorized', 401);
    $st = db()->prepare('UPDATE personal_access_tokens SET last_used_at = NOW() WHERE id = ?');
    $st->bind_param('i', $u['tid']);
    $st->execute();
    return ['id' => (int)$u['id'], 'name' => $u['name'], 'email' => $u['email'],
            'phone' => $u['phone'], 'role' => $u['role'], 'active' => (bool)$u['active']];
}

function require_admin(array $user): void {
    if (($user['role'] ?? '') !== 'admin') fail('Forbidden', 403);
}

function normalize_plate(string $p): string {
    return strtoupper(preg_replace('/[\s\-]+/', '', $p));
}

function normalize_phone(?string $p): ?string {
    $d = preg_replace('/\D/', '', (string)$p);
    if (strlen($d) === 9) $d = '250' . $d;                       // 788123456
    elseif (strlen($d) === 10 && $d[0] === '0') $d = '250' . substr($d, 1); // 0788123456
    return preg_match('/^2507\d{8}$/', $d) ? $d : null;
}

function money(mixed $v): ?float {
    return is_numeric($v) && $v >= 0 ? (float)$v : null;
}

function sms_send(array $phones, string $message, string $kind, int $userId): array {
    $c = config();
    $dry = !$c['sms_enabled'];
    if (!$phones) return ['sent' => 0, 'failed' => 0, 'dry_run' => $dry, 'error' => null];
    if (!$dry) set_time_limit(0); // long bulk loops must not hit max_execution_time
    $sent = 0; $failed = 0; $error = null; $resp = [];
    // ponytail: one HTTP call per recipient; batch if Mista supports multi-recipient and bulk lists grow past a few hundred
    foreach ($phones as $phone) {
        if ($dry) { $sent++; continue; }
        $ch = curl_init('https://api.mista.io/sms');
        curl_setopt_array($ch, [
            CURLOPT_POST => true, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 15,
            CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'Authorization: Bearer ' . $c['mista_key']],
            CURLOPT_POSTFIELDS => json_encode(['recipient' => $phone, 'sender_id' => $c['sms_sender'],
                'type' => 'plain', 'message' => $message], JSON_INVALID_UTF8_SUBSTITUTE),
        ]);
        $r = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        if ($r !== false && $code >= 200 && $code < 300) $sent++;
        else { $failed++; $error = $r === false ? curl_error($ch) : "HTTP $code"; }
        curl_close($ch);
        $resp[] = "$phone: " . ($r === false ? $error : $r);
    }
    $n = count($phones);
    $log = $dry ? 'dry run' : implode("\n", $resp);
    $st = db()->prepare('INSERT INTO sms_log (user_id, kind, recipients, message, response) VALUES (?,?,?,?,?)');
    $st->bind_param('isiss', $userId, $kind, $n, $message, $log);
    $st->execute();
    return ['sent' => $sent, 'failed' => $failed, 'dry_run' => $dry, 'error' => $error];
}
