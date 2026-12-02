import { Component, inject, OnDestroy, OnInit } from '@angular/core';
import { Router, RouterModule } from '@angular/router';
import { AuthService, SettingService, ThemeService, ToastService } from '@invoice-mgmt/shared-services';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterModule],
  template: `
    <router-outlet></router-outlet>
  `,
})
export class AppComponent implements OnInit, OnDestroy {
  private themeService = inject(ThemeService);
  private settingService = inject(SettingService);
  private authService = inject(AuthService);
  private router = inject(Router);
  private toastService = inject(ToastService);

  ngOnInit(): void {
    // Ensure ThemeService initializes CSS variables immediately
    this.themeService.applyAppTheme(this.themeService.currentAppColor, false);
    this.themeService.applyInvoiceTheme(this.themeService.currentInvoiceColor, false);

    this.authService.startSessionMonitor(() => {
      this.toastService.warning('Your session has been logged out.', 'Session Ended');
      this.router.navigate(['/login']);
    });

    if (this.authService.isAuthenticated()) {
      this.settingService.getSettings().subscribe({
        next: (res) => this.themeService.syncFromCompanySettings(res?.data),
        error: () => {}
      });
    }
  }

  ngOnDestroy(): void {
    this.authService.stopSessionMonitor();
  }
}
