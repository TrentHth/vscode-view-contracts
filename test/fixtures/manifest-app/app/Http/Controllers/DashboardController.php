<?php

namespace App\Http\Controllers;

use App\View;

final class DashboardController
{
    public function index(): void
    {
        $greeting = 'Welcome';
        $stats = ['books' => 12, 'lowStock' => 2];
        View::render('dashboard', [
            'pageTitle' => 'Dashboard',
            'greeting' => $greeting,
            'stats' => $stats,
        ]);
    }
}
