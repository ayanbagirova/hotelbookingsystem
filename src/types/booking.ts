export interface Country {
  id: number;
  name: string;
}

export interface Hotel {
  id: number;
  name: string;
  price: number;
}

export type HotelsByCountry = Record<string, Hotel[]>;

export type BoardTypeCode = "FB" | "HB" | "NB";

export interface BoardType {
  code: BoardTypeCode;
  name: string;
  description: string;
}

export interface Meal {
  id: number;
  name: string;
  price: number;
}

export interface MealsForCountry {
  lunch: Meal[];
  dinner: Meal[];
}

export type MealsByCountry = Record<string, MealsForCountry>;

export interface BookingConfig {
  citizenship: string;
  destination: string;
  startDate: string;
  days: string;
  boardType: BoardTypeCode | "";
}
export interface DailySelection {
  date: Date;
  hotelId: number | null;
  lunchId: number | null;
  dinnerId: number | null;
}
export interface PriceBreakdownRow {
  date: Date;
  hotel: Hotel | null;
  lunch: Meal | null;
  dinner: Meal | null;
  hotelPrice: number;
  lunchPrice: number;
  dinnerPrice: number;
  dayTotal: number;
}

export type WizardStep = 1 | 2 | 3;