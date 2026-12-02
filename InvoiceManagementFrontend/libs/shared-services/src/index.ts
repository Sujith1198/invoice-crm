import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, BehaviorSubject, tap } from 'rxjs';
import {
  ApiResponse,
  AuthResponse,
  CompanySetting,
  Customer,
  CustomerFormData,
  DashboardData,
  Invoice,
  Item,
  NotificationResponse,
  PaginatedResponse,
  Payment,
  PendingNotification,
  User,
  DocumentUpload,
} from '@invoice-mgmt/shared-models';

export const API_BASE_URL = (typeof window !== 'undefined' && (window as any).__ORANGE_API_URL__)
  ? (window as any).__ORANGE_API_URL__
  : 'https://backend-crm.digitalworldnest.com/api';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  message: string;
}

@Injectable({ providedIn: 'root' })
export class ToastService {
  private toasts$ = new BehaviorSubject<ToastMessage[]>([]);
  public messages$ = this.toasts$.asObservable();

  show(type: 'success' | 'error' | 'info' | 'warning', title: string, message: string, duration = 4000) {
    const id = Math.random().toString(36).substring(2, 9);
    const newToast: ToastMessage = { id, type, title, message };
    this.toasts$.next([...this.toasts$.value, newToast]);

    setTimeout(() => {
      this.remove(id);
    }, duration);
  }

  success(message: string, title = 'Success') {
    this.show('success', title, message);
  }

  error(message: string, title = 'Error') {
    this.show('error', title, message, 6000);
  }

  info(message: string, title = 'Information') {
    this.show('info', title, message);
  }

  warning(message: string, title = 'Warning') {
    this.show('warning', title, message, 5000);
  }

  remove(id: string) {
    this.toasts$.next(this.toasts$.value.filter(t => t.id !== id));
  }
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private http = inject(HttpClient);
  private currentUser$ = new BehaviorSubject<User | null>(this.getStoredUser());
  public user$ = this.currentUser$.asObservable();

  private heartbeatTimer: any = null;
  private unloadRegistered = false;
  private tabClosingSent = false;

  private getStoredUser(): User | null {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem('orange_user');
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  public getToken(): string | null {
    if (typeof sessionStorage === 'undefined') return null;
    return sessionStorage.getItem('orange_token');
  }

  public isAuthenticated(): boolean {
    return !!this.getToken();
  }

  public getUser(): User | null {
    return this.currentUser$.value;
  }

  public hasPermission(screen: string): boolean {
    const user = this.getUser();
    if (!user) return false;
    if (user.role === 'admin') return true;
    if (!user.permissions || !Array.isArray(user.permissions)) return false;
    return user.permissions.includes(screen);
  }

  public isAdmin(): boolean {
    const user = this.getUser();
    return user?.role === 'admin';
  }

  login(credentials: { email: string; password: string }): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(`${API_BASE_URL}/login`, credentials).pipe(
      tap(res => {
        if (res.token) {
          this.tabClosingSent = false;
          if (typeof sessionStorage !== 'undefined') {
            sessionStorage.setItem('orange_token', res.token);
            sessionStorage.setItem('orange_user', JSON.stringify(res.user));
          }
          if (typeof localStorage !== 'undefined') {
            localStorage.removeItem('orange_token');
            localStorage.removeItem('orange_user');
          }
          this.currentUser$.next(res.user);
        }
      })
    );
  }

  clearLocalSession(): void {
    this.stopSessionMonitor();
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem('orange_token');
      sessionStorage.removeItem('orange_user');
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('orange_token');
      localStorage.removeItem('orange_user');
    }
    this.currentUser$.next(null);
  }

  logout(): void {
    const token = this.getToken();
    this.stopSessionMonitor();
    if (token) {
      this.http.post(`${API_BASE_URL}/logout`, {}, {
        headers: { Authorization: `Bearer ${token}` }
      }).subscribe({
        error: () => { }
      });
    }
    this.clearLocalSession();
  }

  sendHeartbeat(): Observable<any> {
    return this.http.post(`${API_BASE_URL}/session/heartbeat`, {});
  }

  sendTabClosingSignal(): void {
    if (this.tabClosingSent) return;
    const token = this.getToken();
    if (!token) return;

    this.tabClosingSent = true;
    const url = `${API_BASE_URL}/session/tab-closing`;
    try {
      const formData = new FormData();
      formData.append('token', token);
      if (typeof fetch !== 'undefined') {
        fetch(url, {
          method: 'POST',
          keepalive: true,
          credentials: 'omit',
          body: formData,
        }).catch(() => {});
        return;
      }
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        navigator.sendBeacon(url, formData);
      }
    } catch {
      // ignore unload errors
    }
  }

  startSessionMonitor(onSessionRevoked?: () => void): void {
    if (typeof window === 'undefined') return;

    if (!this.unloadRegistered) {
      this.unloadRegistered = true;
      const handleUnload = () => this.sendTabClosingSignal();
      window.addEventListener('pagehide', handleUnload);
      window.addEventListener('beforeunload', handleUnload);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.isAuthenticated()) {
          this.tabClosingSent = false;
          this.sendHeartbeat().subscribe({
            error: (err) => {
              if (err?.status === 401) {
                this.clearLocalSession();
                onSessionRevoked?.();
              }
            }
          });
        }
      });
    }

    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    if (!this.isAuthenticated()) {
      return;
    }

    // Immediate heartbeat on boot (also cancels short tab-closing grace period on F5 refresh)
    this.tabClosingSent = false;
    this.sendHeartbeat().subscribe({
      error: (err) => {
        if (err?.status === 401) {
          this.clearLocalSession();
          onSessionRevoked?.();
        }
      }
    });

    this.heartbeatTimer = setInterval(() => {
      if (!this.isAuthenticated()) {
        this.stopSessionMonitor();
        return;
      }
      this.sendHeartbeat().subscribe({
        error: (err) => {
          if (err?.status === 401) {
            this.clearLocalSession();
            onSessionRevoked?.();
          }
        }
      });
    }, 20000);
  }

  stopSessionMonitor(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  sendPasswordOtp(email: string): Observable<ApiResponse<{ email: string; delivered_to?: string; debug_otp?: string }>> {
    return this.http.post<ApiResponse<{ email: string; delivered_to?: string; debug_otp?: string }>>(`${API_BASE_URL}/forgot-password`, { email });
  }

  verifyPasswordOtp(email: string, otp: string): Observable<ApiResponse<any>> {
    return this.http.post<ApiResponse<any>>(`${API_BASE_URL}/verify-otp`, { email, otp });
  }

  resetPasswordWithOtp(payload: { email: string; otp: string; password: string }): Observable<ApiResponse<any>> {
    return this.http.post<ApiResponse<any>>(`${API_BASE_URL}/reset-password`, payload);
  }
}

@Injectable({ providedIn: 'root' })
export class DashboardService {
  private http = inject(HttpClient);

  getDashboardData(): Observable<ApiResponse<DashboardData>> {
    return this.http.get<ApiResponse<DashboardData>>(`${API_BASE_URL}/dashboard`);
  }
}

@Injectable({ providedIn: 'root' })
export class CustomerService {
  private http = inject(HttpClient);

  getCustomers(params: any = {}): Observable<ApiResponse<PaginatedResponse<Customer>>> {
    let httpParams = new HttpParams();
    Object.keys(params).forEach(key => {
      if (params[key] !== null && params[key] !== undefined && params[key] !== '') {
        httpParams = httpParams.set(key, params[key]);
      }
    });
    return this.http.get<ApiResponse<PaginatedResponse<Customer>>>(`${API_BASE_URL}/customers`, { params: httpParams });
  }

  getCustomer(id: number): Observable<ApiResponse<{ customer: Customer; metrics: any }>> {
    return this.http.get<ApiResponse<{ customer: Customer; metrics: any }>>(`${API_BASE_URL}/customers/${id}`);
  }

  createCustomer(data: CustomerFormData): Observable<ApiResponse<Customer>> {
    return this.http.post<ApiResponse<Customer>>(`${API_BASE_URL}/customers`, data);
  }

  updateCustomer(id: number, data: CustomerFormData): Observable<ApiResponse<Customer>> {
    return this.http.put<ApiResponse<Customer>>(`${API_BASE_URL}/customers/${id}`, data);
  }

  deleteCustomer(id: number): Observable<ApiResponse<any>> {
    return this.http.delete<ApiResponse<any>>(`${API_BASE_URL}/customers/${id}`);
  }

  searchCustomers(query: string): Observable<ApiResponse<Customer[]>> {
    return this.http.get<ApiResponse<Customer[]>>(`${API_BASE_URL}/customers/search`, {
      params: { q: query }
    });
  }

  getCities(): Observable<ApiResponse<string[]>> {
    return this.http.get<ApiResponse<string[]>>(`${API_BASE_URL}/customers/cities`);
  }

  checkDuplicate(email: string, phone: string, excludeId?: number): Observable<{ is_duplicate: boolean; duplicate_customer?: any }> {
    return this.http.post<{ is_duplicate: boolean; duplicate_customer?: any }>(`${API_BASE_URL}/customers/check-duplicate`, {
      email,
      phone,
      exclude_id: excludeId
    });
  }
}

@Injectable({ providedIn: 'root' })
export class ItemService {
  private http = inject(HttpClient);

  getItems(params: any = {}): Observable<ApiResponse<PaginatedResponse<Item>>> {
    let httpParams = new HttpParams();
    Object.keys(params).forEach(key => {
      if (params[key] !== null && params[key] !== undefined && params[key] !== '') {
        httpParams = httpParams.set(key, params[key]);
      }
    });
    return this.http.get<ApiResponse<PaginatedResponse<Item>>>(`${API_BASE_URL}/items`, { params: httpParams });
  }

  getItem(id: number): Observable<ApiResponse<Item>> {
    return this.http.get<ApiResponse<Item>>(`${API_BASE_URL}/items/${id}`);
  }

  createItem(data: Partial<Item>): Observable<ApiResponse<Item>> {
    return this.http.post<ApiResponse<Item>>(`${API_BASE_URL}/items`, data);
  }

  updateItem(id: number, data: Partial<Item>): Observable<ApiResponse<Item>> {
    return this.http.put<ApiResponse<Item>>(`${API_BASE_URL}/items/${id}`, data);
  }

  deleteItem(id: number): Observable<ApiResponse<any>> {
    return this.http.delete<ApiResponse<any>>(`${API_BASE_URL}/items/${id}`);
  }

  searchItems(query: string = '', customerId?: number | null): Observable<ApiResponse<Item[]>> {
    let httpParams = new HttpParams().set('q', query || '');
    if (customerId) {
      httpParams = httpParams.set('customer_id', customerId.toString());
    }
    return this.http.get<ApiResponse<Item[]>>(`${API_BASE_URL}/items/search`, {
      params: httpParams
    });
  }
}

@Injectable({ providedIn: 'root' })
export class InvoiceService {
  private http = inject(HttpClient);

  getInvoices(params: any = {}): Observable<ApiResponse<PaginatedResponse<Invoice>>> {
    let httpParams = new HttpParams();
    Object.keys(params).forEach(key => {
      if (params[key] !== null && params[key] !== undefined && params[key] !== '') {
        httpParams = httpParams.set(key, params[key]);
      }
    });
    return this.http.get<ApiResponse<PaginatedResponse<Invoice>>>(`${API_BASE_URL}/invoices`, { params: httpParams });
  }

  getNextNumber(date?: string): Observable<ApiResponse<{ next_invoice_number: string }>> {
    let params = new HttpParams();
    if (date) {
      params = params.set('date', date);
    }
    return this.http.get<ApiResponse<{ next_invoice_number: string }>>(`${API_BASE_URL}/invoices/next-number`, { params });
  }

  getInvoice(id: number): Observable<ApiResponse<Invoice>> {
    return this.http.get<ApiResponse<Invoice>>(`${API_BASE_URL}/invoices/${id}`);
  }

  createInvoice(data: any): Observable<ApiResponse<Invoice>> {
    return this.http.post<ApiResponse<Invoice>>(`${API_BASE_URL}/invoices`, data);
  }

  updateInvoice(id: number, data: any): Observable<ApiResponse<Invoice>> {
    return this.http.put<ApiResponse<Invoice>>(`${API_BASE_URL}/invoices/${id}`, data);
  }

  deleteInvoice(id: number): Observable<ApiResponse<any>> {
    return this.http.delete<ApiResponse<any>>(`${API_BASE_URL}/invoices/${id}`);
  }

  recordPayment(invoiceId: number, data: Partial<Payment>): Observable<ApiResponse<{ payment: Payment; invoice: Invoice }>> {
    return this.http.post<ApiResponse<{ payment: Payment; invoice: Invoice }>>(`${API_BASE_URL}/invoices/${invoiceId}/payments`, data);
  }

  getPdfUrl(invoiceId: number, themeColor?: string): string {
    const base = `${API_BASE_URL}/invoices/${invoiceId}/pdf`;
    if (themeColor && /^#[0-9A-Fa-f]{6}$/.test(themeColor)) {
      return `${base}?theme_color=${encodeURIComponent(themeColor)}`;
    }
    return base;
  }

  sendInvoiceEmail(invoiceId: number, data: { email?: string; subject?: string; message?: string; theme_color?: string } = {}): Observable<ApiResponse<any>> {
    return this.http.post<ApiResponse<any>>(`${API_BASE_URL}/invoices/${invoiceId}/send-email`, data);
  }
}

@Injectable({ providedIn: 'root' })
export class ReportService {
  private http = inject(HttpClient);

  getReport(type: string, params: any = {}): Observable<ApiResponse<any>> {
    let httpParams = new HttpParams();
    Object.keys(params).forEach(key => {
      if (params[key] !== null && params[key] !== undefined && params[key] !== '') {
        httpParams = httpParams.set(key, params[key]);
      }
    });
    return this.http.get<ApiResponse<any>>(`${API_BASE_URL}/reports/${type}`, { params: httpParams });
  }
}

@Injectable({ providedIn: 'root' })
export class SettingService {
  private http = inject(HttpClient);

  getSettings(): Observable<ApiResponse<CompanySetting>> {
    return this.http.get<ApiResponse<CompanySetting>>(`${API_BASE_URL}/settings`);
  }

  updateSettings(data: Partial<CompanySetting>): Observable<ApiResponse<CompanySetting>> {
    return this.http.put<ApiResponse<CompanySetting>>(`${API_BASE_URL}/settings`, data);
  }
}

@Injectable({ providedIn: 'root' })
export class UserService {
  private http = inject(HttpClient);

  getUsers(params: any = {}): Observable<ApiResponse<PaginatedResponse<User>>> {
    let httpParams = new HttpParams();
    Object.keys(params).forEach(key => {
      if (params[key] !== null && params[key] !== undefined && params[key] !== '') {
        httpParams = httpParams.set(key, params[key]);
      }
    });
    return this.http.get<ApiResponse<PaginatedResponse<User>>>(`${API_BASE_URL}/users`, { params: httpParams });
  }

  getUser(id: number): Observable<ApiResponse<User>> {
    return this.http.get<ApiResponse<User>>(`${API_BASE_URL}/users/${id}`);
  }

  createUser(data: any): Observable<ApiResponse<User>> {
    return this.http.post<ApiResponse<User>>(`${API_BASE_URL}/users`, data);
  }

  updateUser(id: number, data: any): Observable<ApiResponse<User>> {
    return this.http.put<ApiResponse<User>>(`${API_BASE_URL}/users/${id}`, data);
  }

  deleteUser(id: number): Observable<ApiResponse<any>> {
    return this.http.delete<ApiResponse<any>>(`${API_BASE_URL}/users/${id}`);
  }

  forceLogout(id: number): Observable<ApiResponse<any>> {
    return this.http.post<ApiResponse<any>>(`${API_BASE_URL}/users/${id}/logout`, {});
  }
}

@Injectable({ providedIn: 'root' })
export class NotificationService {
  private http = inject(HttpClient);
  private refreshTrigger$ = new BehaviorSubject<void>(undefined);

  public refresh$ = this.refreshTrigger$.asObservable();

  triggerRefresh() {
    this.refreshTrigger$.next();
  }

  getPendingPayments(): Observable<NotificationResponse> {
    return this.http.get<NotificationResponse>(`${API_BASE_URL}/notifications/pending-payments`);
  }

  approvePayment(invoiceId: number): Observable<any> {
    return this.http.post<any>(`${API_BASE_URL}/notifications/approve-payment/${invoiceId}`, {}).pipe(
      tap(() => this.triggerRefresh())
    );
  }
}

@Injectable({ providedIn: 'root' })
export class DocumentUploadService {
  private http = inject(HttpClient);

  getDocuments(params: { page?: number; per_page?: number; search?: string; status?: string; from_date?: string; to_date?: string } = {}): Observable<ApiResponse<PaginatedResponse<DocumentUpload>>> {
    let httpParams = new HttpParams();
    Object.keys(params).forEach(key => {
      const val = (params as any)[key];
      if (val !== undefined && val !== null && val !== '') {
        httpParams = httpParams.set(key, val.toString());
      }
    });
    return this.http.get<ApiResponse<PaginatedResponse<DocumentUpload>>>(`${API_BASE_URL}/documents`, { params: httpParams });
  }

  getDocument(id: number): Observable<ApiResponse<DocumentUpload>> {
    return this.http.get<ApiResponse<DocumentUpload>>(`${API_BASE_URL}/documents/${id}`);
  }

  uploadDocument(file: File, confirmDuplicate = false): Observable<any> {
    const formData = new FormData();
    formData.append('document', file);
    if (confirmDuplicate) {
      formData.append('confirm_duplicate', '1');
    }
    return this.http.post<any>(`${API_BASE_URL}/documents/upload`, formData);
  }

  updateExtractedData(id: number, data: any): Observable<ApiResponse<DocumentUpload>> {
    return this.http.put<ApiResponse<DocumentUpload>>(`${API_BASE_URL}/documents/${id}/extraction`, data);
  }

  retryExtraction(id: number): Observable<ApiResponse<DocumentUpload>> {
    return this.http.post<ApiResponse<DocumentUpload>>(`${API_BASE_URL}/documents/${id}/retry`, {});
  }

  generateDraftInvoice(id: number, payload: any): Observable<ApiResponse<{ invoice: Invoice; document: DocumentUpload }>> {
    return this.http.post<ApiResponse<{ invoice: Invoice; document: DocumentUpload }>>(`${API_BASE_URL}/documents/${id}/generate-draft`, payload);
  }

  deleteDocument(id: number): Observable<ApiResponse<any>> {
    return this.http.delete<ApiResponse<any>>(`${API_BASE_URL}/documents/${id}`);
  }

  getPreviewUrl(id: number): string {
    return `${API_BASE_URL}/documents/${id}/preview`;
  }

  getDownloadUrl(id: number): string {
    return `${API_BASE_URL}/documents/${id}/download`;
  }

  finalizeInvoice(invoiceId: number): Observable<ApiResponse<Invoice>> {
    return this.http.post<ApiResponse<Invoice>>(`${API_BASE_URL}/invoices/${invoiceId}/finalize`, {});
  }
}

export interface ThemePreset {
  id: string;
  name: string;
  primary: string;
  deep: string;
  light: string;
  soft: string;
  contrast: string;
}

export const THEME_PRESETS: ThemePreset[] = [
  { id: 'plum', name: 'Plum Purple', primary: '#711C6C', deep: '#52124E', light: '#8E2788', soft: '#FAF4FA', contrast: '#FFFFFF' },
  { id: 'orange', name: 'Sunset Orange', primary: '#FF9D00', deep: '#FF6200', light: '#FFAB00', soft: '#FFF8E1', contrast: '#242424' },
  { id: 'blue', name: 'Royal Blue', primary: '#2563EB', deep: '#1E3A8A', light: '#3B82F6', soft: '#EFF6FF', contrast: '#FFFFFF' },
  { id: 'emerald', name: 'Emerald Green', primary: '#059669', deep: '#065F46', light: '#10B981', soft: '#ECFDF5', contrast: '#FFFFFF' },
  { id: 'crimson', name: 'Crimson Red', primary: '#DC2626', deep: '#991B1B', light: '#EF4444', soft: '#FEF2F2', contrast: '#FFFFFF' },
  { id: 'teal', name: 'Teal Ocean', primary: '#0D9488', deep: '#115E59', light: '#14B8A6', soft: '#F0FDFA', contrast: '#FFFFFF' },
  { id: 'indigo', name: 'Indigo Slate', primary: '#4F46E5', deep: '#312E81', light: '#6366F1', soft: '#EEF2FF', contrast: '#FFFFFF' },
  { id: 'charcoal', name: 'Charcoal Dark', primary: '#334155', deep: '#0F172A', light: '#475569', soft: '#F1F5F9', contrast: '#FFFFFF' },
];

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly APP_COLOR_KEY = 'crm_app_theme_color';
  private readonly INVOICE_COLOR_KEY = 'crm_invoice_theme_color';

  readonly presets = THEME_PRESETS;

  private appColorSubject = new BehaviorSubject<string>(this.readStoredColor(this.APP_COLOR_KEY, '#FF9D00'));
  private invoiceColorSubject = new BehaviorSubject<string>(this.readStoredColor(this.INVOICE_COLOR_KEY, '#711C6C'));

  public appColor$ = this.appColorSubject.asObservable();
  public invoiceColor$ = this.invoiceColorSubject.asObservable();

  constructor() {
    this.applyAppTheme(this.appColorSubject.value, false);
    this.applyInvoiceTheme(this.invoiceColorSubject.value, false);
  }

  get currentAppColor(): string {
    return this.appColorSubject.value;
  }

  get currentInvoiceColor(): string {
    return this.invoiceColorSubject.value;
  }

  private readStoredColor(key: string, fallback: string): string {
    try {
      if (typeof localStorage !== 'undefined') {
        const val = localStorage.getItem(key);
        if (val && /^#[0-9A-Fa-f]{6}$/.test(val)) {
          return val.toUpperCase();
        }
      }
    } catch {
      // ignore storage errors
    }
    return fallback;
  }

  private writeStoredColor(key: string, val: string): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(key, val);
      }
    } catch {
      // ignore storage errors
    }
  }

  private hexToRgb(hex: string): { r: number; g: number; b: number } {
    const clean = hex.replace('#', '');
    const num = parseInt(clean, 16);
    return {
      r: (num >> 16) & 255,
      g: (num >> 8) & 255,
      b: num & 255,
    };
  }

  private shadeHex(hex: string, factor: number): string {
    const { r, g, b } = this.hexToRgb(hex);
    const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
    const adjust = (c: number) => (factor >= 0 ? clamp(c + (255 - c) * factor) : clamp(c * (1 + factor)));
    const toHex = (c: number) => c.toString(16).padStart(2, '0');
    return `#${toHex(adjust(r))}${toHex(adjust(g))}${toHex(adjust(b))}`.toUpperCase();
  }

  private isLightColor(hex: string): boolean {
    const { r, g, b } = this.hexToRgb(hex);
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return luminance > 0.62;
  }

  private resolvePalette(hex: string): ThemePreset {
    const upper = /^#[0-9A-Fa-f]{6}$/.test(hex) ? hex.toUpperCase() : '#FF9D00';
    const preset = this.presets.find(p => p.primary.toUpperCase() === upper);
    if (preset) return preset;

    return {
      id: 'custom',
      name: 'Custom',
      primary: upper,
      deep: this.shadeHex(upper, -0.25),
      light: this.shadeHex(upper, 0.15),
      soft: this.shadeHex(upper, 0.9),
      contrast: this.isLightColor(upper) ? '#242424' : '#FFFFFF',
    };
  }

  applyAppTheme(hex: string, persist = true): void {
    const palette = this.resolvePalette(hex);
    const { r, g, b } = this.hexToRgb(palette.primary);

    if (typeof document !== 'undefined') {
      const root = document.documentElement;
      root.style.setProperty('--primary-orange', palette.light);
      root.style.setProperty('--secondary-orange', palette.primary);
      root.style.setProperty('--accent-orange', palette.deep);
      root.style.setProperty('--deep-orange', palette.deep);
      root.style.setProperty('--theme-primary', palette.primary);
      root.style.setProperty('--theme-deep', palette.deep);
      root.style.setProperty('--theme-light', palette.light);
      root.style.setProperty('--theme-soft', palette.soft);
      root.style.setProperty('--theme-contrast', palette.contrast);
      root.style.setProperty('--theme-rgb', `${r}, ${g}, ${b}`);
      root.style.setProperty('--theme-focus-ring', `rgba(${r}, ${g}, ${b}, 0.25)`);
      root.style.setProperty('--theme-shadow', `rgba(${r}, ${g}, ${b}, 0.28)`);
    }

    if (persist) {
      this.writeStoredColor(this.APP_COLOR_KEY, palette.primary);
    }
    this.appColorSubject.next(palette.primary);
  }

  applyInvoiceTheme(hex: string, persist = true): void {
    const validHex = /^#[0-9A-Fa-f]{6}$/.test(hex) ? hex.toUpperCase() : '#711C6C';
    if (typeof document !== 'undefined') {
      document.documentElement.style.setProperty('--invoice-theme-color', validHex);
    }
    if (persist) {
      this.writeStoredColor(this.INVOICE_COLOR_KEY, validHex);
    }
    this.invoiceColorSubject.next(validHex);
  }

  applyUnifiedTheme(hex: string): void {
    this.applyAppTheme(hex, true);
    this.applyInvoiceTheme(hex, true);
  }

  syncFromCompanySettings(settings: CompanySetting | null | undefined): void {
    if (!settings) return;
    if (settings.theme_color && /^#[0-9A-Fa-f]{6}$/.test(settings.theme_color)) {
      const hasLocal = typeof localStorage !== 'undefined' && !!localStorage.getItem(this.APP_COLOR_KEY);
      if (!hasLocal) {
        this.applyAppTheme(settings.theme_color, true);
      }
    }
    if (settings.invoice_theme_color && /^#[0-9A-Fa-f]{6}$/.test(settings.invoice_theme_color)) {
      const hasLocal = typeof localStorage !== 'undefined' && !!localStorage.getItem(this.INVOICE_COLOR_KEY);
      if (!hasLocal) {
        this.applyInvoiceTheme(settings.invoice_theme_color, true);
      }
    }
  }
}
