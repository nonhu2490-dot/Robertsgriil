export const PIX_KEY = 'crobertsgrill@gmail.com';
export const PIX_MERCHANT_NAME = 'CAROLAINY TIME SIMOES FAR';
export const PIX_MERCHANT_CITY = 'CACOAL';
export const PIX_STATIC_QR_IMAGE = '/assets/aistudio/image_0fec774b.png';

export interface PixPayloadOptions {
  pixKey?: string;
  merchantName?: string;
  merchantCity?: string;
  amount?: number;
  txid?: string;
  description?: string;
}

function tlv(id: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${id}${len}${value}`;
}

export function sanitizePixText(input: string, maxLength: number): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 .\-/]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

export function sanitizePixTxid(input?: string): string {
  const cleaned = (input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 25);
  return cleaned || '***';
}

export function crc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Generates a Banco Central do Brasil compliant Pix BR Code (EMV QRCPS-MPM)
 * with optional fixed amount so banking apps prefill the exact order total.
 */
export function buildPixPayload({
  pixKey = PIX_KEY,
  merchantName = PIX_MERCHANT_NAME,
  merchantCity = PIX_MERCHANT_CITY,
  amount,
  txid,
  description,
}: PixPayloadOptions = {}): string {
  const cleanKey = pixKey.trim();
  const cleanName = sanitizePixText(merchantName, 25) || PIX_MERCHANT_NAME;
  const cleanCity = sanitizePixText(merchantCity, 15) || PIX_MERCHANT_CITY;
  const cleanTxid = sanitizePixTxid(txid);

  let merchantAccountInfo = tlv('00', 'br.gov.bcb.pix') + tlv('01', cleanKey);
  if (description) {
    const cleanDesc = sanitizePixText(description, 40);
    // Keep field 26 within EMV 99-char limit
    if (cleanDesc && merchantAccountInfo.length + 4 + cleanDesc.length <= 99) {
      merchantAccountInfo += tlv('02', cleanDesc);
    }
  }

  let payload =
    tlv('00', '01') +
    tlv('26', merchantAccountInfo) +
    tlv('52', '0000') +
    tlv('53', '986');

  if (typeof amount === 'number' && Number.isFinite(amount) && amount > 0) {
    payload += tlv('54', amount.toFixed(2));
  }

  payload +=
    tlv('58', 'BR') +
    tlv('59', cleanName) +
    tlv('60', cleanCity) +
    tlv('62', tlv('05', cleanTxid)) +
    '6304';

  return payload + crc16Ccitt(payload);
}

export function isPixPaymentMethod(method: string): boolean {
  return (method || '').toLowerCase().includes('pix');
}
