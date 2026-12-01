# UniRaite – Carpooling universitario (app móvil)

Proyecto de JAH Devs (Aron, Hugo, José de Jesús), construido a partir del documento
*Arquitectura y Base de Datos – UniRaite*. Esta versión es **solo para móvil** (Android / iOS).

```
uniraite/
├── database/schema.sql   → Base de datos MySQL (tablas, restricciones y triggers)
├── backend/              → API REST: Node.js + Express (JWT + bcrypt + transacciones)
└── app/                  → App móvil: Flutter / Dart
```

> **¿Por qué hay backend?** Una app móvil nunca debe conectarse directo a MySQL: tendría
> que llevar el usuario y la contraseña de la base dentro del APK, y cualquiera podría extraerlos.
> La app habla con la API y la API con MySQL, tal como lo marca el documento.

---

## 1. Base de datos (MySQL 8)

```powershell
cd C:\Users\garci\uniraite\database
& "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u root -p -e "source schema.sql"
```

También puedes abrir `schema.sql` en **MySQL Workbench** y ejecutarlo (rayo ⚡).

Tablas: `Usuarios`, `Vehiculos`, `Viajes`, `Solicitudes_Asiento` (las 4 del documento) +
`Rutas_Guardadas`, `Notificaciones` y `Resenas` (necesarias para notificaciones y calificaciones).

### Reglas de negocio que garantiza la base de datos
| Regla | Cómo se implementa |
|---|---|
| Prevención de overbooking | Trigger `trg_solicitudes_before_update`: al aceptar una solicitud bloquea la fila del viaje (`FOR UPDATE`) y lanza error si `asientos_disponibles` llegó a 0. También hay `CHECK (asientos_disponibles >= 0)`. |
| Asientos iniciales | Trigger `trg_viajes_before_insert`: toma la `capacidad_maxima` del vehículo y valida que el auto sea del chofer. |
| Capacidad ≤ 8 | `CHECK (capacidad_maxima BETWEEN 1 AND 8)` |
| Placas y correo únicos | `UNIQUE` |
| Calificación promedio | Trigger `trg_resenas_after_insert` recalcula el promedio (default 5.0). |
| Liberar asiento | Si una solicitud aceptada se cancela, el trigger devuelve el asiento. |

## 2. Backend (Node.js)

```powershell
cd C:\Users\garci\uniraite\backend
copy .env.example .env      # y edita DB_PASSWORD, JWT_SECRET y DOMINIOS_INSTITUCIONALES
npm install
npm run migrar              # aplica las migraciones pendientes (database/migracion_*.sql)
npm run seed                # crea el administrador inicial (ADMIN_CORREO / ADMIN_PASSWORD)
npm start                   # http://localhost:3000/api
npm test                    # pruebas de extremo a extremo (usa una base aparte: uniraite_test)
```

Prueba: abre `http://localhost:3000/api/salud` → `{"ok":true,"db":"conectada"}`.

**Correo (obligatorio en producción):** el registro y la recuperación de contraseña envían un
código por correo. Configura `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` y `SMTP_FROM`
(por ejemplo Gmail con *contraseña de aplicación*: `smtp.gmail.com`, puerto 587). En desarrollo,
si `SMTP_HOST` está vacío, el código se muestra en la consola del servidor; con `NODE_ENV=production`
(el servicio systemd ya lo define) la API responde 503 hasta que se configure.

**Pruebas:** `npm test` recorre el flujo completo: registro, verificación, validación del admin,
vehículos, publicar, solicitar, overbooking, cancelar, ubicación en vivo, finalizar, reseñas,
perfil público, recuperación de contraseña, límites de intentos y cierre automático de viajes.
El usuario de `.env` necesita permiso para crear la base `uniraite_test`.

**Tareas automáticas:** cada 5 minutos la API cancela los viajes *Programados* que no se iniciaron
2 h después de su salida y finaliza los *En Curso* olvidados tras 12 h (`VIAJE_VENCE_HORAS`,
`VIAJE_EN_CURSO_MAX_HORAS`), avisando a chofer y pasajeros.

**Seguridad:** límite de intentos en `/api/auth/*` (10 inicios de sesión por correo cada 15 min).

**Muro de confianza:** si el correo pertenece a `DOMINIOS_INSTITUCIONALES` la cuenta queda
`Activo`; si no, queda `Pendiente` y el administrador la valida desde la app
(Perfil → Panel de administrador).

### Endpoints principales
| Método | Ruta | Descripción |
|---|---|---|
| POST | `/api/auth/registro`, `/api/auth/login` | Registro / inicio de sesión |
| POST | `/api/auth/verificar-correo`, `/api/auth/reenviar-verificacion` | Código de verificación del correo |
| POST | `/api/auth/recuperar-password`, `/api/auth/restablecer-password` | Olvidé mi contraseña (código por correo) |
| GET | `/api/usuarios/:id` | Perfil público y reseñas de otro usuario |
| PUT/GET | `/api/viajes/:id/ubicacion` | Ubicación en vivo (la envía el chofer, la ven sus pasajeros) |
| GET/PATCH | `/api/usuarios/me` | Perfil y estadísticas |
| GET/POST/DELETE | `/api/vehiculos` | Vehículos del chofer |
| GET | `/api/viajes?destino=&origen=&fecha=` | Buscar viajes |
| POST | `/api/viajes` | Publicar viaje (notifica a rutas guardadas) |
| GET | `/api/viajes/mios`, `/api/viajes/:id` | Mis viajes / detalle |
| PATCH | `/api/viajes/:id/estado` | Programado → En Curso → Finalizado, o Cancelado |
| POST | `/api/viajes/:id/solicitudes` | Pedir asiento |
| PATCH | `/api/solicitudes/:id` | Aceptar / Rechazar (chofer) o Cancelar (pasajero) |
| GET | `/api/solicitudes/mias` | Mis reservas |
| GET/POST/DELETE | `/api/rutas` | Rutas guardadas |
| GET | `/api/notificaciones` | Bandeja de notificaciones |
| POST | `/api/resenas` | Calificar al terminar el viaje |
| GET/PATCH | `/api/admin/...` | Validar / suspender cuentas, estadísticas |

## 3. App móvil (Flutter)

```powershell
cd C:\Users\garci\uniraite\app
flutter pub get

# Emulador Android (usa 10.0.2.2 para llegar a tu PC):
flutter run

# Celular físico en la misma red Wi-Fi (usa la IP de tu PC, ver con `ipconfig`):
flutter run --dart-define=API_URL=http://192.168.X.X:3000/api

# APK para instalar:
flutter build apk --release --dart-define=API_URL=https://TU_DOMINIO/api
```

**Firma del APK:** copia `app/android/key.properties.example` como `key.properties`, crea la llave con el
comando `keytool` que viene en el ejemplo y guarda una copia de ambos archivos en un lugar seguro (no se
suben a git). Sin `key.properties` el APK se firma con la llave de depuración: sirve para probar, pero no
para Play Store ni para que las actualizaciones se instalen encima de la versión anterior.

Si el celular no conecta, permite el puerto 3000 en el Firewall de Windows.

### Pantallas
- **Login / Registro** (aviso si el correo no es institucional), verificación de correo y *¿Olvidaste tu contraseña?*
- **Buscar**: filtra por origen, destino y fecha; botón *Avisarme* guarda la ruta
- **Conducir**: tus viajes como chofer y botón *Publicar viaje*
- **Reservas**: tus solicitudes como pasajero
- **Detalle del viaje**: solicitar/cancelar asiento, aceptar/rechazar pasajeros, iniciar/finalizar, calificar.
  Al tocar al chofer o a un pasajero se abre su **perfil público con reseñas**. Durante el viaje el chofer sigue
  compartiendo su ubicación aunque bloquee el teléfono (notificación fija en Android, indicador azul en iPhone).
- **Perfil**: vehículos, rutas guardadas, editar perfil, panel de administrador
- **Notificaciones**: campana con contador (se revisa cada 20 s y al volver a la app)

**Roles dinámicos:** no hay "cuenta de chofer" ni "cuenta de pasajero"; la misma cuenta publica
viajes en *Conducir* y reserva en *Buscar*.

## Notificaciones push reales (siguiente paso)
Hoy las notificaciones se guardan en MySQL; la app las consulta cada 20 s mientras está abierta y, con la
app cerrada, cada ~15 min en Android (WorkManager) o cuando iOS lo permita (BGTaskScheduler).
Para que lleguen con la app cerrada hay que agregar **Firebase Cloud Messaging**:
crear un proyecto en Firebase, `flutterfire configure`, el paquete `firebase_messaging` en la app,
guardar el token FCM por usuario y enviarlo con `firebase-admin` desde
`backend/src/services/notificaciones.js` (función `notificar`).
