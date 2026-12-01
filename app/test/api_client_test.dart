import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:uniraite/api/api_client.dart';
import 'package:uniraite/models/models.dart';

/// Ejecuta [cuerpo] con un servidor HTTP simulado que registra las peticiones.
Future<T> conServidor<T>(
  Future<T> Function() cuerpo,
  http.Response Function(http.Request req) responder, {
  List<http.Request>? registro,
}) =>
    http.runWithClient(cuerpo, () => MockClient((req) async {
          registro?.add(req);
          return responder(req);
        }));

http.Response json(Object? data, [int status = 200]) =>
    http.Response.bytes(utf8.encode(jsonEncode(data)), status, headers: {'content-type': 'application/json'});

void main() {
  test('recuperarPassword y restablecerPassword envían los datos correctos', () async {
    final peticiones = <http.Request>[];
    final api = ApiClient();
    await conServidor(() async {
      await api.recuperarPassword('ana@uni.mx');
      await api.restablecerPassword('ana@uni.mx', '123456', 'NuevaClave1');
    }, (_) => json({'mensaje': 'ok'}, 202), registro: peticiones);

    expect(peticiones.map((r) => r.url.path), ['/api/auth/recuperar-password', '/api/auth/restablecer-password']);
    expect(jsonDecode(peticiones[1].body), {'correo': 'ana@uni.mx', 'codigo': '123456', 'password': 'NuevaClave1'});
  });

  test('los errores de la API llegan como ApiException con el mensaje del servidor', () async {
    final api = ApiClient();
    await conServidor(() async {
      await expectLater(
        api.restablecerPassword('a@b.mx', '000000', 'x'),
        throwsA(isA<ApiException>()
            .having((e) => e.status, 'status', 400)
            .having((e) => e.message, 'message', 'Código incorrecto. Te quedan 4 intentos.')),
      );
    }, (_) => json({'error': 'Código incorrecto. Te quedan 4 intentos.'}, 400));
  });

  test('envía el token y cierra la sesión si el servidor responde 401', () async {
    String? motivo;
    final api = ApiClient(onUnauthorized: (m) => motivo = m)..token = 'abc';
    final peticiones = <http.Request>[];
    await conServidor(() async {
      await expectLater(api.miPerfil(), throwsA(isA<ApiException>()));
    }, (_) => json({'error': 'Sesión inválida o expirada'}, 401), registro: peticiones);

    expect(peticiones.single.headers['Authorization'], 'Bearer abc');
    expect(motivo, 'Sesión inválida o expirada');
  });

  test('perfilPublico interpreta perfil y reseñas', () async {
    final api = ApiClient()..token = 't';
    final p = await conServidor(
      () => api.perfilPublico(7),
      (_) => json({
        'id_usuario': 7,
        'nombre_completo': 'Ana López',
        'foto_url': null,
        'calificacion_promedio': '4.50',
        'fecha_registro': '2026-08-01 10:00:00',
        'total_resenas': 2,
        'resenas': [
          {'calificacion': 5, 'comentario': 'Muy puntual', 'fecha': '2026-09-01 18:00:00', 'autor': 'Beto'},
          {'calificacion': 4, 'comentario': null, 'fecha': '2026-09-02 18:00:00', 'autor': 'Carla'},
        ],
      }),
    );
    expect(p, isA<PerfilPublico>());
    expect(p.nombre, 'Ana López');
    expect(p.calificacion, 4.5);
    expect(p.totalResenas, 2);
    expect(p.resenas.first.comentario, 'Muy puntual');
    expect(p.resenas.last.comentario, isNull);
  });

  test('un servidor caído da un mensaje entendible', () async {
    final api = ApiClient();
    await conServidor(() async {
      await expectLater(
        api.recuperarPassword('a@b.mx'),
        throwsA(isA<ApiException>().having((e) => e.status, 'status', 0)),
      );
    }, (_) => throw const SocketLikeException());
  });
}

class SocketLikeException implements Exception {
  const SocketLikeException();
}
