import Dexie from "dexie";
import type { Table } from "dexie";

export type Category = "salidas" | "comida" | "gasolina" | "casa" | "suscripciones";

export type Expense = {
  id?: number;         // Dexie lo crea (autoincremental)
  dateISO: string;     // "YYYY-MM-DD"
  category: Category;
  amount: number;
  note?: string;
};

export type Setting = {
  key: "initialCapital";
  value: number;
};

export type Budget = {
  category: Category;
  monthlyLimit: number;
};

class AppDB extends Dexie {
  expenses!: Table<Expense, number>;
  settings!: Table<Setting, string>;
  budgets!: Table<Budget, string>;

  constructor() {
    super("money_tracker_db");

    // v1 (anterior)
    this.version(1).stores({
      expenses: "++id, dateISO, category",
      settings: "key",
    });

    // v2 (agregamos budgets)
    this.version(2).stores({
      expenses: "++id, dateISO, category",
      settings: "key",
      budgets: "category",
    });
  }
}

export const db = new AppDB();
