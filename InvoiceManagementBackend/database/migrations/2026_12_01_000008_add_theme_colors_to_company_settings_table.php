<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('company_settings', function (Blueprint $table) {
            if (!Schema::hasColumn('company_settings', 'theme_color')) {
                $table->string('theme_color', 20)->default('#FF9D00')->after('default_currency_symbol');
            }
            if (!Schema::hasColumn('company_settings', 'invoice_theme_color')) {
                $table->string('invoice_theme_color', 20)->default('#711C6C')->after('theme_color');
            }
        });
    }

    public function down(): void
    {
        Schema::table('company_settings', function (Blueprint $table) {
            if (Schema::hasColumn('company_settings', 'invoice_theme_color')) {
                $table->dropColumn('invoice_theme_color');
            }
            if (Schema::hasColumn('company_settings', 'theme_color')) {
                $table->dropColumn('theme_color');
            }
        });
    }
};
