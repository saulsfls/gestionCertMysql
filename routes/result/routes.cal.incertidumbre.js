// archivo: BDGestionMysql/routes/routes.cal.incertidumbre.js

const express = require('express');
const router  = express.Router();

const {
  crearCalUncertainty,
  crearCalUncertaintyConHojas,
  obtenerCalUncertainties,
  obtenerCalUncertainty,
  actualizarCalUncertainty,
  obsoletarCalUncertainty,
  eliminarCalUncertainty,
} = require('../../controllers/result/cal-incertidumbre');

// ── Constantes de validación de entrada ──

const CAMPOS_REQUERIDOS_CREAR = ['u_id', 'equipment_id', 'pt', 'uncertainty', 'dof'];
const CAMPOS_ACTUALIZABLES    = ['uncertainty', 'dof', 'unit', 'dof_inf', 'obsolete'];

// ── Helpers de validación ──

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
  if (!Number.isInteger(n) || n <= 0) {
    return `El campo '${nombre}' debe ser un entero positivo.`;
  }
  return null;
}

function validarNoNegativo(valor, nombre) {
  if (valor === undefined || valor === null) return null;
  const n = Number(valor);
  if (isNaN(n)) return `El campo '${nombre}' debe ser numérico.`;
  if (n < 0)    return `El campo '${nombre}' no puede ser negativo.`;
  return null;
}

function validarArregloIdsPositivos(ids, nombre = 'data_sheet_ids') {
  if (!Array.isArray(ids) || ids.length === 0) {
    return `El campo '${nombre}' debe ser un arreglo con al menos un ID válido.`;
  }
  for (const id of ids) {
    const err = validarEnteroPositivo(id, nombre);
    if (err) return err;
  }
  return null;
}

// Valida que 'unit' (opcional, nullable) no exceda 10 caracteres
function validarUnit(valor, nombre = 'unit') {
  if (valor === undefined || valor === null) return null;
  if (String(valor).trim() === '') return null; // vacío → null permitido
  if (String(valor).trim().length > 10) {
    return `El campo '${nombre}' no puede exceder 10 caracteres.`;
  }
  return null;
}

// ── Traductor de errores → HTTP ──

function responderError(res, error, contexto = 'cal_uncertainty') {
  console.error(`Error al procesar ${contexto}:`, error);

  const code     = error.code     ?? null;
  const errno    = error.errno    ?? null;
  const sqlState = error.sqlState ?? null;
  const message  = error.message  ?? '';
  const detail   = error.sqlMessage ?? error.detail ?? '';

  // Errores de negocio del controlador
  if (code === 'INVALID_CAL_UNCERTAINTY') {
    return res.status(400).json({
      ok: false, code,
      message,
      detalles: error.detalles ?? [],
    });
  }
  if (code === 'NOT_FOUND') {
    return res.status(404).json({ ok: false, code, message });
  }
  if (code === 'FK_NOT_FOUND') {
    return res.status(400).json({ ok: false, code, message });
  }
  if (code === 'DUPLICATE_CALC_SET') {
    return res.status(409).json({
      ok: false,
      code,
      duplicateId: error.duplicateId ?? null,
      message,
    });
  }

  // Errores de BD
  if (errno === 1048) {
    return res.status(400).json({
      ok: false, code, errno, sqlState,
      message: `Falta un campo obligatorio para ${contexto}.`, detail,
    });
  }
  if (errno === 1062) {
    return res.status(409).json({
      ok: false, code, errno, sqlState,
      message: 'Ya existe un registro con ese valor único.', detail,
    });
  }
  if (errno === 1366 || errno === 1292) {
    return res.status(400).json({
      ok: false, code, errno, sqlState,
      message: 'Revisa el formato de los valores (numérico o enum inválido).', detail,
    });
  }
  if (errno === 1264 || errno === 1406) {
    return res.status(400).json({
      ok: false, code, errno, sqlState,
      message: 'Alguno de los valores excede el tamaño permitido.', detail,
    });
  }
  if (errno === 1451) {
    return res.status(409).json({
      ok: false, code, errno, sqlState,
      message: 'No se puede eliminar: el registro está referenciado por otros.', detail,
    });
  }
  if (errno === 1452) {
    return res.status(400).json({
      ok: false, code, errno, sqlState,
      message: 'Alguno de los identificadores referenciados no existe (u_id).', detail,
    });
  }

  return res.status(500).json({
    ok: false, code, errno, sqlState,
    message: `Error en el servidor al procesar ${contexto}.`,
    detail: process.env.NODE_ENV === 'development' ? (detail || message) : undefined,
  });
}


// Rutas CRUD


// POST /nuevo
// Crea una fila en cal_uncertainty
router.post('/nuevo', async (req, res) => {
  try {
    const errReq = validarRequeridos(req.body, CAMPOS_REQUERIDOS_CREAR);
    if (errReq) return res.status(400).json({ ok: false, message: errReq });

    const eU = validarEnteroPositivo(req.body.u_id, 'u_id');
    if (eU) return res.status(400).json({ ok: false, message: eU });

    const eUnc = validarNoNegativo(req.body.uncertainty, 'uncertainty');
    if (eUnc) return res.status(400).json({ ok: false, message: eUnc });

    const eDof = validarNoNegativo(req.body.dof, 'dof');
    if (eDof) return res.status(400).json({ ok: false, message: eDof });

    const eUnit = validarUnit(req.body.unit, 'unit');
    if (eUnit) return res.status(400).json({ ok: false, message: eUnit });

    const nueva = await crearCalUncertainty(req.body);
    return res.status(201).json({ ok: true, data: nueva });
  } catch (error) {
    return responderError(res, error, 'crear cal_uncertainty');
  }
});

// POST /con-hojas
// Crea en una sola transacción cal_uncertainty + sus vínculos en cal_data_sheet,
// bloqueando duplicados por (u_id + conjunto exacto de data_sheet_ids) con HTTP 409.
router.post('/con-hojas', async (req, res) => {
  try {
    const errReq = validarRequeridos(req.body, CAMPOS_REQUERIDOS_CREAR);
    if (errReq) return res.status(400).json({ ok: false, message: errReq });

    const eU = validarEnteroPositivo(req.body.u_id, 'u_id');
    if (eU) return res.status(400).json({ ok: false, message: eU });

    const eUnc = validarNoNegativo(req.body.uncertainty, 'uncertainty');
    if (eUnc) return res.status(400).json({ ok: false, message: eUnc });

    const eDof = validarNoNegativo(req.body.dof, 'dof');
    if (eDof) return res.status(400).json({ ok: false, message: eDof });

    const eUnit = validarUnit(req.body.unit, 'unit');
    if (eUnit) return res.status(400).json({ ok: false, message: eUnit });

    const eIds = validarArregloIdsPositivos(req.body.data_sheet_ids, 'data_sheet_ids');
    if (eIds) return res.status(400).json({ ok: false, message: eIds });

    const creada = await crearCalUncertaintyConHojas(req.body);
    return res.status(201).json({ ok: true, data: creada });
  } catch (error) {
    return responderError(res, error, 'crear cal_uncertainty con hojas');
  }
});

// GET /
// Lista con filtros opcionales: ?equipment_id=, ?pt=, ?u_id=, ?obsolete=
router.get('/', async (req, res) => {
  try {
    const { equipment_id, pt, u_id, obsolete } = req.query;
    const filtros = {};

    if (equipment_id) filtros.equipment_id = equipment_id;
    if (pt) filtros.pt = pt;
    if (u_id != null) {
      const e = validarEnteroPositivo(u_id, 'u_id');
      if (e) return res.status(400).json({ ok: false, message: e });
      filtros.u_id = Number(u_id);
    }
    if (obsolete != null) {
      filtros.obsolete = (obsolete === 'true' || obsolete === '1');
    }

    const lista = await obtenerCalUncertainties(filtros);
    res.status(200).json({ ok: true, total: lista.length, data: lista });
  } catch (error) {
    return responderError(res, error, 'listar cal_uncertainty');
  }
});

// GET /:id
router.get('/:id', async (req, res) => {
  try {
    const e = validarEnteroPositivo(req.params.id, 'id');
    if (e) return res.status(400).json({ ok: false, message: e });

    const fila = await obtenerCalUncertainty(Number(req.params.id));
    if (!fila) {
      return res.status(404).json({ ok: false, message: 'Incertidumbre calculada no encontrada' });
    }
    res.status(200).json({ ok: true, data: fila });
  } catch (error) {
    return responderError(res, error, 'consultar cal_uncertainty');
  }
});

// PATCH /:id
// Solo campos mutables: uncertainty, dof, unit, dof_inf, obsolete
router.patch('/:id', async (req, res) => {
  try {
    const e = validarEnteroPositivo(req.params.id, 'id');
    if (e) return res.status(400).json({ ok: false, message: e });

    const cambios = {};
    for (const campo of CAMPOS_ACTUALIZABLES) {
      if (req.body[campo] !== undefined) cambios[campo] = req.body[campo];
    }

    if (Object.keys(cambios).length === 0) {
      return res.status(400).json({
        ok: false,
        message: `Debes enviar al menos un campo actualizable: ${CAMPOS_ACTUALIZABLES.join(', ')}`,
      });
    }

    if (cambios.uncertainty !== undefined) {
      const eUnc = validarNoNegativo(cambios.uncertainty, 'uncertainty');
      if (eUnc) return res.status(400).json({ ok: false, message: eUnc });
    }
    if (cambios.dof !== undefined) {
      const eDof = validarNoNegativo(cambios.dof, 'dof');
      if (eDof) return res.status(400).json({ ok: false, message: eDof });
    }
    if (cambios.unit !== undefined) {
      const eUnit = validarUnit(cambios.unit, 'unit');
      if (eUnit) return res.status(400).json({ ok: false, message: eUnit });
    }

    const actualizada = await actualizarCalUncertainty(Number(req.params.id), req.body);
    res.status(200).json({ ok: true, data: actualizada });
  } catch (error) {
    return responderError(res, error, 'actualizar cal_uncertainty');
  }
});

// PUT /:id/obsoletar
// Marca como obsoleta (soft delete)
router.put('/:id/obsoletar', async (req, res) => {
  try {
    const e = validarEnteroPositivo(req.params.id, 'id');
    if (e) return res.status(400).json({ ok: false, message: e });

    const actor = req.body?.updated_by || req.body?.actor_id || 'system';
    const fila = await obsoletarCalUncertainty(Number(req.params.id), actor);
    res.status(200).json({ ok: true, data: fila });
  } catch (error) {
    return responderError(res, error, 'obsoletar cal_uncertainty');
  }
});

// DELETE /:id/eliminar
router.delete('/:id/eliminar', async (req, res) => {
  try {
    const e = validarEnteroPositivo(req.params.id, 'id');
    if (e) return res.status(400).json({ ok: false, message: e });

    const eliminada = await eliminarCalUncertainty(Number(req.params.id));
    if (!eliminada) {
      return res.status(404).json({ ok: false, message: 'Incertidumbre calculada no encontrada' });
    }
    res.status(200).json({ ok: true, data: eliminada });
  } catch (error) {
    return responderError(res, error, 'eliminar cal_uncertainty');
  }
});


// Export


module.exports = router;