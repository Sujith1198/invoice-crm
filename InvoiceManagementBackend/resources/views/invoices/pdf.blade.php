<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <title>Tax Invoice {{ $invoice->invoice_number }}</title>
    @php
        $activeThemeColor = (isset($themeColor) && preg_match('/^#[0-9A-Fa-f]{6}$/', $themeColor))
            ? $themeColor
            : ((isset($settings->invoice_theme_color) && preg_match('/^#[0-9A-Fa-f]{6}$/', $settings->invoice_theme_color))
                ? $settings->invoice_theme_color
                : '#711C6C');
    @endphp
    <style>
        * {
            box-sizing: border-box;
            margin: 0;
            padding: 0;
            font-family: 'DejaVu Sans', Helvetica, Arial, sans-serif;
            color: #222222;
        }
        @page {
            margin: 26px 34px 26px 34px;
            size: a4 portrait;
        }
        body {
            background: #ffffff;
            font-size: 11px;
            line-height: 1.4;
            padding: 12px 14px;
        }
        .watermark {
            position: fixed;
            top: 34%;
            left: 50%;
            width: 440px;
            margin-left: -220px;
            text-align: center;
            opacity: 0.08;
            z-index: -1000;
        }
        .header-table {
            width: 100%;
            margin-bottom: 16px;
            border-collapse: collapse;
        }
        .header-meta {
            text-align: right;
            vertical-align: top;
            padding-top: 2px;
        }
        .invoice-date {
            font-size: 13.5px;
            font-weight: 400;
            color: #222222;
            margin-bottom: 3px;
        }
        .invoice-number-title {
            font-size: 16.5px;
            font-weight: 700;
            color: #111111;
            letter-spacing: -0.2px;
        }
        .address-table {
            width: 100%;
            margin-bottom: 20px;
            border-collapse: collapse;
        }
        .address-col {
            vertical-align: top;
            font-size: 11px;
            line-height: 1.45;
            color: #222222;
        }
        .address-label {
            color: #333333;
            font-weight: 400;
        }
        .company-name-bold {
            font-size: 13px;
            font-weight: 600;
            color: #111111;
            margin: 1px 0 2px 0;
        }
        .to-name-bold {
            font-size: 13px;
            font-weight: 600;
            color: #111111;
            margin: 1px 0 2px 0;
        }
        .items-table {
            width: 100%;
            border-collapse: collapse;
            margin-bottom: 0;
        }
        .items-table th {
            background-color: {{ $activeThemeColor }};
            color: #ffffff;
            font-size: 11px;
            font-weight: 700;
            padding: 8px 8px;
            text-align: left;
            border: none;
        }
        .items-table th.text-center {
            text-align: center;
        }
        .items-table th.text-right {
            text-align: right;
        }
        .items-table td {
            padding: 9px 8px;
            font-size: 11px;
            vertical-align: top;
            border-bottom: 1px solid #DCDCDC;
            color: #222222;
        }
        .items-table tr:last-child td {
            border-bottom: none;
        }
        .items-table td.text-center {
            text-align: center;
        }
        .items-table td.text-right {
            text-align: right;
        }
        .table-bottom-bar {
            width: 100%;
            border-bottom: 1.5px solid {{ $activeThemeColor }};
            margin-bottom: 72px;
        }
        .footer-section {
            width: 100%;
            border-collapse: collapse;
        }
        .cheque-badge {
            display: inline-block;
            background-color: #B8DFC0;
            color: #1B4D24;
            padding: 1px 4px;
            font-size: 10.5px;
            font-weight: 500;
            margin-bottom: 3px;
            line-height: 1.25;
        }
        .cheque-company {
            font-size: 13px;
            font-weight: 600;
            color: #111111;
            text-transform: uppercase;
            margin-bottom: 10px;
        }
        .paynow-wrap {
            margin-bottom: 8px;
        }
        .uen-text {
            font-size: 12.5px;
            font-weight: 600;
            color: #111111;
        }
        .totals-table {
            width: 100%;
            border-collapse: collapse;
            border-top: 1px solid {{ $activeThemeColor }};
            border-bottom: 1.5px solid {{ $activeThemeColor }};
        }
        .totals-table td {
            padding: 9px 6px;
            font-size: 13px;
            color: #222222;
        }
        .totals-table tr.sub-row td {
            padding: 4px 6px;
            font-size: 11px;
            color: #444444;
            border-bottom: 1px solid #eeeeee;
        }
        .totals-table td.total-label {
            font-weight: 500;
            color: #222222;
        }
        .totals-table td.total-val {
            text-align: right;
            font-weight: 500;
            color: #111111;
            font-size: 13.5px;
        }
        .notes-section {
            margin-top: 18px;
            font-size: 10.5px;
            color: #555555;
        }
        .system-footer {
            position: fixed;
            bottom: 14px;
            left: 0;
            right: 0;
            text-align: center;
            font-size: 11px;
            font-style: italic;
            color: #111111;
        }
    </style>
</head>
<body>

    @php
        $cleanInvoiceNumber = preg_replace('/^(INV|INVOICE)[-_#\s]*/i', '', $invoice->invoice_number);
        $cleanInvoiceNumber = ltrim($cleanInvoiceNumber, '# ');
        $currency = $settings->default_currency ?? 'SGD';
        $invoiceDate = \Carbon\Carbon::parse($invoice->invoice_date)->format('d/m/Y');

        // Crisp SVG Data URIs for DomPDF
        $logoCheckSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="44" height="38" viewBox="0 0 44 38"><rect width="44" height="38" fill="' . $activeThemeColor . '"/><path d="M10 18 L18.5 29 L43 3" fill="none" stroke="#ffffff" stroke-width="4.5" stroke-linecap="square" stroke-linejoin="miter"/></svg>';
        $logoCheckUri = 'data:image/svg+xml;base64,' . base64_encode($logoCheckSvg);

        $paynowSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="142" height="26" viewBox="0 0 142 26">'
            . '<text x="0" y="21" font-family="Helvetica, Arial, sans-serif" font-size="22" font-weight="800" fill="' . $activeThemeColor . '" letter-spacing="0.5">PAYN</text>'
            . '<circle cx="84" cy="13" r="9" fill="none" stroke="' . $activeThemeColor . '" stroke-width="3.2"/>'
            . '<path d="M79 13 L82.8 16.8 L89.5 9.5" fill="none" stroke="' . $activeThemeColor . '" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>'
            . '<text x="97" y="21" font-family="Helvetica, Arial, sans-serif" font-size="22" font-weight="800" fill="' . $activeThemeColor . '">W</text>'
            . '</svg>';
        $paynowUri = 'data:image/svg+xml;base64,' . base64_encode($paynowSvg);
    @endphp

    <!-- Watermark in Background -->
    <div class="watermark">
        <table style="border-collapse: collapse; margin: 0 auto;">
            <tr>
                <td style="vertical-align: middle; padding-right: 10px;">
                    <img src="{{ $logoCheckUri }}" width="78" height="68" alt="" />
                </td>
                <td style="vertical-align: middle; text-align: left;">
                    <div style="font-size: 36px; font-weight: 700; color: {{ $activeThemeColor }}; line-height: 0.98;">Permit</div>
                    <div style="font-size: 36px; font-weight: 700; color: {{ $activeThemeColor }}; line-height: 0.98;">Declaration</div>
                </td>
            </tr>
        </table>
    </div>

    <!-- Header Section -->
    <table class="header-table">
        <tr>
            <td style="vertical-align: top; width: 56%;">
                <table style="border-collapse: collapse;">
                    <tr>
                        <td style="vertical-align: middle; padding-right: 6px;">
                            <img src="{{ $logoCheckUri }}" width="44" height="38" alt="Permit Declaration" />
                        </td>
                        <td style="vertical-align: middle;">
                            <div style="font-size: 20px; font-weight: 700; color: {{ $activeThemeColor }}; line-height: 0.96;">Permit</div>
                            <div style="font-size: 20px; font-weight: 700; color: {{ $activeThemeColor }}; line-height: 0.96;">Declaration</div>
                        </td>
                    </tr>
                </table>
            </td>
            <td class="header-meta" style="width: 44%;">
                <div class="invoice-date">Date : {{ $invoiceDate }}</div>
                <div class="invoice-number-title">Invoice #{{ $cleanInvoiceNumber }}</div>
            </td>
        </tr>
    </table>

    <!-- Address Section (From & To) -->
    <table class="address-table">
        <tr>
            <td class="address-col" style="width: 57%; padding-right: 18px;">
                <div class="address-label">From:</div>
                <div class="company-name-bold">{{ $settings->company_name ?? 'Chola Logistics Pte Ltd' }}</div>
                <div>{{ $settings->company_address ?? 'Blk-640, Rowell Road, #01-54, Singapore 200640' }}</div>
                <div>Tel: {{ $settings->phone_number ?? '+65 62917747 | HP: +65 90144400' }}</div>
                <div>Email: {{ $settings->email ?? 'accounts@permitdeclaration.com.sg' }}</div>
                <div>www.permitdeclaration.com.sg</div>
                <div>Contact: +65 8977 6622</div>
            </td>
            <td class="address-col" style="width: 43%;">
                @if(!empty($invoice->company_name))
                    <div><span class="address-label">To:</span> {{ $invoice->company_name }}</div>
                    <div class="to-name-bold">Name: {{ $invoice->customer_name }}</div>
                @else
                    <div><span class="address-label">To:</span> {{ $invoice->customer_name }}</div>
                    <div class="to-name-bold">Name: {{ $invoice->customer_name }}</div>
                @endif
                @if(!empty($invoice->customer_address))
                    <div><span class="address-label">Address:</span> {!! nl2br(e($invoice->customer_address)) !!}</div>
                @endif
                @if(!empty($invoice->customer_phone))
                    <div><span class="address-label">Phone:</span> {{ $invoice->customer_phone }}</div>
                @endif
            </td>
        </tr>
    </table>

    <!-- Line Items Table -->
    <table class="items-table">
        <thead>
            <tr>
                <th style="width: 6%;" class="text-center">#</th>
                <th style="width: 24%;">product name</th>
                <th style="width: 31%;">Description</th>
                <th style="width: 17%;">Unit Cost {{ $currency }}</th>
                <th style="width: 8%;">Qty</th>
                <th style="width: 14%;" class="text-right">Total {{ $currency }}</th>
            </tr>
        </thead>
        <tbody>
            @foreach($invoice->items as $idx => $item)
                <tr>
                    <td class="text-center">{{ $idx + 1 }}</td>
                    <td style="text-transform: uppercase;">{{ $item->item_name }}</td>
                    <td>{{ $item->description ?: '-' }}</td>
                    <td>{{ number_format($item->price, 2) }}</td>
                    <td>{{ rtrim(rtrim(number_format($item->quantity, 2), '0'), '.') }}</td>
                    <td class="text-right">{{ number_format($item->line_total, 2) }}</td>
                </tr>
            @endforeach
        </tbody>
    </table>
    <div class="table-bottom-bar"></div>

    <!-- Cheque / PayNow & Total Section -->
    <table class="footer-section">
        <tr>
            <td style="vertical-align: top; width: 57%;">
                <div class="cheque-badge">All Cheques should be crossed and made payable to</div>
                <div class="cheque-company">
                    {{ strtoupper($settings->company_name ?? 'CHOLA LOGISTICS PTE LTD') }}
                </div>
                <div class="paynow-wrap">
                    <img src="{{ $paynowUri }}" width="136" height="25" alt="PAYNOW" />
                </div>
                <div class="uen-text">
                    UEN: 201835067C
                </div>
            </td>
            <td style="vertical-align: top; width: 43%;">
                <table class="totals-table">
                    @if($invoice->total_gst > 0 || $invoice->discount > 0 || $invoice->additional_charges > 0)
                        <tr class="sub-row">
                            <td>Subtotal</td>
                            <td style="text-align: right;">{{ number_format($invoice->subtotal, 2) }}</td>
                        </tr>
                        @if($invoice->total_gst > 0)
                            <tr class="sub-row">
                                <td>GST</td>
                                <td style="text-align: right;">{{ number_format($invoice->total_gst, 2) }}</td>
                            </tr>
                        @endif
                        @if($invoice->discount > 0)
                            <tr class="sub-row">
                                <td>Discount</td>
                                <td style="text-align: right;">-{{ number_format($invoice->discount, 2) }}</td>
                            </tr>
                        @endif
                        @if($invoice->additional_charges > 0)
                            <tr class="sub-row">
                                <td>Additional Charges</td>
                                <td style="text-align: right;">{{ number_format($invoice->additional_charges, 2) }}</td>
                            </tr>
                        @endif
                    @endif
                    <tr>
                        <td class="total-label">Total</td>
                        <td class="total-val">{{ number_format($invoice->grand_total, 2) }}</td>
                    </tr>
                </table>
            </td>
        </tr>
    </table>

    @if(!empty($invoice->notes))
        <div class="notes-section">
            <strong>Notes:</strong> {{ $invoice->notes }}
        </div>
    @endif

    <!-- System Generated Footer -->
    <div class="system-footer">
        {{ $settings->invoice_footer ?? 'This is a system generated invoice no authorized signature needed.' }}
    </div>

</body>
</html>
