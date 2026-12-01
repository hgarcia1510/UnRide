// Límite de peticiones en memoria (una sola instancia de la API, sin dependencias).
const { HttpError } = require('../errors');

const contadores = new Map(); // clave -> { n, reinicio }

/**
 * @param {object} op
 * @param {string} op.nombre   prefijo de la clave (p. ej. 'login')
 * @param {number} op.max      intentos permitidos por ventana
 * @param {number} op.ventanaMs duración de la ventana
 * @param {(req) => string} [op.clave] qué identifica al cliente (por defecto la IP)
 */
function limitar({ nombre, max, ventanaMs, clave = (req) => req.ip }) {
  return (req, res, next) => {
    const k = `${nombre}:${clave(req)}`;
    const ahora = Date.now();
    let c = contadores.get(k);
    if (!c || c.reinicio <= ahora) {
      c = { n: 0, reinicio: ahora + ventanaMs };
      contadores.set(k, c);
    }
    c.n += 1;
    if (c.n > max) {
      const minutos = Math.ceil((c.reinicio - ahora) / 60000);
      res.setHeader('Retry-After', Math.ceil((c.reinicio - ahora) / 1000));
      return next(new HttpError(429, `Demasiados intentos. Espera ${minutos} min e inténtalo de nuevo.`));
    }
    next();
  };
}

// Limpieza periódica para que el mapa no crezca sin control.
setInterval(() => {
  const ahora = Date.now();
  for (const [k, c] of contadores) if (c.reinicio <= ahora) contadores.delete(k);
}, 10 * 60 * 1000).unref();

const reiniciarLimites = () => contadores.clear();

module.exports = { limitar, reiniciarLimites };
