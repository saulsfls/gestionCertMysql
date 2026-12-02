
const mariadb = require('mariadb');
require('dotenv').config();


// Pool

const pool = mariadb.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  port: parseInt(process.env.DB_PORT, 10) || 3306,
  connectionLimit: 5,
  decimalAsNumber: false,
  bigIntAsNumber: false
});

const NOW_MEXICO = "CONVERT_TZ(NOW(), 'UTC', 'America/Mexico_City')";

BigInt.prototype.toJSON = function () {
  return Number(this);
};


// Helpers generales

function getActor(body) {
  if (!body) return 'system';
  return (
    body.actor_id ||
    body.updated_by ||
    body.created_by ||
    body.username ||
    body.user ||
    'system'
  );
}

function serializarData(data) {
  if (data === null || data === undefined) return null;
  if (typeof data === 'string') return data;
  return JSON.stringify(data);
}

function parsearData(data) {
  if (data === null || data === undefined) return null;
  if (typeof data === 'object') return data;
  try { return JSON.parse(data); } catch { return data; }
}

function wrapDbError(err, contexto) {
  console.error(`Error en ${contexto}:`, err);
  const wrapped = new Error(err.message);
  wrapped.code       = err.code;
  wrapped.errno      = err.errno;
  wrapped.sqlState   = err.sqlState;
  wrapped.sqlMessage = err.sqlMessage ?? err.message;
  wrapped.column     = err.sqlMessage?.match(/for key '([^']+)'/)?.[1]
                    ?? err.message?.match(/for key '([^']+)'/)?.[1]
                    ?? null;
  return wrapped;
}


// Validación mínima común a TODAS las hojas

function validarEstructuraMinima(data) {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return ['data debe ser un objeto JSON.'];
  }
  if (!Array.isArray(data['Data Table']) || data['Data Table'].length === 0) {
    return ['"Data Table" debe ser un arreglo no vacío.'];
  }
  return [];
}


// CRUD de la hoja neutral (data_sheet)


// Crear hoja
async function crearDataSheet(datos) {
  const { equipment_id, pt, data } = datos;
  const actor = getActor(datos);

  if (!equipment_id) throw new Error('equipment_id es obligatorio');
  if (!pt)           throw new Error('pt es obligatorio');
  if (data === null || data === undefined) throw new Error('data es obligatorio');

  const dataObj = typeof data === 'string' ? JSON.parse(data) : data;

  const errores = validarEstructuraMinima(dataObj);
  if (errores.length > 0) {
    const err = new Error('Estructura de data inválida: ' + errores.join(' | '));
    err.code = 'INVALID_DATA_STRUCTURE';
    err.detalles = errores;
    throw err;
  }

  const query = `
    INSERT INTO data_sheet (
      equipment_id, pt, data,
      created_by, created_at, updated_by, updated_at
    )
    VALUES (?, ?, ?, ?, ${NOW_MEXICO}, ?, ${NOW_MEXICO});
  `;
  const values = [
    equipment_id,
    pt,
    serializarData(dataObj),
    actor,
    actor
  ];

  try {
    const res = await pool.query(query, values);
    return await obtenerDataSheetPorId(res.insertId);
  } catch (err) {
    throw wrapDbError(err, 'crearDataSheet');
  }
}

// Listar todas
async function obtenerDataSheets() {
  const query = `
    SELECT id, equipment_id, pt, data,
           created_by, created_at, updated_by, updated_at
    FROM data_sheet
    ORDER BY id DESC;
  `;
  try {
    const rows = await pool.query(query);
    return rows.map(r => ({ ...r, data: parsearData(r.data) }));
  } catch (err) {
    throw wrapDbError(err, 'obtenerDataSheets');
  }
}

// Obtener por ID
async function obtenerDataSheetPorId(id) {
  const query = `
    SELECT id, equipment_id, pt, data,
           created_by, created_at, updated_by, updated_at
    FROM data_sheet
    WHERE id = ?;
  `;
  try {
    const rows = await pool.query(query, [id]);
    if (!rows[0]) return null;
    return { ...rows[0], data: parsearData(rows[0].data) };
  } catch (err) {
    throw wrapDbError(err, 'obtenerDataSheetPorId');
  }
}

// Por equipo
async function obtenerDataSheetsPorEquipment(equipmentId) {
  const query = `
    SELECT id, equipment_id, pt, data,
           created_by, created_at, updated_by, updated_at
    FROM data_sheet
    WHERE equipment_id = ?
    ORDER BY id DESC;
  `;
  try {
    const rows = await pool.query(query, [equipmentId]);
    return rows.map(r => ({ ...r, data: parsearData(r.data) }));
  } catch (err) {
    throw wrapDbError(err, 'obtenerDataSheetsPorEquipment');
  }
}

// Por equipo + pt
async function obtenerDataSheetsPorEquipmentPt(equipmentId, pt) {
  const query = `
    SELECT id, equipment_id, pt, data,
           created_by, created_at, updated_by, updated_at
    FROM data_sheet
    WHERE equipment_id = ? AND pt = ?
    ORDER BY id DESC;
  `;
  try {
    const rows = await pool.query(query, [equipmentId, pt]);
    return rows.map(r => ({ ...r, data: parsearData(r.data) }));
  } catch (err) {
    throw wrapDbError(err, 'obtenerDataSheetsPorEquipmentPt');
  }
}

// Por pt (sin equipo)
async function obtenerDataSheetsPorPt(pt) {
  const query = `
    SELECT id, equipment_id, pt, data,
           created_by, created_at, updated_by, updated_at
    FROM data_sheet
    WHERE pt = ?
    ORDER BY id DESC;
  `;
  try {
    const rows = await pool.query(query, [pt]);
    return rows.map(r => ({ ...r, data: parsearData(r.data) }));
  } catch (err) {
    throw wrapDbError(err, 'obtenerDataSheetsPorPt');
  }
}

// Modificar hoja
async function modificarDataSheet(id, datos) {
  const { equipment_id, pt, data } = datos;
  const actor = getActor(datos);

  let dataObj = null;
  if (data !== undefined) {
    dataObj = typeof data === 'string' ? JSON.parse(data) : data;
    const errores = validarEstructuraMinima(dataObj);
    if (errores.length > 0) {
      const err = new Error('Estructura de data inválida: ' + errores.join(' | '));
      err.code = 'INVALID_DATA_STRUCTURE';
      err.detalles = errores;
      throw err;
    }
  }

  const query = `
    UPDATE data_sheet
    SET equipment_id = ?,
        pt           = ?,
        data         = ?,
        updated_by   = ?,
        updated_at   = ${NOW_MEXICO}
    WHERE id = ?;
  `;
  const values = [
    equipment_id,
    pt,
    dataObj !== null ? serializarData(dataObj) : null,
    actor,
    id
  ];

  try {
    await pool.query(query, values);
    return await obtenerDataSheetPorId(id);
  } catch (err) {
    throw wrapDbError(err, 'modificarDataSheet');
  }
}

// Eliminar hoja (RESTRICT si está vinculada)
async function eliminarDataSheet(id) {
  try {
    const hoja = await obtenerDataSheetPorId(id);
    if (!hoja) return null;
    await pool.query('DELETE FROM data_sheet WHERE id = ?;', [id]);
    return hoja;
  } catch (err) {
    throw wrapDbError(err, 'eliminarDataSheet');
  }
}


// Vínculos cal_data_sheet (sin validación específica)


async function vincularHojaACalculo({
  calc_id,
  data_sheet_id,
  u_id,
  uncertainty,
  calculated_by
}) {
  if (!calc_id)       throw new Error('calc_id es obligatorio');
  if (!data_sheet_id) throw new Error('data_sheet_id es obligatorio');
  if (!u_id)          throw new Error('u_id es obligatorio');

  // Solo verificar que la hoja existe y cumple la estructura mínima
  const hoja = await obtenerDataSheetPorId(data_sheet_id);
  if (!hoja) throw new Error(`data_sheet ${data_sheet_id} no existe`);

  const errores = validarEstructuraMinima(hoja.data);
  if (errores.length > 0) {
    const err = new Error('Estructura de data inválida: ' + errores.join(' | '));
    err.code = 'INVALID_DATA_STRUCTURE';
    err.detalles = errores;
    throw err;
  }

  const actor = calculated_by || getActor({});
  const query = `
    INSERT INTO cal_data_sheet (
      calc_id, data_sheet_id, u_id,
      uncertainty, calculated_at, calculated_by, created_at
    )
    VALUES (?, ?, ?, ?, ${NOW_MEXICO}, ?, ${NOW_MEXICO});
  `;
  const values = [calc_id, data_sheet_id, u_id, uncertainty ?? null, actor];

  try {
    await pool.query(query, values);
    return await obtenerVinculo(calc_id, data_sheet_id, u_id);
  } catch (err) {
    throw wrapDbError(err, 'vincularHojaACalculo');
  }
}

async function obtenerVinculo(calc_id, data_sheet_id, u_id) {
  const query = `
    SELECT calc_id, data_sheet_id, u_id,
           uncertainty, calculated_at, calculated_by, created_at
    FROM cal_data_sheet
    WHERE calc_id = ? AND data_sheet_id = ? AND u_id = ?;
  `;
  try {
    const rows = await pool.query(query, [calc_id, data_sheet_id, u_id]);
    return rows[0] ?? null;
  } catch (err) {
    throw wrapDbError(err, 'obtenerVinculo');
  }
}

async function obtenerVinculosPorHoja(dataSheetId) {
  const query = `
    SELECT
      cds.calc_id,
      cds.data_sheet_id,
      cds.u_id,
      u.clave        AS u_clave,
      u.name         AS u_name,
      cds.uncertainty,
      cds.calculated_at,
      cds.calculated_by
    FROM cal_data_sheet cds
    JOIN uncertainties u ON u.id = cds.u_id
    WHERE cds.data_sheet_id = ?
    ORDER BY cds.calc_id DESC, cds.u_id ASC;
  `;
  try {
    return await pool.query(query, [dataSheetId]);
  } catch (err) {
    throw wrapDbError(err, 'obtenerVinculosPorHoja');
  }
}


// Consolidación / presupuesto


async function obtenerUltimosResultadosPorEquipmentPt(equipmentId, pt) {
  const query = `
    SELECT
      ds.equipment_id,
      ds.pt,
      cds.data_sheet_id,
      cds.u_id,
      u.clave                     AS u_clave,
      u.name                      AS u_name,
      cds.uncertainty             AS porcentaje_modular,
      cds.calc_id,
      cds.calculated_at,
      cds.calculated_by
    FROM cal_data_sheet cds
    JOIN data_sheet ds   ON ds.id = cds.data_sheet_id
    JOIN uncertainties u ON u.id  = cds.u_id
    JOIN (
      SELECT data_sheet_id, u_id, MAX(calc_id) AS max_calc_id
      FROM cal_data_sheet
      GROUP BY data_sheet_id, u_id
    ) ult ON ult.data_sheet_id = cds.data_sheet_id
         AND ult.u_id          = cds.u_id
         AND ult.max_calc_id   = cds.calc_id
    WHERE ds.equipment_id = ?
      AND ds.pt           = ?
    ORDER BY cds.u_id ASC;
  `;
  try {
    return await pool.query(query, [equipmentId, pt]);
  } catch (err) {
    throw wrapDbError(err, 'obtenerUltimosResultadosPorEquipmentPt');
  }
}

async function obtenerUltimosResultadosPorHoja(dataSheetId) {
  const query = `
    SELECT
      cds.data_sheet_id,
      cds.u_id,
      u.clave        AS u_clave,
      u.name         AS u_name,
      cds.uncertainty AS porcentaje_modular,
      cds.calc_id,
      cds.calculated_at,
      cds.calculated_by
    FROM cal_data_sheet cds
    JOIN uncertainties u ON u.id = cds.u_id
    JOIN (
      SELECT data_sheet_id, u_id, MAX(calc_id) AS max_calc_id
      FROM cal_data_sheet
      WHERE data_sheet_id = ?
      GROUP BY data_sheet_id, u_id
    ) ult ON ult.data_sheet_id = cds.data_sheet_id
         AND ult.u_id          = cds.u_id
         AND ult.max_calc_id   = cds.calc_id
    WHERE cds.data_sheet_id = ?
    ORDER BY cds.u_id ASC;
  `;
  try {
    return await pool.query(query, [dataSheetId, dataSheetId]);
  } catch (err) {
    throw wrapDbError(err, 'obtenerUltimosResultadosPorHoja');
  }
}


// Utilidades


async function obtenerEquipmentIds() {
  const query = `
    SELECT DISTINCT equipment_id
    FROM data_sheet
    WHERE equipment_id IS NOT NULL AND equipment_id <> ''
    ORDER BY equipment_id ASC;
  `;
  try {
    const rows = await pool.query(query);
    return rows.map(r => r.equipment_id);
  } catch (err) {
    throw wrapDbError(err, 'obtenerEquipmentIds');
  }
}

async function obtenerTablas(equipmentId) {
  const query = `
    SELECT id, equipment_id, pt, data,
           created_by, created_at, updated_by, updated_at
    FROM data_sheet
    WHERE equipment_id = ? AND data IS NOT NULL
    ORDER BY id DESC;
  `;
  try {
    const rows = await pool.query(query, [equipmentId]);
    const tablas = [];

    for (const row of rows) {
      const payload = parsearData(row.data);

      const resultTables =
        payload?.['Data Table'] ??
        payload?.['Result Tables'] ??
        payload?.resultTables ??
        payload?.tables ??
        null;

      const listaTablas =
        Array.isArray(resultTables)
          ? resultTables
          : (resultTables && typeof resultTables === 'object'
              ? [resultTables]
              : (payload && typeof payload === 'object' ? [payload] : []));

      for (const t of listaTablas) {
        if (!t || typeof t !== 'object') continue;
        tablas.push({
          data_sheet_id: row.id,
          equipment_id:  row.equipment_id,
          pt:            row.pt,
          created_at:    row.created_at,
          created_by:    row.created_by,
          updated_at:    row.updated_at,
          updated_by:    row.updated_by,
          ...t
        });
      }
    }
    return tablas;
  } catch (err) {
    throw wrapDbError(err, 'obtenerTablas');
  }
}

async function obtenerDataSheetPorPt(pt) {
  const query = `
    SELECT id, equipment_id, pt,
           created_by, created_at, updated_by, updated_at
    FROM data_sheet
    WHERE pt = ?
    LIMIT 1;
  `;
  try {
    const rows = await pool.query(query, [pt]);
    return rows[0] ?? null;
  } catch (err) {
    throw wrapDbError(err, 'obtenerDataSheetPorPt');
  }
}


// Export

module.exports = {
  query: (text, params) => pool.query(text, params),

  // CRUD data_sheet
  crearDataSheet,
  obtenerDataSheets,
  obtenerDataSheetPorId,
  obtenerDataSheetsPorEquipment,
  obtenerDataSheetsPorEquipmentPt,
  obtenerDataSheetsPorPt,
  modificarDataSheet,
  eliminarDataSheet,

  // Vínculos
  vincularHojaACalculo,
  obtenerVinculo,
  obtenerVinculosPorHoja,

  // Consolidación
  obtenerUltimosResultadosPorEquipmentPt,
  obtenerUltimosResultadosPorHoja,

  // Utilidades
  obtenerEquipmentIds,
  obtenerTablas,
  obtenerDataSheetPorPt,

  // Validación mínima (exportada para tests o uso externo)
  validarEstructuraMinima
};