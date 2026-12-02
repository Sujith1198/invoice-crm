import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { AuthService, ToastService } from '@invoice-mgmt/shared-services';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const authService = inject(AuthService);
  const router = inject(Router);
  const toastService = inject(ToastService);
  const token = authService.getToken();

  let modifiedReq = req.clone({
    setHeaders: {
      Accept: 'application/json',
    }
  });

  if (token) {
    modifiedReq = modifiedReq.clone({
      setHeaders: {
        Authorization: `Bearer ${token}`
      }
    });
  }

  return next(modifiedReq).pipe(
    catchError((err: HttpErrorResponse) => {
      const isAuthEndpoint =
        req.url.includes('/login') ||
        req.url.includes('/forgot-password') ||
        req.url.includes('/verify-otp') ||
        req.url.includes('/reset-password') ||
        req.url.includes('/session/tab-closing');

      if (err.status === 401 && !isAuthEndpoint && authService.isAuthenticated()) {
        authService.clearLocalSession();
        toastService.warning('Your session has ended or was logged out. Please sign in again.', 'Session Ended');
        router.navigate(['/login']);
      }
      return throwError(() => err);
    })
  );
};
