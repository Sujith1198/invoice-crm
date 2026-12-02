import { Component, OnInit, inject, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { AuthService, InvoiceService, SettingService, ThemePreset, ThemeService, ToastService } from '@invoice-mgmt/shared-services';
import { CompanySetting, Invoice } from '@invoice-mgmt/shared-models';
import { formatCurrency, formatDate, getStatusBadgeClass } from '@invoice-mgmt/shared-utils';
import { LoadingSpinnerComponent } from '@invoice-mgmt/shared-ui';

@Component({
  selector: 'app-invoice-detail',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule, LoadingSpinnerComponent],
  templateUrl: './invoice-detail.component.html',
  styleUrls: ['./invoice-detail.component.scss']
})
export class InvoiceDetailComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private authService = inject(AuthService);
  private invoiceService = inject(InvoiceService);
  private settingService = inject(SettingService);
  private toastService = inject(ToastService);
  private cdr = inject(ChangeDetectorRef);
  public themeService = inject(ThemeService);

  themePresets: ThemePreset[] = this.themeService.presets;
  invoiceThemeColor = this.themeService.currentInvoiceColor;

  loading = true;
  invoice: Invoice | null = null;
  companySetting: CompanySetting | null = null;

  // Payment Modal
  isPaymentModalOpen = false;
  paymentAmount = 0;
  paymentDate = new Date().toISOString().substring(0, 10);
  paymentMethod = 'Bank Transfer';
  paymentRef = '';
  paymentNotes = '';
  submittingPayment = false;

  // Email Modal
  isEmailModalOpen = false;
  emailRecipient = '';
  detectedEmails: string[] = [];
  emailSubject = '';
  emailMessage = '';
  sendingEmail = false;

  formatCurrency = formatCurrency;
  formatDate = formatDate;
  getBadgeClass = getStatusBadgeClass;

  get cleanInvoiceNumber(): string {
    if (!this.invoice?.invoice_number) return '';
    return this.invoice.invoice_number.replace(/^(INV|INVOICE)[-_#\s]*/i, '').replace(/^#\s*/, '');
  }

  get formattedInvoiceDate(): string {
    if (!this.invoice?.invoice_date) return '';
    const d = new Date(this.invoice.invoice_date);
    if (isNaN(d.getTime())) return this.invoice.invoice_date;
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    return `${day}/${month}/${year}`;
  }

  get currency(): string {
    return this.companySetting?.default_currency || 'SGD';
  }

  formatNum(val: number | string | null | undefined): string {
    const n = typeof val === 'string' ? parseFloat(val) : (val || 0);
    if (isNaN(n)) return '0.00';
    return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  formatQty(val: number | string | null | undefined): string {
    const n = typeof val === 'string' ? parseFloat(val) : (val || 0);
    if (isNaN(n)) return '0';
    return Number.isInteger(n) ? String(n) : String(parseFloat(n.toFixed(2)));
  }

  ngOnInit() {
    this.themeService.invoiceColor$.subscribe((color) => {
      this.invoiceThemeColor = color;
      this.cdr.detectChanges();
    });
    this.loadCompanySettings();
    const id = parseInt(this.route.snapshot.paramMap.get('id') || '0', 10);
    if (id) {
      this.loadInvoice(id);
    }
  }

  selectInvoiceColor(hex: string) {
    this.themeService.applyInvoiceTheme(hex, true);
    if (this.companySetting && this.authService.hasPermission('settings')) {
      this.settingService.updateSettings({
        ...this.companySetting,
        invoice_prefix: this.companySetting.invoice_prefix ?? '',
        theme_color: this.themeService.currentAppColor,
        invoice_theme_color: this.themeService.currentInvoiceColor,
      }).subscribe({ error: () => {} });
    }
  }

  loadCompanySettings() {
    this.settingService.getSettings().subscribe({
      next: (res) => {
        this.companySetting = res.data;
        this.themeService.syncFromCompanySettings(res.data);
        this.cdr.detectChanges();
      },
      error: () => {}
    });
  }

  loadInvoice(id: number) {
    this.loading = true;
    this.invoiceService.getInvoice(id).subscribe({
      next: (res) => {
        this.invoice = res?.data || null;
        if (res?.data?.balance_due !== undefined) {
          this.paymentAmount = res.data.balance_due;
        }
        this.loading = false;
        this.cdr.detectChanges();
      },
      error: () => {
        this.loading = false;
        this.toastService.error('Failed to load invoice details.');
        this.cdr.detectChanges();
      }
    });
  }

  downloadPdf() {
    if (!this.invoice) return;
    const url = this.invoiceService.getPdfUrl(this.invoice.id, this.invoiceThemeColor);
    window.open(url, '_blank');
  }

  printInvoice() {
    window.print();
  }

  sendEmailPrompt() {
    if (!this.invoice) return;

    // Prioritize customer's live profile email, then invoice email
    const liveEmail = this.invoice.customer?.email;
    const rawEmail = (liveEmail || this.invoice.customer_email || '').trim();
    const matches = rawEmail.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
    this.detectedEmails = Array.from(new Set(matches));

    // Automatically select the first email if available
    this.emailRecipient = this.detectedEmails.length > 0 ? this.detectedEmails[0] : rawEmail;

    const cleanNum = this.cleanInvoiceNumber;
    const company = this.companySetting?.company_name || 'Chola Logistics Pte Ltd';
    const curr = this.currency;

    this.emailSubject = `Tax Invoice #${cleanNum} from ${company}`;
    this.emailMessage = `Dear ${this.invoice.customer_name},\n\nPlease find attached your tax invoice #${cleanNum} in PDF format.\n\nDate: ${this.formattedInvoiceDate}\nTotal: ${curr} ${this.formatNum(this.invoice.grand_total)}\n\nPayment via PayNow UEN: 201835067C or Crossed Cheque payable to CHOLA LOGISTICS PTE LTD.\n\nThank you for your business!\n${company}`;

    this.isEmailModalOpen = true;
    this.cdr.detectChanges();
  }

  selectEmail(email: string) {
    this.emailRecipient = email;
  }

  submitSendEmail() {
    if (!this.invoice) return;
    if (!this.emailRecipient || !this.emailRecipient.trim()) {
      this.toastService.error('Please enter a valid recipient email address.');
      return;
    }

    this.sendingEmail = true;
    this.invoiceService.sendInvoiceEmail(this.invoice.id, {
      email: this.emailRecipient.trim(),
      subject: this.emailSubject.trim(),
      message: this.emailMessage.trim(),
      theme_color: this.invoiceThemeColor,
    }).subscribe({
      next: (res: any) => {
        this.sendingEmail = false;
        this.isEmailModalOpen = false;
        this.toastService.success(
          res.message || `Invoice sent successfully to ${this.emailRecipient}!`,
          'Email Sent'
        );
        this.cdr.detectChanges();
      },
      error: (err: any) => {
        this.sendingEmail = false;
        const msg = err?.error?.message || err?.message || 'Failed to dispatch invoice email.';
        this.toastService.error(msg, 'Email Failed');
        this.cdr.detectChanges();
      }
    });
  }

  submitPayment() {
    if (!this.invoice || this.paymentAmount <= 0) return;

    this.submittingPayment = true;
    this.invoiceService.recordPayment(this.invoice.id, {
      amount: this.paymentAmount,
      payment_date: this.paymentDate,
      payment_method: this.paymentMethod,
      reference_number: this.paymentRef,
      notes: this.paymentNotes,
    }).subscribe({
      next: (res) => {
        this.submittingPayment = false;
        this.isPaymentModalOpen = false;
        this.toastService.success(`Payment of ${this.currency} ${this.formatNum(this.paymentAmount)} recorded.`);
        this.loadInvoice(this.invoice!.id);
      },
      error: (err) => {
        this.submittingPayment = false;
        this.toastService.error(err.error?.message || 'Failed to record payment.');
      }
    });
  }
}
