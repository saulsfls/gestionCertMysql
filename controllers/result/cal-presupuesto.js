// archivo: BDGestionMysql/controllers/budgetController.js

const mariadb = require('mariadb');
require('dotenv').config();

const {
  validarConjuntoParaPresupuesto,
  obtenerCalculosPorIds,
  normalizarConjuntoIds,
  buscarPresupuestoDuplicadoPorConjunto,
} = require('./cal-inc-presupuesto');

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

// Helpers

function getActor(body) {
  if (!body) return 'system';
  return (
    body.calculated_by ||
    body.created_by ||
    body.actor_id ||
    body.updated_by ||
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
  return wrapped;
}

function decimalToNumber(v) {
  if (v === null || v === undefined) return null;
  return typeof v === 'string' ? Number(v) : v;
}

function normalizarBudget(row, calculos = []) {
  if (!row) return null;
  return {
    ...row,
    u_comb: decimalToNumber(row.u_comb),
    u_exp: decimalToNumber(row.u_exp),
    dof_inf: Boolean(row.dof_inf),
    dof: decimalToNumber(row.dof),
    unit: row.unit,
    cof_exp: decimalToNumber(row.cof_exp),
    obsolete: Boolean(row.obsolete),
    calculos: calculos.map((c) => ({
      ...c,
      u_id: Number(c.u_id),
      uncertainty: decimalToNumber(c.uncertainty),
      dof: decimalToNumber(c.dof),
      dof_inf: Boolean(c.dof_inf),
      obsolete: Boolean(c.obsolete),
    })),
  };
}

// Validaciones

function esNumeroValido(v) {
  return v !== undefined && v !== null && v !== '' && !Number.isNaN(Number(v)) && Number.isFinite(Number(v));
}

function validarBudget(body) {
  const errores = [];

  if (!body || typeof body !== 'object') {
    return ['El cuerpo de la petición es inválido.'];
  }
  if (!body.equipment_id || String(body.equipment_id).trim() === '') {
    errores.push('equipment_id es obligatorio.');
  }
  if (!body.pt || String(body.pt).trim() === '') {
    errores.push('pt es obligatorio.');
  }
  if (!esNumeroValido(body.u_comb) || Number(body.u_comb) < 0) {
    errores.push('u_comb es obligatorio, numérico y no negativo.');
  }
  if (!esNumeroValido(body.u_exp) || Number(body.u_exp) < 0) {
    errores.push('u_exp es obligatorio, numérico y no negativo.');
  }
  if (body.dof_inf !== undefined && typeof body.dof_inf !== 'boolean' && body.dof_inf !== 0 && body.dof_inf !== 1) {
    errores.push('dof_inf debe ser booleano o 0/1.');
  }
  if (!esNumeroValido(body.dof) || Number(body.dof) < 0) {
    errores.push('dof es obligatorio, numérico y no negativo.');
  }
  if (!body.unit || String(body.unit).trim() === '') {
    errores.push('unit es obligatorio.');
  } else if (String(body.unit).trim().length > 10) {
    errores.push('unit no puede exceder 10 caracteres.');
  }
  if (!esNumeroValido(body.cof_exp) || Number(body.cof_exp) <= 0) {
    errores.push('cof_exp es obligatorio, numérico y mayor que 0.');
  }

  return errores;
}

// CRUD

async function crearBudgetConCalculos(body = {}) {
  const errores = validarBudget(body);
  const rawCalcIds = Array.isArray(body.calc_ids)
    ? body.calc_ids
    : body.calc_id != null
      ? [body.calc_id]
      : [];
  const calcIds = normalizarConjuntoIds(rawCalcIds);

  if (calcIds.length === 0) {
    errores.push('calc_ids es obligatorio y debe contener al menos un calc_id válido.');
  }

  if (errores.length > 0) {
    const err = new Error('Datos inválidos: ' + errores.join(' | '));
    err.code = 'INVALID_BUDGET';
    err.detalles = errores;
    throw err;
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const esObsoleto = Boolean(body.obsolete);

    await validarConjuntoParaPresupuesto(calcIds, {
      budget_id: null,
      excluirBudgetId: null,
      conn,
      soloVigentes: !esObsoleto,
      buscarDuplicado: !esObsoleto,
    });

    const actor = getActor(body);

    const insertBudgetSql = `
      INSERT INTO budget (
        equipment_id, pt, u_comb, u_exp, dof_inf, dof, unit, cof_exp,
        calculated_by, created_at, obsolete
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ${NOW_MEXICO}, ?);
    `;

    const result = await conn.query(insertBudgetSql, [
      String(body.equipment_id).trim(),
      String(body.pt).trim(),
      body.u_comb,
      body.u_exp,
      body.dof_inf ? 1 : 0,
      body.dof,
      String(body.unit).trim(),
      body.cof_exp,
      actor,
      esObsoleto ? 1 : 0,
    ]);

    const budgetId = Number(result.insertId);

    const insertBridgeSql = `
      INSERT INTO cal_budget (budget_id, calc_id)
      VALUES (?, ?);
    `;

    for (const calcId of calcIds) {
      await conn.query(insertBridgeSql, [budgetId, calcId]);
    }

    await conn.commit();
    return await obtenerBudget(budgetId);
  } catch (err) {
    await conn.rollback().catch(() => null);

    if (
      err.code === 'INVALID_BUDGET' ||
      err.code === 'INVALID_CAL_BUDGET' ||
      err.code === 'FK_NOT_FOUND' ||
      err.code === 'OBSOLETE_UNCERTAINTY' ||
      err.code === 'DUPLICATE_BUDGET' ||
      err.code === 'DUPLICATE_BUDGET_SET' ||
      err.code === 'DUPLICATE_UNCERTAINTY_SOURCE'
    ) {
      throw err;
    }
    throw wrapDbError(err, 'crearBudgetConCalculos');
  } finally {
    conn.release();
  }
}

async function obtenerBudgets(filtros = {}) {
  const where = [];
  const values = [];

  if (filtros.equipment_id) {
    where.push('b.equipment_id = ?');
    values.push(String(filtros.equipment_id).trim());
  }
  if (filtros.pt) {
    where.push('b.pt = ?');
    values.push(String(filtros.pt).trim());
  }
  if (filtros.dof_inf != null) {
    where.push('b.dof_inf = ?');
    values.push(filtros.dof_inf ? 1 : 0);
  }
  if (filtros.obsolete != null) {
    where.push('b.obsolete = ?');
    values.push(filtros.obsolete ? 1 : 0);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const query = `
    SELECT
      b.id, b.equipment_id, b.pt,
      b.u_comb, b.u_exp, b.dof_inf, b.dof, b.unit, b.cof_exp,
      b.calculated_by, b.created_at, b.obsolete
    FROM budget b
    ${whereSql}
    ORDER BY b.id DESC;
  `;

  try {
    const rows = await pool.query(query, values);
    if (rows.length === 0) return [];

    const incluirCalculos = filtros.incluirCalculos !== false;
    if (!incluirCalculos) {
      return rows.map((r) => normalizarBudget(r, []));
    }

    const budgetIds = rows.map((r) => Number(r.id));
    const placeholders = budgetIds.map(() => '?').join(', ');

    const bridgeRows = await pool.query(
      `
      SELECT
        cb.budget_id,
        cu.id, cu.u_id,
        u.clave AS u_clave, u.name AS u_name, u.type AS u_type,
        cu.equipment_id, cu.pt,
        cu.dof_inf, cu.dof, cu.uncertainty, cu.unit, cu.obsolete,
        cu.created_at, cu.updated_at
      FROM cal_budget cb
      INNER JOIN cal_uncertainty cu ON cu.id = cb.calc_id
      LEFT JOIN uncertainties u ON u.id = cu.u_id
      WHERE cb.budget_id IN (${placeholders})
      ORDER BY cb.budget_id DESC, cu.id ASC;
      `,
      budgetIds
    );

    const mapaCalculos = new Map();
    for (const br of bridgeRows) {
      const bId = Number(br.budget_id);
      if (!mapaCalculos.has(bId)) mapaCalculos.set(bId, []);
      const { budget_id, ...calcData } = br;
      mapaCalculos.get(bId).push(calcData);
    }

    return rows.map((r) => normalizarBudget(r, mapaCalculos.get(Number(r.id)) || []));
  } catch (err) {
    throw wrapDbError(err, 'obtenerBudgets');
  }
}

async function obtenerBudget(id) {
  const query = `
    SELECT
      b.id, b.equipment_id, b.pt,
      b.u_comb, b.u_exp, b.dof_inf, b.dof, b.unit, b.cof_exp,
      b.calculated_by, b.created_at, b.obsolete
    FROM budget b
    WHERE b.id = ?
    LIMIT 1;
  `;

  try {
    const rows = await pool.query(query, [id]);
    if (!rows.length) return null;

    const calculos = await pool.query(
      `
      SELECT
        cu.id, cu.u_id,
        u.clave AS u_clave, u.name AS u_name, u.type AS u_type,
        cu.equipment_id, cu.pt,
        cu.dof_inf, cu.dof, cu.uncertainty, cu.unit, cu.obsolete,
        cu.created_at, cu.updated_at
      FROM cal_budget cb
      INNER JOIN cal_uncertainty cu ON cu.id = cb.calc_id
      LEFT JOIN uncertainties u ON u.id = cu.u_id
      WHERE cb.budget_id = ?
      ORDER BY cu.id ASC;
      `,
      [id]
    );

    return normalizarBudget(rows[0], calculos);
  } catch (err) {
    throw wrapDbError(err, 'obtenerBudget');
  }
}

async function actualizarBudget(id, body = {}) {
  const existente = await obtenerBudget(id);
  if (!existente) {
    const err = new Error(`No existe budget con id=${id}.`);
    err.code = 'NOT_FOUND';
    throw err;
  }

  const sets = [];
  const values = [];

  if (body.u_comb !== undefined) {
    if (!esNumeroValido(body.u_comb) || Number(body.u_comb) < 0) {
      const err = new Error('u_comb debe ser numérico y no negativo.');
      err.code = 'INVALID_BUDGET';
      err.detalles = ['u_comb debe ser numérico y no negativo.'];
      throw err;
    }
    sets.push('u_comb = ?');
    values.push(body.u_comb);
  }
  if (body.u_exp !== undefined) {
    if (!esNumeroValido(body.u_exp) || Number(body.u_exp) < 0) {
      const err = new Error('u_exp debe ser numérico y no negativo.');
      err.code = 'INVALID_BUDGET';
      err.detalles = ['u_exp debe ser numérico y no negativo.'];
      throw err;
    }
    sets.push('u_exp = ?');
    values.push(body.u_exp);
  }
  if (body.dof_inf !== undefined) {
    if (typeof body.dof_inf !== 'boolean' && body.dof_inf !== 0 && body.dof_inf !== 1) {
      const err = new Error('dof_inf debe ser booleano o 0/1.');
      err.code = 'INVALID_BUDGET';
      err.detalles = ['dof_inf debe ser booleano o 0/1.'];
      throw err;
    }
    sets.push('dof_inf = ?');
    values.push(body.dof_inf ? 1 : 0);
  }
  if (body.dof !== undefined) {
    if (!esNumeroValido(body.dof) || Number(body.dof) < 0) {
      const err = new Error('dof debe ser numérico y no negativo.');
      err.code = 'INVALID_BUDGET';
      err.detalles = ['dof debe ser numérico y no negativo.'];
      throw err;
    }
    sets.push('dof = ?');
    values.push(body.dof);
  }
  if (body.unit !== undefined) {
    const unitTrim = String(body.unit).trim();
    if (!unitTrim || unitTrim.length > 10) {
      const err = new Error('unit debe ser un texto no vacío de máximo 10 caracteres.');
      err.code = 'INVALID_BUDGET';
      err.detalles = ['unit inválido.'];
      throw err;
    }
    sets.push('unit = ?');
    values.push(unitTrim);
  }
  if (body.cof_exp !== undefined) {
    if (!esNumeroValido(body.cof_exp) || Number(body.cof_exp) <= 0) {
      const err = new Error('cof_exp debe ser numérico y mayor que 0.');
      err.code = 'INVALID_BUDGET';
      err.detalles = ['cof_exp debe ser numérico y mayor que 0.'];
      throw err;
    }
    sets.push('cof_exp = ?');
    values.push(body.cof_exp);
  }
  if (body.obsolete !== undefined) {
    sets.push('obsolete = ?');
    values.push(body.obsolete ? 1 : 0);
  }

  const actualizarCalculos = body.calc_ids !== undefined;
  let calcIds = normalizarConjuntoIds(existente.calculos.map((c) => c.id));
  if (actualizarCalculos) {
    calcIds = normalizarConjuntoIds(body.calc_ids);
    if (calcIds.length === 0) {
      const err = new Error('calc_ids debe contener al menos un calc_id válido.');
      err.code = 'INVALID_BUDGET';
      err.detalles = ['calc_ids vacío o inválido.'];
      throw err;
    }
  }

  if (sets.length === 0 && !actualizarCalculos) {
    const err = new Error(
      'Debes enviar al menos un campo actualizable: u_comb, u_exp, dof_inf, dof, unit, cof_exp, obsolete o calc_ids.'
    );
    err.code = 'INVALID_BUDGET';
    err.detalles = ['No hay campos para actualizar.'];
    throw err;
  }

  const siguienteObsoleto =
    body.obsolete !== undefined ? Boolean(body.obsolete) : existente.obsolete;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    if (!siguienteObsoleto) {
      await validarConjuntoParaPresupuesto(calcIds, {
        budget_id: null,
        excluirBudgetId: id,
        conn,
        soloVigentes: true,
        buscarDuplicado: true,
      });
    } else if (actualizarCalculos) {
      await validarConjuntoParaPresupuesto(calcIds, {
        budget_id: null,
        excluirBudgetId: null,
        conn,
        soloVigentes: false,
      });
    }

    if (actualizarCalculos) {
      await conn.query('DELETE FROM cal_budget WHERE budget_id = ?;', [id]);
      for (const calcId of calcIds) {
        await conn.query(
          'INSERT INTO cal_budget (budget_id, calc_id) VALUES (?, ?);',
          [id, calcId]
        );
      }
    }

    if (sets.length > 0) {
      const actor = getActor(body);
      sets.push('calculated_by = ?');
      values.push(actor);
      values.push(id);

      await conn.query(
        `UPDATE budget SET ${sets.join(', ')} WHERE id = ?;`,
        values
      );
    }

    await conn.commit();
    return await obtenerBudget(id);
  } catch (err) {
    await conn.rollback().catch(() => null);

    if (
      err.code === 'INVALID_BUDGET' ||
      err.code === 'INVALID_CAL_BUDGET' ||
      err.code === 'FK_NOT_FOUND' ||
      err.code === 'OBSOLETE_UNCERTAINTY' ||
      err.code === 'DUPLICATE_BUDGET' ||
      err.code === 'DUPLICATE_BUDGET_SET' ||
      err.code === 'DUPLICATE_UNCERTAINTY_SOURCE'
    ) {
      throw err;
    }
    throw wrapDbError(err, 'actualizarBudget');
  } finally {
    conn.release();
  }
}

async function obsoletarBudget(id, actor = 'system') {
  return actualizarBudget(id, { obsolete: true, calculated_by: actor });
}

async function eliminarBudget(id) {
  const existente = await obtenerBudget(id);
  if (!existente) return null;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('DELETE FROM cal_budget WHERE budget_id = ?;', [id]);
    await conn.query('DELETE FROM budget WHERE id = ?;', [id]);
    await conn.commit();
    return existente;
  } catch (err) {
    await conn.rollback().catch(() => null);
    throw wrapDbError(err, 'eliminarBudget');
  } finally {
    conn.release();
  }
}

module.exports = {
  crearBudgetConCalculos,
  obtenerBudgets,
  obtenerBudget,
  actualizarBudget,
  obsoletarBudget,
  eliminarBudget,
};