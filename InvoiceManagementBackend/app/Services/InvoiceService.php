<?php

namespace App\Services;

use App\Models\CompanySetting;
use App\Models\Customer;
use App\Models\Invoice;
use App\Models\InvoiceItem;
use App\Models\InvoiceSequence;
use App\Models\Payment;
use Barryvdh\DomPDF\Facade\Pdf;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Exception;

class InvoiceService
{
    /**
     * Generate the next unique invoice number in format YYYYMMDD0001 without prefix
     */
    public function generateInvoiceNumber(?string $date = null): string
    {
        return DB::transaction(function () use ($date) {
            $datePrefix = !empty($date) ? date('Ymd', strtotime($date)) : date('Ymd'); // e.g. 20261118 or 20261117

            // Find highest existing invoice number for this date prefix
            $lastSeq = 0;
            $latest = Invoice::where('invoice_number', 'like', "{$datePrefix}%")
                ->orderBy('invoice_number', 'desc')
                ->first();

            if ($latest && preg_match('/^' . $datePrefix . '(\d{4})$/', $latest->invoice_number, $matches)) {
                $lastSeq = (int) $matches[1];
            } else {
                // Also check if any existing invoices end with 4 digits for this date
                $fallback = Invoice::where('invoice_number', 'like', "%{$datePrefix}%")
                    ->orderBy('id', 'desc')
                    ->first();
                if ($fallback && preg_match('/(\d{4})$/', $fallback->invoice_number, $m)) {
                    $lastSeq = (int) $m[1];
                }
            }

            $nextSeq = $lastSeq + 1;

            return sprintf('%s%04d', $datePrefix, $nextSeq);
        });
    }

    /**
     * Calculate all totals server-side safely
     */
    public function calculateTotals(array $itemsData, float $discount = 0.0, float $additionalCharges = 0.0): array
    {
        $subtotal = 0.0;
        $totalGst = 0.0;
        $calculatedItems = [];

        foreach ($itemsData as $index => $item) {
            $price = round((float) ($item['price'] ?? 0.0), 2);
            $qty = round((float) ($item['quantity'] ?? 1.0), 2);
            $gstPct = round((float) ($item['gst_percentage'] ?? 0.0), 2);

            $lineTotal = round($price * $qty, 2);
            $gstAmount = round(($lineTotal * $gstPct) / 100.0, 2);

            $subtotal += $lineTotal;
            $totalGst += $gstAmount;

            $calculatedItems[] = [
                'item_id' => $item['item_id'] ?? null,
                'item_name' => $item['item_name'] ?? 'Custom Item',
                'description' => $item['description'] ?? null,
                'price' => $price,
                'quantity' => $qty,
                'gst_percentage' => $gstPct,
                'gst_amount' => $gstAmount,
                'line_total' => $lineTotal,
                'sort_order' => $item['sort_order'] ?? $index,
            ];
        }

        $subtotal = round($subtotal, 2);
        $totalGst = round($totalGst, 2);
        $discount = round(max(0, $discount), 2);
        $additionalCharges = round(max(0, $additionalCharges), 2);

        $grandTotal = round(max(0, $subtotal + $totalGst - $discount + $additionalCharges), 2);

        return [
            'subtotal' => $subtotal,
            'total_gst' => $totalGst,
            'discount' => $discount,
            'additional_charges' => $additionalCharges,
            'grand_total' => $grandTotal,
            'items' => $calculatedItems,
        ];
    }

    /**
     * Create invoice with transaction
     */
    public function createInvoice(array $data): Invoice
    {
        return DB::transaction(function () use ($data) {
            $invoiceDate = $data['invoice_date'] ?? date('Y-m-d');
            $rawNumber = $data['invoice_number'] ?? '';

            // Clean any prefix if entered (strip INV, INVOICE, #, dashes)
            $cleanNumber = preg_replace('/^(INV|INVOICE)[-_#\s]*/i', '', $rawNumber);
            $cleanNumber = ltrim($cleanNumber, '# ');

            if (empty($cleanNumber) || !preg_match('/^\d{8}\d{4}$/', $cleanNumber)) {
                $invoiceNumber = $this->generateInvoiceNumber($invoiceDate);
            } else {
                $invoiceNumber = $cleanNumber;
            }

            // Check uniqueness
            if (Invoice::where('invoice_number', $invoiceNumber)->exists()) {
                $invoiceNumber = $this->generateInvoiceNumber($invoiceDate);
            }

            $discount = (float) ($data['discount'] ?? 0.0);
            $additionalCharges = (float) ($data['additional_charges'] ?? 0.0);
            $itemsData = $data['items'] ?? [];

            $calc = $this->calculateTotals($itemsData, $discount, $additionalCharges);

            $amountPaid = 0.0;
            $balanceDue = $calc['grand_total'];

            $status = $data['status'] ?? 'Draft';
            if ($status === 'Generated' && Carbon::parse($data['due_date'])->isPast() && $balanceDue > 0) {
                $status = 'Overdue';
            }

            $invoice = Invoice::create([
                'document_upload_id' => $data['document_upload_id'] ?? null,
                'invoice_number' => $invoiceNumber,
                'invoice_date' => $data['invoice_date'] ?? date('Y-m-d'),
                'due_date' => $data['due_date'] ?? date('Y-m-d', strtotime('+30 days')),
                'customer_id' => $data['customer_id'] ?? null,
                'customer_name' => $data['customer_name'] ?? 'Walk-in Customer',
                'company_name' => $data['company_name'] ?? null,
                'customer_address' => $data['customer_address'] ?? null,
                'customer_phone' => $data['customer_phone'] ?? null,
                'customer_email' => $data['customer_email'] ?? null,
                'payment_method' => $data['payment_method'] ?? 'Monthly Pay',
                'subtotal' => $calc['subtotal'],
                'total_gst' => $calc['total_gst'],
                'discount' => $calc['discount'],
                'additional_charges' => $calc['additional_charges'],
                'grand_total' => $calc['grand_total'],
                'amount_paid' => $amountPaid,
                'balance_due' => $balanceDue,
                'payment_terms' => $data['payment_terms'] ?? 'Due on receipt',
                'notes' => $data['notes'] ?? null,
                'terms_and_conditions' => $data['terms_and_conditions'] ?? null,
                'status' => $status,
            ]);

            foreach ($calc['items'] as $item) {
                $item['invoice_id'] = $invoice->id;
                InvoiceItem::create($item);
            }

            return $invoice->load(['items', 'customer', 'payments']);
        });
    }

    /**
     * Update invoice with transaction
     */
    public function updateInvoice(Invoice $invoice, array $data): Invoice
    {
        return DB::transaction(function () use ($invoice, $data) {
            $discount = (float) ($data['discount'] ?? $invoice->discount);
            $additionalCharges = (float) ($data['additional_charges'] ?? $invoice->additional_charges);
            $itemsData = $data['items'] ?? [];

            $calc = $this->calculateTotals($itemsData, $discount, $additionalCharges);

            $amountPaid = (float) $invoice->amount_paid;
            $balanceDue = round(max(0, $calc['grand_total'] - $amountPaid), 2);

            $status = $data['status'] ?? $invoice->status;
            if ($status !== 'Draft' && $status !== 'Cancelled') {
                if ($balanceDue <= 0 && $calc['grand_total'] > 0) {
                    $status = 'Paid';
                } elseif ($amountPaid > 0) {
                    $status = 'Partially Paid';
                } elseif (Carbon::parse($data['due_date'] ?? $invoice->due_date)->isPast()) {
                    $status = 'Overdue';
                } else {
                    $status = 'Generated';
                }
            }

            $updateData = [
                'invoice_date' => $data['invoice_date'] ?? $invoice->invoice_date,
                'due_date' => $data['due_date'] ?? $invoice->due_date,
                'customer_id' => array_key_exists('customer_id', $data) ? $data['customer_id'] : $invoice->customer_id,
                'customer_name' => $data['customer_name'] ?? $invoice->customer_name,
                'company_name' => $data['company_name'] ?? $invoice->company_name,
                'customer_address' => $data['customer_address'] ?? $invoice->customer_address,
                'customer_phone' => $data['customer_phone'] ?? $invoice->customer_phone,
                'customer_email' => $data['customer_email'] ?? $invoice->customer_email,
                'payment_method' => $data['payment_method'] ?? $invoice->payment_method,
                'subtotal' => $calc['subtotal'],
                'total_gst' => $calc['total_gst'],
                'discount' => $calc['discount'],
                'additional_charges' => $calc['additional_charges'],
                'grand_total' => $calc['grand_total'],
                'amount_paid' => $amountPaid,
                'balance_due' => $balanceDue,
                'payment_terms' => $data['payment_terms'] ?? $invoice->payment_terms,
                'notes' => $data['notes'] ?? $invoice->notes,
                'terms_and_conditions' => $data['terms_and_conditions'] ?? $invoice->terms_and_conditions,
                'status' => $status,
            ];

            if (!empty($data['invoice_number'])) {
                $cleanNumber = preg_replace('/^(INV|INVOICE)[-_#\s]*/i', '', $data['invoice_number']);
                $cleanNumber = ltrim($cleanNumber, '# ');
                if (!empty($cleanNumber)) {
                    $updateData['invoice_number'] = $cleanNumber;
                }
            }

            $invoice->update($updateData);

            // Replace line items
            $invoice->items()->delete();
            foreach ($calc['items'] as $item) {
                $item['invoice_id'] = $invoice->id;
                InvoiceItem::create($item);
            }

            return $invoice->fresh(['items', 'customer', 'payments']);
        });
    }

    /**
     * Record payment against an invoice
     */
    public function recordPayment(Invoice $invoice, array $paymentData): Payment
    {
        return DB::transaction(function () use ($invoice, $paymentData) {
            $amount = round((float) $paymentData['amount'], 2);

            if ($amount <= 0) {
                throw new Exception('Payment amount must be greater than zero.');
            }

            if ($amount > $invoice->balance_due + 0.01) {
                throw new Exception("Payment amount exceeds balance due of {$invoice->balance_due}.");
            }

            $year = date('Y');
            $paymentCount = Payment::whereYear('created_at', $year)->count() + 1;
            $paymentNumber = sprintf('PAY-%d-%04d', $year, $paymentCount);

            $payment = Payment::create([
                'invoice_id' => $invoice->id,
                'payment_number' => $paymentNumber,
                'payment_date' => $paymentData['payment_date'] ?? date('Y-m-d'),
                'amount' => $amount,
                'payment_method' => $paymentData['payment_method'] ?? 'Bank Transfer',
                'reference_number' => $paymentData['reference_number'] ?? null,
                'notes' => $paymentData['notes'] ?? null,
            ]);

            $newAmountPaid = round($invoice->amount_paid + $amount, 2);
            $newBalanceDue = round(max(0, $invoice->grand_total - $newAmountPaid), 2);

            $status = $newBalanceDue <= 0.00 ? 'Paid' : 'Partially Paid';

            $invoice->update([
                'amount_paid' => $newAmountPaid,
                'balance_due' => $newBalanceDue,
                'status' => $status,
            ]);

            return $payment;
        });
    }

    /**
     * Sanitize hex color code safely (#RRGGBB)
     */
    public function sanitizeHexColor(?string $color, string $default = '#711C6C'): string
    {
        if (!empty($color) && preg_match('/^#[0-9A-Fa-f]{6}$/', trim($color))) {
            return strtoupper(trim($color));
        }
        return $default;
    }

    /**
     * Generate PDF binary
     */
    public function generatePdf(Invoice $invoice, ?string $themeColor = null)
    {
        $settings = CompanySetting::first() ?? new CompanySetting([
            'company_name' => 'Chola Logistics Pte Ltd',
            'company_address' => 'Blk-640, Rowell Road, #01-54, Singapore 200640',
            'phone_number' => '+65 62917747 | HP: +65 90144400',
            'email' => 'accounts@permitdeclaration.com.sg',
            'default_currency' => 'SGD',
            'default_currency_symbol' => '$',
            'invoice_theme_color' => '#711C6C',
            'invoice_footer' => 'This is a system generated invoice no authorized signature needed.',
        ]);

        $resolvedThemeColor = $this->sanitizeHexColor(
            $themeColor ?: ($settings->invoice_theme_color ?? null),
            '#711C6C'
        );

        $invoice->load(['items', 'payments', 'customer']);

        $pdf = Pdf::loadView('invoices.pdf', [
            'invoice' => $invoice,
            'settings' => $settings,
            'currencySymbol' => $settings->default_currency_symbol ?: '$',
            'themeColor' => $resolvedThemeColor,
        ]);

        $pdf->setPaper('a4', 'portrait');
        $pdf->setOption('isHtml5ParserEnabled', true);
        $pdf->setOption('isRemoteEnabled', true);
        $pdf->setOption('defaultFont', 'DejaVu Sans');

        return $pdf;
    }

    /**
     * Dispatch invoice email with PDF attachment to customer's first email.
     */
    public function sendInvoiceEmail(Invoice $invoice, array $options = []): array
    {
        $invoice->load(['customer', 'items']);
        $liveCustomerEmail = $invoice->customer?->email;
        $rawEmail = !empty($options['email'])
            ? $options['email']
            : ($liveCustomerEmail ?: ($invoice->customer_email ?? ''));

        // Keep invoice snapshot in sync with customer live email
        if (!empty($liveCustomerEmail) && $invoice->customer_email !== $liveCustomerEmail) {
            $invoice->update(['customer_email' => $liveCustomerEmail]);
        }

        // Extract all valid email addresses (handles commas, semicolons, whitespace, slashes)
        preg_match_all('/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/', $rawEmail, $matches);
        $detectedEmails = !empty($matches[0]) ? array_values(array_unique($matches[0])) : [];

        if (empty($detectedEmails)) {
            throw new Exception("No valid email address found for customer '{$invoice->customer_name}'.");
        }

        // Always select the first email when multiple are available
        $primaryEmail = $detectedEmails[0];

        $settings = CompanySetting::first() ?? new CompanySetting([
            'company_name' => 'Chola Logistics Pte Ltd',
            'company_address' => 'Blk-640, Rowell Road, #01-54, Singapore 200640',
            'phone_number' => '+65 62917747 | HP: +65 90144400',
            'email' => 'accounts@permitdeclaration.com.sg',
            'default_currency' => 'SGD',
            'default_currency_symbol' => '$',
            'invoice_theme_color' => '#711C6C',
            'invoice_footer' => 'This is a system generated invoice no authorized signature needed.',
        ]);

        $themeColor = $this->sanitizeHexColor(
            $options['theme_color'] ?? ($settings->invoice_theme_color ?? null),
            '#711C6C'
        );

        $companyName = $settings->company_name ?: 'Chola Logistics Pte Ltd';
        $companyNameUpper = strtoupper($companyName);
        $companyAddress = $settings->company_address ?: 'Blk-640, Rowell Road, #01-54, Singapore 200640';
        $companyPhone = $settings->phone_number ?: '+65 62917747 | HP: +65 90144400';
        $companyEmail = $settings->email ?: 'accounts@permitdeclaration.com.sg';
        $currency = $settings->default_currency ?: 'SGD';

        // Generate clean number & PDF
        $cleanNumber = preg_replace('/^(INV|INVOICE)[-_#\s]*/i', '', $invoice->invoice_number);
        $cleanNumber = ltrim($cleanNumber, '# ');

        $pdf = $this->generatePdf($invoice, $themeColor);
        $pdfBinary = $pdf->output();
        $filename = "Invoice-{$cleanNumber}.pdf";

        $subject = !empty($options['subject'])
            ? $options['subject']
            : "Tax Invoice #{$cleanNumber} from {$companyName}";

        $customNote = !empty($options['message'])
            ? nl2br(e($options['message']))
            : 'Please find attached your official tax invoice in PDF format. Thank you for your business!';

        $formattedTotal = number_format((float) $invoice->grand_total, 2);
        $formattedSubtotal = number_format((float) $invoice->subtotal, 2);
        $formattedGst = number_format((float) $invoice->total_gst, 2);
        $formattedDiscount = number_format((float) $invoice->discount, 2);
        $formattedAdditional = number_format((float) $invoice->additional_charges, 2);
        $formattedDate = date('d/m/Y', strtotime($invoice->invoice_date));
        $footerText = $settings->invoice_footer ?: 'This is a system generated invoice no authorized signature needed.';

        $recipientCompany = !empty($invoice->company_name) ? htmlspecialchars($invoice->company_name) : htmlspecialchars($invoice->customer_name);
        $customerNameSafe = htmlspecialchars($invoice->customer_name);
        $customerAddressHtml = !empty($invoice->customer_address)
            ? '<div style="color: #222222;"><span style="color: #333333;">Address:</span> ' . nl2br(htmlspecialchars($invoice->customer_address)) . '</div>'
            : '';
        $customerPhoneHtml = !empty($invoice->customer_phone)
            ? '<div style="color: #222222;"><span style="color: #333333;">Phone:</span> ' . htmlspecialchars($invoice->customer_phone) . '</div>'
            : '';

        // Build item rows HTML
        $itemsHtml = '';
        foreach ($invoice->items as $idx => $item) {
            $num = $idx + 1;
            $name = htmlspecialchars($item->item_name);
            $desc = htmlspecialchars($item->description ?: '-');
            $unitCost = number_format((float) $item->price, 2);
            $qty = rtrim(rtrim(number_format((float) $item->quantity, 2), '0'), '.');
            $lineTot = number_format((float) $item->line_total, 2);

            $itemsHtml .= <<<ROW
            <tr>
                <td style="padding: 9px 8px; border-bottom: 1px solid #DCDCDC; text-align: center; color: #222222; font-size: 11px;">{$num}</td>
                <td style="padding: 9px 8px; border-bottom: 1px solid #DCDCDC; text-transform: uppercase; color: #222222; font-size: 11px;">{$name}</td>
                <td style="padding: 9px 8px; border-bottom: 1px solid #DCDCDC; color: #222222; font-size: 11px;">{$desc}</td>
                <td style="padding: 9px 8px; border-bottom: 1px solid #DCDCDC; color: #222222; font-size: 11px;">{$unitCost}</td>
                <td style="padding: 9px 8px; border-bottom: 1px solid #DCDCDC; color: #222222; font-size: 11px;">{$qty}</td>
                <td style="padding: 9px 8px; border-bottom: 1px solid #DCDCDC; text-align: right; color: #222222; font-size: 11px;">{$lineTot}</td>
            </tr>
ROW;
        }

        $subTotalRowsHtml = '';
        if ((float) $invoice->total_gst > 0 || (float) $invoice->discount > 0 || (float) $invoice->additional_charges > 0) {
            $subTotalRowsHtml .= "<tr><td style=\"padding: 4px 6px; font-size: 11px; color: #444444; border-bottom: 1px solid #eeeeee;\">Subtotal</td><td style=\"padding: 4px 6px; font-size: 11px; color: #444444; text-align: right; border-bottom: 1px solid #eeeeee;\">{$formattedSubtotal}</td></tr>";
            if ((float) $invoice->total_gst > 0) {
                $subTotalRowsHtml .= "<tr><td style=\"padding: 4px 6px; font-size: 11px; color: #444444; border-bottom: 1px solid #eeeeee;\">GST</td><td style=\"padding: 4px 6px; font-size: 11px; color: #444444; text-align: right; border-bottom: 1px solid #eeeeee;\">{$formattedGst}</td></tr>";
            }
            if ((float) $invoice->discount > 0) {
                $subTotalRowsHtml .= "<tr><td style=\"padding: 4px 6px; font-size: 11px; color: #444444; border-bottom: 1px solid #eeeeee;\">Discount</td><td style=\"padding: 4px 6px; font-size: 11px; color: #444444; text-align: right; border-bottom: 1px solid #eeeeee;\">-{$formattedDiscount}</td></tr>";
            }
            if ((float) $invoice->additional_charges > 0) {
                $subTotalRowsHtml .= "<tr><td style=\"padding: 4px 6px; font-size: 11px; color: #444444; border-bottom: 1px solid #eeeeee;\">Additional Charges</td><td style=\"padding: 4px 6px; font-size: 11px; color: #444444; text-align: right; border-bottom: 1px solid #eeeeee;\">{$formattedAdditional}</td></tr>";
            }
        }

        $htmlBody = <<<HTML
<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <style>
        body { font-family: Helvetica, Arial, sans-serif; background-color: #f4f5f7; margin: 0; padding: 24px; color: #222222; }
        .email-container { max-width: 660px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 6px; overflow: hidden; }
        .content { padding: 34px 38px 28px 38px; }
        .message-banner { background-color: #faf7fb; border-left: 3px solid {$themeColor}; padding: 10px 14px; font-size: 12.5px; color: #333333; line-height: 1.5; margin-bottom: 24px; }
        .footer { background: #ffffff; padding: 18px 32px 26px 32px; text-align: center; font-size: 11px; font-style: italic; color: #111111; }
    </style>
</head>
<body>
    <div class="email-container">
        <div class="content">
            <div class="message-banner">
                <strong>Dear {$customerNameSafe},</strong><br>
                {$customNote}
            </div>

            <!-- Header Section with Permit Declaration logo -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 18px;">
                <tr>
                    <td style="vertical-align: top; width: 56%;">
                        <table style="border-collapse: collapse;">
                            <tr>
                                <td style="background-color: {$themeColor}; width: 42px; height: 36px; text-align: center; line-height: 36px; color: #ffffff; font-size: 24px; font-weight: bold; vertical-align: middle;">
                                    &#10003;
                                </td>
                                <td style="padding-left: 7px; vertical-align: middle;">
                                    <div style="font-size: 20px; font-weight: 700; color: {$themeColor}; line-height: 0.98;">Permit</div>
                                    <div style="font-size: 20px; font-weight: 700; color: {$themeColor}; line-height: 0.98;">Declaration</div>
                                </td>
                            </tr>
                        </table>
                    </td>
                    <td style="vertical-align: top; text-align: right; width: 44%;">
                        <div style="font-size: 13.5px; color: #222222; margin-bottom: 3px;">Date : {$formattedDate}</div>
                        <div style="font-size: 16.5px; font-weight: 700; color: #111111;">Invoice #{$cleanNumber}</div>
                    </td>
                </tr>
            </table>

            <!-- Address Section -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 22px; font-size: 11px; line-height: 1.45;">
                <tr>
                    <td style="width: 57%; vertical-align: top; padding-right: 16px;">
                        <div style="color: #333333;">From:</div>
                        <div style="font-weight: 600; color: #111111; font-size: 13px; margin: 1px 0 2px 0;">{$companyName}</div>
                        <div style="color: #222222;">{$companyAddress}</div>
                        <div style="color: #222222;">Tel: {$companyPhone}</div>
                        <div style="color: #222222;">Email: {$companyEmail}</div>
                        <div style="color: #222222;">www.permitdeclaration.com.sg</div>
                        <div style="color: #222222;">Contact: +65 8977 6622</div>
                    </td>
                    <td style="width: 43%; vertical-align: top;">
                        <div style="color: #222222;"><span style="color: #333333;">To:</span> {$recipientCompany}</div>
                        <div style="font-weight: 600; color: #111111; font-size: 13px; margin: 1px 0 2px 0;">Name: {$customerNameSafe}</div>
                        {$customerAddressHtml}
                        {$customerPhoneHtml}
                    </td>
                </tr>
            </table>

            <!-- Line Items Table -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 0;">
                <thead>
                    <tr style="background-color: {$themeColor};">
                        <th style="padding: 8px 8px; color: #ffffff; font-size: 11px; font-weight: 700; text-align: center; width: 6%;">#</th>
                        <th style="padding: 8px 8px; color: #ffffff; font-size: 11px; font-weight: 700; text-align: left; width: 24%;">product name</th>
                        <th style="padding: 8px 8px; color: #ffffff; font-size: 11px; font-weight: 700; text-align: left; width: 31%;">Description</th>
                        <th style="padding: 8px 8px; color: #ffffff; font-size: 11px; font-weight: 700; text-align: left; width: 17%;">Unit Cost {$currency}</th>
                        <th style="padding: 8px 8px; color: #ffffff; font-size: 11px; font-weight: 700; text-align: left; width: 8%;">Qty</th>
                        <th style="padding: 8px 8px; color: #ffffff; font-size: 11px; font-weight: 700; text-align: right; width: 14%;">Total {$currency}</th>
                    </tr>
                </thead>
                <tbody>
                    {$itemsHtml}
                </tbody>
            </table>
            <div style="width: 100%; border-bottom: 1.5px solid {$themeColor}; margin-bottom: 42px;"></div>

            <!-- Cheque & PayNow & Total -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 24px;">
                <tr>
                    <td style="vertical-align: top; width: 57%;">
                        <div style="display: inline-block; background-color: #B8DFC0; color: #1B4D24; padding: 1px 4px; font-size: 10.5px; font-weight: 500; margin-bottom: 3px;">
                            All Cheques should be crossed and made payable to
                        </div>
                        <div style="font-size: 13px; font-weight: 600; color: #111111; text-transform: uppercase; margin-bottom: 8px;">
                            {$companyNameUpper}
                        </div>
                        <div style="font-size: 20px; font-weight: 800; color: {$themeColor}; letter-spacing: 0.4px; margin-bottom: 6px;">
                            PAYN<span style="display: inline-block; border: 2.5px solid {$themeColor}; border-radius: 50%; width: 17px; height: 17px; line-height: 17px; text-align: center; font-size: 12px; vertical-align: middle; margin: 0 1px;">&#10003;</span>W
                        </div>
                        <div style="font-size: 12.5px; font-weight: 600; color: #111111;">
                            UEN: 201835067C
                        </div>
                    </td>
                    <td style="vertical-align: top; width: 43%;">
                        <table style="width: 100%; border-collapse: collapse; border-top: 1px solid {$themeColor}; border-bottom: 1.5px solid {$themeColor};">
                            {$subTotalRowsHtml}
                            <tr>
                                <td style="padding: 9px 6px; font-weight: 500; color: #222222; font-size: 13px;">Total</td>
                                <td style="padding: 9px 6px; text-align: right; font-weight: 500; color: #111111; font-size: 13.5px;">{$formattedTotal}</td>
                            </tr>
                        </table>
                    </td>
                </tr>
            </table>

            <!-- Attachment notice -->
            <div style="background-color: #f8f9fa; border: 1px solid {$themeColor}; padding: 8px 12px; border-radius: 4px; font-size: 11px; color: {$themeColor};">
                Attached PDF: <strong>{$filename}</strong>
            </div>
        </div>

        <div class="footer">
            {$footerText}
        </div>
    </div>
</body>
</html>
HTML;

        // Dispatch email via configured SMTP
        try {
            Mail::html($htmlBody, function ($message) use ($primaryEmail, $subject, $pdfBinary, $filename, $settings, $companyName) {
                $message->to($primaryEmail)
                        ->subject($subject)
                        ->attachData($pdfBinary, $filename, [
                            'mime' => 'application/pdf',
                        ]);

                $fromEmail = !empty($settings->email) ? $settings->email : config('mail.from.address', 'sujithp249@gmail.com');
                $message->from($fromEmail, $companyName);
                $message->replyTo($fromEmail, $companyName);
            });
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning("SMTP dispatch warning: " . $e->getMessage());

            // Fallback to log transport so invoice workflow doesn't fail
            Mail::mailer('log')->html($htmlBody, function ($message) use ($primaryEmail, $subject, $pdfBinary, $filename, $settings, $companyName) {
                $message->to($primaryEmail)
                        ->subject($subject)
                        ->attachData($pdfBinary, $filename, [
                            'mime' => 'application/pdf',
                        ]);
                $fromEmail = !empty($settings->email) ? $settings->email : 'sujithp249@gmail.com';
                $message->from($fromEmail, $companyName);
                $message->replyTo($fromEmail, $companyName);
            });

            if (empty(env('MAIL_PASSWORD'))) {
                return [
                    'recipient' => $primaryEmail,
                    'all_detected_emails' => $detectedEmails,
                    'filename' => $filename,
                    'subject' => $subject,
                    'invoice_number' => $cleanNumber,
                    'note' => 'SMTP configured with sujithp249@gmail.com. Please provide your Google App Password in .env (MAIL_PASSWORD) for live delivery.',
                ];
            }

            $errorMsg = $e->getMessage();
            if (str_contains($errorMsg, '535') || str_contains($errorMsg, 'BadCredentials')) {
                throw new Exception("Google SMTP Rejected (BadCredentials): Google did not accept the App Password for sujithp249@gmail.com. Please ensure 2-Step Verification is enabled and the App Password was generated while logged into sujithp249@gmail.com at https://myaccount.google.com/apppasswords.");
            }

            throw new Exception("SMTP Error: " . $errorMsg);
        }

        return [
            'recipient' => $primaryEmail,
            'all_detected_emails' => $detectedEmails,
            'filename' => $filename,
            'subject' => $subject,
            'invoice_number' => $cleanNumber,
        ];
    }
}

