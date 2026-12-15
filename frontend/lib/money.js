"use client";
import { useContext } from "react";
import { UserContext } from "./role";

// 2026-12 dan hamma rol (kuzatuvchi va kurator ham) pul va Moliyani ko'radi. Ro'yxat bo'sh qoldirildi.
export const NO_MONEY_ROLES = [];
export const isNoMoney = (user) => NO_MONEY_ROLES.includes(user?.role);
export function useNoMoney() {
  return isNoMoney(useContext(UserContext));
}
/** Excel eksportidan pul ustunlarini olib tashlaydi */
export const stripMoneySheets = (spec) =>
  spec && { ...spec, sheets: (spec.sheets || []).map((sh) => ({ ...sh, columns: (sh.columns || []).filter((c) => c.type !== "money"), rows: sh.rows })) };
