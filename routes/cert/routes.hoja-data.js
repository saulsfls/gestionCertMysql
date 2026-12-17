
// Rutas del recurso data_sheet (modelo neutral + vínculos)

// La validación estructural interna la hace el FRONT.
// El controlador solo valida lo mínimo común a toda hoja:
//   - data es objeto
//   - data['Data Table'] es arreglo no vacío


const express = require('express');
const router  = express.Router();

const {
  // CRUD data_sheet
  crearDataSheet,
  obtenerDataSheets,
  obtenerDataSheetPorId,
  obtenerDataSheetsPorEquipment,
  obtenerDataSheetsPorEquipmentPt,
  obtenerDataSheetsPorPt,
  modificarDataSheet,
  eliminarDataSheet,

  // Vínculos cal_data_sheet
  vincularHojaACalculo,
  obtenerVinculosPorHoja,

  // Consolidación
  obtenerUltimosResultadosPorEquipmentPt,
  obtenerUltimosResultadosPorHoja,

  // Utilidades
  obtenerEquipmentIds
} = require('../../controllers/cert/hoja-data');


// Constantes de validación de entrada (solo forma del body)

const CAMPOS_REQUERIDOS_CREAR = ['equipment_id', 'pt', 'data'];
const CAMPOS_ACTUALIZABLES    = ['equipment_id', 'pt', 'data', 'updated_by'];


// Helpers de validación de entrada

function validarRequeridos(body, campos) {
  const faltantes = campos.filter(
    (c) => body[c] === undefined || body[c] === null || body[c] === ''
  );
  if (faltantes.length > 0) return `Faltan campos requeridos: ${faltantes.join(', ')}`;
  return null;
}

function validarEnteroPositivo(valor, nombre) {
  if (valor === undefined || valor === null) return null;
  const n = Number(valor);
  if (!Number.isInteger(n) || n <= 0) return `El campo '${nombre}' debe ser un entero positivo.`;
  return null;
}


// Traductor de errores → HTTP

function responderError(res, error, contexto = 'la hoja de datos') {
  console.error(`Error al procesar ${contexto}:`, error);

  const code     = error.code     ?? null;
  const errno    = error.errno    ?? null;
  const sqlState = error.sqlState ?? null;
  const message  = error.message  ?? '';
  const detail   = error.sqlMessage ?? error.detail ?? '';

  // Validación mínima del controlador
  if (code === 'INVALID_DATA_STRUCTURE') {
    return res.status(400).json({
      ok: false, code,
      message,
      detalles: error.detalles ?? []
    });
  }

  // Trigger: u_id no coincide con cal_uncertainty.u_id
  if (sqlState === '45000') {
    return res.status(409).json({
      ok: false, code, errno, sqlState,
      message: 'La incertidumbre (u_id) no coincide con el cálculo consolidado (cal_uncertainty.u_id).',
      detail
    });
  }

  if (errno === 1048) {
    return res.status(400).json({
      ok: false, code, errno, sqlState,
      message: `Falta un campo obligatorio para ${contexto}.`, detail
    });
  }
  if (errno === 1062) {
    return res.status(409).json({
      ok: false, code, errno, sqlState,
      message: 'Ya existe un registro con ese valor único.', detail
    });
  }
  if (errno === 1366 || errno === 1292) {
    return res.status(400).json({
      ok: false, code, errno, sqlState,
      message: 'Revisa el formato de los valores (numérico o enum inválido).', detail
    });
  }
  if (errno === 1264 || errno === 1406) {
    return res.status(400).json({
      ok: false, code, errno, sqlState,
      message: 'Alguno de los valores excede el tamaño permitido.', detail
    });
  }
  if (errno === 1451) {
    return res.status(409).json({
      ok: false, code, errno, sqlState,
      message: 'No se puede eliminar: el registro está referenciado por otros.', detail
    });
  }
  if (errno === 1452) {
    return res.status(400).json({
      ok: false, code, errno, sqlState,
      message: 'Alguno de los identificadores referenciados no existe (calc_id, data_sheet_id o u_id).', detail
    });
  }
  if (sqlState === '23000') {
    return res.status(400).json({
      ok: false, code, errno, sqlState,
      message: 'Alguno de los datos no cumple con las restricciones de la base de datos.', detail
    });
  }

  return res.status(500).json({
    ok: false, code, errno, sqlState,
    message: `Error en el servidor al procesar ${contexto}.`,
    detail: process.env.NODE_ENV === 'development' ? (detail || message) : undefined
  });
}


// CRUD de la hoja neutral (data_sheet)


// POST /nuevo
router.post('/nuevo', async (req, res) => {
  try {
    const errReq = validarRequeridos(req.body, CAMPOS_REQUERIDOS_CREAR);
    if (errReq) return res.status(400).json({ ok: false, message: errReq });

    const nueva = await crearDataSheet(req.body);
    return res.status(201).json({ ok: true, data: nueva });
  } catch (error) {
    return responderError(res, error, 'guardar la hoja de datos');
  }
});

// GET /
router.get('/', async (req, res) => {
  try {
    const lista = await obtenerDataSheets();
    res.status(200).json({ ok: true, total: lista.length, data: lista });
  } catch (error) {
    return responderError(res, error, 'listar las hojas de datos');
  }
});

// GET /equipos
router.get('/equipos', async (req, res) => {
  try {
    const equipos = await obtenerEquipmentIds();
    res.status(200).json({ ok: true, total: equipos.length, data: equipos });
  } catch (error) {
    return responderError(res, error, 'listar los equipment_id');
  }
});

// GET /equipo/:equipment_id
router.get('/equipo/:equipment_id', async (req, res) => {
  try {
    const { equipment_id } = req.params;
    const lista = await obtenerDataSheetsPorEquipment(equipment_id);
    res.status(200).json({ ok: true, total: lista.length, data: lista });
  } catch (error) {
    return responderError(res, error, 'listar hojas por equipo');
  }
});

// GET /equipo/:equipment_id/pt/:pt
router.get('/equipo/:equipment_id/pt/:pt', async (req, res) => {
  try {
    const { equipment_id, pt } = req.params;
    const lista = await obtenerDataSheetsPorEquipmentPt(equipment_id, pt);
    res.status(200).json({ ok: true, total: lista.length, data: lista });
  } catch (error) {
    return responderError(res, error, 'listar hojas por equipo y pt');
  }
});

// GET /pt/:pt
router.get('/pt/:pt', async (req, res) => {
  try {
    const { pt } = req.params;
    const lista = await obtenerDataSheetsPorPt(pt);
    res.status(200).json({ ok: true, total: lista.length, data: lista });
  } catch (error) {
    return responderError(res, error, 'listar hojas por pt');
  }
});

// GET /:id
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const hoja = await obtenerDataSheetPorId(id);
    if (!hoja) return res.status(404).json({ ok: false, message: 'Hoja de datos no encontrada' });
    res.status(200).json({ ok: true, data: hoja });
  } catch (error) {
    return responderError(res, error, 'consultar la hoja de datos');
  }
});

// PATCH /:id
router.patch('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const cambios = {};
    for (const campo of CAMPOS_ACTUALIZABLES) {
      if (req.body[campo] !== undefined) cambios[campo] = req.body[campo];
    }

    if (Object.keys(cambios).length === 0) {
      return res.status(400).json({
        ok: false,
        message: `Debes enviar al menos un campo actualizable: ${CAMPOS_ACTUALIZABLES.join(', ')}`
      });
    }

    const actualizada = await modificarDataSheet(id, cambios);
    if (!actualizada) {
      return res.status(404).json({ ok: false, message: 'Hoja de datos no encontrada para actualizar' });
    }

    res.status(200).json({ ok: true, data: actualizada });
  } catch (error) {
    return responderError(res, error, 'actualizar la hoja de datos');
  }
});

// DELETE /:id/eliminar
router.delete('/:id/eliminar', async (req, res) => {
  try {
    const { id } = req.params;
    const eliminada = await eliminarDataSheet(id);
    if (!eliminada) {
      return res.status(404).json({ ok: false, message: 'Hoja de datos no encontrada para eliminar' });
    }
    res.status(200).json({ ok: true, data: eliminada });
  } catch (error) {
    return responderError(res, error, 'eliminar la hoja de datos');
  }
});


// Vínculos cal_data_sheet


// POST /:id/vincular
router.post('/:id/vincular', async (req, res) => {
  try {
    const { id } = req.params;
    const { calc_id, u_id, uncertainty, calculated_by } = req.body;

    const errCalc = validarEnteroPositivo(calc_id, 'calc_id');
    if (errCalc) return res.status(400).json({ ok: false, message: errCalc });

    const errUid = validarEnteroPositivo(u_id, 'u_id');
    if (errUid) return res.status(400).json({ ok: false, message: errUid });

    const vinculo = await vincularHojaACalculo({
      calc_id:       Number(calc_id),
      data_sheet_id: Number(id),
      u_id:          Number(u_id),
      uncertainty:   uncertainty ?? null,
      calculated_by: calculated_by || req.body.actor_id || 'system'
    });

    res.status(201).json({ ok: true, data: vinculo });
  } catch (error) {
    return responderError(res, error, 'vincular la hoja a un cálculo');
  }
});

// GET /:id/vinculos
router.get('/:id/vinculos', async (req, res) => {
  try {
    const { id } = req.params;
    const vinculos = await obtenerVinculosPorHoja(id);
    res.status(200).json({ ok: true, total: vinculos.length, data: vinculos });
  } catch (error) {
    return responderError(res, error, 'listar los vínculos de la hoja');
  }
});


// Consolidación / presupuesto


// GET /:id/ultimos-resultados
router.get('/:id/ultimos-resultados', async (req, res) => {
  try {
    const { id } = req.params;
    const resultados = await obtenerUltimosResultadosPorHoja(id);
    res.status(200).json({ ok: true, total: resultados.length, data: resultados });
  } catch (error) {
    return responderError(res, error, 'obtener los últimos resultados de la hoja');
  }
});

// GET /presupuesto/:equipment_id/:pt
router.get('/presupuesto/:equipment_id/:pt', async (req, res) => {
  try {
    const { equipment_id, pt } = req.params;
    const resultados = await obtenerUltimosResultadosPorEquipmentPt(equipment_id, pt);
    res.status(200).json({ ok: true, total: resultados.length, data: resultados });
  } catch (error) {
    return responderError(res, error, 'calcular el presupuesto');
  }
});

module.exports = router;