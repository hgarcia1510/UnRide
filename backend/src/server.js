require('dotenv').config();

if (!process.env.JWT_SECRET) {
  console.error('Falta JWT_SECRET en el archivo .env (copia .env.example a .env)');
  process.exit(1);
}

const app = require('./app');
const { iniciarMantenimiento } = require('./services/mantenimiento');
const { modoCorreo } = require('./services/correo');

const PORT = Number(process.env.PORT || 3000);
// 0.0.0.0 para que el celular pueda conectarse desde la misma red Wi-Fi.
app.listen(PORT, '0.0.0.0', () => {
  console.log(`UniRaite API escuchando en http://localhost:${PORT}/api`);
  if (modoCorreo() === 'consola') {
    console.warn('[correo] SMTP no configurado: los códigos se muestran en esta consola (solo desarrollo).');
  } else if (modoCorreo() === 'desactivado') {
    console.warn('[correo] SMTP no configurado: el registro NO verifica el correo y no hay recuperación de contraseña.');
  }
});
iniciarMantenimiento();
