import { savedMeasurementChoice } from "./google-consent";
import { landing, pagePath, salesLink, type Placement } from "./whatsapp-reference";
import { splitLocale, type Locale } from "./i18n/routing";

const endpoint = "/api/whatsapp-click";
const greetings: Record<Locale, string> = {
  en: "Hi, could you send me your wholesale price list?",
  es: "Hola, ¿podrían enviarme una lista de precios al por mayor?",
  fr: "Bonjour, pourriez-vous m’envoyer vos tarifs de gros ?",
  ar: "مرحبًا، هل يمكنكم إرسال قائمة أسعار الجملة؟",
  vi: "Xin chào, vui lòng gửi cho tôi bảng giá bán buôn.",
  id: "Halo, bisakah Anda mengirimkan daftar harga grosir?",
};

let visit: ReturnType<typeof landing> | undefined;
let regionalPermission: Promise<boolean> | undefined;
let defaultAllowed = false;
const originals = new WeakMap<Element, string>();

export function observeLanding() {
  const choice = savedMeasurementChoice();
  if (choice === "denied") {
    visit = undefined;
    return;
  }
  const current = landing(new URL(window.location.href));
  if (!visit || current.tagged) visit = current;
  // Resolve the regional default without exposing query parameters or cookies.
  if (!choice && !regionalPermission) {
    regionalPermission = fetch(endpoint, {
      method: "HEAD", cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer",
    }).then(response => response.status === 204).catch(() => false);
    void regionalPermission.then(allowed => { defaultAllowed = allowed; });
  }
}

export function attachReference(link: Element, placement: Placement) {
  try {
    const choice = savedMeasurementChoice();
    if (choice === "denied" || (!choice && !defaultAllowed)) return;
    observeLanding();
    const original = originals.get(link) ?? link.getAttribute("href");
    if (!original || !visit) return;
    const currentPath = window.location.pathname;
    const { locale } = splitLocale(currentPath);
    const result = salesLink(new URL(original, document.baseURI), greetings[locale], visit.tags);
    if (!result) return;
    const payload = {
      ...visit.tags, reference: result.reference, placement, choice,
      landing_path: visit.landing_path, page_path: pagePath(currentPath),
    };
    // Preserve the native click, keyboard and middle-button navigation, even offline.
    originals.set(link, original);
    link.setAttribute("href", result.href);
    setTimeout(() => {
      if (link.getAttribute("href") === result.href) {
        link.setAttribute("href", original);
        originals.delete(link);
      }
    }, 0);
    void fetch(endpoint, {
      method: "POST", credentials: "omit", referrerPolicy: "origin", keepalive: true,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
    }).catch(() => {});
  } catch {
    // Tracking is optional. Never block a sales conversation.
  }
}
