import test from "node:test";
import assert from "node:assert/strict";
import { groupShipments, defaultTripKey, rowsToReplace, mergeShipments, NEW_TRIP } from "../lib/nakladnoy-ship.js";

const truck1 = [
  { productId: "p1", qty: "18", vehicle: "75 638 CAA", customer: "Surxondaryo", dispatchId: "d1", dispatchNo: "12" },
  { productId: "p2", qty: "4", vehicle: "75 638 CAA", customer: "Surxondaryo", dispatchId: "d1", dispatchNo: "12" },
];
const truck2 = [{ productId: "p3", qty: "8", vehicle: "75 K 960 QA", customer: "Samarqand" }];

// накладнаяda yozilgan ikkinchi mashina (dialog shu ko'rinishda beradi)
const nk2 = [{ productId: "p3", qty: "8", vehicle: "75 K 960 QA", customer: "Samarqand", dispatchId: "d2", dispatchNo: "13" }];

test("birinchi mashinaning накладнаяsi bor bo'lsa, dialog yangi mashina bilan ochiladi", () => {
  assert.equal(defaultTripKey(groupShipments(truck1)), NEW_TRIP);
});

test("ikkinchi mashina yangi накладная bilan jo'natishga qo'shiladi, birinchisi joyida qoladi", () => {
  const next = mergeShipments(truck1, nk2, []);
  assert.equal(next.length, 3);
  assert.deepEqual(next.map((r) => r.vehicle), ["75 638 CAA", "75 638 CAA", "75 K 960 QA"]);
});

test("eski xato: 1-mashina tanlangan holda 2-mashina yozilsa ham 1-mashina o'chib ketmaydi", () => {
  const [g1] = groupShipments(truck1);
  const replace = rowsToReplace(g1, "75 K 960 QA"); // raqam boshqa → boshqa mashina
  assert.deepEqual(replace, []);
  assert.equal(mergeShipments(truck1, nk2, replace).length, 3);
});

test("накладнаяsiz (qo'lda yozilgan) mashina uchun накладная qilinsa, o'sha qatorlar yangilanadi", () => {
  const ships = [...truck1, ...truck2];
  const groups = groupShipments(ships);
  assert.equal(defaultTripKey(groups), groups[1].key); // накладнаяsi yo'q mashina tanlanadi
  const replace = rowsToReplace(groups[1], "75K960QA"); // bo'sh joy farqi — o'sha mashina
  assert.deepEqual(replace, [2]);
  const next = mergeShipments(ships, nk2, replace);
  assert.equal(next.length, 3);
  assert.equal(next[2].dispatchId, "d2");
});

test("3 ta mashina ketma-ket kiritiladi", () => {
  let ships = [];
  for (const [i, car] of ["01 A 111 AA", "01 B 222 BB", "01 C 333 CC"].entries()) {
    const groups = groupShipments(ships);
    const key = defaultTripKey(groups);
    const g = groups.find((x) => x.key === key);
    const rows = [{ productId: "p" + i, qty: "5", vehicle: car, customer: "X", dispatchId: "d" + i, dispatchNo: String(i + 1) }];
    ships = mergeShipments(ships, rows, rowsToReplace(g, car));
  }
  assert.equal(ships.length, 3);
  assert.equal(groupShipments(ships).length, 3);
});

test("prixod tovar xuddi shu mashinada bo'lsa ham alohida guruh (alohida накладная)", () => {
  const rows = [...truck2, { productId: "p9", qty: "5", vehicle: "75 K 960 QA", customer: "Samarqand", resale: true }];
  const groups = groupShipments(rows);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map((g) => g.resale), [false, true]);
});

test("o'z mahsulotimiz mashinasi tanlanib prixod накладная yozilsa, eski qatorlar o'chmaydi", () => {
  const [g] = groupShipments(truck2);
  assert.deepEqual(rowsToReplace(g, "75 K 960 QA", true), []);
  assert.deepEqual(rowsToReplace(g, "75 K 960 QA", false), [0]);
  const [r] = groupShipments([{ ...truck2[0], resale: true }]);
  assert.deepEqual(rowsToReplace(r, "75 K 960 QA"), [0], "prixod mashinasi qayta tayyorlansa — almashtiriladi");
});
