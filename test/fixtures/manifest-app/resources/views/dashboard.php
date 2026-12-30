<?php

/* view-contracts:start — generated; edit .view-contracts.json */
/**
 * @var string $pageTitle
 * @var string $greeting
 * @var array{books:int,lowStock:int} $stats
 */
/* view-contracts:end */

// Sample template used by the fixture project.
?>
<h1><?= htmlspecialchars($pageTitle, ENT_QUOTES, 'UTF-8') ?></h1>
<p><?= htmlspecialchars($greeting, ENT_QUOTES, 'UTF-8') ?></p>
<p>Books: <?= (int) $stats['books'] ?> / low stock: <?= (int) $stats['lowStock'] ?></p>
