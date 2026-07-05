import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type ChangeEvent,
  type FormEvent,
} from "react";
import {
  countries,
  hotels,
  boardTypes,
  meals,
  getCountryCode,
} from "../data/bookingData";
import type {
  BookingConfig,
  BoardTypeCode,
  DailySelection,
  Hotel,
  Meal,
  PriceBreakdownRow,
  WizardStep,
} from "../types/booking";
import "../assets/scss/hotelbooking.scss";

const STEP_LABELS = ["Trip details", "Daily configuration", "Summary & price"] as const;
const FIELD_COUNT = 5;
const STORAGE_KEY = "hb_saved_bookings_v1";
const MAX_SAVED = 8;

const emptyConfig: BookingConfig = {
  citizenship: "",
  destination: "",
  startDate: "",
  days: "",
  boardType: "",
};


interface SavedBooking {
  id: string;
  label: string;
  savedAt: string;
  config: BookingConfig;
  dailySelections: { hotelId: number | null; lunchId: number | null; dinnerId: number | null }[];
}

type FieldErrors = Partial<Record<keyof BookingConfig, string>>;
type ToastState = { kind: "success" | "error"; message: string } | null;

function getDateForOffset(startDate: string, offset: number): Date {
  const d = new Date(startDate);
  d.setDate(d.getDate() + offset);
  return d;
}

function formatDate(date: Date): string {
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    day: "2-digit",
    month: "short",
  });
}

function formatDateShort(date: Date): string {
  return date.toLocaleDateString(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function todayISO(): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString().slice(0, 10);
}

function buildDailySelections(
  config: BookingConfig,
  previous: DailySelection[]
): DailySelection[] {
  const dayCount = Number(config.days) || 0;
  const hotelList = hotels[config.destination] || [];
  const defaultHotelId = hotelList[0]?.id ?? null;

  return Array.from({ length: dayCount }, (_, i) => {
    const date = getDateForOffset(config.startDate, i);
    const prevRow = previous[i];
    const hotelStillValid =
      !!prevRow && hotelList.some((h) => h.id === prevRow.hotelId);

    return {
      date,
      hotelId: hotelStillValid ? prevRow.hotelId : defaultHotelId,
      lunchId: hotelStillValid ? prevRow.lunchId : null,
      dinnerId: hotelStillValid ? prevRow.dinnerId : null,
    };
  });
}

function findHotel(destination: string, hotelId: number | null): Hotel | null {
  return (hotels[destination] || []).find((h) => h.id === hotelId) || null;
}

function findMeal(
  destination: string,
  mealType: "lunch" | "dinner",
  mealId: number | null
): Meal | null {
  if (!mealId) return null;
  return (meals[destination]?.[mealType] || []).find((m) => m.id === mealId) || null;
}

function validateStep1(config: BookingConfig): FieldErrors {
  const errors: FieldErrors = {};

  if (!config.citizenship) errors.citizenship = "Select your citizenship.";
  if (!config.destination) errors.destination = "Select a destination.";
  else if (config.destination === config.citizenship)
    errors.destination = "Destination must differ from citizenship.";

  if (!config.startDate) errors.startDate = "Pick a departure date.";
  else if (config.startDate < todayISO())
    errors.startDate = "Departure date can't be in the past.";

  if (!config.days) errors.days = "Enter the number of nights.";
  else {
    const n = Number(config.days);
    if (!Number.isInteger(n) || n < 1) errors.days = "Must be at least 1 night.";
    else if (n > 60) errors.days = "60 nights maximum.";
  }

  if (!config.boardType) errors.boardType = "Choose a board type.";

  return errors;
}

interface State {
  step: WizardStep;
  config: BookingConfig;
  dailySelections: DailySelection[];
  errors: FieldErrors;
  isBusy: boolean;
  busyLabel: string;
  savedBookings: SavedBooking[];
  toast: ToastState;
}

type Action =
  | { type: "UPDATE_FIELD"; key: keyof BookingConfig; value: string }
  | { type: "SET_ERRORS"; errors: FieldErrors }
  | { type: "SET_BUSY"; isBusy: boolean; label?: string }
  | { type: "GO_TO_STEP"; step: WizardStep; dailySelections?: DailySelection[] }
  | { type: "UPDATE_DAY"; index: number; patch: Partial<DailySelection> }
  | { type: "SET_SAVED"; savedBookings: SavedBooking[] }
  | { type: "APPLY_SAVED"; config: BookingConfig; dailySelections: DailySelection[] }
  | { type: "SHOW_TOAST"; toast: ToastState }
  | { type: "RESET" };

const initialState: State = {
  step: 1,
  config: emptyConfig,
  dailySelections: [],
  errors: {},
  isBusy: false,
  busyLabel: "",
  savedBookings: [],
  toast: null,
};

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "UPDATE_FIELD":
      return {
        ...state,
        config: { ...state.config, [action.key]: action.value },
        errors: { ...state.errors, [action.key]: undefined },
      };
    case "SET_ERRORS":
      return { ...state, errors: action.errors };
    case "SET_BUSY":
      return { ...state, isBusy: action.isBusy, busyLabel: action.label ?? state.busyLabel };
    case "GO_TO_STEP":
      return {
        ...state,
        step: action.step,
        dailySelections: action.dailySelections ?? state.dailySelections,
      };
    case "UPDATE_DAY":
      return {
        ...state,
        dailySelections: state.dailySelections.map((row, i) =>
          i === action.index ? { ...row, ...action.patch } : row
        ),
      };
    case "SET_SAVED":
      return { ...state, savedBookings: action.savedBookings };
    case "APPLY_SAVED":
      return {
        ...state,
        config: action.config,
        dailySelections: action.dailySelections,
        errors: {},
        step: 2,
      };
    case "SHOW_TOAST":
      return { ...state, toast: action.toast };
    case "RESET":
      return { ...initialState, savedBookings: state.savedBookings };
    default:
      return state;
  }
}

export default function HotelBooking() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const { step, config, dailySelections, errors, isBusy, busyLabel, savedBookings, toast } = state;
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed: SavedBooking[] = JSON.parse(raw);
        dispatch({ type: "SET_SAVED", savedBookings: parsed });
      }
    } catch {
      dispatch({ type: "SET_SAVED", savedBookings: [] });
    }
  }, []);

  const showToast = useCallback((toastState: ToastState) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    dispatch({ type: "SHOW_TOAST", toast: toastState });
    toastTimer.current = setTimeout(() => dispatch({ type: "SHOW_TOAST", toast: null }), 3200);
  }, []);

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  // ---- Step 1 ---------------------------------------------------------------
  const filledCount = useMemo(
    () => Object.values(config).filter((v) => v !== "").length,
    [config]
  );
  const step1Progress = Math.round((filledCount / FIELD_COUNT) * 100);
  const step1Complete = filledCount === FIELD_COUNT;

  const updateConfig =
    (key: keyof BookingConfig) =>
    (e: ChangeEvent<HTMLSelectElement | HTMLInputElement>) => {
      dispatch({ type: "UPDATE_FIELD", key, value: e.target.value });
    };

  const destinationOptions = countries.filter((c) => c.name !== config.citizenship);
  const returnDate =
    config.startDate && config.days
      ? formatDateShort(getDateForOffset(config.startDate, Number(config.days)))
      : null;

  const goToStep2 = () => {
    const validationErrors = validateStep1(config);
    if (Object.keys(validationErrors).length > 0) {
      dispatch({ type: "SET_ERRORS", errors: validationErrors });
      return;
    }
    dispatch({ type: "SET_BUSY", isBusy: true, label: "Checking availability…" });
    // Brief, deliberate pause so the transition reads as real work being done
    // rather than an instant, jarring jump between steps.
    setTimeout(() => {
      const nextSelections = buildDailySelections(config, dailySelections);
      dispatch({ type: "GO_TO_STEP", step: 2, dailySelections: nextSelections });
      dispatch({ type: "SET_BUSY", isBusy: false });
    }, 500);
  };

  // ---- Step 2 ---------------------------------------------------------------
  const destinationHotels = hotels[config.destination] || [];
  const destinationMeals = meals[config.destination] || { lunch: [], dinner: [] };
  const boardType: BoardTypeCode | "" = config.boardType;

  const handleHotelChange =
    (index: number) => (e: ChangeEvent<HTMLSelectElement>) => {
      dispatch({ type: "UPDATE_DAY", index, patch: { hotelId: Number(e.target.value) } });
    };

  const handleLunchChange =
    (index: number) => (e: ChangeEvent<HTMLSelectElement>) => {
      const value = e.target.value ? Number(e.target.value) : null;
      const row = dailySelections[index];
      const dinnerId = boardType === "HB" && value ? null : row.dinnerId;
      dispatch({ type: "UPDATE_DAY", index, patch: { lunchId: value, dinnerId } });
    };

  const handleDinnerChange =
    (index: number) => (e: ChangeEvent<HTMLSelectElement>) => {
      const value = e.target.value ? Number(e.target.value) : null;
      const row = dailySelections[index];
      const lunchId = boardType === "HB" && value ? null : row.lunchId;
      dispatch({ type: "UPDATE_DAY", index, patch: { dinnerId: value, lunchId } });
    };

  const isLunchDisabled = (row: DailySelection): boolean => {
    if (boardType === "NB") return true;
    if (boardType === "HB" && row.dinnerId) return true;
    return false;
  };

  const isDinnerDisabled = (row: DailySelection): boolean => {
    if (boardType === "NB") return true;
    if (boardType === "HB" && row.lunchId) return true;
    return false;
  };

  const goToStep3 = () => {
    dispatch({ type: "SET_BUSY", isBusy: true, label: "Calculating price…" });
    setTimeout(() => {
      dispatch({ type: "GO_TO_STEP", step: 3 });
      dispatch({ type: "SET_BUSY", isBusy: false });
    }, 450);
  };

  // ---- Pricing ----------------------------------------------------------------
  const priceBreakdown: PriceBreakdownRow[] = useMemo(() => {
    return dailySelections.map((row) => {
      const hotel = findHotel(config.destination, row.hotelId);
      const lunch = findMeal(config.destination, "lunch", row.lunchId);
      const dinner = findMeal(config.destination, "dinner", row.dinnerId);
      const hotelPrice = hotel?.price ?? 0;
      const lunchPrice = lunch?.price ?? 0;
      const dinnerPrice = dinner?.price ?? 0;
      return {
        date: row.date,
        hotel,
        lunch,
        dinner,
        hotelPrice,
        lunchPrice,
        dinnerPrice,
        dayTotal: hotelPrice + lunchPrice + dinnerPrice,
      };
    });
  }, [dailySelections, config.destination]);

  const grandTotal = priceBreakdown.reduce((sum, d) => sum + d.dayTotal, 0);
  const boardTypeInfo = boardTypes.find((b) => b.code === config.boardType);

  const startOver = () => dispatch({ type: "RESET" });

  const persistSavedBookings = (list: SavedBooking[]) => {
    dispatch({ type: "SET_SAVED", savedBookings: list });
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    } catch {
      showToast({ kind: "error", message: "Couldn't save — your browser storage may be full." });
    }
  };

  const saveCurrentBooking = () => {
    try {
      const entry: SavedBooking = {
        id: `${Date.now()}`,
        label: `${config.citizenship || "?"} → ${config.destination || "?"} · ${config.days || "0"}n`,
        savedAt: new Date().toISOString(),
        config,
        dailySelections: dailySelections.map((r) => ({
          hotelId: r.hotelId,
          lunchId: r.lunchId,
          dinnerId: r.dinnerId,
        })),
      };
      const next = [entry, ...savedBookings].slice(0, MAX_SAVED);
      persistSavedBookings(next);
      showToast({ kind: "success", message: "Booking saved to this browser." });
    } catch {
      showToast({ kind: "error", message: "Something went wrong while saving." });
    }
  };

  const loadSavedBooking = (id: string) => {
    const entry = savedBookings.find((b) => b.id === id);
    if (!entry) {
      showToast({ kind: "error", message: "That saved booking is no longer available." });
      return;
    }
    try {
      const rebuilt = buildDailySelections(
        entry.config,
        entry.dailySelections.map((r, i) => ({
          date: getDateForOffset(entry.config.startDate, i),
          ...r,
        }))
      );
      dispatch({ type: "APPLY_SAVED", config: entry.config, dailySelections: rebuilt });
      showToast({ kind: "success", message: "Booking loaded." });
    } catch {
      showToast({ kind: "error", message: "Couldn't load that booking — it may be corrupted." });
    }
  };

  const deleteSavedBooking = (id: string) => {
    persistSavedBookings(savedBookings.filter((b) => b.id !== id));
  };

  const handlePrint = () => {
    window.print();
  };
  return (
    <div className="hb">
      {isBusy && (
        <div className="hb-loading" role="status" aria-live="polite">
          <span className="hb-loading__spinner" aria-hidden="true" />
          <span>{busyLabel}</span>
        </div>
      )}

      {toast && (
        <div className={`hb-toast hb-toast--${toast.kind}`} role="alert">
          {toast.message}
        </div>
      )}

      <div className="hb__masthead">
        <span className="hb-eyebrow">Hotel booking</span>
        <h1>Book your stay</h1>
      </div>

      <ol className="hb-stepper">
        {STEP_LABELS.map((label, i) => {
          const num = (i + 1) as WizardStep;
          const state_ = num === step ? "current" : num < step ? "done" : "upcoming";
          return (
            <li key={label} className={`hb-stepper__item hb-stepper__item--${state_}`}>
              <button
                type="button"
                className="hb-stepper__button"
                disabled={num > step}
                onClick={() => num < step && dispatch({ type: "GO_TO_STEP", step: num })}
              >
                <span className="hb-stepper__num">{state_ === "done" ? "\u2713" : num}</span>
                <span className="hb-stepper__label">{label}</span>
              </button>
              {num < STEP_LABELS.length && <span className="hb-stepper__connector" aria-hidden="true" />}
            </li>
          );
        })}
      </ol>

      {step === 1 && (
        <section aria-label="Trip details" className="hb-fade-in">
          {savedBookings.length > 0 && (
            <div className="hb-card hb-card--saved">
              <h2 className="hb-card__title">Saved trips</h2>
              <ul className="hb-saved-list">
                {savedBookings.map((b) => (
                  <li key={b.id} className="hb-saved-list__item">
                    <button
                      type="button"
                      className="hb-saved-list__load"
                      onClick={() => loadSavedBooking(b.id)}
                    >
                      <span className="hb-saved-list__label">{b.label}</span>
                      <span className="hb-saved-list__meta">
                        Saved {new Date(b.savedAt).toLocaleDateString()}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="hb-saved-list__delete"
                      aria-label={`Delete saved trip ${b.label}`}
                      onClick={() => deleteSavedBooking(b.id)}
                    >
                      &times;
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <form
            className="hb-form-card"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              goToStep2();
            }}
            noValidate
          >
            <div className="hb-form-card__progress" aria-hidden="true">
              <span style={{ width: `${step1Progress}%` }} />
            </div>

            <div className="hb-field-grid">
              <div className={`hb-field ${errors.citizenship ? "hb-field--error" : ""}`}>
                <label htmlFor="citizenship">
                  Citizenship <span className="hb-required">*</span>
                </label>
                <select
                  id="citizenship"
                  value={config.citizenship}
                  onChange={updateConfig("citizenship")}
                  aria-invalid={!!errors.citizenship}
                  aria-describedby={errors.citizenship ? "citizenship-error" : "citizenship-hint"}
                >
                  <option value="" disabled>Please select</option>
                  {countries.map((c) => (
                    <option key={c.id} value={c.name}>{c.name}</option>
                  ))}
                </select>
                {errors.citizenship ? (
                  <span id="citizenship-error" className="hb-error-text">{errors.citizenship}</span>
                ) : (
                  <span id="citizenship-hint" className="hb-field__hint">
                    {config.citizenship ? getCountryCode(config.citizenship) : "Country you hold a passport from"}
                  </span>
                )}
              </div>

              <div className={`hb-field ${errors.destination ? "hb-field--error" : ""}`}>
                <label htmlFor="destination">
                  Destination <span className="hb-required">*</span>
                </label>
                <select
                  id="destination"
                  value={config.destination}
                  onChange={updateConfig("destination")}
                  aria-invalid={!!errors.destination}
                  aria-describedby={errors.destination ? "destination-error" : "destination-hint"}
                >
                  <option value="" disabled>Please select</option>
                  {destinationOptions.map((c) => (
                    <option key={c.id} value={c.name}>{c.name}</option>
                  ))}
                </select>
                {errors.destination ? (
                  <span id="destination-error" className="hb-error-text">{errors.destination}</span>
                ) : (
                  <span id="destination-hint" className="hb-field__hint">
                    {config.destination ? getCountryCode(config.destination) : "Where you're staying"}
                  </span>
                )}
              </div>
            </div>

            <div className="hb-field-grid">
              <div className={`hb-field ${errors.startDate ? "hb-field--error" : ""}`}>
                <label htmlFor="startDate">
                  Departure date <span className="hb-required">*</span>
                </label>
                <input
                  id="startDate"
                  type="date"
                  min={todayISO()}
                  value={config.startDate}
                  onChange={updateConfig("startDate")}
                  aria-invalid={!!errors.startDate}
                  aria-describedby={errors.startDate ? "startDate-error" : "startDate-hint"}
                />
                {errors.startDate ? (
                  <span id="startDate-error" className="hb-error-text">{errors.startDate}</span>
                ) : (
                  <span id="startDate-hint" className="hb-field__hint">
                    {returnDate ? `Returning around ${returnDate}` : "Date"}
                  </span>
                )}
              </div>

              <div className={`hb-field ${errors.days ? "hb-field--error" : ""}`}>
                <label htmlFor="days">
                  Duration (nights) <span className="hb-required">*</span>
                </label>
                <input
                  id="days"
                  type="number"
                  min="1"
                  max="60"
                  placeholder="e.g. 7"
                  value={config.days}
                  onChange={updateConfig("days")}
                  aria-invalid={!!errors.days}
                  aria-describedby={errors.days ? "days-error" : "days-hint"}
                />
                {errors.days ? (
                  <span id="days-error" className="hb-error-text">{errors.days}</span>
                ) : (
                  <span id="days-hint" className="hb-field__hint">Up to 60 nights</span>
                )}
              </div>
            </div>

            <div className={`hb-field hb-field--full ${errors.boardType ? "hb-field--error" : ""}`}>
              <label id="boardType-label">
                Board type <span className="hb-required">*</span>
              </label>
              <div
                className="hb-radio-list"
                role="radiogroup"
                aria-labelledby="boardType-label"
                aria-describedby={errors.boardType ? "boardType-error" : undefined}
              >
                {boardTypes.map((b) => (
                  <label
                    key={b.code}
                    className={`hb-radio-option ${
                      config.boardType === b.code ? "hb-radio-option--checked" : ""
                    }`}
                  >
                    <input
                      type="radio"
                      name="boardType"
                      value={b.code}
                      checked={config.boardType === b.code}
                      onChange={updateConfig("boardType")}
                    />
                    <span className="hb-radio-option__dot" aria-hidden="true" />
                    <span className="hb-radio-option__body">
                      <span className="hb-radio-option__name">
                        {b.name} <span className="hb-radio-option__code">({b.code})</span>
                      </span>
                      <span className="hb-radio-option__desc">{b.description}</span>
                    </span>
                  </label>
                ))}
              </div>
              {errors.boardType && (
                <span id="boardType-error" className="hb-error-text">{errors.boardType}</span>
              )}
            </div>
          </form>

          <div className="hb-footer">
            <span className={`hb-footer__status ${step1Complete ? "hb-footer__status--ready" : ""}`}>
              {step1Complete ? "Ready to continue" : `${filledCount} of ${FIELD_COUNT} fields complete`}
            </span>
            <button type="button" className="hb-btn hb-btn--primary" onClick={goToStep2} disabled={isBusy}>
              Continue to daily configuration
            </button>
          </div>
        </section>
      )}

      {step === 2 && (
        <section aria-label="Daily configuration" className="hb-fade-in">
          <div className="hb-card hb-card--info">
            <strong>{boardTypeInfo?.name}</strong> selected &mdash;{" "}
            {config.boardType === "FB" && "pick a lunch and a dinner for each day, both are optional."}
            {config.boardType === "HB" && "pick either a lunch or a dinner per day, not both."}
            {config.boardType === "NB" && "meals aren't included, so the meal columns are locked."}
          </div>

          <div className="hb-table-wrap">
            <table className="hb-table">
              <thead>
                <tr>
                  <th>Day</th>
                  <th>Hotel</th>
                  <th>Lunch</th>
                  <th>Dinner</th>
                </tr>
              </thead>
              <tbody>
                {dailySelections.map((row, index) => (
                  <tr key={index} className="hb-table__row">
                    <td data-label="Day">
                      <span className="hb-table__day-num">Day {index + 1}</span>
                      <span className="hb-table__day-date">{formatDate(row.date)}</span>
                    </td>
                    <td data-label="Hotel">
                      <select value={row.hotelId ?? ""} onChange={handleHotelChange(index)}>
                        {destinationHotels.map((h) => (
                          <option key={h.id} value={h.id}>
                            {h.name} &middot; ${h.price}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td data-label="Lunch">
                      <select
                        value={row.lunchId ?? ""}
                        onChange={handleLunchChange(index)}
                        disabled={isLunchDisabled(row)}
                      >
                        <option value="">{config.boardType === "NB" ? "Not included" : "None"}</option>
                        {destinationMeals.lunch.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} &middot; ${m.price}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td data-label="Dinner">
                      <select
                        value={row.dinnerId ?? ""}
                        onChange={handleDinnerChange(index)}
                        disabled={isDinnerDisabled(row)}
                      >
                        <option value="">{config.boardType === "NB" ? "Not included" : "None"}</option>
                        {destinationMeals.dinner.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} &middot; ${m.price}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="hb-footer">
            <button type="button" className="hb-btn hb-btn--ghost" onClick={() => dispatch({ type: "GO_TO_STEP", step: 1 })}>
              Back
            </button>
            <button type="button" className="hb-btn hb-btn--primary" onClick={goToStep3} disabled={isBusy}>
              View summary
            </button>
          </div>
        </section>
      )}

      {step === 3 && (
        <section aria-label="Summary and price" className="hb-fade-in hb-print-area">
          <div className="hb-summary-grid">
            <div className="hb-card">
              <h2 className="hb-card__title">Configuration summary</h2>
              <dl className="hb-deflist">
                <dt>Citizenship</dt>
                <dd>{config.citizenship}</dd>
                <dt>Destination</dt>
                <dd>{config.destination}</dd>
                <dt>Dates</dt>
                <dd>
                  {formatDateShort(getDateForOffset(config.startDate, 0))} &rarr;{" "}
                  {formatDateShort(getDateForOffset(config.startDate, Number(config.days)))}{" "}
                  <span className="hb-muted">({config.days} nights)</span>
                </dd>
                <dt>Board type</dt>
                <dd>{boardTypeInfo?.name} <span className="hb-muted">({config.boardType})</span></dd>
              </dl>
            </div>

            <div className="hb-card">
              <h2 className="hb-card__title">Daily selections</h2>
              <ul className="hb-daily-list">
                {priceBreakdown.map((d, i) => (
                  <li key={i}>
                    <div className="hb-daily-list__head">
                      <span className="hb-daily-list__day">Day {i + 1}</span>
                      <span className="hb-daily-list__date">{formatDate(d.date)}</span>
                    </div>
                    <div className="hb-daily-list__hotel">{d.hotel?.name ?? "No hotel selected"}</div>
                    <div className="hb-daily-list__meals">
                      {d.lunch && <span className="hb-tag">Lunch: {d.lunch.name}</span>}
                      {d.dinner && <span className="hb-tag">Dinner: {d.dinner.name}</span>}
                      {!d.lunch && !d.dinner && <span className="hb-tag hb-tag--muted">No meals selected</span>}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="hb-card hb-card--price">
            <h2 className="hb-card__title">Total price calculation</h2>
            <div className="hb-price-table-wrap">
              <table className="hb-price-table">
                <thead>
                  <tr>
                    <th>Day</th>
                    <th>Hotel</th>
                    <th>Lunch</th>
                    <th>Dinner</th>
                    <th>Day total</th>
                  </tr>
                </thead>
                <tbody>
                  {priceBreakdown.map((d, i) => (
                    <tr key={i}>
                      <td data-label="Day">{formatDate(d.date)}</td>
                      <td data-label="Hotel">${d.hotelPrice}</td>
                      <td data-label="Lunch">{d.lunch ? `$${d.lunchPrice}` : "\u2014"}</td>
                      <td data-label="Dinner">{d.dinner ? `$${d.dinnerPrice}` : "\u2014"}</td>
                      <td data-label="Day total" className="hb-price-table__total">${d.dayTotal}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="hb-grand-total">
              <span>Grand total</span>
              <strong>${grandTotal}</strong>
            </div>
          </div>

          <div className="hb-footer hb-no-print">
            <button type="button" className="hb-btn hb-btn--ghost" onClick={() => dispatch({ type: "GO_TO_STEP", step: 2 })}>
              Back
            </button>
            <div className="hb-footer__end">
              <button type="button" className="hb-btn hb-btn--ghost" onClick={saveCurrentBooking}>
                Save this booking
              </button>
              <button type="button" className="hb-btn hb-btn--ghost" onClick={handlePrint}>
                Print / Save as PDF
              </button>
              <button type="button" className="hb-btn hb-btn--ghost" onClick={startOver}>
                Start over
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}