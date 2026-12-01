const router = require('express').Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { createHmac, randomInt, timingSafeEqual } = require('node:crypto');
const { pool, withTransaction } = require('../db');
const { HttpError, asyncHandler } = require('../errors');
const { requireFields, esCorreoInstitucional, CORREO_RE } = require('../validators');
const { enviarCodigo, enviarCodigoVerificacion, validarConfiguracionCorreo, verificacionActiva } = require('../services/correo');
const { limitar } = require('../middleware/limite');

const firmar = (id) => jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '30d' });
const MAX_INTENTOS_CODIGO = 5;
const MAX_ENVIOS_HORA = 5;
const hashCodigo = (id, codigo, tipo = 'verificacion') =>
  createHmac('sha256', process.env.JWT_SECRET)
    .update(tipo === 'verificacion' ? `${id}:${codigo}` : `${tipo}:${id}:${codigo}`)
    .digest('hex');
const codigoIgual = (a, b) => {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && timingSafeEqual(x, y);
};

const MIN = 60 * 1000;
const correoDe = (req) => String(req.body?.correo || '').trim().toLowerCase();
const limiteLoginCorreo = limitar({ nombre: 'login-correo', max: 10, ventanaMs: 15 * MIN, clave: correoDe });
const limiteLoginIp = limitar({ nombre: 'login-ip', max: 50, ventanaMs: 15 * MIN });
const limiteRegistro = limitar({ nombre: 'registro', max: 10, ventanaMs: 60 * MIN });
const limiteCodigos = limitar({ nombre: 'codigos', max: 30, ventanaMs: 15 * MIN });

async function perfil(id) {
  const [rows] = await pool.query(
    `SELECT id_usuario, nombre_completo, correo_institucional, telefono, foto_url, calificacion_promedio,
            (SELECT COUNT(*) FROM Resenas WHERE id_evaluado = Usuarios.id_usuario) AS total_resenas,
            estado_cuenta, rol, fecha_registro
       FROM Usuarios WHERE id_usuario = ?`,
    [id]
  );
  return rows[0];
}

async function nuevoCodigo(idUsuario, correo, { nuevo = false } = {}) {
  validarConfiguracionCorreo();
  const codigo = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const codigoHash = hashCodigo(idUsuario, codigo);

  if (nuevo) {
    await pool.query(
      `INSERT INTO Verificaciones_Email
         (id_usuario, codigo_hash, expira, enviado_en, intentos, envios_ventana, ventana_envios)
       VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 15 MINUTE), NOW(), 0, 1, NOW())`,
      [idUsuario, codigoHash]
    );
  } else {
    const [[control]] = await pool.query(
      `SELECT envios_ventana,
              TIMESTAMPDIFF(SECOND, enviado_en, NOW()) AS segundos_desde_envio,
              TIMESTAMPDIFF(SECOND, ventana_envios, NOW()) AS segundos_ventana
         FROM Verificaciones_Email WHERE id_usuario = ?`,
      [idUsuario]
    );
    if (control && Number(control.segundos_desde_envio) < 60) {
      const espera = 60 - Number(control.segundos_desde_envio);
      throw new HttpError(429, `Espera ${espera} s antes de pedir otro código.`);
    }
    if (control && Number(control.segundos_ventana) < 3600 && Number(control.envios_ventana) >= MAX_ENVIOS_HORA) {
      throw new HttpError(429, 'Alcanzaste el límite de códigos. Intenta de nuevo en una hora.');
    }

    if (!control) {
      await pool.query(
        `INSERT INTO Verificaciones_Email
           (id_usuario, codigo_hash, expira, enviado_en, intentos, envios_ventana, ventana_envios)
         VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 15 MINUTE), NOW(), 0, 1, NOW())`,
        [idUsuario, codigoHash]
      );
    } else {
      await pool.query(
        `UPDATE Verificaciones_Email
            SET codigo_hash = ?, expira = DATE_ADD(NOW(), INTERVAL 15 MINUTE), enviado_en = NOW(), intentos = 0,
                envios_ventana = IF(TIMESTAMPDIFF(SECOND, ventana_envios, NOW()) >= 3600, 1, envios_ventana + 1),
                ventana_envios = IF(TIMESTAMPDIFF(SECOND, ventana_envios, NOW()) >= 3600, NOW(), ventana_envios)
          WHERE id_usuario = ?`,
        [codigoHash, idUsuario]
      );
    }
  }

  try {
    await enviarCodigoVerificacion(correo, codigo);
  } catch (error) {
    if (nuevo) {
      // Si el primer correo no salió, se deshace el registro para que pueda intentarlo de nuevo.
      await pool.query('DELETE FROM Usuarios WHERE id_usuario = ? AND email_verificado = FALSE', [idUsuario]);
    } else {
      await pool.query('DELETE FROM Verificaciones_Email WHERE id_usuario = ?', [idUsuario]);
    }
    throw error;
  }
}

router.post('/registro', limiteRegistro, asyncHandler(async (req, res) => {
  requireFields(req.body, ['nombre_completo', 'correo', 'password']);
  const nombre = String(req.body.nombre_completo).trim();
  const correo = String(req.body.correo).trim().toLowerCase();
  const { password, telefono } = req.body;

  if (!CORREO_RE.test(correo)) throw new HttpError(400, 'Correo inválido');
  if (String(password).length < 8) throw new HttpError(400, 'La contraseña debe tener al menos 8 caracteres');
  if (nombre.length > 100) throw new HttpError(400, 'Nombre demasiado largo');
  const verificar = verificacionActiva();
  if (verificar) validarConfiguracionCorreo();

  const institucional = esCorreoInstitucional(correo);
  const hash = await bcrypt.hash(String(password), 10);
  let insertId;
  try {
    const [r] = await pool.query(
      `INSERT INTO Usuarios (nombre_completo, correo_institucional, password_hash, telefono, estado_cuenta, email_verificado)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [nombre, correo, hash, telefono || null, institucional ? 'Activo' : 'Pendiente', !verificar]
    );
    insertId = r.insertId;
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      throw new HttpError(409, 'Ese correo ya está registrado. Si falta verificarlo, pide otro código desde el inicio de sesión.');
    }
    throw err;
  }

  if (!verificar) {
    // Sin correo configurado no hay código que mandar: se responde igual que /verificar-correo.
    if (!institucional) {
      return res.status(202).json({
        pendiente: true,
        mensaje: 'Cuenta creada. Un administrador debe validar tu cuenta antes de que puedas entrar.',
      });
    }
    return res.status(201).json({ token: firmar(insertId), usuario: await perfil(insertId) });
  }

  await nuevoCodigo(insertId, correo, { nuevo: true });
  res.status(202).json({ verificacion_requerida: true, correo, mensaje: 'Revisa tu correo para confirmar la cuenta.' });
}));

router.post('/reenviar-verificacion', limiteCodigos, asyncHandler(async (req, res) => {
  requireFields(req.body, ['correo']);
  const correo = String(req.body.correo).trim().toLowerCase();
  if (!CORREO_RE.test(correo)) throw new HttpError(400, 'Correo inválido');

  const [rows] = await pool.query(
    'SELECT id_usuario, email_verificado FROM Usuarios WHERE correo_institucional = ?',
    [correo]
  );
  const user = rows[0];
  if (user && !user.email_verificado) await nuevoCodigo(user.id_usuario, correo);
  res.status(202).json({ mensaje: 'Si la cuenta requiere verificación, enviamos un código.' });
}));

router.post('/verificar-correo', limiteCodigos, asyncHandler(async (req, res) => {
  requireFields(req.body, ['correo', 'codigo']);
  const correo = String(req.body.correo).trim().toLowerCase();
  const codigo = String(req.body.codigo).trim();
  if (!CORREO_RE.test(correo)) throw new HttpError(400, 'Correo inválido');
  if (!/^\d{6}$/.test(codigo)) throw new HttpError(400, 'El código debe tener 6 dígitos');

  const resultado = await withTransaction(async (conn) => {
    const [[user]] = await conn.query(
      'SELECT id_usuario, email_verificado, estado_cuenta FROM Usuarios WHERE correo_institucional = ? FOR UPDATE',
      [correo]
    );
    if (!user) return { estado: 'invalido' };
    if (user.email_verificado) return { estado: 'ya_verificado' };

    const [[verificacion]] = await conn.query(
      `SELECT codigo_hash, intentos, (expira <= NOW()) AS vencido
         FROM Verificaciones_Email WHERE id_usuario = ? FOR UPDATE`,
      [user.id_usuario]
    );
    if (!verificacion) return { estado: 'vencido' };
    if (verificacion.vencido) {
      await conn.query('DELETE FROM Verificaciones_Email WHERE id_usuario = ?', [user.id_usuario]);
      return { estado: 'vencido' };
    }
    if (Number(verificacion.intentos) >= MAX_INTENTOS_CODIGO) return { estado: 'limite' };

    if (!codigoIgual(hashCodigo(user.id_usuario, codigo), verificacion.codigo_hash)) {
      await conn.query('UPDATE Verificaciones_Email SET intentos = intentos + 1 WHERE id_usuario = ?', [user.id_usuario]);
      return { estado: 'incorrecto', restantes: MAX_INTENTOS_CODIGO - Number(verificacion.intentos) - 1 };
    }

    await conn.query('UPDATE Usuarios SET email_verificado = TRUE WHERE id_usuario = ?', [user.id_usuario]);
    await conn.query('DELETE FROM Verificaciones_Email WHERE id_usuario = ?', [user.id_usuario]);
    return { estado: 'verificado', id: user.id_usuario, estadoCuenta: user.estado_cuenta };
  });

  if (resultado.estado === 'incorrecto') {
    throw new HttpError(400, `Código incorrecto. Te quedan ${resultado.restantes} intentos.`);
  }
  if (resultado.estado === 'vencido' || resultado.estado === 'invalido') {
    throw new HttpError(400, 'El código no es válido o ya venció. Pide otro código.');
  }
  if (resultado.estado === 'limite') {
    throw new HttpError(429, 'Alcanzaste el límite de intentos. Pide un código nuevo.');
  }
  if (resultado.estado === 'ya_verificado') {
    throw new HttpError(409, 'Este correo ya está verificado. Inicia sesión.');
  }
  if (resultado.estadoCuenta === 'Suspendido') throw new HttpError(403, 'Tu cuenta está suspendida');
  if (resultado.estadoCuenta === 'Pendiente') {
    return res.status(202).json({
      pendiente: true,
      mensaje: 'Correo verificado. Un administrador debe validar tu cuenta antes de que puedas entrar.',
    });
  }
  res.status(201).json({ token: firmar(resultado.id), usuario: await perfil(resultado.id) });
}));

router.post('/login', limiteLoginIp, limiteLoginCorreo, asyncHandler(async (req, res) => {
  requireFields(req.body, ['correo', 'password']);
  const correo = String(req.body.correo).trim().toLowerCase();
  const [rows] = await pool.query('SELECT * FROM Usuarios WHERE correo_institucional = ?', [correo]);
  const user = rows[0];
  if (!user || !(await bcrypt.compare(String(req.body.password), user.password_hash))) {
    throw new HttpError(401, 'Correo o contraseña incorrectos');
  }
  if (!user.email_verificado) {
    throw new HttpError(403, 'Verifica tu correo antes de iniciar sesión. Puedes reenviar el código desde aquí.');
  }
  if (user.estado_cuenta === 'Suspendido') throw new HttpError(403, 'Tu cuenta está suspendida');
  if (user.estado_cuenta === 'Pendiente') throw new HttpError(403, 'Tu cuenta espera validación del administrador');
  res.json({ token: firmar(user.id_usuario), usuario: await perfil(user.id_usuario) });
}));

// ---------------- Recuperación de contraseña ----------------
// 1) POST /recuperar-password { correo }  → envía un código de 6 dígitos (vence en 15 min).
// 2) POST /restablecer-password { correo, codigo, password } → cambia la contraseña.
// La respuesta de (1) es igual exista o no la cuenta, para no revelar qué correos están registrados.
router.post('/recuperar-password', limiteCodigos, asyncHandler(async (req, res) => {
  requireFields(req.body, ['correo']);
  const correo = String(req.body.correo).trim().toLowerCase();
  if (!CORREO_RE.test(correo)) throw new HttpError(400, 'Correo inválido');
  validarConfiguracionCorreo();

  const [[user]] = await pool.query(
    `SELECT id_usuario FROM Usuarios WHERE correo_institucional = ? AND estado_cuenta <> 'Suspendido'`,
    [correo]
  );
  if (user) {
    const [[previo]] = await pool.query(
      'SELECT TIMESTAMPDIFF(SECOND, enviado_en, NOW()) AS segundos FROM Recuperaciones_Password WHERE id_usuario = ?',
      [user.id_usuario]
    );
    if (previo && Number(previo.segundos) < 60) {
      throw new HttpError(429, `Espera ${60 - Number(previo.segundos)} s antes de pedir otro código.`);
    }
    const codigo = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await pool.query(
      `INSERT INTO Recuperaciones_Password (id_usuario, codigo_hash, expira, enviado_en, intentos)
       VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 15 MINUTE), NOW(), 0)
       ON DUPLICATE KEY UPDATE codigo_hash = VALUES(codigo_hash), expira = VALUES(expira),
                               enviado_en = NOW(), intentos = 0`,
      [user.id_usuario, hashCodigo(user.id_usuario, codigo, 'recuperacion')]
    );
    try {
      await enviarCodigo(correo, codigo, 'recuperacion');
    } catch (error) {
      await pool.query('DELETE FROM Recuperaciones_Password WHERE id_usuario = ?', [user.id_usuario]);
      throw error;
    }
  }
  res.status(202).json({ mensaje: 'Si el correo está registrado, te enviamos un código para restablecer tu contraseña.' });
}));

router.post('/restablecer-password', limiteCodigos, asyncHandler(async (req, res) => {
  requireFields(req.body, ['correo', 'codigo', 'password']);
  const correo = String(req.body.correo).trim().toLowerCase();
  const codigo = String(req.body.codigo).trim();
  const password = String(req.body.password);
  if (!/^\d{6}$/.test(codigo)) throw new HttpError(400, 'El código debe tener 6 dígitos');
  if (password.length < 8) throw new HttpError(400, 'La contraseña debe tener al menos 8 caracteres');
  const hash = await bcrypt.hash(password, 10);

  const r = await withTransaction(async (conn) => {
    const [[user]] = await conn.query(
      'SELECT id_usuario FROM Usuarios WHERE correo_institucional = ? FOR UPDATE', [correo]);
    if (!user) return { estado: 'invalido' };
    const [[rec]] = await conn.query(
      `SELECT codigo_hash, intentos, (expira <= NOW()) AS vencido
         FROM Recuperaciones_Password WHERE id_usuario = ? FOR UPDATE`,
      [user.id_usuario]
    );
    if (!rec || rec.vencido) return { estado: 'invalido' };
    if (Number(rec.intentos) >= MAX_INTENTOS_CODIGO) return { estado: 'limite' };
    if (!codigoIgual(hashCodigo(user.id_usuario, codigo, 'recuperacion'), rec.codigo_hash)) {
      await conn.query('UPDATE Recuperaciones_Password SET intentos = intentos + 1 WHERE id_usuario = ?', [user.id_usuario]);
      return { estado: 'incorrecto', restantes: MAX_INTENTOS_CODIGO - Number(rec.intentos) - 1 };
    }
    // Recibir el código prueba que la persona controla el correo: también queda verificado.
    await conn.query('UPDATE Usuarios SET password_hash = ?, email_verificado = TRUE WHERE id_usuario = ?',
      [hash, user.id_usuario]);
    await conn.query('DELETE FROM Recuperaciones_Password WHERE id_usuario = ?', [user.id_usuario]);
    await conn.query('DELETE FROM Verificaciones_Email WHERE id_usuario = ?', [user.id_usuario]);
    return { estado: 'ok' };
  });

  if (r.estado === 'incorrecto') throw new HttpError(400, `Código incorrecto. Te quedan ${r.restantes} intentos.`);
  if (r.estado === 'limite') throw new HttpError(429, 'Alcanzaste el límite de intentos. Pide un código nuevo.');
  if (r.estado === 'invalido') throw new HttpError(400, 'El código no es válido o ya venció. Pide otro código.');
  res.json({ mensaje: 'Contraseña actualizada. Ya puedes iniciar sesión.' });
}));

module.exports = { router, perfil };

