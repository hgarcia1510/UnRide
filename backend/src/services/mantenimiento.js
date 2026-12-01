// Tareas automáticas que mantienen los datos al día.
// - Viajes "Programado" que nunca se iniciaron: se cancelan VIAJE_VENCE_HORAS después de la salida.
// - Viajes "En Curso" que nadie finalizó: se finalizan VIAJE_EN_CURSO_MAX_HORAS después de la salida.
// - Limpia ubicaciones de viajes terminados y códigos de recuperación vencidos.
const { pool, withTransaction } = require('../db');
const { notificar } = require('./notificaciones');

const horas = (nombre, def) => {
  const n = Number(process.env[nombre]);
  return Number.isFinite(n) && n > 0 ? n : def;
};

async function cerrarViaje(idViaje, nuevo, desde) {
  return withTransaction(async (conn) => {
    // Se vuelve a comprobar el estado con la fila bloqueada: el chofer pudo cambiarlo mientras tanto.
    const [[v]] = await conn.query('SELECT * FROM Viajes WHERE id_viaje = ? FOR UPDATE', [idViaje]);
    if (!v || v.estado_viaje !== desde) return false;

    await conn.query('UPDATE Viajes SET estado_viaje = ? WHERE id_viaje = ?', [nuevo, idViaje]);
    await conn.query(
      `UPDATE Solicitudes_Asiento SET estado_solicitud = 'Rechazada'
        WHERE id_viaje = ? AND estado_solicitud = 'Pendiente'`,
      [idViaje]
    );
    const [pasajeros] = await conn.query(
      `SELECT id_pasajero FROM Solicitudes_Asiento WHERE id_viaje = ? AND estado_solicitud = 'Aceptada'`,
      [idViaje]
    );

    if (nuevo === 'Cancelado') {
      await notificar(v.id_chofer, 'Viaje vencido',
        `Tu viaje a ${v.punto_destino} no se inició a tiempo y se canceló automáticamente.`, idViaje, conn);
      for (const p of pasajeros) {
        await notificar(p.id_pasajero, 'Viaje cancelado',
          `El viaje a ${v.punto_destino} no se inició y se canceló automáticamente.`, idViaje, conn);
      }
    } else {
      await notificar(v.id_chofer, 'Viaje finalizado',
        `Tu viaje a ${v.punto_destino} se finalizó automáticamente. Califica a tus pasajeros.`, idViaje, conn);
      for (const p of pasajeros) {
        await notificar(p.id_pasajero, 'Viaje finalizado',
          `El viaje a ${v.punto_destino} terminó. ¡Califica a tu chofer!`, idViaje, conn);
      }
    }
    return true;
  });
}

/** Ejecuta una pasada de mantenimiento. Regresa cuántos viajes cambió. */
async function cerrarViajesVencidos() {
  const [vencidos] = await pool.query(
    `SELECT id_viaje FROM Viajes
      WHERE estado_viaje = 'Programado' AND fecha_hora_salida < NOW() - INTERVAL ? MINUTE`,
    [Math.round(horas('VIAJE_VENCE_HORAS', 2) * 60)]
  );
  const [olvidados] = await pool.query(
    `SELECT id_viaje FROM Viajes
      WHERE estado_viaje = 'En Curso' AND fecha_hora_salida < NOW() - INTERVAL ? MINUTE`,
    [Math.round(horas('VIAJE_EN_CURSO_MAX_HORAS', 12) * 60)]
  );

  let cancelados = 0;
  let finalizados = 0;
  for (const { id_viaje } of vencidos) if (await cerrarViaje(id_viaje, 'Cancelado', 'Programado')) cancelados++;
  for (const { id_viaje } of olvidados) if (await cerrarViaje(id_viaje, 'Finalizado', 'En Curso')) finalizados++;

  await pool.query(
    `DELETE u FROM Ubicacion_Viaje u JOIN Viajes v ON v.id_viaje = u.id_viaje WHERE v.estado_viaje <> 'En Curso'`);
  await pool.query('DELETE FROM Recuperaciones_Password WHERE expira < NOW() - INTERVAL 1 DAY');

  return { cancelados, finalizados };
}

let timer = null;

function iniciarMantenimiento(intervaloMs = 5 * 60 * 1000) {
  const pasada = () =>
    cerrarViajesVencidos()
      .then(({ cancelados, finalizados }) => {
        if (cancelados || finalizados) {
          console.log(`[mantenimiento] ${cancelados} viaje(s) cancelado(s), ${finalizados} finalizado(s)`);
        }
      })
      .catch((e) => console.error('[mantenimiento]', e.message));
  pasada();
  timer = setInterval(pasada, intervaloMs);
  timer.unref();
}

const detenerMantenimiento = () => timer && clearInterval(timer);

module.exports = { cerrarViajesVencidos, iniciarMantenimiento, detenerMantenimiento };
