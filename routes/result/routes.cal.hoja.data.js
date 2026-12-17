const express = require('express');
const router  = express.Router();

const {
  crearCalDataSheet,
  obtenerCalDataSheets,
  obtenerCalDataSheet,
  obtenerCalDataSheetsPorCalc,
  obtenerCalDataSheetsPorHoja,
  actualizarCalDataSheet,
  guardarResultado,
  eliminarCalDataSheet,
} = require('../../controllers/result/cal-hoja-data');

const CAMPOS_REQUERIDOS_CREAR = ['calc_id', 'data_sheet_id', 'u_id'];
const CAMPOS_ACTUALIZABLES    = ['calculated_by'];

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

function parsearPk(params) {
  const { calc_id, data_sheet_id, u_id } = params;

  const eCalc = validarEnteroPositivo(calc_id, 'calc_id');
  if (eCalc) return { error: eCalc };

  const eDs = validarEnteroPositivo(data_sheet_id, 'data_sheet_id');
  if (eDs) return { error: eDs };

  const eU = validarEnteroPositivo(u_id, 'u_id');
  if (eU) return { error: eU };

  return {
    calc_id:       Number(calc_id),
    data_sheet_id: Number(data_sheet_id),
    u_id:          Number(u_id),
  };
}

function responderError(res, error, contexto = 'el vínculo cal_data_sheet') {
  console.error(`Error al procesar ${contexto}:`, error);

  const code     = error.code     ?? null;
  const errno    = error.errno    ?? null;
  const sqlState = error.sqlState ?? null;
  const message  = error.message  ?? '';
  const detail   = error.sqlMessage ?? error.detail ?? '';

  if (code === 'INVALID_CAL_DATA_SHEET') {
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
  if (code === 'OBSOLETE_UNCERTAINTY') {
    return res.status(409).json({ ok: false, code, message });
  }
  if (code === 'DUPLICATE_PK') {
    return res.status(409).json({ ok: false, code, message });
  }

  if (sqlState === '45000') {
    return res.status(409).json({
      ok: false, code, errno, sqlState,
      message: 'La incertidumbre (u_id) no coincide con el cálculo consolidado (cal_uncertainty.u_id).',
      detail,
    });
  }
  if (errno === 1048) {
    return res.status(400).json({
      ok: false, code, errno, sqlState,
      message: `Falta un campo obligatorio para ${contexto}.`, detail,
    });
  }
  if (errno === 1062) {
    return res.status(409).json({
      ok: false, code, errno, sqlState,
      message: 'Ya existe un vínculo con esa PK compuesta (calc_id, data_sheet_id, u_id).', detail,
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
      message: 'Alguno de los identificadores referenciados no existe (calc_id, data_sheet_id o u_id).', detail,
    });
  }
  if (sqlState === '23000') {
    return res.status(400).json({
      ok: false, code, errno, sqlState,
      message: 'Alguno de los datos no cumple con las restricciones de la base de datos.', detail,
    });
  }

  return res.status(500).json({
    ok: false, code, errno, sqlState,
    message: `Error en el servidor al procesar ${contexto}.`,
    detail: process.env.NODE_ENV === 'development' ? (detail || message) : undefined,
  });
}

router.post('/nuevo', async (req, res) => {
  try {
    const errReq = validarRequeridos(req.body, CAMPOS_REQUERIDOS_CREAR);
    if (errReq) return res.status(400).json({ ok: false, message: errReq });

    const eCalc = validarEnteroPositivo(req.body.calc_id, 'calc_id');
    if (eCalc) return res.status(400).json({ ok: false, message: eCalc });

    const eDs = validarEnteroPositivo(req.body.data_sheet_id, 'data_sheet_id');
    if (eDs) return res.status(400).json({ ok: false, message: eDs });

    const eU = validarEnteroPositivo(req.body.u_id, 'u_id');
    if (eU) return res.status(400).json({ ok: false, message: eU });

    const vinculo = await crearCalDataSheet(req.body);
    return res.status(201).json({ ok: true, data: vinculo });
  } catch (error) {
    return responderError(res, error, 'crear el vínculo cal_data_sheet');
  }
});

router.post('/guardar', async (req, res) => {
  try {
    const errReq = validarRequeridos(req.body, CAMPOS_REQUERIDOS_CREAR);
    if (errReq) return res.status(400).json({ ok: false, message: errReq });

    const eCalc = validarEnteroPositivo(req.body.calc_id, 'calc_id');
    if (eCalc) return res.status(400).json({ ok: false, message: eCalc });

    const eDs = validarEnteroPositivo(req.body.data_sheet_id, 'data_sheet_id');
    if (eDs) return res.status(400).json({ ok: false, message: eDs });

    const eU = validarEnteroPositivo(req.body.u_id, 'u_id');
    if (eU) return res.status(400).json({ ok: false, message: eU });

    const vinculo = await guardarResultado(req.body);
    return res.status(200).json({ ok: true, data: vinculo });
  } catch (error) {
    return responderError(res, error, 'guardar el resultado cal_data_sheet');
  }
});

router.get('/', async (req, res) => {
  try {
    const { calc_id, data_sheet_id, u_id } = req.query;

    if (calc_id !== undefined) {
      const e = validarEnteroPositivo(calc_id, 'calc_id');
      if (e) return res.status(400).json({ ok: false, message: e });
      const lista = await obtenerCalDataSheetsPorCalc(Number(calc_id));
      return res.status(200).json({ ok: true, total: lista.length, data: lista });
    }

    if (data_sheet_id !== undefined) {
      const e = validarEnteroPositivo(data_sheet_id, 'data_sheet_id');
      if (e) return res.status(400).json({ ok: false, message: e });
      const lista = await obtenerCalDataSheetsPorHoja(Number(data_sheet_id));
      return res.status(200).json({ ok: true, total: lista.length, data: lista });
    }

    if (u_id !== undefined) {
      const e = validarEnteroPositivo(u_id, 'u_id');
      if (e) return res.status(400).json({ ok: false, message: e });
      const todos = await obtenerCalDataSheets();
      const lista = todos.filter((v) => Number(v.u_id) === Number(u_id));
      return res.status(200).json({ ok: true, total: lista.length, data: lista });
    }

    const lista = await obtenerCalDataSheets();
    return res.status(200).json({ ok: true, total: lista.length, data: lista });
  } catch (error) {
    return responderError(res, error, 'listar los vínculos cal_data_sheet');
  }
});

router.get('/calc/:calc_id', async (req, res) => {
  try {
    const { calc_id } = req.params;
    const e = validarEnteroPositivo(calc_id, 'calc_id');
    if (e) return res.status(400).json({ ok: false, message: e });

    const lista = await obtenerCalDataSheetsPorCalc(Number(calc_id));
    res.status(200).json({ ok: true, total: lista.length, data: lista });
  } catch (error) {
    return responderError(res, error, 'listar vínculos por calc_id');
  }
});

router.get('/hoja/:data_sheet_id', async (req, res) => {
  try {
    const { data_sheet_id } = req.params;
    const e = validarEnteroPositivo(data_sheet_id, 'data_sheet_id');
    if (e) return res.status(400).json({ ok: false, message: e });

    const lista = await obtenerCalDataSheetsPorHoja(Number(data_sheet_id));
    res.status(200).json({ ok: true, total: lista.length, data: lista });
  } catch (error) {
    return responderError(res, error, 'listar vínculos por data_sheet_id');
  }
});

router.get('/:calc_id/:data_sheet_id/:u_id', async (req, res) => {
  try {
    const pk = parsearPk(req.params);
    if (pk.error) return res.status(400).json({ ok: false, message: pk.error });

    const vinculo = await obtenerCalDataSheet(pk.calc_id, pk.data_sheet_id, pk.u_id);
    if (!vinculo) {
      return res.status(404).json({ ok: false, message: 'Vínculo no encontrado' });
    }
    res.status(200).json({ ok: true, data: vinculo });
  } catch (error) {
    return responderError(res, error, 'consultar el vínculo cal_data_sheet');
  }
});

router.patch('/:calc_id/:data_sheet_id/:u_id', async (req, res) => {
  try {
    const pk = parsearPk(req.params);
    if (pk.error) return res.status(400).json({ ok: false, message: pk.error });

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

    const actualizado = await actualizarCalDataSheet(
      pk.calc_id, pk.data_sheet_id, pk.u_id, cambios
    );
    if (!actualizado) {
      return res.status(404).json({ ok: false, message: 'Vínculo no encontrado para actualizar' });
    }

    res.status(200).json({ ok: true, data: actualizado });
  } catch (error) {
    return responderError(res, error, 'actualizar el vínculo cal_data_sheet');
  }
});

router.delete('/:calc_id/:data_sheet_id/:u_id/eliminar', async (req, res) => {
  try {
    const pk = parsearPk(req.params);
    if (pk.error) return res.status(400).json({ ok: false, message: pk.error });

    const eliminado = await eliminarCalDataSheet(pk.calc_id, pk.data_sheet_id, pk.u_id);
    if (!eliminado) {
      return res.status(404).json({ ok: false, message: 'Vínculo no encontrado para eliminar' });
    }
    res.status(200).json({ ok: true, data: eliminado });
  } catch (error) {
    return responderError(res, error, 'eliminar el vínculo cal_data_sheet');
  }
});

module.exports = router;