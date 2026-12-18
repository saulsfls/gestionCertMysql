// archivo: BDGestionMysql/controllers/cal-inc-presupuesto.js

const mariadb = require('mariadb');
require('dotenv').config();

const pool = mariadb.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  port: parseInt(process.env.DB_PORT, 10) || 3306,
  connectionLimit: 5,
  decimalAsNumber: false,
  bigIntAsNumber: false,
});

const NOW_MEXICO = "CONVERT_TZ(NOW(), 'UTC', 'America/Mexico_City')";

BigInt.prototype.toJSON = function () {
  return Number(this);
};

function getActor(body) {
  if (!body) return 'system';
  return (
    body.calculated_by ||
    body.actor_id ||
    body.updated_by ||
    body.created_by ||
    body.username ||
    body.user ||
    'system'
  );
}

function wrapDbError(err, contexto) {
  console.error(`Error en ${contexto}:`, err);
  const wrapped = new Error(err.message);
  wrapped.code = err.code;
  wrapped.errno = err.errno;
  wrapped.sqlState = err.sqlState;
  wrapped.sqlMessage = err.sqlMessage ?? err.message;
  wrapped.column =
    err.sqlMessage?.match(/for key '([^']+)'/)?.[1] ??
    err.message?.match(/for key '([^']+)'/)?.[1] ??
    null;
  return wrapped;
}

function decimalToNumber(v) {
  if (v === null || v === undefined) return null;
  return typeof v === 'string' ? Number(v) : v;
}

function normalizarConjuntoIds(ids = []) {
  return Array.from(
    new Set(
      (Array.isArray(ids) ? ids : [])
        .map((id) => Number(id))
        .filter((id) => Number.isFinite(id) && id > 0)
    )
  ).sort((a, b) => a - b);
}

function conjuntosIguales(a = [], b = []) {
  return a.length === b.length && a.every((val, idx) => val === b[idx]);
}

function normalizarFila(row) {
  if (!row) return null;
  return {
    ...row,
    budget_id: Number(row.budget_id),
    calc_id: Number(row.calc_id),
    u_id: row.u_id != null ? Number(row.u_id) : null,
    uncertainty: decimalToNumber(row.uncertainty),
    dof: decimalToNumber(row.dof),
    dof_inf: row.dof_inf !== undefined ? Boolean(row.dof_inf) : undefined,
    calc_obsolete: row.calc_obsolete !== undefined ? Boolean(row.calc_obsolete) : undefined,
    budget_obsolete: row.budget_obsolete !== undefined ? Boolean(row.budget_obsolete) : undefined,
    u_comb: decimalToNumber(row.u_comb),
    u_exp: decimalToNumber(row.u_exp),
    budget_dof: decimalToNumber(row.budget_dof),
    cof_exp: decimalToNumber(row.cof_exp),
  };
}

function validarVinculo({ budget_id, calc_id }) {
  const errores = [];

  if (budget_id === undefined || budget_id === null || isNaN(Number(budget_id)) || Number(budget_id) <= 0) {
    errores.push('budget_id es obligatorio y numérico positivo.');
  }
  if (calc_id === undefined || calc_id === null || isNaN(Number(calc_id)) || Number(calc_id) <= 0) {
    errores.push('calc_id es obligatorio y numérico positivo.');
  }

  return errores;
}

async function budgetExiste(budget_id, conn = pool) {
  const rows = await conn.query(
    'SELECT id, equipment_id, pt, obsolete FROM budget WHERE id = ? LIMIT 1;',
    [Number(budget_id)]
  );
  return rows[0] ?? null;
}

async function calculoExiste(calc_id, conn = pool) {
  const rows = await conn.query(
    `SELECT id, u_id, equipment_id, pt, uncertainty, dof, dof_inf, unit, obsolete
     FROM cal_uncertainty
     WHERE id = ?
     LIMIT 1;`,
    [Number(calc_id)]
  );
  return rows[0] ?? null;
}

async function vinculoExactoExiste(budget_id, calc_id, conn = pool) {
  const rows = await conn.query(
    `SELECT budget_id, calc_id
     FROM cal_budget
     WHERE budget_id = ? AND calc_id = ?
     LIMIT 1;`,
    [Number(budget_id), Number(calc_id)]
  );
  return rows.length > 0;
}

/**
 * Busca si ya existe otro budget_id (distinto al actual) con exactamente
 * el mismo conjunto ordenado de calc_id en cal_budget.
 */
async function buscarPresupuestoDuplicadoPorConjunto(
  calcObjetivoIds,
  excluirBudgetId = null,
  conn = pool
) {
  const objetivo = normalizarConjuntoIds(calcObjetivoIds);
  if (objetivo.length === 0) return null;

  const params = [];
  let sql = `
    SELECT cb.budget_id, cb.calc_id
    FROM cal_budget cb
    INNER JOIN budget b ON b.id = cb.budget_id
  `;

  if (excluirBudgetId != null && !isNaN(Number(excluirBudgetId))) {
    sql += ' WHERE cb.budget_id <> ?';
    params.push(Number(excluirBudgetId));
  }

  sql += ' ORDER BY cb.budget_id ASC, cb.calc_id ASC;';

  const rows = await conn.query(sql, params);
  const mapaConjuntos = new Map();

  for (const r of rows) {
    const bId = Number(r.budget_id);
    const cId = Number(r.calc_id);
    if (!Number.isFinite(bId) || !Number.isFinite(cId)) continue;
    const set = mapaConjuntos.get(bId) ?? new Set();
    set.add(cId);
    mapaConjuntos.set(bId, set);
  }

  for (const [bId, setCalcs] of mapaConjuntos.entries()) {
    const existente = Array.from(setCalcs).sort((a, b) => a - b);
    if (conjuntosIguales(existente, objetivo)) {
      return bId;
    }
  }

  return null;
}

async function crearCalBudget(body = {}) {
  const { budget_id, calc_id } = body;

  const errores = validarVinculo({ budget_id, calc_id });
  if (errores.length > 0) {
    const err = new Error('Datos inválidos: ' + errores.join(' | '));
    err.code = 'INVALID_CAL_BUDGET';
    err.detalles = errores;
    throw err;
  }

  const presupuesto = await budgetExiste(budget_id);
  if (!presupuesto) {
    const err = new Error(`budget_id ${budget_id} no existe en budget.`);
    err.code = 'FK_NOT_FOUND';
    throw err;
  }
  if (presupuesto.obsolete) {
    const err = new Error(`El presupuesto ${budget_id} está marcado como obsoleto.`);
    err.code = 'OBSOLETE_BUDGET';
    throw err;
  }

  const calculo = await calculoExiste(calc_id);
  if (!calculo) {
    const err = new Error(`calc_id ${calc_id} no existe en cal_uncertainty.`);
    err.code = 'FK_NOT_FOUND';
    throw err;
  }
  if (calculo.obsolete) {
    const err = new Error(`El cálculo ${calc_id} está marcado como obsoleto.`);
    err.code = 'OBSOLETE_UNCERTAINTY';
    throw err;
  }

  try {
    const yaExiste = await vinculoExactoExiste(budget_id, calc_id);
    if (yaExiste) {
      return {
        ok: true,
        status: 'correcto',
        budget_id: Number(budget_id),
        calc_id: Number(calc_id),
        yaExistia: true,
      };
    }

    await pool.query(
      'INSERT INTO cal_budget (budget_id, calc_id) VALUES (?, ?);',
      [Number(budget_id), Number(calc_id)]
    );

    return {
      ok: true,
      status: 'correcto',
      budget_id: Number(budget_id),
      calc_id: Number(calc_id),
      yaExistia: false,
    };
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return {
        ok: true,
        status: 'correcto',
        budget_id: Number(budget_id),
        calc_id: Number(calc_id),
        yaExistia: true,
      };
    }
    throw wrapDbError(err, 'crearCalBudget');
  }
}

async function obtenerCalBudgets() {
  const query = `
    SELECT
      cb.budget_id,
      cb.calc_id,
      b.equipment_id,
      b.pt,
      b.u_comb,
      b.u_exp,
      b.dof AS budget_dof,
      b.cof_exp,
      b.obsolete AS budget_obsolete,
      cu.u_id,
      u.clave AS u_clave,
      u.name AS u_name,
      u.type AS u_type,
      cu.uncertainty,
      cu.dof,
      cu.dof_inf,
      cu.unit,
      cu.obsolete AS calc_obsolete
    FROM cal_budget cb
    INNER JOIN budget b ON b.id = cb.budget_id
    INNER JOIN cal_uncertainty cu ON cu.id = cb.calc_id
    LEFT JOIN uncertainties u ON u.id = cu.u_id
    ORDER BY cb.budget_id DESC, cb.calc_id ASC;
  `;
  try {
    const rows = await pool.query(query);
    return rows.map(normalizarFila);
  } catch (err) {
    throw wrapDbError(err, 'obtenerCalBudgets');
  }
}

async function obtenerCalBudget(budget_id, calc_id) {
  const query = `
    SELECT
      cb.budget_id,
      cb.calc_id,
      b.equipment_id,
      b.pt,
      b.u_comb,
      b.u_exp,
      b.dof AS budget_dof,
      b.cof_exp,
      b.obsolete AS budget_obsolete,
      cu.u_id,
      u.clave AS u_clave,
      u.name AS u_name,
      u.type AS u_type,
      cu.uncertainty,
      cu.dof,
      cu.dof_inf,
      cu.unit,
      cu.obsolete AS calc_obsolete
    FROM cal_budget cb
    INNER JOIN budget b ON b.id = cb.budget_id
    INNER JOIN cal_uncertainty cu ON cu.id = cb.calc_id
    LEFT JOIN uncertainties u ON u.id = cu.u_id
    WHERE cb.budget_id = ? AND cb.calc_id = ?
    LIMIT 1;
  `;
  try {
    const rows = await pool.query(query, [Number(budget_id), Number(calc_id)]);
    return normalizarFila(rows[0] ?? null);
  } catch (err) {
    throw wrapDbError(err, 'obtenerCalBudget');
  }
}

async function obtenerCalBudgetsPorPresupuesto(budget_id) {
  const query = `
    SELECT
      cb.budget_id,
      cb.calc_id,
      cu.u_id,
      u.clave AS u_clave,
      u.name AS u_name,
      u.type AS u_type,
      cu.equipment_id,
      cu.pt,
      cu.uncertainty,
      cu.dof,
      cu.dof_inf,
      cu.unit,
      cu.obsolete AS calc_obsolete,
      cu.created_at
    FROM cal_budget cb
    INNER JOIN cal_uncertainty cu ON cu.id = cb.calc_id
    LEFT JOIN uncertainties u ON u.id = cu.u_id
    WHERE cb.budget_id = ?
    ORDER BY cb.calc_id ASC;
  `;
  try {
    const rows = await pool.query(query, [Number(budget_id)]);
    return rows.map(normalizarFila);
  } catch (err) {
    throw wrapDbError(err, 'obtenerCalBudgetsPorPresupuesto');
  }
}

async function obtenerCalBudgetsPorCalculo(calc_id) {
  const query = `
    SELECT
      cb.budget_id,
      cb.calc_id,
      b.equipment_id,
      b.pt,
      b.u_comb,
      b.u_exp,
      b.dof AS budget_dof,
      b.cof_exp,
      b.calculated_by,
      b.created_at,
      b.obsolete AS budget_obsolete
    FROM cal_budget cb
    INNER JOIN budget b ON b.id = cb.budget_id
    WHERE cb.calc_id = ?
    ORDER BY cb.budget_id DESC;
  `;
  try {
    const rows = await pool.query(query, [Number(calc_id)]);
    return rows.map(normalizarFila);
  } catch (err) {
    throw wrapDbError(err, 'obtenerCalBudgetsPorCalculo');
  }
}

/**
 * Guarda uno o varios vínculos entre un `budget_id` y uno o varios `calc_id`
 * (`body.calc_ids` o `body.calc_id`), validando existencia y evitando duplicados.
 */
async function guardarResultadoPresupuesto(body = {}) {
  const { budget_id } = body;
  const rawCalcIds = Array.isArray(body.calc_ids)
    ? body.calc_ids
    : body.calc_id != null
      ? [body.calc_id]
      : [];
  const calcIds = normalizarConjuntoIds(rawCalcIds);

  if (budget_id === undefined || budget_id === null || isNaN(Number(budget_id)) || Number(budget_id) <= 0) {
    const err = new Error('budget_id es obligatorio y numérico positivo.');
    err.code = 'INVALID_CAL_BUDGET';
    throw err;
  }
  if (calcIds.length === 0) {
    const err = new Error('Debes enviar al menos un calc_id válido.');
    err.code = 'INVALID_CAL_BUDGET';
    throw err;
  }

  const presupuesto = await budgetExiste(budget_id);
  if (!presupuesto) {
    const err = new Error(`budget_id ${budget_id} no existe en budget.`);
    err.code = 'FK_NOT_FOUND';
    throw err;
  }
  if (presupuesto.obsolete) {
    const err = new Error(`El presupuesto ${budget_id} está marcado como obsoleto.`);
    err.code = 'OBSOLETE_BUDGET';
    throw err;
  }

  if (Array.isArray(body.calc_ids) && calcIds.length > 1) {
    const duplicadoId = await buscarPresupuestoDuplicadoPorConjunto(
      calcIds,
      budget_id
    );
    if (duplicadoId != null) {
      const err = new Error(
        `Ya existe un presupuesto (budget_id=${duplicadoId}) con el mismo conjunto de cálculos [${calcIds.join(', ')}].`
      );
      err.code = 'DUPLICATE_BUDGET_SET';
      throw err;
    }
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    let insertados = 0;

    for (const calcId of calcIds) {
      const calculo = await calculoExiste(calcId, conn);
      if (!calculo) {
        const err = new Error(`calc_id ${calcId} no existe en cal_uncertainty.`);
        err.code = 'FK_NOT_FOUND';
        throw err;
      }
      if (calculo.obsolete) {
        const err = new Error(`El cálculo ${calcId} está marcado como obsoleto.`);
        err.code = 'OBSOLETE_UNCERTAINTY';
        throw err;
      }

      const yaExiste = await vinculoExactoExiste(budget_id, calcId, conn);
      if (yaExiste) continue;

      await conn.query(
        'INSERT INTO cal_budget (budget_id, calc_id) VALUES (?, ?);',
        [Number(budget_id), Number(calcId)]
      );
      insertados++;
    }

    await conn.commit();
    return {
      ok: true,
      status: 'correcto',
      budget_id: Number(budget_id),
      calc_ids: calcIds,
      insertados,
      yaExistia: insertados === 0,
    };
  } catch (err) {
    await conn.rollback().catch(() => null);
    if (
      err.code === 'FK_NOT_FOUND' ||
      err.code === 'OBSOLETE_UNCERTAINTY' ||
      err.code === 'DUPLICATE_BUDGET_SET'
    ) {
      throw err;
    }
    throw wrapDbError(err, 'guardarResultadoPresupuesto');
  } finally {
    conn.release();
  }
}

/**
 * Reemplaza todos los cálculos asociados a un `budget_id` dentro de una transacción.
 */
async function reemplazarCalculosPresupuesto(budget_id, calc_ids, body = {}) {
  if (budget_id === undefined || budget_id === null || isNaN(Number(budget_id)) || Number(budget_id) <= 0) {
    const err = new Error('budget_id es obligatorio y numérico positivo.');
    err.code = 'INVALID_CAL_BUDGET';
    throw err;
  }

  const calcIds = normalizarConjuntoIds(calc_ids);
  if (calcIds.length === 0) {
    const err = new Error('calc_ids es obligatorio y debe contener al menos un calc_id válido.');
    err.code = 'INVALID_CAL_BUDGET';
    throw err;
  }

  const presupuesto = await budgetExiste(budget_id);
  if (!presupuesto) {
    const err = new Error(`budget_id ${budget_id} no existe en budget.`);
    err.code = 'FK_NOT_FOUND';
    throw err;
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    for (const calcId of calcIds) {
      const calculo = await calculoExiste(calcId, conn);
      if (!calculo) {
        const err = new Error(`calc_id ${calcId} no existe en cal_uncertainty.`);
        err.code = 'FK_NOT_FOUND';
        throw err;
      }
      if (calculo.obsolete) {
        const err = new Error(`El cálculo ${calcId} está marcado como obsoleto.`);
        err.code = 'OBSOLETE_UNCERTAINTY';
        throw err;
      }
    }

    await conn.query('DELETE FROM cal_budget WHERE budget_id = ?;', [Number(budget_id)]);

    for (const calcId of calcIds) {
      await conn.query(
        'INSERT INTO cal_budget (budget_id, calc_id) VALUES (?, ?);',
        [Number(budget_id), Number(calcId)]
      );
    }

    if (body?.actualizar_actor) {
      const actor = getActor(body);
      await conn.query(
        `UPDATE budget SET calculated_by = ?, created_at = created_at WHERE id = ?;`,
        [actor, Number(budget_id)]
      );
    }

    await conn.commit();
    return await obtenerCalBudgetsPorPresupuesto(budget_id);
  } catch (err) {
    await conn.rollback().catch(() => null);
    if (
      err.code === 'INVALID_CAL_BUDGET' ||
      err.code === 'FK_NOT_FOUND' ||
      err.code === 'OBSOLETE_UNCERTAINTY'
    ) {
      throw err;
    }
    throw wrapDbError(err, 'reemplazarCalculosPresupuesto');
  } finally {
    conn.release();
  }
}

async function eliminarCalBudget(budget_id, calc_id) {
  try {
    const existe = await obtenerCalBudget(budget_id, calc_id);
    if (!existe) return null;

    await pool.query(
      'DELETE FROM cal_budget WHERE budget_id = ? AND calc_id = ?;',
      [Number(budget_id), Number(calc_id)]
    );
    return existe;
  } catch (err) {
    throw wrapDbError(err, 'eliminarCalBudget');
  }
}

module.exports = {
  crearCalBudget,
  obtenerCalBudgets,
  obtenerCalBudget,
  obtenerCalBudgetsPorPresupuesto,
  obtenerCalBudgetsPorCalculo,
  guardarResultadoPresupuesto,
  reemplazarCalculosPresupuesto,
  eliminarCalBudget,
  validarVinculo,
  decimalToNumber,
  buscarPresupuestoDuplicadoPorConjunto,
  NOW_MEXICO,
};