import { Component, inject, OnInit } from '@angular/core';
import { RouterModule } from '@angular/router';
import { AuthService, SettingService, ThemeService } from '@invoice-mgmt/shared-services';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterModule],
  template: `
    <router-outlet></router-outlet>
  `,
})
export class AppComponent implements OnInit {
  private themeService = inject(ThemeService);
  private settingService = inject(SettingService);
  private authService = inject(AuthService);

  ngOnInit(): void {
    // Ensure ThemeService initializes CSS variables immediately
    this.themeService.applyAppTheme(this.themeService.currentAppColor, false);
    this.themeService.applyInvoiceTheme(this.themeService.currentInvoiceColor, false);

    if (this.authService.isAuthenticated()) {
      this.settingService.getSettings().subscribe({
        next: (res) => this.themeService.syncFromCompanySettings(res?.data),
        error: () => {}
      });
    }
  }
}
