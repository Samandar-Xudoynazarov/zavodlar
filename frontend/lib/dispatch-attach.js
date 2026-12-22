// Накладная PDF'ni keyinroq biriktirish / almashtirish (Logistika va buyurtmaning jo'natish tarixi uchun).
// Server PDF'ni butun reysga yozadi: kunlik hisobotda — shu kunning shu mashina qatorlari,
// eski jo'natmada — shu kunning shu накладная raqamli (raqamsiz bo'lsa shu mashinadagi) yozuvlari.
import { api } from './api';
import { fileBase64 } from './finance-files';

export const pdfMsg = (r, replace) => (replace ? 'PDF almashtirildi' : 'Накладная biriktirildi') + (r?.count > 1 ? ` (reysdagi ${r.count} ta qatorga)` : '');

/** Kunlik hisobotdagi jo'natma. null — foydalanuvchi bekor qildi */
export async function attachDayPdf({ orderId, productId, date, index, dispatchNo, file, replace = false }) {
  const no = window.prompt(
    replace ? 'Yangi PDF qaysi накладная raqami bilan? Shu mashinaning shu kundagi hamma qatorlariga yoziladi:' : 'Накладная raqami (shu mashinaning shu kundagi hamma qatorlariga yoziladi):',
    dispatchNo || ''
  );
  if (no === null) return null;
  const body = { productId, date, index, dispatchNo: no.trim(), name: file.name, contentBase64: await fileBase64(file), replace };
  const url = `/finance/archive/orders/${orderId}/day-shipments/pdf`;
  try {
    return await api(url, { method: 'POST', body });
  } catch (e) {
    if (e.status !== 409 || !e.data?.confirm) throw e;
    if (!window.confirm(`${e.data.error}\n\nBaribir saqlansinmi?`)) return null;
    return api(url, { method: 'POST', body: { ...body, force: true } });
  }
}

/** Eski (tizimdan oldingi) jo'natma */
export async function attachLegacyPdf({ id, file, replace = false }) {
  return api(`/finance/archive/legacy-shipments/${id}/pdf`, { method: 'POST', body: { name: file.name, contentBase64: await fileBase64(file), replace } });
}
