const express = require('express');
const cors = require('cors');
const apiCertRoutes = require('./routes/routes.cert.js');
const apiCmcRoutes = require('./routes/routes.cmc.js');
const apiIncRoutes = require('./routes/routes.inc.js');
const apiCatalogo = require('./routes/routes.catalog.js');
const apiDataRoutes = require('./routes/routes.data.js');
const apiIncertidumbreRoutes = require('./routes/routes.cal.incertidumbre.js');
const apiCalDataSheetRoutes = require('./routes/routes.cal.hoja.data.js');


const app = express();

app.use(cors()); // Habilitar CORS
app.use(express.json({ limit: '10mb' })); // Límite de 10mb para recibir imágenes en Base64

//Rutas de la gestion de certificados
app.use('/api', apiCertRoutes);

//Rutas de la gestion de titulos y unidades del los certificados
app.use('/api/catalogo/',apiCatalogo);

//Rutas del CMC se monta con el prefijo api/cmc-data
app.use('/api/cmc-data', apiCmcRoutes);

//Rutas para la incertidumbre
app.use('/api/inc-data', apiIncRoutes);

//Rutas de sheet-data
app.use('/api/data-sheet', apiDataRoutes);

//Rutas de almacenamiento de las incertidumbres
app.use('/api/inc-cal', apiIncertidumbreRoutes);

//Rutas del la tabla puente entre caluclos inc, y hojas de datos
app.use('/api/cal-data-sheet', apiCalDataSheetRoutes);


const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Servidor corriendo en http://localhost:${PORT}`);
});