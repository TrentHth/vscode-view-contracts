<?php

/**
 * Minimal contract definition for the self-contained test fixture.
 */
return [
    'views' => [
        'dashboard' => [
            'pageTitle' => 'string',
            'greeting' => 'string',
            'stats' => 'array{books:int,lowStock:int}',
        ],
        'books/index' => [
            'pageTitle' => 'string',
            'books' => 'list<array{id:int,title:string}>',
            'keyword' => 'string',
        ],
    ],
    'layouts' => [
        'layouts/app' => [
            'pageTitle' => 'string',
            'activeNav' => 'string',
            'content' => 'string',
        ],
    ],
    'partials' => [
        'partials/pagination' => [
            'pagination' => 'array{page:int,pages:int,per_page:int,offset:int,total:int}',
        ],
    ],
];
