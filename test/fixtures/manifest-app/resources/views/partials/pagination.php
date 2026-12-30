<?php

/* view-contracts:start — generated; edit .view-contracts.json */
/**
 * @var array{page:int,pages:int,per_page:int,offset:int,total:int} $pagination
 */
/* view-contracts:end */

// Sample partial used by the fixture project.
?>
<?php if ((int) ($pagination['pages'] ?? 1) > 1): ?>
<nav aria-label="Pagination">
    <span>Page <?= (int) $pagination['page'] ?> of <?= (int) $pagination['pages'] ?></span>
</nav>
<?php endif; ?>
