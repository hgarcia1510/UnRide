// Pruebas de extremo a extremo de la API contra una base MySQL real (uniraite_test).
//   npm test
// Recorre el flujo completo: registro → verificación → validación → vehículo → viaje →
// solicitudes → overbooking → viaje en curso → ubicación → finalizar → reseñas,
// además de recuperación de contraseña, límites de intentos, administración y mantenimiento.
const { crearBaseDePruebas, levantarApi } = require('./entorno');
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

let api;
let cerrar;
let pool;
let bandeja;

const futuro = (minutos) => {
  const d = new Date(Date.now() + minutos * 60000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:00`;
};

/** Registra, verifica y devuelve { token, id } de un usuario institucional. */
async function crearUsuario(nombre, correo, password = 'Password123') {
  const r = await api('POST', '/auth/registro', { body: { nombre_completo: nombre, correo, password, telefono: '4771234567' } });
  assert.equal(r.status, 202, JSON.stringify(r.data));
  const codigo = bandeja.get(`verificacion:${correo}`);
  const v = await api('POST', '/auth/verificar-correo', { body: { correo, codigo } });
  assert.equal(v.status, 201, JSON.stringify(v.data));
  return { token: v.data.token, id: v.data.usuario.id_usuario };
}

before(async () => {
  await crearBaseDePruebas();
  ({ api, cerrar } = await levantarApi());
  ({ pool } = require('../src/db'));
  ({ bandejaDesarrollo: bandeja } = require('../src/services/correo'));
});

after(async () => {
  await cerrar();
  await pool.end();
});

// Estado compartido entre pruebas (corren en orden).
const u = {};

describe('Salud y configuración', () => {
  it('la API y la base responden', async () => {
    const r = await api('GET', '/salud');
    assert.deepEqual(r.data, { ok: true, db: 'conectada' });
  });
  it('expone los dominios institucionales', async () => {
    const r = await api('GET', '/config');
    assert.deepEqual(r.data.dominios_institucionales, ['alumnos.test.edu.mx']);
  });
  it('rutas protegidas exigen sesión', async () => {
    assert.equal((await api('GET', '/viajes')).status, 401);
    assert.equal((await api('GET', '/viajes', { token: 'basura' })).status, 401);
  });
});

describe('Registro y verificación de correo', () => {
  it('valida los datos de registro', async () => {
    const corto = await api('POST', '/auth/registro', { body: { nombre_completo: 'X', correo: 'x@alumnos.test.edu.mx', password: '123' } });
    assert.equal(corto.status, 400);
    const malo = await api('POST', '/auth/registro', { body: { nombre_completo: 'X', correo: 'no-es-correo', password: 'Password123' } });
    assert.equal(malo.status, 400);
  });

  it('no deja entrar antes de verificar y rechaza códigos incorrectos', async () => {
    const correo = 'ana@alumnos.test.edu.mx';
    const r = await api('POST', '/auth/registro', { body: { nombre_completo: 'Ana Chofer', correo, password: 'Password123' } });
    assert.equal(r.status, 202);
    assert.equal((await api('POST', '/auth/login', { body: { correo, password: 'Password123' } })).status, 403);

    const codigo = bandeja.get(`verificacion:${correo}`);
    const otro = codigo === '000000' ? '111111' : '000000';
    const mal = await api('POST', '/auth/verificar-correo', { body: { correo, codigo: otro } });
    assert.equal(mal.status, 400);
    assert.match(mal.data.error, /Te quedan 4 intentos/);

    const ok = await api('POST', '/auth/verificar-correo', { body: { correo, codigo } });
    assert.equal(ok.status, 201);
    assert.ok(ok.data.token);
    assert.equal(ok.data.usuario.estado_cuenta, 'Activo');
    u.chofer = { token: ok.data.token, id: ok.data.usuario.id_usuario };
  });

  it('no permite registrar dos veces el mismo correo', async () => {
    const r = await api('POST', '/auth/registro', { body: { nombre_completo: 'Ana', correo: 'ANA@alumnos.test.edu.mx', password: 'Password123' } });
    assert.equal(r.status, 409);
  });

  it('un correo no institucional queda Pendiente hasta que el admin lo valida', async () => {
    const correo = 'externo@gmail.com';
    await api('POST', '/auth/registro', { body: { nombre_completo: 'Externo', correo, password: 'Password123' } });
    const v = await api('POST', '/auth/verificar-correo', { body: { correo, codigo: bandeja.get(`verificacion:${correo}`) } });
    assert.equal(v.status, 202);
    assert.equal(v.data.pendiente, true);
    const login = await api('POST', '/auth/login', { body: { correo, password: 'Password123' } });
    assert.equal(login.status, 403);
    assert.match(login.data.error, /validación/);
  });

  it('crea pasajeros', async () => {
    u.p1 = await crearUsuario('Beto Pasajero', 'beto@alumnos.test.edu.mx');
    u.p2 = await crearUsuario('Carla Pasajera', 'carla@alumnos.test.edu.mx');
    u.extra = await crearUsuario('Dani Curiosa', 'dani@alumnos.test.edu.mx');
  });
});

describe('Administración', () => {
  before(async () => {
    const bcrypt = require('bcryptjs');
    await pool.query(
      `INSERT INTO Usuarios (nombre_completo, correo_institucional, password_hash, estado_cuenta, rol, email_verificado)
       VALUES ('Admin', 'admin@test.edu.mx', ?, 'Activo', 'Administrador', TRUE)`,
      [await bcrypt.hash('Admin12345', 10)]
    );
    const r = await api('POST', '/auth/login', { body: { correo: 'admin@test.edu.mx', password: 'Admin12345' } });
    u.admin = { token: r.data.token, id: r.data.usuario.id_usuario };
  });

  it('un usuario normal no entra al panel', async () => {
    assert.equal((await api('GET', '/admin/estadisticas', { token: u.p1.token })).status, 403);
  });

  it('el admin ve pendientes y activa la cuenta externa', async () => {
    const lista = await api('GET', '/admin/usuarios?estado=Pendiente', { token: u.admin.token });
    assert.equal(lista.data.length, 1);
    const id = lista.data[0].id_usuario;
    const r = await api('PATCH', `/admin/usuarios/${id}`, { token: u.admin.token, body: { estado_cuenta: 'Activo' } });
    assert.equal(r.status, 200);
    const login = await api('POST', '/auth/login', { body: { correo: 'externo@gmail.com', password: 'Password123' } });
    assert.equal(login.status, 200);
  });

  it('suspender una cuenta corta su sesión de inmediato', async () => {
    const r = await api('PATCH', `/admin/usuarios/${u.extra.id}`, { token: u.admin.token, body: { estado_cuenta: 'Suspendido' } });
    assert.equal(r.status, 200);
    const me = await api('GET', '/usuarios/me', { token: u.extra.token });
    assert.equal(me.status, 403);
    assert.match(me.data.error, /suspendida/);
    await api('PATCH', `/admin/usuarios/${u.extra.id}`, { token: u.admin.token, body: { estado_cuenta: 'Activo' } });
  });

  it('el admin no puede cambiar su propia cuenta', async () => {
    const r = await api('PATCH', `/admin/usuarios/${u.admin.id}`, { token: u.admin.token, body: { estado_cuenta: 'Suspendido' } });
    assert.equal(r.status, 400);
  });

  it('estadísticas', async () => {
    const r = await api('GET', '/admin/estadisticas', { token: u.admin.token });
    assert.equal(r.status, 200);
    assert.equal(Number(r.data.usuarios), 6);
  });
});

describe('Perfil', () => {
  it('edita nombre y teléfono, y cambia contraseña validando la actual', async () => {
    const r = await api('PATCH', '/usuarios/me', { token: u.p1.token, body: { nombre_completo: 'Beto P.', telefono: '4770000000' } });
    assert.equal(r.data.nombre_completo, 'Beto P.');
    const mal = await api('PATCH', '/usuarios/me', { token: u.p1.token, body: { password_actual: 'otra', password_nueva: 'Nueva12345' } });
    assert.equal(mal.status, 400);
  });

  it('sube y quita foto validando el formato real', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
    const r = await api('PUT', '/usuarios/me/foto', { token: u.p1.token, body: { imagen: png.toString('base64') } });
    assert.equal(r.status, 200);
    assert.match(r.data.foto_url, /^\/api\/fotos\/u\d+_.*\.png$/);
    const falsa = await api('PUT', '/usuarios/me/foto', { token: u.p1.token, body: { imagen: Buffer.from('<script>').toString('base64') } });
    assert.equal(falsa.status, 400);
    const q = await api('DELETE', '/usuarios/me/foto', { token: u.p1.token });
    assert.equal(q.data.foto_url, null);
  });
});

describe('Vehículos', () => {
  it('valida capacidad y placas únicas', async () => {
    assert.equal((await api('POST', '/vehiculos', { token: u.chofer.token, body: { placas: 'abc123', modelo_color: 'Aveo rojo', capacidad_maxima: 9 } })).status, 400);
    const r = await api('POST', '/vehiculos', { token: u.chofer.token, body: { placas: 'abc123', modelo_color: 'Aveo rojo', capacidad_maxima: 4 } });
    assert.equal(r.status, 201);
    assert.equal(r.data.placas, 'ABC123');
    u.vehiculo = r.data.id_vehiculo;
    const dup = await api('POST', '/vehiculos', { token: u.p1.token, body: { placas: 'ABC123', modelo_color: 'Otro', capacidad_maxima: 4 } });
    assert.equal(dup.status, 409);
  });

  it('no se puede publicar con el auto de otra persona', async () => {
    const r = await api('POST', '/viajes', { token: u.p1.token, body: { id_vehiculo: u.vehiculo, punto_origen: 'A', punto_destino: 'B', fecha_hora_salida: futuro(60) } });
    assert.equal(r.status, 400);
  });
});

describe('Viaje completo', () => {
  it('la ruta guardada avisa cuando se publica un viaje que coincide', async () => {
    const r = await api('POST', '/rutas', { token: u.p1.token, body: { punto_destino: 'Centro' } });
    assert.equal(r.status, 201);
  });

  it('publica un viaje con 1 asiento', async () => {
    const pasado = await api('POST', '/viajes', { token: u.chofer.token, body: { id_vehiculo: u.vehiculo, punto_origen: 'UTL', punto_destino: 'Centro', fecha_hora_salida: '2020-01-01 10:00' } });
    assert.equal(pasado.status, 400);
    const r = await api('POST', '/viajes', {
      token: u.chofer.token,
      body: { id_vehiculo: u.vehiculo, punto_origen: 'Universidad Tecnológica de León', punto_destino: 'Centro de León', fecha_hora_salida: futuro(90), asientos_disponibles: 1, notas: 'Salgo puntual' },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.asientos_disponibles, 1);
    assert.equal(r.data.notificados, 1);
    u.viaje = r.data.id_viaje;
  });

  it('el pasajero lo encuentra al buscar y recibió la notificación', async () => {
    const r = await api('GET', `/viajes?destino=${encodeURIComponent('Centro')}`, { token: u.p1.token });
    assert.ok(r.data.some((v) => v.id_viaje === u.viaje && !v.es_mio));
    const n = await api('GET', '/notificaciones/no-leidas', { token: u.p1.token });
    assert.equal(n.data.total, 1);
  });

  it('el chofer no puede reservar en su propio viaje', async () => {
    assert.equal((await api('POST', `/viajes/${u.viaje}/solicitudes`, { token: u.chofer.token })).status, 400);
  });

  it('dos pasajeros solicitan; no se duplica la solicitud', async () => {
    const a = await api('POST', `/viajes/${u.viaje}/solicitudes`, { token: u.p1.token });
    assert.equal(a.status, 201);
    u.sol1 = a.data.id_solicitud;
    assert.equal((await api('POST', `/viajes/${u.viaje}/solicitudes`, { token: u.p1.token })).status, 409);
    const b = await api('POST', `/viajes/${u.viaje}/solicitudes`, { token: u.p2.token });
    u.sol2 = b.data.id_solicitud;
  });

  it('solo el chofer responde solicitudes', async () => {
    assert.equal((await api('PATCH', `/solicitudes/${u.sol1}`, { token: u.p2.token, body: { estado: 'Aceptada' } })).status, 403);
  });

  it('evita overbooking: el segundo pasajero no cabe', async () => {
    const a = await api('PATCH', `/solicitudes/${u.sol1}`, { token: u.chofer.token, body: { estado: 'Aceptada' } });
    assert.equal(a.status, 200);
    assert.equal(a.data.asientos_disponibles, 0);
    const b = await api('PATCH', `/solicitudes/${u.sol2}`, { token: u.chofer.token, body: { estado: 'Aceptada' } });
    assert.equal(b.status, 409);
    assert.match(b.data.error, /Overbooking/);
  });

  it('un viaje lleno ya no aparece en la búsqueda', async () => {
    const r = await api('GET', '/viajes', { token: u.extra.token });
    assert.ok(!r.data.some((v) => v.id_viaje === u.viaje));
  });

  it('cancelar una reserva aceptada libera el asiento y se puede volver a pedir', async () => {
    const c = await api('PATCH', `/solicitudes/${u.sol1}`, { token: u.p1.token, body: { estado: 'Cancelada' } });
    assert.equal(c.data.asientos_disponibles, 1);
    const otra = await api('POST', `/viajes/${u.viaje}/solicitudes`, { token: u.p1.token });
    assert.equal(otra.status, 201);
    const acepta = await api('PATCH', `/solicitudes/${u.sol1}`, { token: u.chofer.token, body: { estado: 'Aceptada' } });
    assert.equal(acepta.status, 200);
  });

  it('el teléfono del chofer solo lo ve el pasajero aceptado', async () => {
    await api('PATCH', '/usuarios/me', { token: u.chofer.token, body: { telefono: '4775550000' } });
    const aceptado = await api('GET', `/viajes/${u.viaje}`, { token: u.p1.token });
    assert.equal(aceptado.data.chofer_telefono, '4775550000');
    assert.equal(aceptado.data.mi_solicitud.estado_solicitud, 'Aceptada');
    const ajeno = await api('GET', `/viajes/${u.viaje}`, { token: u.extra.token });
    assert.equal(ajeno.data.chofer_telefono, null);
    assert.equal(ajeno.data.solicitudes.length, 0);
  });

  it('solo se comparte ubicación con el viaje en curso', async () => {
    const antes = await api('PUT', `/viajes/${u.viaje}/ubicacion`, { token: u.chofer.token, body: { latitud: 21.1, longitud: -101.6 } });
    assert.equal(antes.status, 409);
  });

  it('iniciar el viaje rechaza las solicitudes pendientes', async () => {
    assert.equal((await api('PATCH', `/viajes/${u.viaje}/estado`, { token: u.p1.token, body: { estado: 'En Curso' } })).status, 403);
    assert.equal((await api('PATCH', `/viajes/${u.viaje}/estado`, { token: u.chofer.token, body: { estado: 'Finalizado' } })).status, 400);
    const r = await api('PATCH', `/viajes/${u.viaje}/estado`, { token: u.chofer.token, body: { estado: 'En Curso' } });
    assert.equal(r.status, 200);
    const [[s2]] = await pool.query('SELECT estado_solicitud FROM Solicitudes_Asiento WHERE id_solicitud = ?', [u.sol2]);
    assert.equal(s2.estado_solicitud, 'Rechazada');
  });

  it('ubicación en vivo: el chofer envía y solo sus pasajeros la ven', async () => {
    assert.equal((await api('PUT', `/viajes/${u.viaje}/ubicacion`, { token: u.chofer.token, body: { latitud: 999, longitud: 0 } })).status, 400);
    assert.equal((await api('PUT', `/viajes/${u.viaje}/ubicacion`, { token: u.p1.token, body: { latitud: 21.1, longitud: -101.6 } })).status, 403);
    const ok = await api('PUT', `/viajes/${u.viaje}/ubicacion`, { token: u.chofer.token, body: { latitud: 21.12, longitud: -101.68, rumbo: 370 } });
    assert.equal(ok.status, 200);
    const ve = await api('GET', `/viajes/${u.viaje}/ubicacion`, { token: u.p1.token });
    assert.equal(Number(ve.data.latitud), 21.12);
    assert.equal(ve.data.rumbo, 10);
    assert.equal((await api('GET', `/viajes/${u.viaje}/ubicacion`, { token: u.p2.token })).status, 403);
  });

  it('no se puede calificar antes de terminar', async () => {
    const r = await api('POST', '/resenas', { token: u.p1.token, body: { id_viaje: u.viaje, id_evaluado: u.chofer.id, calificacion: 5 } });
    assert.equal(r.status, 409);
  });

  it('finaliza el viaje y notifica al pasajero', async () => {
    const r = await api('PATCH', `/viajes/${u.viaje}/estado`, { token: u.chofer.token, body: { estado: 'Finalizado' } });
    assert.equal(r.status, 200);
    const n = await api('GET', '/notificaciones', { token: u.p1.token });
    assert.ok(n.data.some((x) => x.titulo === 'Viaje finalizado'));
    const det = await api('GET', `/viajes/${u.viaje}`, { token: u.p1.token });
    assert.deepEqual(det.data.por_calificar.map((p) => p.id_usuario), [u.chofer.id]);
  });

  it('reseñas: pasajero ↔ chofer, sin duplicados ni intrusos', async () => {
    const a = await api('POST', '/resenas', { token: u.p1.token, body: { id_viaje: u.viaje, id_evaluado: u.chofer.id, calificacion: 4, comentario: 'Bien' } });
    assert.equal(a.status, 201);
    assert.equal((await api('POST', '/resenas', { token: u.p1.token, body: { id_viaje: u.viaje, id_evaluado: u.chofer.id, calificacion: 5 } })).status, 409);
    assert.equal((await api('POST', '/resenas', { token: u.p2.token, body: { id_viaje: u.viaje, id_evaluado: u.chofer.id, calificacion: 1 } })).status, 403);
    assert.equal((await api('POST', '/resenas', { token: u.chofer.token, body: { id_viaje: u.viaje, id_evaluado: u.p1.id, calificacion: 6 } })).status, 400);
    const b = await api('POST', '/resenas', { token: u.chofer.token, body: { id_viaje: u.viaje, id_evaluado: u.p1.id, calificacion: 5 } });
    assert.equal(b.status, 201);
  });

  it('el perfil público muestra el promedio y las reseñas', async () => {
    const r = await api('GET', `/usuarios/${u.chofer.id}`, { token: u.p2.token });
    assert.equal(Number(r.data.calificacion_promedio), 4);
    assert.equal(r.data.total_resenas, 1);
    assert.equal(r.data.resenas[0].comentario, 'Bien');
    assert.equal(r.data.correo_institucional, undefined); // no expone datos privados
  });

  it('las estadísticas del perfil cuentan el viaje', async () => {
    const r = await api('GET', '/usuarios/me', { token: u.chofer.token });
    assert.equal(r.data.viajes_como_chofer, 1);
    const p = await api('GET', '/usuarios/me', { token: u.p1.token });
    assert.equal(p.data.viajes_como_pasajero, 1);
  });

  it('marca todas las notificaciones como leídas', async () => {
    await api('POST', '/notificaciones/leer-todas', { token: u.p1.token });
    assert.equal((await api('GET', '/notificaciones/no-leidas', { token: u.p1.token })).data.total, 0);
  });

  it('no se puede borrar un vehículo con viajes activos', async () => {
    const v = await api('POST', '/viajes', { token: u.chofer.token, body: { id_vehiculo: u.vehiculo, punto_origen: 'A', punto_destino: 'B', fecha_hora_salida: futuro(120) } });
    assert.equal((await api('DELETE', `/vehiculos/${u.vehiculo}`, { token: u.chofer.token })).status, 409);
    await api('PATCH', `/viajes/${v.data.id_viaje}/estado`, { token: u.chofer.token, body: { estado: 'Cancelado' } });
    assert.equal((await api('DELETE', `/vehiculos/${u.vehiculo}`, { token: u.p1.token })).status, 404);
  });
});

describe('Mantenimiento automático de viajes', () => {
  it('cancela viajes que nunca se iniciaron y finaliza los olvidados en curso', async () => {
    const { cerrarViajesVencidos } = require('../src/services/mantenimiento');
    const veh = await api('POST', '/vehiculos', { token: u.p2.token, body: { placas: 'XYZ987', modelo_color: 'Versa gris', capacidad_maxima: 3 } });
    const crear = async () => (await api('POST', '/viajes', {
      token: u.p2.token, body: { id_vehiculo: veh.data.id_vehiculo, punto_origen: 'A', punto_destino: 'Plaza Mayor', fecha_hora_salida: futuro(30) },
    })).data.id_viaje;
    const vencido = await crear();
    const olvidado = await crear();
    const vigente = await crear();
    await api('POST', `/viajes/${vencido}/solicitudes`, { token: u.p1.token });
    await api('PATCH', `/viajes/${olvidado}/estado`, { token: u.p2.token, body: { estado: 'En Curso' } });
    await pool.query('UPDATE Viajes SET fecha_hora_salida = NOW() - INTERVAL 3 HOUR WHERE id_viaje = ?', [vencido]);
    await pool.query('UPDATE Viajes SET fecha_hora_salida = NOW() - INTERVAL 13 HOUR WHERE id_viaje = ?', [olvidado]);

    const r = await cerrarViajesVencidos();
    assert.deepEqual(r, { cancelados: 1, finalizados: 1 });

    const estado = async (id) => (await pool.query('SELECT estado_viaje FROM Viajes WHERE id_viaje = ?', [id]))[0][0].estado_viaje;
    assert.equal(await estado(vencido), 'Cancelado');
    assert.equal(await estado(olvidado), 'Finalizado');
    assert.equal(await estado(vigente), 'Programado');
    const [[s]] = await pool.query('SELECT estado_solicitud FROM Solicitudes_Asiento WHERE id_viaje = ?', [vencido]);
    assert.equal(s.estado_solicitud, 'Rechazada');
    const n = await api('GET', '/notificaciones', { token: u.p2.token });
    assert.ok(n.data.some((x) => x.titulo === 'Viaje vencido'));
    // Segunda pasada: nada nuevo que hacer.
    assert.deepEqual(await cerrarViajesVencidos(), { cancelados: 0, finalizados: 0 });
  });
});

describe('Recuperación de contraseña', () => {
  const correo = 'beto@alumnos.test.edu.mx';

  it('responde igual exista o no la cuenta', async () => {
    const r = await api('POST', '/auth/recuperar-password', { body: { correo: 'nadie@alumnos.test.edu.mx' } });
    assert.equal(r.status, 202);
    assert.equal(bandeja.has('recuperacion:nadie@alumnos.test.edu.mx'), false);
  });

  it('envía un código y no deja pedir otro enseguida', async () => {
    assert.equal((await api('POST', '/auth/recuperar-password', { body: { correo } })).status, 202);
    assert.match(bandeja.get(`recuperacion:${correo}`), /^\d{6}$/);
    assert.equal((await api('POST', '/auth/recuperar-password', { body: { correo } })).status, 429);
  });

  it('rechaza un código incorrecto y una contraseña corta', async () => {
    const codigo = bandeja.get(`recuperacion:${correo}`);
    const otro = codigo === '000000' ? '111111' : '000000';
    const mal = await api('POST', '/auth/restablecer-password', { body: { correo, codigo: otro, password: 'NuevaClave1' } });
    assert.equal(mal.status, 400);
    assert.match(mal.data.error, /incorrecto/);
    const corta = await api('POST', '/auth/restablecer-password', { body: { correo, codigo, password: '123' } });
    assert.equal(corta.status, 400);
  });

  it('cambia la contraseña con el código correcto (y el código ya no sirve después)', async () => {
    const codigo = bandeja.get(`recuperacion:${correo}`);
    const r = await api('POST', '/auth/restablecer-password', { body: { correo, codigo, password: 'NuevaClave1' } });
    assert.equal(r.status, 200);
    assert.equal((await api('POST', '/auth/login', { body: { correo, password: 'Password123' } })).status, 401);
    assert.equal((await api('POST', '/auth/login', { body: { correo, password: 'NuevaClave1' } })).status, 200);
    const otra = await api('POST', '/auth/restablecer-password', { body: { correo, codigo, password: 'OtraClave12' } });
    assert.equal(otra.status, 400);
  });

  it('bloquea tras 5 códigos incorrectos', async () => {
    const c2 = 'carla@alumnos.test.edu.mx';
    await api('POST', '/auth/recuperar-password', { body: { correo: c2 } });
    const codigo = bandeja.get(`recuperacion:${c2}`);
    const otro = codigo === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await api('POST', '/auth/restablecer-password', { body: { correo: c2, codigo: otro, password: 'NuevaClave1' } });
    const r = await api('POST', '/auth/restablecer-password', { body: { correo: c2, codigo, password: 'NuevaClave1' } });
    assert.equal(r.status, 429);
  });
});

describe('Límite de intentos de inicio de sesión', () => {
  it('bloquea después de 10 intentos con el mismo correo', async () => {
    const correo = 'dani@alumnos.test.edu.mx';
    for (let i = 0; i < 10; i++) {
      assert.equal((await api('POST', '/auth/login', { body: { correo, password: 'mala' } })).status, 401);
    }
    const r = await api('POST', '/auth/login', { body: { correo, password: 'Password123' } });
    assert.equal(r.status, 429);
    assert.match(r.data.error, /Demasiados intentos/);
    // Otros correos no se ven afectados.
    assert.equal((await api('POST', '/auth/login', { body: { correo: 'ana@alumnos.test.edu.mx', password: 'Password123' } })).status, 200);
  });
});

describe('Producción sin SMTP configurado', () => {
  const entorno = process.env.NODE_ENV;
  before(() => {
    require('../src/middleware/limite').reiniciarLimites();
    process.env.NODE_ENV = 'production';
  });
  after(() => { process.env.NODE_ENV = entorno; });

  it('registra sin pedir código y abre la sesión (correo institucional)', async () => {
    const correo = 'sinsmtp@alumnos.test.edu.mx';
    const r = await api('POST', '/auth/registro', { body: { nombre_completo: 'Sin SMTP', correo, password: 'Password123' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.ok(r.data.token);
    const login = await api('POST', '/auth/login', { body: { correo, password: 'Password123' } });
    assert.equal(login.status, 200, JSON.stringify(login.data));
  });
  it('un correo externo queda pendiente del administrador', async () => {
    const r = await api('POST', '/auth/registro', { body: { nombre_completo: 'Externo', correo: 'externo.sinsmtp@gmail.com', password: 'Password123' } });
    assert.equal(r.status, 202);
    assert.equal(r.data.pendiente, true);
  });
  it('la recuperación de contraseña avisa que no hay correo', async () => {
    const r = await api('POST', '/auth/recuperar-password', { body: { correo: 'sinsmtp@alumnos.test.edu.mx' } });
    assert.equal(r.status, 503);
  });
});
