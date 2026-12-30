// Stable values for the API, sales team and analytics. Never infer a verified lead.
export const clothes = "Used Brand Clothes";
export const bags = "Used Brand Bags";
export const shoes = "Used Brand Shoes";
export const mixed = "Mixed Products";
export const businesses = [
  "Importer", "Wholesaler", "Distributor", "Warehouse owner",
  "Store owner", "Online seller", "Live seller", "Personal buyer",
];
export const markets = ["Premium US / Europe", "Other markets"];
export const containers = ["20ft", "40ft", "2x40ft"];
export const containerLabels = ["One 20 ft container", "One 40 ft container", "Two 40ft containers"];
export const bales = ["1–5", "6–10", "11–19", "20–49", "50–99", "100–199", "200+"];
export const boxes = ["1–2", "3–5", "6–10", "11–19", "20–49", "50+"];
export const pairs = ["1–99", "100–199", "200–499", "500+"];

export function ranges(product: string) {
  switch (product) {
    case clothes: return bales;
    case bags: return boxes;
    case shoes: return pairs;
    default: return [];
  }
}

export function classify(product: string, quantity: string, business: string, market: string) {
  if (!businesses.includes(business) || ![clothes, bags, shoes, mixed].includes(product)) return null;
  if (product === bags && !markets.includes(market)) return null;
  const index = ranges(product).indexOf(quantity);
  const container = containers.includes(quantity);
  const custom = product === mixed && quantity === "Custom mix";
  if (index < 0 && !container && !custom) return null;

  let grade = "Manual review";
  let units = quantity;
  if (container) {
    units = containerLabels[containers.indexOf(quantity)];
    if (product === clothes || product === bags) grade = "S+";
  } else if (product === clothes) {
    grade = ["D", "D", "C", "B", "A", "A+", "S"][index];
    units += " bales";
  } else if (product === bags) {
    grade = (market === markets[0]
      ? ["B", "A", "A", "A+", "S", "S+"]
      : ["D", "C", "B", "B", "A", "S"])[index];
    units += " boxes";
  } else if (product === shoes) {
    units += " pairs";
  }
  if (business === "Personal buyer") grade = "Retail review";
  return { grade, units };
}

// Allow common formatting and local numbers. Phone matching has stricter rules.
export function validPhone(phone: string) {
  const digits = phone.replace(/\D/g, "").replace(/^00/, "");
  return /^\+?[0-9 ().-]+$/.test(phone) && /^[0-9]{7,15}$/.test(digits);
}
