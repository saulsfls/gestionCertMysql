// archivo: BDGestionMysql/routes/routes.cal.inc.presupuesto.js

const express = require('express');
const router  = express.Router();

const {
  crearCalBudget,
  obtenerCalBudgets,
  obtenerCalBudget,
  obtenerCalBudgetsPorPresupuesto,
  obtenerCalBudgetsPorCalculo,
  guardarResultadoPresupuesto,
  reemplazarCalculosPresupuesto,
  eliminarCalBudget,
} = require('../../controllers/result/cal-inc-presupuesto');

// ── Helpers de validación ──

function validarRequeridos(body, campos) {
  const faltantes = campos.filter(
    (c) => body[c] === undefined || body[c] === null || body[c] === ''
  );
  if (faltantes.length > 0) return `Faltan campos requeridos: ${faltantes.join(', ')}`;
  return null;
}

function validarEnteroPositivo(valor, nombre) {
  if (valor === undefined || valor === null || valor === '') return null;
  const n = Number(valor);
  if (!Number.isInteger(n) || n <= 0) {
    return `El campo '${nombre}' debe ser un entero positivo.`;
  }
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

function responderError(res, error, contexto = 'cal_budget') {
  console.error(`Error al procesar ${contexto}:`, error);

  const code     = error.code     ?? null;
  const errno    = error.errno    ?? null;
  const sqlState = error.sqlState ?? null;
  const message  = error.message  ?? '';
  const detail   = error.sqlMessage ?? error.detail ?? '';

  // Errores de negocio del controlador
  if (code === 'INVALID_CAL_BUDGET') {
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
  if (code === 'OBSOLETE_BUDGET' || code === 'OBSOLETE_UNCERTAINTY') {
    return res.status(409).json({ ok: false, code, message });
  }
  if (code === 'DUPLICATE_BUDGET_SET') {
    return res.status(409).json({ ok: false, code, message });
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
      message: 'Ya existe ese vínculo entre presupuesto y cálculo.', detail,
    });
  }
  if (errno === 1366 || errno === 1292) {
    return res.status(400).json({
      ok: false, code, errno, sqlState,
      message: 'Revisa el formato de los identificadores numéricos.', detail,
    });
  }
  if (errno === 1451) {
    return res.status(409).json({
      ok: false, code, errno, sqlState,
      message: 'No se puede eliminar: el vínculo está referenciado por otros registros.', detail,
    });
  }
  if (errno === 1452) {
    return res.status(400).json({
      ok: false, code, errno, sqlState,
      message: 'Alguno de los identificadores referenciados no existe (budget_id o calc_id).', detail,
    });
  }

  return res.status(500).json({
    ok: false, code, errno, sqlState,
    message: `Error en el servidor al procesar ${contexto}.`,
    detail: process.env.NODE_ENV === 'development' ? (detail || message) : undefined,
  });
}

// ── Rutas ──

// POST /nuevo
// Crea un vínculo individual en cal_budget: { budget_id, calc_id }
router.post('/nuevo', async (req, res) => {
  try {
    const errReq = validarRequeridos(req.body, ['budget_id', 'calc_id']);
    if (errReq) return res.status(400).json({ ok: false, message: errReq });

    const eBudget = validarEnteroPositivo(req.body.budget_id, 'budget_id');
    if (eBudget) return res.status(400).json({ ok: false, message: eBudget });

    const eCalc = validarEnteroPositivo(req.body.calc_id, 'calc_id');
    if (eCalc) return res.status(400).json({ ok: false, message: eCalc });

    const resultado = await crearCalBudget(req.body);
    return res.status(201).json({ ok: true, data: resultado });
  } catch (error) {
    return responderError(res, error, 'crear vínculo cal_budget');
  }
});

// POST /guardar-resultado
// Asocia uno o varios cálculos (`calc_ids` o `calc_id`) a un `budget_id`
router.post('/guardar-resultado', async (req, res) => {
  try {
    const errReq = validarRequeridos(req.body, ['budget_id']);
    if (errReq) return res.status(400).json({ ok: false, message: errReq });

    const eBudget = validarEnteroPositivo(req.body.budget_id, 'budget_id');
    if (eBudget) return res.status(400).json({ ok: false, message: eBudget });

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

    const resultado = await guardarResultadoPresupuesto(req.body);
    return res.status(201).json({ ok: true, data: resultado });
  } catch (error) {
    return responderError(res, error, 'guardar cálculos en presupuesto');
  }
});

// GET /
// Lista todos los vínculos cal_budget
router.get('/', async (req, res) => {
  try {
    const lista = await obtenerCalBudgets();
    return res.status(200).json({ ok: true, total: lista.length, data: lista });
  } catch (error) {
    return responderError(res, error, 'listar cal_budget');
  }
});

// GET /presupuesto/:budget_id
// Obtiene los cálculos asociados a un presupuesto
router.get('/presupuesto/:budget_id', async (req, res) => {
  try {
    const e = validarEnteroPositivo(req.params.budget_id, 'budget_id');
    if (e) return res.status(400).json({ ok: false, message: e });

    const lista = await obtenerCalBudgetsPorPresupuesto(Number(req.params.budget_id));
    return res.status(200).json({ ok: true, total: lista.length, data: lista });
  } catch (error) {
    return responderError(res, error, 'consultar cálculos por presupuesto');
  }
});

// GET /calculo/:calc_id
// Obtiene los presupuestos que utilizan un cálculo específico
router.get('/calculo/:calc_id', async (req, res) => {
  try {
    const e = validarEnteroPositivo(req.params.calc_id, 'calc_id');
    if (e) return res.status(400).json({ ok: false, message: e });

    const lista = await obtenerCalBudgetsPorCalculo(Number(req.params.calc_id));
    return res.status(200).json({ ok: true, total: lista.length, data: lista });
  } catch (error) {
    return responderError(res, error, 'consultar presupuestos por cálculo');
  }
});

// GET /:budget_id/:calc_id
// Consulta un vínculo exacto
router.get('/:budget_id/:calc_id', async (req, res) => {
  try {
    const eBudget = validarEnteroPositivo(req.params.budget_id, 'budget_id');
    if (eBudget) return res.status(400).json({ ok: false, message: eBudget });

    const eCalc = validarEnteroPositivo(req.params.calc_id, 'calc_id');
    if (eCalc) return res.status(400).json({ ok: false, message: eCalc });

    const fila = await obtenerCalBudget(Number(req.params.budget_id), Number(req.params.calc_id));
    if (!fila) {
      return res.status(404).json({ ok: false, message: 'Vínculo presupuesto-cálculo no encontrado' });
    }
    return res.status(200).json({ ok: true, data: fila });
  } catch (error) {
    return responderError(res, error, 'consultar vínculo cal_budget');
  }
});

// PUT /presupuesto/:budget_id/reemplazar
// Reemplaza el conjunto de cálculos de un presupuesto: { calc_ids: [...] }
router.put('/presupuesto/:budget_id/reemplazar', async (req, res) => {
  try {
    const eBudget = validarEnteroPositivo(req.params.budget_id, 'budget_id');
    if (eBudget) return res.status(400).json({ ok: false, message: eBudget });

    const errIds = validarArregloIdsPositivos(req.body?.calc_ids, 'calc_ids');
    if (errIds) return res.status(400).json({ ok: false, message: errIds });

    const lista = await reemplazarCalculosPresupuesto(
      Number(req.params.budget_id),
      req.body.calc_ids,
      req.body
    );
    return res.status(200).json({ ok: true, total: lista.length, data: lista });
  } catch (error) {
    return responderError(res, error, 'reemplazar cálculos de presupuesto');
  }
});

// DELETE /:budget_id/:calc_id/eliminar
// Elimina un vínculo específico entre presupuesto y cálculo
router.delete('/:budget_id/:calc_id/eliminar', async (req, res) => {
  try {
    const eBudget = validarEnteroPositivo(req.params.budget_id, 'budget_id');
    if (eBudget) return res.status(400).json({ ok: false, message: eBudget });

    const eCalc = validarEnteroPositivo(req.params.calc_id, 'calc_id');
    if (eCalc) return res.status(400).json({ ok: false, message: eCalc });

    const eliminado = await eliminarCalBudget(Number(req.params.budget_id), Number(req.params.calc_id));
    if (!eliminado) {
      return res.status(404).json({ ok: false, message: 'Vínculo presupuesto-cálculo no encontrado' });
    }
    return res.status(200).json({ ok: true, data: eliminado });
  } catch (error) {
    return responderError(res, error, 'eliminar vínculo cal_budget');
  }
});

module.exports = router;