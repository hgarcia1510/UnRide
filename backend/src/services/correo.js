const nodemailer = require('nodemailer');
const { HttpError } = require('../errors');

const esProduccion = () => process.env.NODE_ENV === 'production';

/**
 * 'smtp'        → se envía un correo real (SMTP_HOST configurado).
 * 'consola'     → solo desarrollo/pruebas: el código se imprime en la consola del servidor
 *                 y se guarda en memoria (bandejaDesarrollo). Nunca se usa con NODE_ENV=production.
 * 'desactivado' → producción sin SMTP: el registro no pide código (la cuenta queda verificada
 *                 al crearse) y no hay recuperación de contraseña. Al configurar SMTP_HOST
 *                 la verificación vuelve a pedirse sola.
 */
function modoCorreo() {
  if (process.env.SMTP_HOST?.trim()) return 'smtp';
  return esProduccion() ? 'desactivado' : 'consola';
}

const verificacionActiva = () => modoCorreo() !== 'desactivado';

/** Últimos códigos enviados en modo consola, por correo y tipo (lo usan las pruebas). */
const bandejaDesarrollo = new Map();

function validarConfiguracionCorreo() {
  const modo = modoCorreo();
  if (modo === 'consola') return;
  const user = process.env.SMTP_USER?.trim();
  const password = process.env.SMTP_PASSWORD;
  if (modo === 'desactivado') {
    throw new HttpError(503, 'El servidor no tiene correo configurado: pide al administrador que cambie tu contraseña.');
  }
  if (!process.env.SMTP_FROM?.trim()) {
    throw new HttpError(503, 'Falta configurar SMTP_FROM en el .env del servidor.');
  }
  if (Boolean(user) !== Boolean(password)) {
    throw new HttpError(503, 'Configura juntos SMTP_USER y SMTP_PASSWORD, o deja ambos vacíos.');
  }
}

const PLANTILLAS = {
  verificacion: {
    asunto: 'Confirma tu correo de UniRaite',
    titulo: 'Confirma tu correo',
    pie: 'Si no creaste una cuenta, ignora este correo.',
  },
  recuperacion: {
    asunto: 'Restablece tu contraseña de UniRaite',
    titulo: 'Restablece tu contraseña',
    pie: 'Si no pediste cambiar tu contraseña, ignora este correo: tu cuenta sigue segura.',
  },
};

async function enviarCodigo(correo, codigo, tipo = 'verificacion') {
  validarConfiguracionCorreo();
  const p = PLANTILLAS[tipo];

  if (modoCorreo() === 'consola') {
    bandejaDesarrollo.set(`${tipo}:${correo}`, codigo);
    if (process.env.NODE_ENV !== 'test') console.log(`[correo] ${tipo} para ${correo}: ${codigo}`);
    return;
  }

  const port = Number(process.env.SMTP_PORT || 587);
  const auth = process.env.SMTP_USER?.trim()
    ? { user: process.env.SMTP_USER.trim(), pass: process.env.SMTP_PASSWORD }
    : undefined;
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST.trim(),
    port,
    secure: String(process.env.SMTP_SECURE || (port === 465)).toLowerCase() === 'true',
    auth,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });

  try {
    await transporter.sendMail({
      from: process.env.SMTP_FROM,
      to: correo,
      subject: p.asunto,
      text: `Tu código es ${codigo}. Vence en 15 minutos. ${p.pie}`,
      html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#111"><h2>${p.titulo}</h2><p>Escribe este código en UniRaite:</p><p style="font-size:32px;font-weight:bold;letter-spacing:8px">${codigo}</p><p>El código vence en 15 minutos. ${p.pie}</p></div>`,
    });
  } catch (e) {
    console.error('[correo] Error SMTP:', e.message);
    throw new HttpError(503, 'No se pudo enviar el correo. Revisa la configuración SMTP del servidor.');
  } finally {
    transporter.close();
  }
}

const enviarCodigoVerificacion = (correo, codigo) => enviarCodigo(correo, codigo, 'verificacion');

module.exports = { enviarCodigo, enviarCodigoVerificacion, validarConfiguracionCorreo, modoCorreo, verificacionActiva, bandejaDesarrollo };
