<?php
// Constatio — page servie à un robot, puis comptée.
//
// Un robot (moteur de recherche, assistant IA, aperçu de lien) ne lance pas le code
// des pages : il ne se compte que côté serveur. Le fichier .htaccess n'envoie ici QUE
// les visiteurs dont la signature ressemble à celle d'un robot ; les personnes ne
// passent jamais par ce script.
//
// Règle absolue : le robot reçoit exactement la page qu'il aurait reçue sans ce script.
// Le comptage vient après l'envoi de la page, et son échec ne change rien pour le robot.
// On ne garde ni adresse IP ni rien de personnel : un compteur par jour, robot et page.

$racine = realpath($_SERVER['DOCUMENT_ROOT'] ?? __DIR__) ?: __DIR__;
$chemin = rawurldecode((string) (parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/'));
$fichier = null;

if (strpos($chemin, "\0") === false && strpos($chemin, '..') === false) {
    $cible = $racine . $chemin;
    if (is_dir($cible)) {
        // Comme le serveur : un dossier se lit avec sa barre finale.
        if (substr($chemin, -1) !== '/') {
            header('Location: ' . $chemin . '/', true, 301);
            exit;
        }
        $cible .= 'index.html';
    }
    $reel = realpath($cible);
    if ($reel !== false && is_file($reel) && strncmp($reel, $racine . DIRECTORY_SEPARATOR, strlen($racine) + 1) === 0
        && !preg_match('/\.(php|conf)$/i', $reel) && basename($reel)[0] !== '.') {
        $fichier = $reel;
    }
}
// Adresse de l'application (ni fichier ni dossier) : la page d'accueil, comme pour tout le monde.
if ($fichier === null) {
    $fichier = $racine . '/index.html';
}

$types = [
    'html' => 'text/html; charset=utf-8', 'txt' => 'text/plain; charset=utf-8', 'xml' => 'application/xml; charset=utf-8',
    'json' => 'application/json; charset=utf-8', 'webmanifest' => 'application/manifest+json', 'css' => 'text/css; charset=utf-8',
    'js' => 'text/javascript; charset=utf-8', 'svg' => 'image/svg+xml', 'png' => 'image/png', 'jpg' => 'image/jpeg',
    'jpeg' => 'image/jpeg', 'webp' => 'image/webp', 'ico' => 'image/x-icon', 'pdf' => 'application/pdf', 'woff2' => 'font/woff2',
];
$extension = strtolower(pathinfo($fichier, PATHINFO_EXTENSION));
header('Content-Type: ' . ($types[$extension] ?? 'application/octet-stream'));
header('Content-Length: ' . filesize($fichier));
header('Last-Modified: ' . gmdate('D, d M Y H:i:s', filemtime($fichier)) . ' GMT');
// Pas de mise en cache : chaque visite doit passer par ici pour être comptée.
header('Cache-Control: no-cache');
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') {
    readfile($fichier);
}

// La page est partie : on rend la main au robot avant de compter.
if (function_exists('litespeed_finish_request')) {
    litespeed_finish_request();
} elseif (function_exists('fastcgi_finish_request')) {
    fastcgi_finish_request();
} else {
    @ob_flush();
    flush();
}

// On ne compte que les pages et les fichiers faits pour les robots, pas les images ni le code.
if (!in_array($extension, ['html', 'txt', 'xml'], true)) {
    exit;
}
$reglage = @include __DIR__ . '/visite-robot.conf.php';
if (!is_array($reglage) || empty($reglage['url']) || empty($reglage['cle']) || !function_exists('curl_init')) {
    exit;
}
$appel = curl_init(rtrim($reglage['url'], '/') . '/rpc/visite_robot');
curl_setopt_array($appel, [
    CURLOPT_POST => true,
    CURLOPT_POSTFIELDS => json_encode(['p_agent' => substr((string) ($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 600), 'p_chemin' => $chemin]),
    CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'apikey: ' . $reglage['cle'], 'Authorization: Bearer ' . $reglage['cle']],
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_CONNECTTIMEOUT => 2,
    CURLOPT_TIMEOUT => 3,
]);
@curl_exec($appel);
