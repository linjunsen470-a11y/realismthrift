export type MeasurementChoice = "granted" | "denied";

// EEA member states, the United Kingdom and Switzerland (ISO 3166-1).
export const optInRegions = [
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR",
  "HU", "IS", "IE", "IT", "LV", "LI", "LT", "LU", "MT", "NL", "NO", "PL",
  "PT", "RO", "SK", "SI", "ES", "SE", "GB", "CH",
];

// These two functions also execute in the inline bootstrap, before either config.
export function measurementConsent(choice: MeasurementChoice) {
  return {
    analytics_storage: choice,
    ad_storage: choice,
    ad_user_data: choice,
    ad_personalization: "denied",
  };
}

export function savedMeasurementChoice(): MeasurementChoice | null {
  // This function is also serialized into the inline tag bootstrap.
  if (typeof window !== "undefined" && window.__rtGoogleMeasurementChoice) {
    return window.__rtGoogleMeasurementChoice;
  }
  try {
    const value = localStorage.getItem("rt-google-measurement");
    return value === "granted" || value === "denied" ? value : null;
  } catch {
    return null;
  }
}

export function saveMeasurementChoice(choice: MeasurementChoice): void {
  try {
    localStorage.setItem("rt-google-measurement", choice);
    window.__rtGoogleMeasurementChoice = undefined;
  } catch {
    window.__rtGoogleMeasurementChoice = choice;
  }
}

export function parseMeasurementChoice(value: unknown): MeasurementChoice | null {
  return value === "granted" || value === "denied" ? value : null;
}

/**
 * Evaluates effective Google measurement consent using the same regional defaults as
 * Google Consent Mode v2: explicit choice wins; otherwise EEA, UK, and Switzerland default to denied.
 */
export function isGoogleMeasurementGranted(
  choice: MeasurementChoice | null | undefined,
  countryCode: string | null | undefined,
): boolean {
  if (choice === "granted") return true;
  if (choice === "denied") return false;
  const normalizedCountry = (countryCode ?? "").trim().toUpperCase();
  return !optInRegions.includes(normalizedCountry);
}
