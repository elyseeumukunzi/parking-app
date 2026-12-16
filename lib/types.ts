export type Role = 'admin' | 'attendant';
export interface User { id: number; name: string; email: string; phone: string | null; role: Role; active: boolean; }
export interface Category { id: number; name: string; price: number; }
export interface Location { id: number; location: string; description: string | null; status: number; }
export type PayStatus = 'paid' | 'unpaid';
export interface Parking {
  id: number; plate_number: string; category_id: number; category: string | null; phone: string | null;
  location_id: number; location: string | null; arrival_date: string; arrival_time: string;
  departure_date: string | null; departure_time: string | null; parking_status: 'active' | 'completed';
  payment_status: PayStatus; charges: number; user_id: number | null; attendant: string | null;
}
export interface SmsResult { sent: boolean; dry_run: boolean; error?: string; }
export interface CheckoutResult { parking: Parking; unpaid_total: number; sms: SmsResult; }
export interface VehicleHistory {
  vehicle: { id: number; plate_number: string; phone: string | null; category_id: number } | null;
  parkings: Parking[]; paid_total: number; unpaid_total: number; unpaid_count: number;
}
export interface PayDebtResult { amount: number; count: number; sms: SmsResult; }
export interface TodayStats {
  total_entries: number; active_entries: number; paid_entries: number; unpaid_entries: number;
  revenue: number; busiest_hour: string | null; locations: { id: number; location: string; active: number }[];
}
export interface ReportResult {
  rows: Parking[];
  truncated?: boolean;
  summary: { total_entries: number; completed_entries: number; active_entries: number; paid_entries: number;
             unpaid_entries: number; paid_amount: number; unpaid_amount: number; collected: number };
  by_attendant: { user_id: number; name: string; entries: number; paid_amount: number; unpaid_amount: number }[];
}
