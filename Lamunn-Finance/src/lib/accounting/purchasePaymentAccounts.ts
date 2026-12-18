const PURCHASE_PAYMENT_ACCOUNT_PREFIXES = ["111", "112"] as const;
const PURCHASE_PAYMENT_ACCOUNT_CODES = ["11310"] as const;

/** บัญชีที่อนุญาตให้ใช้ในแท็บการชำระของใบกำกับภาษีซื้อ */
export function purchasePaymentAccountCodeWhere() {
  return {
    OR: [
      ...PURCHASE_PAYMENT_ACCOUNT_PREFIXES.map((prefix) => ({ code: { startsWith: prefix } })),
      ...PURCHASE_PAYMENT_ACCOUNT_CODES.map((code) => ({ code })),
    ],
  };
}

export function isPurchasePaymentAccountCode(code: string) {
  return PURCHASE_PAYMENT_ACCOUNT_PREFIXES.some((prefix) => code.startsWith(prefix))
    || PURCHASE_PAYMENT_ACCOUNT_CODES.some((allowedCode) => code === allowedCode);
}
