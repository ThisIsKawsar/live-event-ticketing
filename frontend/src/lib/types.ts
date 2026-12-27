export type SeatStatus = "available" | "held" | "sold";

export interface EventSummary {
  id: number;
  name: string;
  venue: string;
  starts_at: string;
}

export interface Seat {
  id: number;
  label: string;
  row: string;
  number: number;
  section: string;
  price_poisha: number;
  status: SeatStatus;
}

export interface SeatMapData {
  event: EventSummary;
  seq: number;
  server_time: string;
  seats: Seat[];
}

export interface Price {
  gross_poisha: number;
  early_bird_discount_poisha: number;
  booking_discount_poisha: number;
  discount_code: string | null;
  service_fee_poisha: number;
  vat_poisha: number;
  payable_poisha: number;
}

export interface Hold {
  id: number;
  status: "active" | "expired" | "released" | "booked";
  event: EventSummary;
  expires_at: string;
  server_time: string;
  seats: Seat[];
  price: Price | null;
  coupon: { code: string; applied: boolean; message: string } | null;
  booking: { id: number; status: string; payment_status: string } | null;
}

export interface BookingSeat extends Omit<Seat, "status"> {
  net_poisha: number;
  refund_poisha: number;
  ticket_code: string | null;
  cancelled: boolean;
}

export type BookingStatus = "pending" | "unpaid" | "paid" | "late_refund" | "cancelled";

export interface Booking {
  id: number;
  status: BookingStatus;
  event: EventSummary;
  hold_id: number | null;
  created_at: string;
  price: Price;
  refund_percent: number;
  seats: BookingSeat[];
}

export interface DashboardBooking {
  id: number;
  customer: string;
  status: BookingStatus;
  seats: { label: string; cancelled: boolean }[];
  payable_poisha: number;
  created_at: string;
  issue: string;
}

export interface DashboardData {
  event: EventSummary;
  seq: number;
  server_time: string;
  sections: { name: string; sold: number; held: number; available: number }[];
  collected_poisha: number;
  refunded_poisha: number;
  issues: DashboardBooking[];
  bookings: DashboardBooking[];
}
