import { useEffect, useMemo, useState } from "react";
import { db, type Expense, type Category } from "./db";

const CATEGORIES: { value: Category; label: string }[] = [
  { value: "salidas", label: "Salidas" },
  { value: "comida", label: "Comida" },
  { value: "gasolina", label: "Gasolina" },
  { value: "casa", label: "Casa" },
  { value: "suscripciones", label: "Suscripciones" },
];

// Categorías que NO deben tener cálculo semanal
const NO_WEEKLY = new Set<Category>(["gasolina", "suscripciones"]);

// Presupuestos por defecto (mensuales)
const DEFAULT_MONTHLY_BUDGET: Record<Category, number> = {
  salidas: 250000,
  comida: 150000,
  gasolina: 45000,
  casa: 200000,
  suscripciones: 125400,
};

function todayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getWeekRange(date: Date) {
  // Semana empieza lunes (Colombia)
  const d = new Date(date);
  const day = d.getDay(); // 0=domingo, 1=lunes...
  const diffToMonday = day === 0 ? -6 : 1 - day;

  const monday = new Date(d);
  monday.setDate(d.getDate() + diffToMonday);

  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);

  const start = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate());
  const end = new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate());

  return { start, end };
}

function getMonthRange(date: Date) {
  const start = new Date(date.getFullYear(), date.getMonth(), 1);
  const end = new Date(date.getFullYear(), date.getMonth() + 1, 0);
  return { start, end };
}

function isBetweenInclusive(dateISO: string, start: Date, end: Date) {
  const d = new Date(dateISO + "T00:00:00");
  return d >= start && d <= end;
}

// Regla recomendada (solo para categorías semanales): semanal = mensual * 12 / 52
function weeklyFromMonthly(monthly: number) {
  return (monthly * 12) / 52;
}

export default function App() {
  // Estado principal
  const [initialCapital, setInitialCapital] = useState(6000000);
  const [expenses, setExpenses] = useState<Expense[]>([]);

  // Presupuestos mensuales editables (estado)
  const [monthlyBudget, setMonthlyBudget] = useState<Record<Category, number>>(DEFAULT_MONTHLY_BUDGET);

  // Estado del formulario
  const [category, setCategory] = useState<Category>("comida");
  const [amount, setAmount] = useState<number>(0);
  const [note, setNote] = useState<string>("");

  // Cargar datos desde Dexie al iniciar
  useEffect(() => {
    (async () => {
      // 1) Gastos
      const savedExpenses = await db.expenses.orderBy("id").reverse().toArray();
      setExpenses(savedExpenses);

      // 2) Capital
      const savedCapital = await db.settings.get("initialCapital");
      if (savedCapital) {
        setInitialCapital(savedCapital.value);
      } else {
        await db.settings.put({ key: "initialCapital", value: 6000000 });
        setInitialCapital(6000000);
      }

      // 3) Presupuestos mensuales
      const savedBudgets = await db.budgets.toArray();

      if (savedBudgets.length === 0) {
        // Semilla (primera vez)
        const toSeed = CATEGORIES.map((c) => ({
          category: c.value,
          monthlyLimit: DEFAULT_MONTHLY_BUDGET[c.value],
        }));
        await db.budgets.bulkPut(toSeed);

        setMonthlyBudget(DEFAULT_MONTHLY_BUDGET);
      } else {
        const record: Record<Category, number> = { ...DEFAULT_MONTHLY_BUDGET };
        for (const b of savedBudgets) record[b.category] = b.monthlyLimit;
        setMonthlyBudget(record);
      }
    })();
  }, []);

  // Cálculos generales
  const totalSpent = useMemo(() => expenses.reduce((acc, e) => acc + e.amount, 0), [expenses]);
  const remainingGeneral = initialCapital - totalSpent;

  // Rangos semana/mes (basados en hoy)
  const today = new Date();
  const { start: weekStart, end: weekEnd } = getWeekRange(today);
  const { start: monthStart, end: monthEnd } = getMonthRange(today);

  // Gastos filtrados por semana/mes
  const expensesThisWeek = useMemo(
    () => expenses.filter((e) => isBetweenInclusive(e.dateISO, weekStart, weekEnd)),
    [expenses, weekStart, weekEnd]
  );

  const expensesThisMonth = useMemo(
    () => expenses.filter((e) => isBetweenInclusive(e.dateISO, monthStart, monthEnd)),
    [expenses, monthStart, monthEnd]
  );

  // Stats por categoría
  const statsByCategory = useMemo(() => {
    return CATEGORIES.map((c) => {
      const monthlyLimit = monthlyBudget[c.value] ?? 0;
      const hasWeekly = !NO_WEEKLY.has(c.value);

      const weeklyLimit = hasWeekly ? weeklyFromMonthly(monthlyLimit) : null;

      const spentWeek = hasWeekly
        ? expensesThisWeek
            .filter((e) => e.category === c.value)
            .reduce((acc, e) => acc + e.amount, 0)
        : null;

      const spentMonth = expensesThisMonth
        .filter((e) => e.category === c.value)
        .reduce((acc, e) => acc + e.amount, 0);

      return {
        category: c.value,
        label: c.label,
        hasWeekly,
        monthlyLimit,
        weeklyLimit,
        spentWeek,
        spentMonth,
        remainingWeek: hasWeekly && weeklyLimit !== null && spentWeek !== null ? weeklyLimit - spentWeek : null,
        remainingMonth: monthlyLimit - spentMonth,
      };
    });
  }, [expensesThisWeek, expensesThisMonth, monthlyBudget]);

  // Guardar gasto (DB + estado)
  async function addExpense() {
    if (!amount || amount <= 0) return;

    const newExpense: Expense = {
      dateISO: todayISO(),
      category,
      amount,
      note: note.trim() || undefined,
    };

    const id = await db.expenses.add(newExpense);
    setExpenses((prev) => [{ ...newExpense, id }, ...prev]);

    setAmount(0);
    setNote("");
  }

  // Eliminar gasto (DB + estado)
  async function deleteExpense(id: number) {
    await db.expenses.delete(id);
    setExpenses((prev) => prev.filter((e) => e.id !== id));
  }

  // Guardar capital inicial (DB + estado)
  async function onChangeCapital(val: number) {
    setInitialCapital(val);
    await db.settings.put({ key: "initialCapital", value: val });
  }

  // Cambiar presupuesto mensual en UI (estado inmediato)
  function onBudgetChange(cat: Category, val: number) {
    setMonthlyBudget((prev) => ({ ...prev, [cat]: val }));
  }

  // Persistir presupuesto mensual al salir del input (onBlur)
  async function onBudgetBlur(cat: Category) {
    const val = monthlyBudget[cat] ?? 0;
    await db.budgets.put({ category: cat, monthlyLimit: val });
  }

  return (
    <div style={{ maxWidth: 1100, margin: "0 auto", padding: 16, fontFamily: "system-ui" }}>
      <h1>Mi Control de Gastos</h1>

      {/* TOP: Capital + restante + editor presupuestos (a la derecha) */}
      <div style={{ display: "flex", gap: 16, alignItems: "flex-start", flexWrap: "wrap" }}>
        {/* Izquierda: capital + restante */}
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <label>
            Capital inicial:
            <input
              type="number"
              value={initialCapital}
              onChange={(e) => onChangeCapital(Number(e.target.value))}
              style={{ marginLeft: 8, width: 180 }}
            />
          </label>

          <div style={{ padding: 12, border: "1px solid #ddd", borderRadius: 8, minWidth: 240 }}>
            <div>
              <strong>Restante general:</strong> ${Math.round(remainingGeneral).toLocaleString("es-CO")}
            </div>
            <div style={{ fontSize: 12, opacity: 0.75 }}>
              Gastado total: ${Math.round(totalSpent).toLocaleString("es-CO")}
            </div>
          </div>
        </div>

        {/* Derecha: tabla para editar presupuestos mensuales */}
        <div style={{ padding: 12, border: "1px solid #ddd", borderRadius: 8, minWidth: 380 }}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>Presupuesto mensual (editable)</div>

          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={{ textAlign: "left", borderBottom: "1px solid #ddd", padding: 8 }}>Categoría</th>
                <th style={{ textAlign: "right", borderBottom: "1px solid #ddd", padding: 8 }}>Mensual</th>
              </tr>
            </thead>
            <tbody>
              {CATEGORIES.map((c) => (
                <tr key={c.value}>
                  <td style={{ padding: 8 }}>{c.label}</td>
                  <td style={{ padding: 8, textAlign: "right" }}>
                    <input
                      type="number"
                      value={monthlyBudget[c.value] ?? 0}
                      onChange={(e) => onBudgetChange(c.value, Number(e.target.value))}
                      onBlur={() => onBudgetBlur(c.value)}
                      style={{ width: 160, textAlign: "right" }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div style={{ fontSize: 12, opacity: 0.75, marginTop: 8 }}>
            * Se guarda automáticamente al salir del campo (click fuera / tab).
          </div>
        </div>
      </div>

      <hr style={{ margin: "16px 0" }} />

      {/* Formulario */}
      <div style={{ padding: 12, border: "1px solid #ddd", borderRadius: 8 }}>
        <h3>Registrar gasto (hoy: {todayISO()})</h3>

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <label>
            Categoría:
            <select value={category} onChange={(e) => setCategory(e.target.value as Category)} style={{ marginLeft: 8 }}>
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>

          <label>
            Monto:
            <input
              type="number"
              value={amount || ""}
              onChange={(e) => setAmount(Number(e.target.value))}
              placeholder="Ej: 15000"
              style={{ marginLeft: 8, width: 160 }}
            />
          </label>

          <label style={{ flex: "1 1 240px" }}>
            Nota (opcional):
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ej: almuerzo, bus, etc."
              style={{ marginLeft: 8, width: "100%" }}
            />
          </label>

          <button onClick={addExpense}>Guardar</button>
        </div>

        <p style={{ fontSize: 12, opacity: 0.75, marginTop: 10 }}>
          * La fecha se toma automáticamente del día de hoy. Luego haremos opción para editarla.
        </p>

        <hr style={{ margin: "16px 0" }} />

        {/* Panel presupuestos */}
        <div style={{ padding: 12, border: "1px solid #ddd", borderRadius: 8 }}>
          <h3>Presupuesto por categoría</h3>
          <p style={{ fontSize: 12, opacity: 0.75 }}>
            Semana: {weekStart.toISOString().slice(0, 10)} → {weekEnd.toISOString().slice(0, 10)} | Mes:{" "}
            {monthStart.toISOString().slice(0, 10)}
          </p>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 12 }}>
            {statsByCategory.map((s) => (
              <div key={s.category} style={{ padding: 12, border: "1px solid #ddd", borderRadius: 8 }}>
                <div style={{ fontWeight: 700 }}>{s.label}</div>

                {/* Solo mostrar SEMANA si aplica */}
                {s.hasWeekly && s.weeklyLimit !== null && s.spentWeek !== null && s.remainingWeek !== null && (
                  <div style={{ marginTop: 10 }}>
                    <div>
                      <strong>Semana:</strong> ${Math.round(s.remainingWeek).toLocaleString("es-CO")}
                    </div>
                    <div style={{ fontSize: 12, opacity: 0.75 }}>
                      Límite: ${Math.round(s.weeklyLimit).toLocaleString("es-CO")} · Gastado: $
                      {Math.round(s.spentWeek).toLocaleString("es-CO")}
                    </div>
                  </div>
                )}

                {/* MES siempre */}
                <div style={{ marginTop: 10 }}>
                  <div>
                    <strong>Mes:</strong> ${Math.round(s.remainingMonth).toLocaleString("es-CO")}
                  </div>
                  <div style={{ fontSize: 12, opacity: 0.75 }}>
                    Límite: ${Math.round(s.monthlyLimit).toLocaleString("es-CO")} · Gastado: $
                    {Math.round(s.spentMonth).toLocaleString("es-CO")}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <hr style={{ margin: "16px 0" }} />

      {/* Historial */}
      <div style={{ padding: 12, border: "1px solid #ddd", borderRadius: 8 }}>
        <h3>Historial</h3>

        {expenses.length === 0 ? (
          <p style={{ opacity: 0.8 }}>Aún no has registrado gastos.</p>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={{ textAlign: "left", borderBottom: "1px solid #ddd", padding: 8 }}>Fecha</th>
                <th style={{ textAlign: "left", borderBottom: "1px solid #ddd", padding: 8 }}>Categoría</th>
                <th style={{ textAlign: "right", borderBottom: "1px solid #ddd", padding: 8 }}>Monto</th>
                <th style={{ textAlign: "left", borderBottom: "1px solid #ddd", padding: 8 }}>Nota</th>
                <th style={{ borderBottom: "1px solid #ddd", padding: 8 }}></th>
              </tr>
            </thead>
            <tbody>
              {expenses.map((e) => (
                <tr key={e.id}>
                  <td style={{ padding: 8 }}>{e.dateISO}</td>
                  <td style={{ padding: 8 }}>
                    {CATEGORIES.find((c) => c.value === e.category)?.label ?? e.category}
                  </td>
                  <td style={{ padding: 8, textAlign: "right" }}>
                    ${Math.round(e.amount).toLocaleString("es-CO")}
                  </td>
                  <td style={{ padding: 8 }}>{e.note ?? ""}</td>
                  <td style={{ padding: 8, textAlign: "right" }}>
                    <button onClick={() => deleteExpense(e.id!)}>Eliminar</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}