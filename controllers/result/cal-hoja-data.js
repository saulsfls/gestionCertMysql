// archivo: BDGestionMysql/controllers/cal-hoja-data.js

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

function validarVinculo({ calc_id, data_sheet_id, u_id }) {
  const errores = [];

  if (calc_id === undefined || calc_id === null || isNaN(Number(calc_id))) {
    errores.push('calc_id es obligatorio y numérico.');
  }
  if (data_sheet_id === undefined || data_sheet_id === null || isNaN(Number(data_sheet_id))) {
    errores.push('data_sheet_id es obligatorio y numérico.');
  }
  if (u_id === undefined || u_id === null || isNaN(Number(u_id))) {
    errores.push('u_id es obligatorio y numérico.');
  }

  return errores;
}

async function dataSheetExiste(id, conn = pool) {
  const rows = await conn.query(
    'SELECT id, equipment_id, pt FROM data_sheet WHERE id = ? LIMIT 1;',
    [Number(id)]
  );
  return rows[0] ?? null;
}

async function obtenerCalculoPorId(calc_id, conn = pool) {
  const rows = await conn.query(
    `SELECT id, u_id, equipment_id, pt, obsolete
     FROM cal_uncertainty
     WHERE id = ?
     LIMIT 1;`,
    [Number(calc_id)]
  );
  return rows[0] ?? null;
}

async function vinculoExactoExiste(calc_id, data_sheet_id, u_id, conn = pool) {
  const rows = await conn.query(
    `SELECT calc_id, data_sheet_id, u_id
     FROM cal_data_sheet
     WHERE calc_id = ? AND data_sheet_id = ? AND u_id = ?
     LIMIT 1;`,
    [Number(calc_id), Number(data_sheet_id), Number(u_id)]
  );
  return rows.length > 0;
}

/**
 * Busca si ya existe otro calc_id (distinto al actual) con el mismo u_id
 * y exactamente el mismo conjunto ordenado de data_sheet_id.
 */
async function buscarCalculoDuplicadoPorConjunto(
  u_id,
  hojasObjetivoIds,
  excluirCalcId = null,
  conn = pool
) {
  const objetivo = normalizarConjuntoIds(hojasObjetivoIds);
  if (objetivo.length === 0) return null;

  const params = [Number(u_id)];
  let sql = `
    SELECT cds.calc_id, cds.data_sheet_id
    FROM cal_data_sheet cds
    INNER JOIN cal_uncertainty cu ON cu.id = cds.calc_id
    WHERE cds.u_id = ?
  `;

  if (excluirCalcId != null && !isNaN(Number(excluirCalcId))) {
    sql += ' AND cds.calc_id <> ?';
    params.push(Number(excluirCalcId));
  }

  sql += ' ORDER BY cds.calc_id ASC, cds.data_sheet_id ASC;';

  const rows = await conn.query(sql, params);
  const mapaConjuntos = new Map();

  for (const r of rows) {
    const cId = Number(r.calc_id);
    const dId = Number(r.data_sheet_id);
    if (!Number.isFinite(cId) || !Number.isFinite(dId)) continue;
    const set = mapaConjuntos.get(cId) ?? new Set();
    set.add(dId);
    mapaConjuntos.set(cId, set);
  }

  for (const [cId, setHojas] of mapaConjuntos.entries()) {
    const existente = Array.from(setHojas).sort((a, b) => a - b);
    if (conjuntosIguales(existente, objetivo)) {
      return cId;
    }
  }

  return null;
}

async function crearCalDataSheet(body) {
  const { calc_id, data_sheet_id, u_id } = body;

  const errores = validarVinculo({ calc_id, data_sheet_id, u_id });
  if (errores.length > 0) {
    const err = new Error('Datos inválidos: ' + errores.join(' | '));
    err.code = 'INVALID_CAL_DATA_SHEET';
    err.detalles = errores;
    throw err;
  }

  const hoja = await dataSheetExiste(data_sheet_id);
  if (!hoja) {
    const err = new Error(`data_sheet_id ${data_sheet_id} no existe.`);
    err.code = 'FK_NOT_FOUND';
    throw err;
  }

  const calculo = await obtenerCalculoPorId(calc_id);
  if (!calculo) {
    const err = new Error(`calc_id ${calc_id} no existe en cal_uncertainty.`);
    err.code = 'FK_NOT_FOUND';
    throw err;
  }
  if (Number(calculo.u_id) !== Number(u_id)) {
    const err = new Error(
      `El cálculo ${calc_id} pertenece a u_id=${calculo.u_id}, no a u_id=${u_id}.`
    );
    err.code = 'INVALID_CAL_DATA_SHEET';
    throw err;
  }
  if (calculo.obsolete) {
    const err = new Error(`El cálculo ${calc_id} está marcado como obsoleto.`);
    err.code = 'OBSOLETE_UNCERTAINTY';
    throw err;
  }

  try {
    const yaExiste = await vinculoExactoExiste(calc_id, data_sheet_id, u_id);
    if (yaExiste) {
      return { ok: true, status: 'correcto', yaExistia: true };
    }

    const actor = getActor(body);
    await pool.query(
      `INSERT INTO cal_data_sheet (
         calc_id, data_sheet_id, u_id,
         calculated_at, calculated_by, created_at
       )
       VALUES (?, ?, ?, ${NOW_MEXICO}, ?, ${NOW_MEXICO});`,
      [Number(calc_id), Number(data_sheet_id), Number(u_id), actor]
    );

    return { ok: true, status: 'correcto', yaExistia: false };
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return { ok: true, status: 'correcto', yaExistia: true };
    }
    throw wrapDbError(err, 'crearCalDataSheet');
  }
}

async function obtenerCalDataSheets() {
  const query = `
    SELECT
      cds.calc_id,
      cds.data_sheet_id,
      cds.u_id,
      u.clave        AS u_clave,
      u.name         AS u_name,
      u.type         AS u_type,
      cds.calculated_at,
      cds.calculated_by,
      cds.created_at
    FROM cal_data_sheet cds
    LEFT JOIN uncertainties u ON u.id = cds.u_id
    ORDER BY cds.calc_id DESC, cds.data_sheet_id ASC, cds.u_id ASC;
  `;
  try {
    return await pool.query(query);
  } catch (err) {
    throw wrapDbError(err, 'obtenerCalDataSheets');
  }
}

async function obtenerCalDataSheet(calc_id, data_sheet_id, u_id) {
  const query = `
    SELECT
      cds.calc_id,
      cds.data_sheet_id,
      cds.u_id,
      u.clave        AS u_clave,
      u.name         AS u_name,
      u.type         AS u_type,
      cds.calculated_at,
      cds.calculated_by,
      cds.created_at
    FROM cal_data_sheet cds
    LEFT JOIN uncertainties u ON u.id = cds.u_id
    WHERE cds.calc_id = ? AND cds.data_sheet_id = ? AND cds.u_id = ?;
  `;
  try {
    const rows = await pool.query(query, [calc_id, data_sheet_id, u_id]);
    return rows[0] ?? null;
  } catch (err) {
    throw wrapDbError(err, 'obtenerCalDataSheet');
  }
}

async function obtenerCalDataSheetsPorCalc(calc_id) {
  const query = `
    SELECT
      cds.calc_id,
      cds.data_sheet_id,
      cds.u_id,
      u.clave        AS u_clave,
      u.name         AS u_name,
      u.type         AS u_type,
      cds.calculated_at,
      cds.calculated_by,
      cds.created_at
    FROM cal_data_sheet cds
    LEFT JOIN uncertainties u ON u.id = cds.u_id
    WHERE cds.calc_id = ?
    ORDER BY cds.data_sheet_id ASC, cds.u_id ASC;
  `;
  try {
    return await pool.query(query, [calc_id]);
  } catch (err) {
    throw wrapDbError(err, 'obtenerCalDataSheetsPorCalc');
  }
}

async function obtenerCalDataSheetsPorHoja(data_sheet_id) {
  const query = `
    SELECT
      cds.calc_id,
      cds.data_sheet_id,
      cds.u_id,
      u.clave        AS u_clave,
      u.name         AS u_name,
      u.type         AS u_type,
      cds.calculated_at,
      cds.calculated_by,
      cds.created_at
    FROM cal_data_sheet cds
    LEFT JOIN uncertainties u ON u.id = cds.u_id
    WHERE cds.data_sheet_id = ?
    ORDER BY cds.calc_id DESC, cds.u_id ASC;
  `;
  try {
    return await pool.query(query, [data_sheet_id]);
  } catch (err) {
    throw wrapDbError(err, 'obtenerCalDataSheetsPorHoja');
  }
}

async function actualizarCalDataSheet(calc_id, data_sheet_id, u_id, body) {
  const existe = await obtenerCalDataSheet(calc_id, data_sheet_id, u_id);
  if (!existe) {
    const err = new Error(
      `No existe el vínculo (calc_id=${calc_id}, data_sheet_id=${data_sheet_id}, u_id=${u_id}).`
    );
    err.code = 'NOT_FOUND';
    throw err;
  }

  const actor = getActor(body);
  const sets = [];
  const values = [];

  if (actor) {
    sets.push('calculated_by = ?');
    values.push(actor);
  }
  sets.push(`calculated_at = ${NOW_MEXICO}`);

  const query = `
    UPDATE cal_data_sheet
    SET ${sets.join(', ')}
    WHERE calc_id = ? AND data_sheet_id = ? AND u_id = ?;
  `;

  values.push(calc_id, data_sheet_id, u_id);

  try {
    await pool.query(query, values);
    return await obtenerCalDataSheet(calc_id, data_sheet_id, u_id);
  } catch (err) {
    throw wrapDbError(err, 'actualizarCalDataSheet');
  }
}

/**
 * Guarda un vínculo (o un conjunto de hojas si se envía `data_sheet_ids`)
 * verificando el cálculo por `calc_id` y evitando duplicados por conjunto exacto.
 */
async function guardarResultado(body) {
  const { calc_id, u_id } = body;
  const hojasIds = Array.isArray(body.data_sheet_ids)
    ? normalizarConjuntoIds(body.data_sheet_ids)
    : normalizarConjuntoIds([body.data_sheet_id]);

  if (calc_id === undefined || calc_id === null || isNaN(Number(calc_id))) {
    const err = new Error('calc_id es obligatorio y numérico.');
    err.code = 'INVALID_CAL_DATA_SHEET';
    throw err;
  }
  if (u_id === undefined || u_id === null || isNaN(Number(u_id))) {
    const err = new Error('u_id es obligatorio y numérico.');
    err.code = 'INVALID_CAL_DATA_SHEET';
    throw err;
  }
  if (hojasIds.length === 0) {
    const err = new Error('Debes enviar al menos un data_sheet_id válido.');
    err.code = 'INVALID_CAL_DATA_SHEET';
    throw err;
  }

  const calculo = await obtenerCalculoPorId(calc_id);
  if (!calculo) {
    const err = new Error(`calc_id ${calc_id} no existe en cal_uncertainty.`);
    err.code = 'FK_NOT_FOUND';
    throw err;
  }
  if (Number(calculo.u_id) !== Number(u_id)) {
    const err = new Error(
      `El cálculo ${calc_id} pertenece a u_id=${calculo.u_id}, no a u_id=${u_id}.`
    );
    err.code = 'INVALID_CAL_DATA_SHEET';
    throw err;
  }
  if (calculo.obsolete) {
    const err = new Error(`El cálculo ${calc_id} está marcado como obsoleto.`);
    err.code = 'OBSOLETE_UNCERTAINTY';
    throw err;
  }

  // Si se envía el conjunto completo (> 1 hoja o data_sheet_ids explícito),
  // validar que no exista ya otro cálculo con exactamente ese mismo conjunto.
  if (Array.isArray(body.data_sheet_ids) && hojasIds.length > 1) {
    const duplicadoId = await buscarCalculoDuplicadoPorConjunto(
      u_id,
      hojasIds,
      calc_id
    );
    if (duplicadoId != null) {
      const err = new Error(
        `Ya existe un cálculo (calc_id=${duplicadoId}) para u_id=${u_id} con el mismo conjunto de hojas [${hojasIds.join(', ')}].`
      );
      err.code = 'DUPLICATE_CALC_SET';
      throw err;
    }
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const actor = getActor(body);
    let insertados = 0;

    for (const hojaId of hojasIds) {
      const hoja = await dataSheetExiste(hojaId, conn);
      if (!hoja) {
        const err = new Error(`data_sheet_id ${hojaId} no existe.`);
        err.code = 'FK_NOT_FOUND';
        throw err;
      }

      const yaExiste = await vinculoExactoExiste(calc_id, hojaId, u_id, conn);
      if (yaExiste) continue;

      await conn.query(
        `INSERT INTO cal_data_sheet (
           calc_id, data_sheet_id, u_id,
           calculated_at, calculated_by, created_at
         )
         VALUES (?, ?, ?, ${NOW_MEXICO}, ?, ${NOW_MEXICO});`,
        [Number(calc_id), Number(hojaId), Number(u_id), actor]
      );
      insertados++;
    }

    await conn.commit();
    return {
      ok: true,
      status: 'correcto',
      calc_id: Number(calc_id),
      u_id: Number(u_id),
      data_sheet_ids: hojasIds,
      insertados,
      yaExistia: insertados === 0,
    };
  } catch (err) {
    await conn.rollback().catch(() => null);
    throw wrapDbError(err, 'guardarResultado');
  } finally {
    conn.release();
  }
}

async function eliminarCalDataSheet(calc_id, data_sheet_id, u_id) {
  try {
    const existe = await obtenerCalDataSheet(calc_id, data_sheet_id, u_id);
    if (!existe) return null;

    await pool.query(
      'DELETE FROM cal_data_sheet WHERE calc_id = ? AND data_sheet_id = ? AND u_id = ?;',
      [calc_id, data_sheet_id, u_id]
    );
    return existe;
  } catch (err) {
    throw wrapDbError(err, 'eliminarCalDataSheet');
  }
}

module.exports = {
  crearCalDataSheet,
  obtenerCalDataSheets,
  obtenerCalDataSheet,
  obtenerCalDataSheetsPorCalc,
  obtenerCalDataSheetsPorHoja,
  actualizarCalDataSheet,
  guardarResultado,
  eliminarCalDataSheet,
  validarVinculo,
  decimalToNumber,
  buscarCalculoDuplicadoPorConjunto,
};