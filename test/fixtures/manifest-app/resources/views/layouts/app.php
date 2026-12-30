<?php

/* view-contracts:start — generated; edit .view-contracts.json */
/**
 * @var string $pageTitle
 * @var string $activeNav
 * @var string $content
 */
/* view-contracts:end */

// Sample layout used by the fixture project.
?>
<!doctype html>
<html lang="en">
<head>
    <title><?= htmlspecialchars($pageTitle, ENT_QUOTES, 'UTF-8') ?></title>
</head>
<body data-nav="<?= htmlspecialchars($activeNav, ENT_QUOTES, 'UTF-8') ?>">
<?= $content ?>
</body>
</html>
