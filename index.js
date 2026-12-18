const express = require('express');
const cors = require('cors');
const apiCertRoutes = require('./routes/cert/routes.certificado.js');
const apiCmcRoutes = require('./routes/result/routes.cmc.js');
const apiIncRoutes = require('./routes//info/routes.incertidumbres.js');
const apiCatalogo = require('./routes/info/routes.titulos-unidades.js');
const apiDataSheetRoutes = require('./routes/cert/routes.hoja-data.js');
const apiIncertidumbreRoutes = require('./routes/result/routes.cal.incertidumbre.js');
const apiCalDataSheetRoutes = require('./routes/result/routes.cal.hoja.data.js');
const apiPresupuesto = require('./routes/result/routes.cal-presupuesto.js');
const apiCalIncPresupuesto = require('./routes/result/routes.cal-inc-presupuesto.js');

const app = express();

app.use(cors()); // Habilitar CORS
app.use(express.json({ limit: '10mb' })); // Límite de 10mb para recibir imágenes en Base64

//Rutas de la gestion de certificados
app.use('/api', apiCertRoutes);

//Rutas de la gestion de titulos y unidades del los certificados
app.use('/api/catalogo',apiCatalogo);

//Rutas del CMC se monta con el prefijo api/cmc-data
app.use('/api/cmc-data', apiCmcRoutes);

//Rutas para la incertidumbre
app.use('/api/inc-data', apiIncRoutes);

//Rutas de sheet-data
app.use('/api/data-sheet', apiDataSheetRoutes);

//Rutas de almacenamiento de las incertidumbres
app.use('/api/inc-cal', apiIncertidumbreRoutes);

//Rutas del la tabla puente entre caluclos inc, y hojas de datos
app.use('/api/cal-data-sheet', apiCalDataSheetRoutes);

//Rutas del presupuesto
app.use('/api/presupuesto', apiPresupuesto);

//Rutas de la tabla puente cal_uncertainty y presupuesto
app.use('/api/cal-inc-presupuesto', apiCalIncPresupuesto);


const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Servidor corriendo en http://localhost:${PORT}`);
});