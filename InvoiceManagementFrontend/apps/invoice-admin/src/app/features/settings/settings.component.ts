import { Component, OnDestroy, OnInit, inject, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Subscription } from 'rxjs';
import { SettingService, ThemePreset, ThemeService, ToastService } from '@invoice-mgmt/shared-services';
import { LoadingSpinnerComponent } from '@invoice-mgmt/shared-ui';

@Component({
  selector: 'app-settings',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, LoadingSpinnerComponent],
  templateUrl: './settings.component.html',
  styleUrls: ['./settings.component.scss']
})
export class SettingsComponent implements OnInit, OnDestroy {
  private fb = inject(FormBuilder);
  private settingService = inject(SettingService);
  private toastService = inject(ToastService);
  private cdr = inject(ChangeDetectorRef);
  public themeService = inject(ThemeService);

  private themeSub = new Subscription();

  themePresets: ThemePreset[] = this.themeService.presets;

  loading = true;
  saving = false;
  submitted = false;

  settingsForm: FormGroup = this.fb.group({
    company_name: ['', Validators.required],
    company_logo: [''],
    company_address: [''],
    phone_number: [''],
    email: ['', [Validators.email]],
    gstin: ['', Validators.required],
    invoice_prefix: ['INV-'],
    default_currency: ['INR', Validators.required],
    default_currency_symbol: ['₹', Validators.required],
    theme_color: ['#FF9D00'],
    invoice_theme_color: ['#711C6C'],
    default_payment_terms: [''],
    invoice_footer: [''],
    terms_and_conditions: [''],
  });

  get f() {
    return this.settingsForm.controls;
  }

  ngOnInit() {
    this.themeSub.add(
      this.themeService.appColor$.subscribe((color) => {
        this.settingsForm.patchValue({ theme_color: color }, { emitEvent: false });
        this.cdr.detectChanges();
      })
    );
    this.themeSub.add(
      this.themeService.invoiceColor$.subscribe((color) => {
        this.settingsForm.patchValue({ invoice_theme_color: color }, { emitEvent: false });
        this.cdr.detectChanges();
      })
    );
    this.loadSettings();
  }

  ngOnDestroy() {
    this.themeSub.unsubscribe();
  }

  loadSettings() {
    this.loading = true;
    this.settingService.getSettings().subscribe({
      next: (res) => {
        try {
          if (res?.data) {
            this.themeService.syncFromCompanySettings(res.data);
            this.settingsForm.patchValue({
              ...res.data,
              invoice_prefix: res.data.invoice_prefix ?? '',
              theme_color: this.themeService.currentAppColor,
              invoice_theme_color: this.themeService.currentInvoiceColor,
            });
          }
        } finally {
          this.loading = false;
          this.cdr.detectChanges();
        }
      },
      error: () => {
        this.loading = false;
        this.toastService.error('Could not load company settings.');
        this.cdr.detectChanges();
      }
    });
  }

  selectAppTheme(hex: string) {
    const upper = hex.toUpperCase();
    this.settingsForm.patchValue({ theme_color: upper });
    this.themeService.applyAppTheme(upper, true);
  }

  selectInvoiceTheme(hex: string) {
    const upper = hex.toUpperCase();
    this.settingsForm.patchValue({ invoice_theme_color: upper });
    this.themeService.applyInvoiceTheme(upper, true);
  }

  onCurrencyChange() {
    const symbols: Record<string, string> = {
      'INR': '₹',
      'USD': '$',
      'EUR': '€',
      'GBP': '£',
      'AED': 'AED',
      'SGD': 'S$',
    };
    const code = this.settingsForm.get('default_currency')?.value || 'INR';
    this.settingsForm.patchValue({
      default_currency_symbol: symbols[code] || '₹'
    });
  }

  onSubmit() {
    this.submitted = true;
    if (this.settingsForm.invalid) {
      this.toastService.error('Please verify company settings inputs.');
      return;
    }

    this.saving = true;
    this.settingService.updateSettings(this.settingsForm.value).subscribe({
      next: (res) => {
        this.saving = false;
        if (res?.data?.theme_color) {
          this.themeService.applyAppTheme(res.data.theme_color, true);
        }
        if (res?.data?.invoice_theme_color) {
          this.themeService.applyInvoiceTheme(res.data.invoice_theme_color, true);
        }
        this.toastService.success('Company settings & color themes saved successfully!');
      },
      error: (err) => {
        this.saving = false;
        this.toastService.error(err.error?.message || 'Failed to save settings.');
      }
    });
  }
}
