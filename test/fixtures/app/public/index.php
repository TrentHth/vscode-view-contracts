<?php

use App\View;

View::render('books/index', [
    'pageTitle' => 'Books',
    'books' => [],
    'keyword' => '',
]);
