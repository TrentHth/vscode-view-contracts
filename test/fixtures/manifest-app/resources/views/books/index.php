<?php

/* view-contracts:start — generated; edit .view-contracts.json */
/**
 * @var string $pageTitle
 * @var list<array{id:int,title:string}> $books
 * @var string $keyword
 */
/* view-contracts:end */

// Sample template used by the fixture project.
?>
<h1><?= htmlspecialchars($pageTitle, ENT_QUOTES, 'UTF-8') ?></h1>
<p>Keyword: <?= htmlspecialchars($keyword, ENT_QUOTES, 'UTF-8') ?></p>
<ul>
<?php foreach ($books as $book): ?>
    <li><?= (int) $book['id'] ?>: <?= htmlspecialchars($book['title'], ENT_QUOTES, 'UTF-8') ?></li>
<?php endforeach; ?>
</ul>
