//archivo : BDGestionMysql/controllers/cal-incertidumbre.js
// controllers/cal-incertidumbre.js
//
// Controlador de la tabla cal_uncertainty.
// Representa las filas calculadas para cada incertidumbre (U1..U6).
// FK lógica: u_id → uncertainties.id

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


// Helpers


function getActor(body) {
  if (!body) return 'system';
  return (
    body.created_by ||
    body.calculated_by ||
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
  wrapped.code       = err.code;
  wrapped.errno      = err.errno;
  wrapped.sqlState   = err.sqlState;
  wrapped.sqlMessage = err.sqlMessage ?? err.message;
  return wrapped;
}

function decimalToNumber(v) {
  if (v === null || v === undefined) return null;
  return typeof v === 'string' ? Number(v) : v;
}

function normalizarUnit(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}

function normalizar(row) {
  if (!row) return null;
  return {
    ...row,
    dof:         decimalToNumber(row.dof),
    uncertainty: decimalToNumber(row.uncertainty),
    unit:        normalizarUnit(row.unit),
    dof_inf:     Boolean(row.dof_inf),
    obsolete:    Boolean(row.obsolete),
  };
}


// Validaciones


function validarCalUncertainty(body) {
  const errores = [];

  if (body.u_id === undefined || body.u_id === null || isNaN(Number(body.u_id))) {
    errores.push('u_id es obligatorio y numérico.');
  }
  if (!body.equipment_id || String(body.equipment_id).trim() === '') {
    errores.push('equipment_id es obligatorio.');
  }
  if (!body.pt || String(body.pt).trim() === '') {
    errores.push('pt es obligatorio.');
  }
  if (body.uncertainty === undefined || body.uncertainty === null || isNaN(Number(body.uncertainty))) {
    errores.push('uncertainty es obligatorio y numérico.');
  } else if (Number(body.uncertainty) < 0) {
    errores.push('uncertainty no puede ser negativo.');
  }
  if (body.dof !== undefined && body.dof !== null && isNaN(Number(body.dof))) {
    errores.push('dof debe ser numérico.');
  }
  if (body.dof !== undefined && body.dof !== null && Number(body.dof) < 0) {
    errores.push('dof no puede ser negativo.');
  }
  // Validación de unit (opcional, máx. 10 caracteres)
  if (body.unit !== undefined && body.unit !== null && String(body.unit).trim() !== '') {
    if (String(body.unit).trim().length > 10) {
      errores.push('unit no puede exceder 10 caracteres.');
    }
  }

  return errores;
}


// Verificaciones


async function uncertaintyExiste(u_id) {
  const rows = await pool.query(
    'SELECT id FROM uncertainties WHERE id = ? LIMIT 1;',
    [u_id]
  );
  return rows.length > 0;
}


// CRUD


/**
 * Crear una fila en cal_uncertainty
 * body: { u_id, equipment_id, pt, uncertainty, dof, unit?, dof_inf?, obsolete?, created_by? }
 */
async function crearCalUncertainty(body) {
  const errores = validarCalUncertainty(body);
  if (errores.length > 0) {
    const err = new Error('Datos inválidos: ' + errores.join(' | '));
    err.code = 'INVALID_CAL_UNCERTAINTY';
    err.detalles = errores;
    throw err;
  }

  const uOk = await uncertaintyExiste(body.u_id);
  if (!uOk) {
    const err = new Error(`u_id ${body.u_id} no existe en el catálogo 'uncertainties'.`);
    err.code = 'FK_NOT_FOUND';
    throw err;
  }

  const actor = getActor(body);

  const query = `
    INSERT INTO cal_uncertainty (
      u_id, created_by, equipment_id, pt,
      dof_inf, dof, uncertainty, unit, obsolete,
      created_at, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ${NOW_MEXICO}, ${NOW_MEXICO});
  `;

  const values = [
    Number(body.u_id),
    actor,
    String(body.equipment_id).trim(),
    String(body.pt).trim(),
    body.dof_inf ? 1 : 0,
    body.dof ?? 0,
    body.uncertainty,
    normalizarUnit(body.unit),
    body.obsolete ? 1 : 0,
  ];

  try {
    const result = await pool.query(query, values);
    const id = Number(result.insertId);
    return await obtenerCalUncertainty(id);
  } catch (err) {
    throw wrapDbError(err, 'crearCalUncertainty');
  }
}

/**
 * Listar con filtros opcionales:
 *   equipment_id, pt, u_id, obsolete
 */
async function obtenerCalUncertainties(filtros = {}) {
  const where = [];
  const values = [];

  if (filtros.equipment_id) {
    where.push('equipment_id = ?');
    values.push(filtros.equipment_id);
  }
  if (filtros.pt) {
    where.push('pt = ?');
    values.push(filtros.pt);
  }
  if (filtros.u_id != null) {
    where.push('u_id = ?');
    values.push(Number(filtros.u_id));
  }
  if (filtros.obsolete != null) {
    where.push('obsolete = ?');
    values.push(filtros.obsolete ? 1 : 0);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const query = `
    SELECT
      cu.id, cu.u_id,
      u.clave AS u_clave, u.name AS u_name, u.type AS u_type,
      cu.created_by, cu.updated_by,
      cu.equipment_id, cu.pt,
      cu.dof_inf, cu.dof, cu.uncertainty, cu.unit, cu.obsolete,
      cu.created_at, cu.updated_at
    FROM cal_uncertainty cu
    LEFT JOIN uncertainties u ON u.id = cu.u_id
    ${whereSql}
    ORDER BY cu.id DESC;
  `;

  try {
    const rows = await pool.query(query, values);
    return rows.map(normalizar);
  } catch (err) {
    throw wrapDbError(err, 'obtenerCalUncertainties');
  }
}

/**
 * Obtener por id.
 */
async function obtenerCalUncertainty(id) {
  const query = `
    SELECT
      cu.id, cu.u_id,
      u.clave AS u_clave, u.name AS u_name, u.type AS u_type,
      cu.created_by, cu.updated_by,
      cu.equipment_id, cu.pt,
      cu.dof_inf, cu.dof, cu.uncertainty, cu.unit, cu.obsolete,
      cu.created_at, cu.updated_at
    FROM cal_uncertainty cu
    LEFT JOIN uncertainties u ON u.id = cu.u_id
    WHERE cu.id = ?;
  `;

  try {
    const rows = await pool.query(query, [id]);
    return normalizar(rows[0]);
  } catch (err) {
    throw wrapDbError(err, 'obtenerCalUncertainty');
  }
}

/**
 * Actualizar campos mutables.
 * body: { uncertainty?, dof?, unit?, dof_inf?, obsolete?, updated_by? }
 */
async function actualizarCalUncertainty(id, body) {
  const existe = await obtenerCalUncertainty(id);
  if (!existe) {
    const err = new Error(`No existe cal_uncertainty con id=${id}.`);
    err.code = 'NOT_FOUND';
    throw err;
  }

  const sets = [];
  const values = [];

  if (body.uncertainty !== undefined) {
    if (isNaN(Number(body.uncertainty)) || Number(body.uncertainty) < 0) {
      const err = new Error('uncertainty debe ser numérico y no negativo.');
      err.code = 'INVALID_CAL_UNCERTAINTY';
      err.detalles = ['uncertainty debe ser numérico y no negativo.'];
      throw err;
    }
    sets.push('uncertainty = ?');
    values.push(body.uncertainty);
  }
  if (body.dof !== undefined) {
    if (isNaN(Number(body.dof)) || Number(body.dof) < 0) {
      const err = new Error('dof debe ser numérico y no negativo.');
      err.code = 'INVALID_CAL_UNCERTAINTY';
      err.detalles = ['dof debe ser numérico y no negativo.'];
      throw err;
    }
    sets.push('dof = ?');
    values.push(body.dof);
  }
  if (body.unit !== undefined) {
    if (body.unit !== null && String(body.unit).trim().length > 10) {
      const err = new Error('unit no puede exceder 10 caracteres.');
      err.code = 'INVALID_CAL_UNCERTAINTY';
      err.detalles = ['unit no puede exceder 10 caracteres.'];
      throw err;
    }
    sets.push('unit = ?');
    values.push(normalizarUnit(body.unit));
  }
  if (body.dof_inf !== undefined) {
    sets.push('dof_inf = ?');
    values.push(body.dof_inf ? 1 : 0);
  }
  if (body.obsolete !== undefined) {
    sets.push('obsolete = ?');
    values.push(body.obsolete ? 1 : 0);
  }

  if (sets.length === 0) {
    const err = new Error('Debes enviar al menos un campo actualizable: uncertainty, dof, unit, dof_inf, obsolete.');
    err.code = 'INVALID_CAL_UNCERTAINTY';
    err.detalles = ['No hay campos para actualizar.'];
    throw err;
  }

  const actor = getActor(body);
  sets.push('updated_by = ?');
  values.push(actor);
  sets.push(`updated_at = ${NOW_MEXICO}`);

  values.push(id);

  const query = `
    UPDATE cal_uncertainty
    SET ${sets.join(', ')}
    WHERE id = ?;
  `;

  try {
    await pool.query(query, values);
    return await obtenerCalUncertainty(id);
  } catch (err) {
    throw wrapDbError(err, 'actualizarCalUncertainty');
  }
}

/**
 * Marca como obsoleta (soft delete).
 */
async function obsoletarCalUncertainty(id, actor = 'system') {
  return actualizarCalUncertainty(id, { obsolete: true, updated_by: actor });
}

/**
 * Elimina físicamente.
 */
async function eliminarCalUncertainty(id) {
  const existe = await obtenerCalUncertainty(id);
  if (!existe) return null;

  try {
    await pool.query('DELETE FROM cal_uncertainty WHERE id = ?;', [id]);
    return existe;
  } catch (err) {
    throw wrapDbError(err, 'eliminarCalUncertainty');
  }
}

// archivo: BDGestionMysql/controllers/cal-incertidumbre.js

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

async function buscarCalculoDuplicadoPorConjunto(conn, u_id, hojasObjetivoIds, unitObjetivo) {
  const objetivo = normalizarConjuntoIds(hojasObjetivoIds);
  if (objetivo.length === 0) return null;

  const unitNorm = normalizarUnit(unitObjetivo);

  const rows = await conn.query(
    `SELECT cds.calc_id, cds.data_sheet_id, cu.unit
     FROM cal_data_sheet cds
     INNER JOIN cal_uncertainty cu ON cu.id = cds.calc_id
     WHERE cds.u_id = ?
     ORDER BY cds.calc_id ASC, cds.data_sheet_id ASC;`,
    [Number(u_id)]
  );

  const mapaCalculos = new Map();
  for (const r of rows) {
    const cId = Number(r.calc_id);
    const dId = Number(r.data_sheet_id);
    if (!Number.isFinite(cId) || !Number.isFinite(dId)) continue;

    if (!mapaCalculos.has(cId)) {
      mapaCalculos.set(cId, {
        unit: normalizarUnit(r.unit),
        hojas: new Set(),
      });
    }
    mapaCalculos.get(cId).hojas.add(dId);
  }

  for (const [cId, calc] of mapaCalculos.entries()) {
    const existente = Array.from(calc.hojas).sort((a, b) => a - b);
    if (conjuntosIguales(existente, objetivo) && calc.unit === unitNorm) {
      return cId;
    }
  }

  return null;
}

/**
 * Crea en una sola transacción cal_uncertainty + sus vínculos en cal_data_sheet,
 * bloqueando duplicados para el mismo u_id y conjunto de data_sheet_ids.
 */
async function crearCalUncertaintyConHojas(body) {
  const errores = validarCalUncertainty(body);
  const hojasIds = normalizarConjuntoIds(body.data_sheet_ids);

  if (hojasIds.length === 0) {
    errores.push('data_sheet_ids es obligatorio y debe contener al menos una hoja válida.');
  }

  if (errores.length > 0) {
    const err = new Error('Datos inválidos: ' + errores.join(' | '));
    err.code = 'INVALID_CAL_UNCERTAINTY';
    err.detalles = errores;
    throw err;
  }

  const uOk = await uncertaintyExiste(body.u_id);
  if (!uOk) {
    const err = new Error(`u_id ${body.u_id} no existe en el catálogo 'uncertainties'.`);
    err.code = 'FK_NOT_FOUND';
    throw err;
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const unitNorm = normalizarUnit(body.unit);
    const duplicadoId = await buscarCalculoDuplicadoPorConjunto(
      conn,
      body.u_id,
      hojasIds,
      unitNorm
    );
    if (duplicadoId != null) {
      await conn.rollback();
      const err = new Error(
        `Ya existe un cálculo (id=${duplicadoId}) para u_id=${body.u_id}, unit=${unitNorm ?? 'null'} y el conjunto de hojas [${hojasIds.join(', ')}].`
      );
      err.code = 'DUPLICATE_CALC_SET';
      err.duplicateId = duplicadoId;
      throw err;
    }

    const actor = getActor(body);

    const result = await conn.query(
      `INSERT INTO cal_uncertainty (
         u_id, created_by, equipment_id, pt,
         dof_inf, dof, uncertainty, unit, obsolete,
         created_at, updated_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ${NOW_MEXICO}, ${NOW_MEXICO});`,
      [
        Number(body.u_id),
        actor,
        String(body.equipment_id).trim(),
        String(body.pt).trim(),
        body.dof_inf ? 1 : 0,
        body.dof ?? 0,
        body.uncertainty,
        normalizarUnit(body.unit),
        body.obsolete ? 1 : 0,
      ]
    );

    const calcId = Number(result.insertId);

    for (const hojaId of hojasIds) {
      await conn.query(
        `INSERT INTO cal_data_sheet (
           calc_id, data_sheet_id, u_id,
           calculated_at, calculated_by, created_at
         )
         VALUES (?, ?, ?, ${NOW_MEXICO}, ?, ${NOW_MEXICO});`,
        [calcId, hojaId, Number(body.u_id), actor]
      );
    }

    await conn.commit();
    return await obtenerCalUncertainty(calcId);
  } catch (err) {
    await conn.rollback().catch(() => null);
    if (err.code === 'DUPLICATE_CALC_SET') throw err;
    throw wrapDbError(err, 'crearCalUncertaintyConHojas');
  } finally {
    conn.release();
  }
}


// Export


module.exports = {
  crearCalUncertainty,
  obtenerCalUncertainties,
  obtenerCalUncertainty,
  actualizarCalUncertainty,
  obsoletarCalUncertainty,
  eliminarCalUncertainty,
  crearCalUncertaintyConHojas,
};