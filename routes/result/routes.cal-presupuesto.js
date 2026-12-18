// archivo: BDGestionMysql/routes/routes.budget.js

const express = require('express');
const router  = express.Router();

const {
  crearBudgetConCalculos,
  obtenerBudgets,
  obtenerBudget,
  actualizarBudget,
  obsoletarBudget,
  eliminarBudget,
} = require('../../controllers/result/cal-presupuesto');

// ── Constantes de validación de entrada ──

const CAMPOS_REQUERIDOS_CREAR = ['equipment_id', 'pt', 'u_comb', 'u_exp', 'dof', 'cof_exp'];
const CAMPOS_ACTUALIZABLES    = ['u_comb', 'u_exp', 'dof', 'cof_exp', 'obsolete', 'calc_ids'];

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
  if (valor === undefined || valor === null || valor === '') return null;
  const n = Number(valor);
  if (isNaN(n) || !Number.isFinite(n)) return `El campo '${nombre}' debe ser numérico.`;
  if (n < 0) return `El campo '${nombre}' no puede ser negativo.`;
  return null;
}

function validarMayorQueCero(valor, nombre) {
  if (valor === undefined || valor === null || valor === '') return null;
  const n = Number(valor);
  if (isNaN(n) || !Number.isFinite(n)) return `El campo '${nombre}' debe ser numérico.`;
  if (n <= 0) return `El campo '${nombre}' debe ser mayor que 0.`;
  return null;
}

function validarArregloIdsPositivos(ids, nombre = 'calc_ids') {
  if (!Array.isArray(ids) || ids.length === 0) {
    return `El campo '${nombre}' debe ser un arreglo con al menos un ID válido.`;
  }
  for (const id of ids) {
    const err = validarEnteroPositivo(id, nombre);
    if (err) return err;
  }
  return null;
}

// ── Traductor de errores → HTTP ──

function responderError(res, error, contexto = 'budget') {
  console.error(`Error al procesar ${contexto}:`, error);

  const code     = error.code     ?? null;
  const errno    = error.errno    ?? null;
  const sqlState = error.sqlState ?? null;
  const message  = error.message  ?? '';
  const detail   = error.sqlMessage ?? error.detail ?? '';

  // Errores de negocio del controlador
  if (code === 'INVALID_BUDGET') {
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
      message: 'Revisa el formato de los valores numéricos.', detail,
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
      message: 'Alguno de los identificadores referenciados no existe (calc_id).', detail,
    });
  }

  return res.status(500).json({
    ok: false, code, errno, sqlState,
    message: `Error en el servidor al procesar ${contexto}.`,
    detail: process.env.NODE_ENV === 'development' ? (detail || message) : undefined,
  });
}

// ── Rutas CRUD ──

// POST /nuevo
// Crea el presupuesto en `budget` y sus vínculos en `cal_budget` (acepta `calc_ids` o `calc_id`)
router.post('/nuevo', async (req, res) => {
  try {
    const errReq = validarRequeridos(req.body, CAMPOS_REQUERIDOS_CREAR);
    if (errReq) return res.status(400).json({ ok: false, message: errReq });

    for (const campo of ['u_comb', 'u_exp', 'dof']) {
      const errNum = validarNoNegativo(req.body[campo], campo);
      if (errNum) return res.status(400).json({ ok: false, message: errNum });
    }

    const errCof = validarMayorQueCero(req.body.cof_exp, 'cof_exp');
    if (errCof) return res.status(400).json({ ok: false, message: errCof });

    if (Array.isArray(req.body.calc_ids)) {
      const errIds = validarArregloIdsPositivos(req.body.calc_ids, 'calc_ids');
      if (errIds) return res.status(400).json({ ok: false, message: errIds });
    } else if (req.body.calc_id !== undefined && req.body.calc_id !== null && req.body.calc_id !== '') {
      const errId = validarEnteroPositivo(req.body.calc_id, 'calc_id');
      if (errId) return res.status(400).json({ ok: false, message: errId });
    } else {
      return res.status(400).json({
        ok: false,
        message: "Debes enviar 'calc_ids' (arreglo de IDs) o 'calc_id' (ID numérico).",
      });
    }

    const creado = await crearBudgetConCalculos(req.body);
    return res.status(201).json({ ok: true, data: creado });
  } catch (error) {
    return responderError(res, error, 'crear budget');
  }
});

// GET /
// Lista presupuestos con filtros opcionales: ?equipment_id=, ?pt=, ?obsolete=, ?incluirCalculos=
router.get('/', async (req, res) => {
  try {
    const { equipment_id, pt, obsolete, incluirCalculos } = req.query;
    const filtros = {};

    if (equipment_id) filtros.equipment_id = equipment_id;
    if (pt) filtros.pt = pt;
    if (obsolete != null) {
      filtros.obsolete = (obsolete === 'true' || obsolete === '1');
    }
    if (incluirCalculos != null) {
      filtros.incluirCalculos = !(incluirCalculos === 'false' || incluirCalculos === '0');
    }

    const lista = await obtenerBudgets(filtros);
    return res.status(200).json({ ok: true, total: lista.length, data: lista });
  } catch (error) {
    return responderError(res, error, 'listar budget');
  }
});

// GET /:id
router.get('/:id', async (req, res) => {
  try {
    const e = validarEnteroPositivo(req.params.id, 'id');
    if (e) return res.status(400).json({ ok: false, message: e });

    const fila = await obtenerBudget(Number(req.params.id));
    if (!fila) {
      return res.status(404).json({ ok: false, message: 'Presupuesto no encontrado' });
    }
    return res.status(200).json({ ok: true, data: fila });
  } catch (error) {
    return responderError(res, error, 'consultar budget');
  }
});

// PATCH /:id
// Actualiza campos mutables: u_comb, u_exp, dof, cof_exp, obsolete, calc_ids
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

    for (const campo of ['u_comb', 'u_exp', 'dof']) {
      if (cambios[campo] !== undefined) {
        const errNum = validarNoNegativo(cambios[campo], campo);
        if (errNum) return res.status(400).json({ ok: false, message: errNum });
      }
    }

    if (cambios.cof_exp !== undefined) {
      const errCof = validarMayorQueCero(cambios.cof_exp, 'cof_exp');
      if (errCof) return res.status(400).json({ ok: false, message: errCof });
    }

    if (cambios.calc_ids !== undefined) {
      const errIds = validarArregloIdsPositivos(cambios.calc_ids, 'calc_ids');
      if (errIds) return res.status(400).json({ ok: false, message: errIds });
    }

    const actualizado = await actualizarBudget(Number(req.params.id), req.body);
    return res.status(200).json({ ok: true, data: actualizado });
  } catch (error) {
    return responderError(res, error, 'actualizar budget');
  }
});

// PUT /:id/obsoletar
// Marca como obsoleto (soft delete)
router.put('/:id/obsoletar', async (req, res) => {
  try {
    const e = validarEnteroPositivo(req.params.id, 'id');
    if (e) return res.status(400).json({ ok: false, message: e });

    const actor = req.body?.calculated_by || req.body?.updated_by || req.body?.actor_id || 'system';
    const fila = await obsoletarBudget(Number(req.params.id), actor);
    return res.status(200).json({ ok: true, data: fila });
  } catch (error) {
    return responderError(res, error, 'obsoletar budget');
  }
});

// DELETE /:id/eliminar
router.delete('/:id/eliminar', async (req, res) => {
  try {
    const e = validarEnteroPositivo(req.params.id, 'id');
    if (e) return res.status(400).json({ ok: false, message: e });

    const eliminado = await eliminarBudget(Number(req.params.id));
    if (!eliminado) {
      return res.status(404).json({ ok: false, message: 'Presupuesto no encontrado' });
    }
    return res.status(200).json({ ok: true, data: eliminado });
  } catch (error) {
    return responderError(res, error, 'eliminar budget');
  }
});

module.exports = router;